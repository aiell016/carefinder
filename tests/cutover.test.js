import { test } from 'node:test'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { createApp } from '../server/app.js'

test('legacy cutover keeps both search routes open while rejecting registrations and provider mutations', async t => {
  const data = {
    find: () => ({ sort: () => ({ toArray: async () => [] }) }),
    aggregate: () => ({ toArray: async () => [{ count: [], rows: [] }] })
  }
  const db = { collection: () => data, command: async () => ({ ok: 1 }) }
  const server = createApp(db).listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  for (const prefix of ['/api', '']) {
    for (const [method, path, status] of [
      ['POST','/users/register',503], ['POST','/users/Register/',503],
      ['PUT','/hospitals/id/010001',503], ['DELETE','/hospitals/id/010001/',503],
      ['POST','/hospitals/nearby',200], ['GET','/hospitals/city/Kenosha',200],
      ['POST','/users/logout',204], ['POST','/users/login',400]
    ]) {
      const res = await fetch(base + prefix + path, {
        method, headers: {'Content-Type':'application/json'},
        body: method === 'GET' ? undefined : JSON.stringify({zip:'53140'})
      })
      assert.equal(res.status, status, method + ' ' + prefix + path)
      if (status === 503) assert.match((await res.json()).error, /paused/)
    }
  }
  assert.equal((await fetch(base + '/api/health')).status, 200)
})
