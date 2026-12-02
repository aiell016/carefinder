import { connect } from '../server/database.js'

const email = process.argv[2]?.trim().toLowerCase()
if (!email) throw new Error('Usage: npm run admin -- registered-email')
const { client, db } = await connect()
try {
  const result = await db.collection('users').updateOne({ email }, { $set: { admin: true } })
  if (!result.matchedCount) throw new Error('Register that account before granting administrator access.')
  console.log('Administrator access enabled.')
} finally { await client.close() }
