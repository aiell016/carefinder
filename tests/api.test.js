import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { MongoClient } from 'mongodb'
import { createApp } from '../server/app.js'
import { initialize, source } from '../server/database.js'

const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017'
const name = 'carefinder_test_' + randomUUID().replaceAll('-', '')
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 6000 })
const db = client.db(name)
const credentials = { email: 'test@example.test', password: randomUUID(), firstName: 'Test', lastName: 'Reader' }
let server, url, token, cookie
async function listen(database) {
  server = createApp(database).listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  url = 'http://127.0.0.1:' + server.address().port
}
async function call(path, method = 'GET', body, key = token) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (key) headers['x-access-token'] = key
  return fetch(url + path, { method, headers, body: JSON.stringify(body) })
}
before(async () => {
  await client.connect()
  await initialize(db)
  await listen(db)
})
after(async () => {
  if (server?.listening) await new Promise(resolve => server.close(resolve))
  try { if (url) await db.dropDatabase() } finally { await client.close() }
})

test('real CMS snapshot imports once and retains IDs and reporting gaps', async () => {
  await initialize(db)
  assert.equal(await db.collection('hospitals').countDocuments(), source.records)
  assert(await db.collection('hospitals').findOne({ provider_id: '010001' }))
  assert(await db.collection('hospitals').findOne({ provider_id: '01014F' }))
  assert(await db.collection('hospitals').countDocuments({ overall_rating: null }) > 0)
  assert(await db.collection('hospitals').countDocuments({ birthing_friendly: true }) > 0)
  assert.deepEqual(await (await call('/api/source')).json(), source)
})
test('guest searches are public and only admins may change hospital records', async () => {
  const facility = '/api/hospitals/id/010001'
  const [record] = await (await fetch(url + facility)).json()
  assert.equal(record.provider_id, '010001')
  for (const method of ['PUT', 'DELETE']) {
    assert.equal((await call(facility, method, record, null)).status, 401)
  }
  assert.equal((await fetch(url + '/api/users/me')).status, 401)
  const signup = await call('/api/users/register', 'POST', { ...credentials, admin: true })
  assert.equal(signup.status, 201)
  assert.equal((await signup.json()).admin, false)
  assert.equal((await call('/api/users/register', 'POST', credentials)).status, 409)
  assert.equal((await call('/users/login', 'POST', { ...credentials, password: 'incorrect' })).status, 401)
  const login = await call('/users/login', 'POST', credentials)
  assert.equal(login.status, 200)
  const session = await login.json()
  token = session.token
  cookie = login.headers.get('set-cookie').split(';')[0]
  assert.equal(session.auth, true)
  assert.equal((await fetch(url + '/api/users/me', { headers: { cookie } })).status, 200)
  for (const method of ['PUT', 'DELETE']) {
    assert.equal((await call(facility, method, record)).status, 403)
  }
  assert.deepEqual(await (await fetch(url + facility)).json(), [record])
})
test('all eight original array endpoints, exact ID and paging', async () => {
  const paths = ['city/Kenosha', 'county/Kenosha', 'state/WI', 'city_state/Kenosha/WI',
    'type/acute', 'id/010001', 'name/Froedtert', 'emergency/true']
  for (const path of paths) {
    const response = await fetch(url + '/hospitals/' + path + '?limit=1')
    assert.equal(response.status, 200, path)
    assert.equal((await response.json()).length, 1)
    assert(Number(response.headers.get('X-Total-Count')) > 0)
  }
  const illinois = await (await call('/api/hospitals/state/il')).json()
  assert(illinois.length > 25 && illinois.every(h => h.state === 'IL'))
  const lookup = async path => (await call('/api/hospitals/' + path)).json()
  assert.equal((await lookup('id/01014f'))[0].provider_id, '01014F')
  assert.equal((await lookup('city_state/Kenosha/IL')).length, 0)
  assert.equal((await lookup('name/' + encodeURIComponent('.*'))).length, 0)
  assert((await lookup('emergency/false?limit=1')).every(h => h.emergency_services === false))
  assert.notEqual((await lookup('state/WI?limit=1'))[0].provider_id, (await lookup('state/WI?limit=1&offset=1'))[0].provider_id)
  assert.equal((await call('/api/hospitals/emergency/unknown')).status, 400)
})
test('national snapshot expands listings and maps the advertised coverage', async () => {
  const hospitals = db.collection('hospitals')
  assert.equal(await hospitals.countDocuments({ cms_listed: false }), source.additional_records)
  assert.equal(await hospitals.countDocuments({ geo: { $type: 'object' } }), source.mapped)
  assert.equal((await hospitals.distinct('state')).length, 56)
  const facility = await hospitals.findOne({ cms_listed: false, reported_beds: { $gt: 0 } })
  assert.equal(facility.emergency_services, null)
})

