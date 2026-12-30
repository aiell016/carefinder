import express from 'express'
import { users } from './auth.js'
import { hospitals } from './hospitals.js'
import { source } from './database.js'

export function createApp(db) {
  const app = express()
  app.disable('x-powered-by')
  // Set only when the deployment has a known, fixed proxy topology.
  if (process.env.TRUST_PROXY_HOPS) app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS))
  const api = express.Router()
  api.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !req.is('application/json')) return res.status(415).json({ error: 'Send JSON with Content-Type application/json.' })
    next()
  }, express.json({ limit: '16kb' }))
  // Cutover build based on the last live release. Both URL prefixes share this router.
  // Keep nearby search (POST), existing logins and sign-out available.
  const paused = (_req, res) => res.status(503).json({
    error: 'Registrations and hospital changes are paused here. Use https://carefinder.aiello.io/ for the current directory.'
  })
  api.post('/users/register', paused)
  api.put('/hospitals/id/:id', paused)
  api.delete('/hospitals/id/:id', paused)
  api.get('/health', async (_req, res) => { await db.command({ ping: 1 }); res.json({ status: 'ok' }) })
  api.get('/source', (_req, res) => res.json(source))
  api.use('/users', users(db))
  api.use('/hospitals', hospitals(db))
  app.use('/api', api, (_req, res) => res.status(404).json({ error: 'Unknown API route.' }))
  // Earlier clients used bare /users and /hospitals paths with x-access-token.
  app.use((req, res, next) => /^\/(?:users|hospitals)(?:\/|$)/.test(req.path) ? api(req, res, next) : next())
  app.use((error, _req, res, _next) => {
    const status = error.status >= 400 && error.status < 500 ? error.status : 500
    if (status === 500) console.error('Care Finder request failed:', error.name)
    res.status(status).json({ error: status === 500 ? 'Directory request failed.' : error.message })
  })
  return app
}
