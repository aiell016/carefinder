import express from 'express'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { createApp } from './app.js'
import { connect } from './database.js'

const dev = process.argv.includes('--dev')
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
if (!dev && !existsSync(join(dist, 'index.html'))) throw new Error('Run npm run build before npm start.')
const { db, client } = await connect()
const app = createApp(db)
const server = createServer(app)
let vite
if (dev) {
  const { createServer: createVite } = await import('vite')
  vite = await createVite({ server: { middlewareMode: true, hmr: { server } } })
  app.use(vite.middlewares)
} else {
  app.use(express.static(dist))
}
const host = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1')
server.listen(Number(process.env.PORT || 3000), host, () => console.log('Care Finder listening on', host, server.address().port))
async function close() {
  server.close(async () => { await client.close() })
  await vite?.close()
}
process.once('SIGINT', close)
process.once('SIGTERM', close)