test('public nearby search sorts, respects distance, pages and validates the origin', async () => {
  const nearby = body => call('/api/hospitals/nearby', 'POST', body, null)
  const query = { zip: '02115', radius: 25, limit: 2 }
  const response = await nearby(query)
  assert.equal(response.status, 200)
  assert(Number(response.headers.get('X-Total-Count')) > 2)
  const rows = await response.json()
  assert.equal(rows.length, 2)
  assert(rows.every(h => h.state === 'MA' && h.distance_miles >= 0 && h.distance_miles <= 25))
  assert(rows[1].distance_miles >= rows[0].distance_miles)
  const next = await (await nearby({ ...query, offset: 2 })).json()
  assert(!rows.some(h => h.provider_id === next[0].provider_id))
  const point = { latitude: 42.52, longitude: -87.83 }
  const crossBorder = await (await nearby({ ...point, radius: 30, limit: 100 })).json()
  assert(crossBorder.some(h => h.state === 'WI') && crossBorder.some(h => h.state === 'IL'))
  assert.deepEqual(await (await nearby({ latitude: 0, longitude: 0, radius: 1 })).json(), [])
  for (const invalid of [{}, { zip: '00000' }, { zip: '90210', ...point }, { longitude: 181, latitude: 10 }, { ...point, radius: 0 }]) {
    assert.equal((await nearby(invalid)).status, 400)
  }
})

test('upgrade from the original CMS hash reindexes existing listings without undoing local edits', async () => {
  const collection = db.collection('hospitals')
  const prior = await collection.findOne({ provider_id: '010005' })
  await collection.updateOne({ _id: prior._id }, {
    $set: { phone_number: '5555550123', edited: true, source_hash: source.source_sha256,
      location: { longitude: -86.16, latitude: 34.22 } },
    $unset: { geo: '', location_source: '', reported_beds: '' }
  })
  await db.collection('metadata').replaceOne({ _id: 'cms' }, {
    _id: 'cms', modified: source.modified, source_sha256: source.source_sha256
  })
  await initialize(db)
  const migrated = await collection.findOne({ _id: prior._id })
  assert.equal(migrated.phone_number, '5555550123')
  assert.equal(migrated.reported_beds, prior.reported_beds)
  assert.equal(migrated.location_source, 'local')
  assert.deepEqual(migrated.geo.coordinates, [-86.16, 34.22])
  assert.equal(migrated.revision, prior.revision + 1)
  await initialize(db)
  assert.equal((await collection.findOne({ _id: prior._id })).revision, migrated.revision)
})

test('admin edits persist after reconnect, reject stale writes, and removal survives seeding', async () => {
  await db.collection('users').updateOne({ email: credentials.email }, { $set: { admin: true } })
  const path = '/api/hospitals/id/010001'
  const [original] = await (await call(path)).json()
  const update = { ...original, phone_number: '(555) 555-0199' }
  const saved = await call(path, 'PUT', update)
  assert.equal(saved.status, 200)
  const changed = await saved.json()
  assert.equal(changed.phone_number, '5555550199')
  assert.equal((await call(path, 'PUT', original)).status, 409)
  assert.equal((await call(path, 'PUT', { ...changed, phone_number: {} })).status, 400)
  await new Promise(resolve => server.close(resolve))
  const second = new MongoClient(uri)
  try {
    await second.connect()
    await initialize(second.db(name))
    await listen(second.db(name))
    assert.equal((await (await call(path)).json())[0].phone_number, '5555550199')
    assert.equal((await call(path, 'DELETE', { revision: changed.revision })).status, 204)
    await db.collection('metadata').deleteOne({ _id: 'cms' })
    await initialize(db)
    assert.deepEqual(await (await call(path)).json(), [])
    assert.equal((await fetch(url + '/api/users/logout', { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: '{}' })).status, 204)
    assert.equal((await call('/api/users/me')).status, 401)
  } finally { await second.close() }
})
