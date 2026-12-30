// Run locally with a read-only MongoDB account and a private destination.
// Do not import server/database.js here. Its connection helper also updates data.
import { createWriteStream } from 'node:fs'
import { chmod, link, mkdtemp, realpath, rm } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { createGzip } from 'node:zlib'
import { MongoClient, ObjectId } from 'mongodb'

const database = 'carefinder'

async function destination(filename) {
  if (!filename || !isAbsolute(filename) || process.platform === 'win32') throw new Error()
  const root = await realpath(fileURLToPath(new URL('../', import.meta.url)))
  const directory = await realpath(dirname(filename))
  const where = relative(root, directory)
  const name = basename(filename)
  if (!(where === '..' || where.startsWith('..' + sep)) || !name || name === '.' || name === '..') throw new Error()
  return join(directory, name)
}

async function* documents(db, session) {
  const entry = await db.collection('metadata').findOne({ _id: 'cms' }, { session })
  if (!entry || !Number.isSafeInteger(entry.records) || entry.records < 1 ||
      !/^[a-f0-9]{64}$/.test(entry.directory_sha256) || !entry.modified) throw new Error()
  const { _id, ...source } = entry
  yield JSON.stringify({ format: 1, source }).slice(0, -1)

  // Read sequentially in the same point-in-time session, including retired
  // providers and local edits. Never request the legacy sessions collection.
  const counts = {}
  let currentRelease = 0
  for (const kind of ['hospitals', 'users']) {
    const collection = db.collection(kind)
    const hospital = kind === 'hospitals'
    const expected = await collection.countDocuments({}, { session })
    const cursor = collection.find({}, { session, ...(hospital ? { projection: { geo: 0 } } : {}) }).sort({ _id: 1 })
    yield `,"${kind}":[`
    let n = 0
    for await (const row of cursor) {
      if (!(row._id instanceof ObjectId)) throw new Error()
      row._id = row._id.toHexString()
      if (hospital) {
        if (!row.provider_id || !Number.isSafeInteger(row.revision) || row.revision < 1 ||
            typeof row.edited !== 'boolean' || typeof row.deleted !== 'boolean' ||
            !row.source_date || !row.source_hash) throw new Error()
        if (row.source_hash === source.directory_sha256) {
          if (row.source_date !== source.modified) throw new Error()
          currentRelease++
        } else if (!row.edited && !row.deleted) throw new Error()
      }
      // BSON dates are native Date objects, serialized as ISO UTC by JSON.
      yield (n++ ? ',' : '') + JSON.stringify(row)
    }
    if (n !== expected || (hospital && currentRelease !== source.records)) throw new Error()
    counts[kind] = n
    yield ']'
  }
  yield `,"counts":${JSON.stringify(counts)}}`
}

async function exportSnapshot(filename) {
  const uri = process.env.MONGODB_URI
  const match = /^mongodb(?:\+srv)?:\/\/[^/?#]+(?:\/([^?#]*))?(?:\?[^#]*)?$/.exec(uri ?? '')
  if (!match || (match[1] && decodeURIComponent(match[1]) !== database) ||
      (process.env.MONGODB_DB !== undefined && process.env.MONGODB_DB !== database)) throw new Error()
  const target = await destination(filename)
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 })
  const temp = await mkdtemp(join(dirname(target), '.carefinder-export-'))
  const archive = join(temp, 'snapshot.gz')
  try {
    try {
      await client.connect()
      // If snapshot reads are unavailable or expire, abort the whole export.
      await client.withSession({ snapshot: true }, async session => {
        await pipeline(documents(client.db(database), session), createGzip(),
          createWriteStream(archive, { flags: 'wx', mode: 0o600 }))
      })
    } finally {
      await client.close()
    }
    await chmod(archive, 0o600)
    // Publish only a complete file. A hard link fails if the target exists.
    await link(archive, target)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  try {
    if (process.argv.length !== 3) throw new Error()
    await exportSnapshot(process.argv[2])
    console.log('Care Finder snapshot completed. Keep the archive private.')
  } catch {
    console.error('Snapshot failed. Check the read-only carefinder connection, snapshot support, release consistency and an unused absolute path outside the repository.')
    process.exitCode = 1
  }
}
