import { Router } from 'express'
import { authorized } from './auth.js'

const textFields = ['hospital_name', 'address', 'city', 'state', 'zip_code', 'county_name', 'phone_number', 'hospital_type', 'hospital_ownership']
const columns = { city: 'city', county: 'county_name', state: 'state', type: 'hospital_type', id: 'provider_id', name: 'hospital_name' }
const bad = error => Object.assign(new Error(error), { status: 400 })

function match(value, partial = false) {
  if (!value.trim() || value.length > 160) throw bad('Enter a search term of 1–160 characters.')
  const escaped = value.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(partial ? escaped : '^' + escaped + '$', 'i')
}

function editFields(body) {
  const fields = {}
  for (const key of textFields) {
    if (typeof body?.[key] !== 'string' || !body[key].trim() || body[key].length > 250) throw bad('Check the field ' + key + '.')
    fields[key] = body[key].trim()
  }
  fields.state = fields.state.toUpperCase()
  fields.phone_number = fields.phone_number.replace(/[() .-]/g, '')
  if (!/^[A-Z]{2}$/.test(fields.state) || !/^\d{5}(-\d{4})?$/.test(fields.zip_code) || !/^\d{10}$/.test(fields.phone_number)) throw bad('Check the state abbreviation, ZIP code and phone number.')
  if (typeof body.emergency_services !== 'boolean') throw bad('Choose an emergency services status.')
  fields.emergency_services = body.emergency_services
  const location = {}
  for (const [key, bound] of [['latitude', 90], ['longitude', 180]]) {
    const n = body.location?.[key] ?? null
    if (n !== null && (!Number.isFinite(n) || Math.abs(n) > bound)) throw bad('Invalid ' + key + '.')
    location[key] = n
  }
  if ((location.latitude === null) !== (location.longitude === null)) throw bad('Enter both coordinates or leave both blank.')
  return { ...fields, location }
}

export function hospitals(db) {
  const router = Router()
  const collection = db.collection('hospitals')
  router.use(authorized(db))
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
    const cursor = collection.find(filter, { projection: { deleted: 0, source_hash: 0 } }).sort({ hospital_name: 1, provider_id: 1 })
    if (req.query.limit !== undefined || req.query.offset !== undefined) {
      const limit = req.query.limit ?? '25', offset = req.query.offset ?? '0'
      if (typeof limit !== 'string' || typeof offset !== 'string' || !/^\d{1,3}$/.test(limit) || +limit < 1 || +limit > 100 || !/^\d{1,7}$/.test(offset)) throw bad('Invalid page range.')
      cursor.skip(+offset).limit(+limit)
      res.set('X-Total-Count', String(await collection.countDocuments(filter)))
    }
    res.json(await cursor.toArray())
  })
  router.all('/id/:id', async (req, res) => {
    if (!['PUT', 'DELETE'].includes(req.method)) return res.sendStatus(405)
    if (!req.account.admin) return res.status(403).json({ error: 'An administrator account is required.' })
    const rev = req.body?.revision
    if (!Number.isSafeInteger(rev) || rev < 1) throw bad('Include the revision you opened.')
    const filter = { provider_id: req.params.id.toUpperCase(), deleted: { $ne: true } }
    const changes = req.method === 'DELETE' ? { deleted: true } : editFields(req.body)
    const updated = await collection.findOneAndUpdate({ ...filter, revision: rev }, { $set: { ...changes, edited: true }, $inc: { revision: 1 } }, { returnDocument: 'after', projection: { deleted: 0, source_hash: 0 } })
    if (updated) return req.method === 'DELETE' ? res.status(204).end() : res.json(updated)
    if (await collection.findOne(filter, { projection: { _id: 1 } })) return res.status(409).json({ error: 'This entry changed. Reopen it before saving.' })
    res.status(404).json({ error: 'Hospital no longer listed.' })
  })
  return router
}
