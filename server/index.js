import { createApp } from './app.js'
import { connectDatabase } from './database.js'
import { seedFromEnvironment } from './seed.js'

try {
  const store = await connectDatabase()
  if (process.env.SEED_ON_START === 'true') await seedFromEnvironment(store)
  const port = Number(process.env.PORT || 3000)
  const server = createApp(store, { trustProxy: process.env.TRUST_PROXY === 'true' }).listen(port, '0.0.0.0', () => {
    console.log(`Festival server listening on port ${port}`)
  })
  function shutdown() {
    server.close(async () => {
      await store.client.close()
      process.exit(0)
    })
  }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
} catch (error) {
  console.error(error.status ? error.message : `Festival startup failed (${error.name}). Check MONGODB_URI and the database connection.`)
  process.exitCode = 1
}
