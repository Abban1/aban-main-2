import { createApp } from '../server/app.js'
import { connectDatabase } from '../server/database.js'

let appPromise

export default async function handler(req, res) {
  appPromise ??= connectDatabase(process.env.FESTIVAL_MONGODB_URI || process.env.MONGODB_URI)
    .then(store => createApp(store, { trustProxy: true, serveFrontend: false }))
    .catch(error => {
      appPromise = undefined
      throw error
    })

  let app
  try {
    app = await appPromise
  } catch (error) {
    console.error('Festival database initialization failed:', error.name)
    res.statusCode = 503
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.end(JSON.stringify({ error: 'Festival database is unavailable.' }))
    return
  }

  app(req, res)
}
