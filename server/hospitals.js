import { Router } from 'express'
import { geoPoint, metersPerMile, zipLocation } from './geography.js'
import { authorized } from './auth.js'

const textFields = ['hospital_name', 'address', 'city', 'state', 'zip_code', 'county_name', 'phone_number', 'hospital_type', 'hospital_ownership']
const optionalFields = new Set(['address', 'county_name', 'hospital_ownership', 'phone_number'])
const projection = { deleted: 0, source_hash: 0, geo: 0 }
const columns = { zip: 'zip_code', city: 'city', county: 'county_name', state: 'state', type: 'hospital_type', id: 'provider_id', name: 'hospital_name' }
const bad = error => Object.assign(new Error(error), { status: 400 })

function match(value, partial = false) {
  if (!value.trim() || value.length > 160) throw bad('Enter a search term of 1–160 characters.')
  const escaped = value.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(partial ? escaped : '^' + escaped + '$', 'i')
}

function editFields(body, original) {
  const fields = {}
  for (const key of textFields) {
    if (typeof body?.[key] !== 'string' || (!optionalFields.has(key) && !body[key].trim()) || body[key].length > 250) throw bad('Check the field ' + key + '.')
    fields[key] = body[key].trim()
  }
  fields.state = fields.state.toUpperCase()
  fields.phone_number = fields.phone_number.replace(/[() .-]/g, '')
  if (!/^[A-Z]{2}$/.test(fields.state) || !/^\d{5}(-\d{4})?$/.test(fields.zip_code) || (fields.phone_number && !/^\d{10}$/.test(fields.phone_number))) throw bad('Check the state abbreviation, ZIP code and phone number.')
  if (![true, false, null].includes(body.emergency_services)) throw bad('Choose an emergency services status.')
  fields.emergency_services = body.emergency_services
  const location = {}
  for (const [key, bound] of [['latitude', 90], ['longitude', 180]]) {
    const n = body.location?.[key] ?? null
    if (n !== null && (!Number.isFinite(n) || Math.abs(n) > bound)) throw bad('Invalid ' + key + '.')
    location[key] = n
  }
  if ((location.latitude === null) !== (location.longitude === null)) throw bad('Enter both coordinates or leave both blank.')
  const moved = ['address', 'city', 'state', 'zip_code'].some(key => fields[key] !== original[key])
  const changedPoint = location.latitude !== original.location?.latitude || location.longitude !== original.location?.longitude
  if (moved && !changedPoint) {
    const fallback = zipLocation(fields.zip_code)
    return { ...fields, location: fallback ?? { latitude: null, longitude: null }, geo: geoPoint(fallback), location_source: fallback ? 'zip' : null }
  }
  return { ...fields, location, geo: geoPoint(location),
    location_source: location.latitude === null ? null : changedPoint ? 'local' : original.location_source }
}

export function hospitals(db) {
  const router = Router()
  const collection = db.collection('hospitals')
  router.post('/nearby', async (req, res) => {
    const { zip, latitude, longitude, radius = 25, limit = 25, offset = 0 } = req.body ?? {}
    if (!Number.isFinite(radius) || radius < 1 || radius > 250) throw bad('Choose a radius between 1 and 250 miles.')
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0 || offset > 100000) throw bad('Invalid page range.')
    let origin
    if (zip !== undefined) {
      if (typeof zip !== 'string' || !/^\d{5}$/.test(zip) || latitude !== undefined || longitude !== undefined) throw bad('Enter a five-digit ZIP code.')
      origin = zipLocation(zip)
      if (!origin) throw bad('This ZIP has no Census map point. Try a nearby residential ZIP, use your location, or search by city.')
    } else {
      if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180) throw bad('Provide a valid search location.')
      origin = { latitude, longitude }
    }
    const [page] = await collection.aggregate([
      { $geoNear: { near: geoPoint(origin), key: 'geo', spherical: true, maxDistance: radius * metersPerMile,
        distanceField: 'distance_miles', distanceMultiplier: 1 / metersPerMile, query: { deleted: { $ne: true } } } },
      { $facet: { count: [{ $count: 'total' }], rows: [
        { $sort: { distance_miles: 1, provider_id: 1 } }, { $skip: offset }, { $limit: limit }, { $project: projection }
      ] } }
    ]).toArray()
    res.set('X-Total-Count', String(page.count[0]?.total ?? 0)).json(page.rows)
  })
  router.get(['/:kind/:value', '/city_state/:city/:state'], async (req, res) => {
    const { kind, value, city, state } = req.params
    const filter = { deleted: { $ne: true } }
    if (city !== undefined) {
      filter.city = match(city)
      filter.state = match(state)
    } else if (kind === 'emergency') {
      if (!['true', 'false'].includes(value)) throw bad('Use true or false for emergency services.')
      filter.emergency_services = value === 'true'
    } else if (Object.hasOwn(columns, kind)) {
      filter[columns[kind]] = match(value, kind === 'name' || kind === 'type')
    } else return res.status(404).json({ error: 'Unknown hospital search.' })
    const cursor = collection.find(filter, { projection }).sort({ hospital_name: 1, provider_id: 1 })
    if (req.query.limit !== undefined || req.query.offset !== undefined) {
      const limit = req.query.limit ?? '25', offset = req.query.offset ?? '0'
      if (typeof limit !== 'string' || typeof offset !== 'string' || !/^\d{1,3}$/.test(limit) || +limit < 1 || +limit > 100 || !/^\d{1,7}$/.test(offset)) throw bad('Invalid page range.')
      cursor.skip(+offset).limit(+limit)
      res.set('X-Total-Count', String(await collection.countDocuments(filter)))
    }
    res.json(await cursor.toArray())
  })
  router.use(authorized(db))
  router.all('/id/:id', async (req, res) => {
    if (!['PUT', 'DELETE'].includes(req.method)) return res.sendStatus(405)
    if (!req.account.admin) return res.status(403).json({ error: 'An administrator account is required.' })
    const rev = req.body?.revision
    if (!Number.isSafeInteger(rev) || rev < 1) throw bad('Include the revision you opened.')
    const filter = { provider_id: req.params.id.toUpperCase(), deleted: { $ne: true } }
    const original = await collection.findOne(filter)
    if (!original) return res.status(404).json({ error: 'Hospital no longer listed.' })
    const changes = req.method === 'DELETE' ? { deleted: true } : editFields(req.body, original)
    const updated = await collection.findOneAndUpdate({ ...filter, revision: rev }, { $set: { ...changes, edited: true }, $inc: { revision: 1 } }, { returnDocument: 'after', projection })
    if (updated) return req.method === 'DELETE' ? res.status(204).end() : res.json(updated)
    if (await collection.findOne(filter, { projection: { _id: 1 } })) return res.status(409).json({ error: 'This entry changed. Reopen it before saving.' })
    res.status(404).json({ error: 'Hospital no longer listed.' })
  })
  return router
}
