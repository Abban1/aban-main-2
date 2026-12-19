import { MongoClient } from 'mongodb'
import { RequestError } from './policy.js'

export async function connectDatabase(uri = process.env.MONGODB_URI, name = process.env.MONGODB_DB) {
  if (!uri) throw new Error('Set MONGODB_URI before starting the festival.')
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 })
  try {
    await client.connect()
    const db = client.db(name || 'technology_festival')
    const program = db.collection('program')
    const users = db.collection('users')
    const sessions = db.collection('sessions')
    await Promise.all([
      program.updateOne({ _id: 'P01' }, { $setOnInsert: { revision: 0, festival: null, events: [] } }, { upsert: true }),
      users.createIndex({ email: 1 }, { unique: true }),
      sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ])

    // One revision covers event policy and registration changes across the festival.
    // A conflicting write is revalidated against the winning revision.
    async function changeProgram(change) {
      for (let attempt = 0; attempt < 20; attempt++) {
        const current = await program.findOne({ _id: 'P01' })
        const { festival, events, registration = current.registration, result, unchanged } = change(current)
        if (unchanged) return result
        const fields = { festival, events }
        if (registration !== undefined) fields.registration = registration
        const write = await program.updateOne({ _id: current._id, revision: current.revision },
          { $set: fields, $inc: { revision: 1 } })
        if (write.modifiedCount) return result
      }
      throw new RequestError(503, 'The festival program is busy. Please try again.')
    }

    return { client, db, users, sessions, changeProgram, readProgram: () => program.findOne({ _id: 'P01' }) }
  } catch (error) {
    await client.close()
    throw error
  }
}
