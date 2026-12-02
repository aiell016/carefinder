import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { MongoClient } from 'mongodb'
import source from './data/source.json' with { type: 'json' }

export { source }

export async function connect(uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/carefinder') {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000, maxPoolSize: 10 })
  try {
    await client.connect()
    const db = client.db(process.env.MONGODB_DB || client.options.dbName || 'carefinder')
    await initialize(db)
    return { client, db }
  } catch (error) {
    await client.close()
    throw error
  }
}

export async function initialize(db) {
  const hospitals = db.collection('hospitals')
  await Promise.all([
    hospitals.createIndex({ provider_id: 1 }, { unique: true }),
    hospitals.createIndex({ state: 1, city: 1 }),
    db.collection('users').createIndex({ email: 1 }, { unique: true }),
    db.collection('sessions').createIndex({ expires: 1 }, { expireAfterSeconds: 0 })
  ])
  const metadata = db.collection('metadata')
  const previous = await metadata.findOne({ _id: 'cms' })
  if (previous?.source_sha256 === source.source_sha256 || previous?.modified > source.modified) return

  const archive = await readFile(new URL('./data/hospitals.json.gz', import.meta.url))
  const rows = JSON.parse(gunzipSync(archive))
  if (!rows.length || rows.length !== source.records) throw new Error('Incomplete CMS directory')
  for (let i = 0; i < rows.length; i += 300) {
    const batch = rows.slice(i, i + 300)
    // Upsert by facility ID. A retry or a second server never creates duplicate records.
    await hospitals.bulkWrite(batch.map(row => ({ updateOne: {
      filter: { provider_id: row.provider_id }, upsert: true,
      update: { $setOnInsert: { ...row, location: { latitude: null, longitude: null },
        revision: 1, source_hash: source.source_sha256, source_date: source.modified, edited: false, deleted: false } }
    } })))
    if (previous) {
      await hospitals.bulkWrite(batch.map(row => ({ updateOne: {
        filter: { provider_id: row.provider_id, edited: false, source_hash: { $ne: source.source_sha256 }, source_date: { $lte: source.modified } },
        update: { $set: { ...row, source_hash: source.source_sha256, source_date: source.modified }, $inc: { revision: 1 } }
      } })))
    }
  }
  // Preserve local changes and deletion markers when installing another release.
  await hospitals.deleteMany({ edited: false, source_date: { $lt: source.modified } })
  await metadata.updateOne({ _id: 'cms' }, { $set: source }, { upsert: true })
}
