import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'

const deriveKey = promisify(scrypt)
const day = 24 * 60 * 60 * 1000
const digest = value => createHash('sha256').update(value).digest('hex')
const cookieName = 'cf_session'
const userInfo = user => ({ email: user.email, firstName: user.firstName, lastName: user.lastName, admin: user.admin === true, auth: true })
const cookieOptions = () => ({ httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/' })

function sessionToken(req) {
  const value = req.get('x-access-token') || req.headers.cookie?.split(';').map(s => s.trim()).find(s => s.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : null
}

export function authorized(db) {
  return async (req, res, next) => {
    const token = sessionToken(req)
    const session = token && await db.collection('sessions').findOne({ _id: digest(token), expires: { $gt: new Date() } })
    const user = session && await db.collection('users').findOne({ _id: session.user }, { projection: { hash: 0, salt: 0 } })
    if (!user) return res.status(401).json({ error: 'Sign in to access the directory.' })
    req.account = userInfo(user)
    next()
  }
}

export function users(db) {
  const router = Router()
  const accounts = db.collection('users')
  const attempts = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: 'Too many attempts. Please try again later.' } })
  async function signIn(req, res, user) {
    const token = randomBytes(32).toString('hex')
    await db.collection('sessions').insertOne({ _id: digest(token), user: user._id, expires: new Date(Date.now() + day) })
    res.cookie(cookieName, token, { ...cookieOptions(), maxAge: day })
    return res.json({ ...userInfo(user), token })
  }
  router.post('/register', attempts, async (req, res) => {
    const { firstName, lastName, password } = req.body ?? {}
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : ''
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        typeof password !== 'string' || password.length < 12 || password.length > 128 ||
        [firstName, lastName].some(v => typeof v !== 'string' || !v.trim() || v.trim().length > 100)) {
      return res.status(400).json({ error: 'Enter your name, a valid email, and a password of 12–128 characters.' })
    }
    const salt = randomBytes(16).toString('hex')
    const hash = (await deriveKey(password, salt, 64)).toString('hex')
    const user = { firstName: firstName.trim(), lastName: lastName.trim(), email, salt, hash, admin: false }
    try { user._id = (await accounts.insertOne(user)).insertedId } catch (error) {
      if (error.code === 11000) return res.status(409).json({ error: 'An account already uses that email.' })
      throw error
    }
    return signIn(req, res.status(201), user)
  })
  router.post('/login', attempts, async (req, res) => {
    const { email, password } = req.body ?? {}
    if (typeof email !== 'string' || email.length > 254 || typeof password !== 'string' || password.length > 128) {
      return res.status(400).json({ error: 'Enter an email and password.' })
    }
    const user = await accounts.findOne({ email: email.trim().toLowerCase() })
    const key = await deriveKey(password, user?.salt || 'no-account', 64)
    if (!user || !timingSafeEqual(key, Buffer.from(user.hash, 'hex'))) return res.status(401).json({ error: 'Incorrect email or password.' })
    return signIn(req, res, user)
  })
  router.get('/me', authorized(db), (req, res) => res.json(req.account))
  router.post('/logout', async (req, res) => {
    const token = sessionToken(req)
    if (token) await db.collection('sessions').deleteOne({ _id: digest(token) })
    res.clearCookie(cookieName, cookieOptions()).status(204).end()
  })
  return router
}
