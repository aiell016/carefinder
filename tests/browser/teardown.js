import { MongoClient } from 'mongodb'
export default async function cleanup() {
  const name = process.env.CAREFINDER_BROWSER_DB
  if (!/^carefinder_e2e_[0-9a-f]{32}$/.test(name)) throw new Error('Expected an isolated browser test database.')
  const client = await MongoClient.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017')
  try { await client.db(name).dropDatabase() } finally { await client.close() }
}
