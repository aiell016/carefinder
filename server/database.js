import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { geoPoint } from './geography.js'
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
    hospitals.createIndex({ geo: '2dsphere' }),
    db.collection('users').createIndex({ email: 1 }, { unique: true }),
    db.collection('users').createIndex({ verificationHash: 1 }, { sparse: true }),
    db.collection('sessions').createIndex({ user: 1 }),
    db.collection('sessions').createIndex({ expires: 1 }, { expireAfterSeconds: 0 })
  ])
  const metadata = db.collection('metadata')
  const previous = await metadata.findOne({ _id: 'cms' })
  if (previous?.directory_sha256 === source.directory_sha256 || previous?.modified > source.modified || previous?.hrsa_retrieved_utc > source.hrsa_retrieved_utc) return

  const archive = await readFile(new URL('./data/hospitals.json.gz', import.meta.url))
  const rows = JSON.parse(gunzipSync(archive))
  if (!rows.length || rows.length !== source.records) throw new Error('Incomplete CMS directory')
  for (let i = 0; i < rows.length; i += 300) {
    const batch = rows.slice(i, i + 300)
    const writes = batch.map(row => {
      const geo = geoPoint(row.location)
      const release = { source_hash: source.directory_sha256, source_date: source.modified }
      const reported = { cms_listed: row.cms_listed, reported_beds: row.reported_beds, certified_beds: row.certified_beds,
        overall_rating: row.overall_rating, birthing_friendly: row.birthing_friendly }
      // Older edited records may already have manual coordinates, but do not have the index field.
      const editedGeo = { $cond: [
        { $and: [{ $isNumber: '$location.longitude' }, { $isNumber: '$location.latitude' }] },
        { type: 'Point', coordinates: ['$location.longitude', '$location.latitude'] }, null
      ] }
      return { updateOne: {
        filter: { provider_id: row.provider_id }, upsert: true,
        update: [{ $replaceWith: { $cond: [
          { $eq: ['$source_hash', source.directory_sha256] }, '$$ROOT',
          { $mergeObjects: ['$$ROOT', { $cond: [
            { $eq: ['$edited', true] },
            { $mergeObjects: [{ $literal: reported }, { geo: editedGeo,
              location_source: { $ifNull: ['$location_source', { $cond: [{ $isNumber: '$location.latitude' }, 'local', null] }] } }] },
            { $literal: { ...row, geo, edited: false, deleted: false } }
          ] }, { $literal: release }, { revision: { $add: [{ $ifNull: ['$revision', 0] }, 1] } }] }
        ] } }]
      } }
    })
    await hospitals.bulkWrite(writes)
  }
  // Keep locally edited records and tombstones when a source drops a provider.
  await hospitals.updateMany({ edited: false, source_hash: { $ne: source.directory_sha256 }, source_date: { $lte: source.modified } },
    { $set: { deleted: true } })
  await metadata.updateOne({ _id: 'cms' }, { $set: source }, { upsert: true })
}
