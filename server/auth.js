import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { Router } from 'express'
import { ObjectId } from 'mongodb'
import { verificationMailer } from './verification.js'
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
    if (!user || user.disabled === true || (user.verificationRequired === true && !user.emailVerifiedAt) || (session.accountVersion ?? 0) !== (user.accountVersion ?? 0)) return res.status(401).json({ error: 'Sign in to continue.' })
    req.account = userInfo(user)
    next()
  }
}

export function users(db, { sendVerification = verificationMailer(), requireVerification = process.env.NODE_ENV === 'production' || Boolean(sendVerification) } = {}) {
  const router = Router()
  const accounts = db.collection('users')
  const attempts = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: 'Too many attempts. Please try again later.' } })
  async function deliverVerification(user, res, status = 202) {
    if (!sendVerification) return res.status(503).json({ error: 'Email verification is temporarily unavailable. Please try again later.' })
    const token = randomBytes(32).toString('hex'), now = new Date()
    // Atomically throttle resend requests and invalidate the previous link.
    const update = await accounts.updateOne({ _id: user._id, disabled: { $ne: true }, emailVerifiedAt: null,
      $or: [{ verificationSentAt: { $exists: false } }, { verificationSentAt: { $lte: new Date(now.getTime() - 60_000) } }] },
      { $set: { verificationHash: digest(token), verificationExpiresAt: new Date(now.getTime() + day), verificationSentAt: now } })
    if (!update.matchedCount) return res.status(429).json({ error: 'Please wait one minute before requesting another link.' })
    try { await sendVerification(user.email, token) }
    catch { return res.status(503).json({ error: 'Verification email could not be sent. Use Resend verification after one minute.' }) }
    return res.status(status).json({ verificationRequired: true, message: 'Check your inbox for a verification link before signing in.' })
  }
  async function signIn(req, res, user) {
    const version = user.accountVersion ?? 0
    const current = await accounts.updateOne({ _id: user._id, disabled: { $ne: true }, $expr: { $eq: [{ $ifNull: ['$accountVersion', 0] }, version] } }, { $set: { lastLoginAt: new Date() } })
    if (!current.matchedCount) return res.status(401).json({ error: 'Incorrect email or password.' })
    const token = randomBytes(32).toString('hex')
    await db.collection('sessions').insertOne({ _id: digest(token), user: user._id, accountVersion: version, expires: new Date(Date.now() + day) })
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
    if (requireVerification && !sendVerification) return res.status(503).json({ error: 'Registration is temporarily unavailable while email verification is being configured.' })
    const salt = randomBytes(16).toString('hex')
    const hash = (await deriveKey(password, salt, 64)).toString('hex')
    const user = { firstName: firstName.trim(), lastName: lastName.trim(), email, salt, hash, admin: false, createdAt: new Date(), verificationRequired: requireVerification }
    try { user._id = (await accounts.insertOne(user)).insertedId } catch (error) {
      if (error.code === 11000) return res.status(409).json({ error: 'An account already uses that email.' })
      throw error
    }
    if (requireVerification) return deliverVerification(user, res, 201)
    return signIn(req, res.status(201), user)
  })
  router.post('/login', attempts, async (req, res) => {
    const { email, password } = req.body ?? {}
    if (typeof email !== 'string' || email.length > 254 || typeof password !== 'string' || password.length > 128) {
      return res.status(400).json({ error: 'Enter an email and password.' })
    }
    const user = await accounts.findOne({ email: email.trim().toLowerCase() })
    const key = await deriveKey(password, user?.salt || 'no-account', 64)
    if (!user || !timingSafeEqual(key, Buffer.from(user.hash, 'hex')) || user.disabled === true) return res.status(401).json({ error: 'Incorrect email or password.' })
    if (user.verificationRequired === true && !user.emailVerifiedAt) return res.status(403).json({ error: 'Verify your email before signing in. You can request another verification link below.' })
    return signIn(req, res, user)
  })
  router.post('/resend-verification', attempts, async (req, res) => {
    const { email, password } = req.body ?? {}
    if (typeof email !== 'string' || email.length > 254 || typeof password !== 'string' || password.length > 128) return res.status(400).json({ error: 'Enter your email and password.' })
    const user = await accounts.findOne({ email: email.trim().toLowerCase() })
    const key = await deriveKey(password, user?.salt || 'no-account', 64)
    if (!user || !timingSafeEqual(key, Buffer.from(user.hash, 'hex')) || user.disabled === true) return res.status(401).json({ error: 'Incorrect email or password.' })
    if (user.emailVerifiedAt) return res.json({ message: 'Your email is already verified. Sign in to continue.' })
    // Legacy accounts can also confirm their addresses voluntarily.
    return deliverVerification(user, res)
  })
  router.post('/verify-email', attempts, async (req, res) => {
    const token = req.body?.token
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return res.status(400).json({ error: 'Invalid or expired verification link.' })
    const result = await accounts.updateOne({ verificationHash: digest(token), verificationExpiresAt: { $gt: new Date() }, disabled: { $ne: true }, emailVerifiedAt: null },
      { $set: { emailVerifiedAt: new Date() }, $unset: { verificationHash: '', verificationExpiresAt: '', verificationSentAt: '' } })
    if (!result.matchedCount) return res.status(400).json({ error: 'Invalid or expired verification link. Request a new link from Sign in.' })
    return res.json({ message: 'Email verified. You can now sign in.' })
  })
  // Every management endpoint requires a current administrator session.
  const requireAdmin = (req, res, next) => req.account.admin ? next() : res.status(403).json({ error: 'Administrator access required.' })
  router.use('/admin', authorized(db), requireAdmin)
  const projection = { email: 1, firstName: 1, lastName: 1, admin: 1, disabled: 1, createdAt: 1, lastLoginAt: 1, emailVerifiedAt: 1 }
  const summary = user => ({ id: user._id.toString(), email: user.email, firstName: user.firstName, lastName: user.lastName,
    admin: user.admin === true, disabled: user.disabled === true, createdAt: user.createdAt ?? null, lastLoginAt: user.lastLoginAt ?? null, emailVerifiedAt: user.emailVerifiedAt ?? null })
  router.get('/admin/accounts', async (req, res) => {
    const q = req.query.q ?? '', status = req.query.status ?? 'all'
    const offset = Number(req.query.offset ?? 0)
    if (typeof q !== 'string' || q.length > 100 || !['all', 'active', 'suspended'].includes(status) || !Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) {
      return res.status(400).json({ error: 'Invalid account filters.' })
    }
    const filter = {}
    if (q.trim()) {
      const pattern = q.trim().split('').map(ch => '\\^$.*+?()[]{}|'.includes(ch) ? '\\' + ch : ch).join('')
      filter.$or = ['email', 'firstName', 'lastName'].map(key => ({ [key]: { $regex: pattern, $options: 'i' } }))
    }
    if (status !== 'all') filter.disabled = status === 'suspended' ? true : { $ne: true }
    const [rows, total] = await Promise.all([
      accounts.find(filter, { projection }).sort({ email: 1, _id: 1 }).skip(offset).limit(50).toArray(),
      accounts.countDocuments(filter)
    ])
    return res.json({ users: rows.map(summary), total })
  })
  router.patch('/admin/accounts/:id', async (req, res) => {
    if (!/^[a-f0-9]{24}$/i.test(req.params.id) || typeof req.body?.disabled !== 'boolean') return res.status(400).json({ error: 'Invalid account or status.' })
    const id = new ObjectId(req.params.id)
    const user = await accounts.findOneAndUpdate({ _id: id, admin: { $ne: true } },
      { $set: { disabled: req.body.disabled }, $inc: { accountVersion: 1 } },
      { returnDocument: 'after', projection })
    if (!user) return res.status(404).json({ error: 'Ordinary account not found; administrator accounts are protected.' })
    await db.collection('sessions').deleteMany({ user: id })
    return res.json(summary(user))
  })
  router.delete('/admin/accounts/:id', async (req, res) => {
    if (!/^[a-f0-9]{24}$/i.test(req.params.id) || typeof req.body?.confirmEmail !== 'string') return res.status(400).json({ error: 'Confirm the account email to delete.' })
    const id = new ObjectId(req.params.id)
    const result = await accounts.deleteOne({ _id: id, admin: { $ne: true }, email: req.body.confirmEmail })
    if (!result.deletedCount) return res.status(404).json({ error: 'Account or confirmation does not match; administrator accounts are protected.' })
    await db.collection('sessions').deleteMany({ user: id })
    return res.status(204).end()
  })
  router.get('/me', authorized(db), (req, res) => res.json(req.account))
  router.post('/logout', async (req, res) => {
    const token = sessionToken(req)
    if (token) await db.collection('sessions').deleteOne({ _id: digest(token) })
    res.clearCookie(cookieName, cookieOptions()).status(204).end()
  })
  return router
}
