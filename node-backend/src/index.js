const crypto = require('crypto')
const path = require('path')
const dotenv = require('dotenv')
const { Pool } = require('pg')
const { createApp } = require('./app')

dotenv.config()

const PORT = Number(process.env.PORT || 3000)
const HOST = '0.0.0.0'
const DATABASE_URL = process.env.DATABASE_URL
const IS_PRODUCTION = process.env.NODE_ENV === 'production'

const configuredJwtSecret = (process.env.AUTH_JWT_SECRET || '').trim()
if (IS_PRODUCTION && configuredJwtSecret.length < 32) {
  console.error('[NexaCliniQ] Fatal: AUTH_JWT_SECRET (min 32 chars) is required in production.')
  process.exit(1)
}
const jwtSecret = configuredJwtSecret || crypto.randomBytes(32).toString('hex')
if (!configuredJwtSecret) {
  console.warn('[NexaCliniQ] Non-production mode: AUTH_JWT_SECRET not set — using ephemeral secret for local dev only.')
}

let db = {
  query: async () => ({ rows: [] }),
  connect: async () => ({ query: async () => ({ rows: [] }), release: () => {} }),
}

async function ensureSchema(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS nexus_contacts (
      id SERIAL PRIMARY KEY,
      name VARCHAR(140) NOT NULL,
      email VARCHAR(180) NOT NULL,
      company VARCHAR(180) NOT NULL,
      message TEXT NOT NULL,
      unsubscribe_token VARCHAR(96),
      unsubscribed_at TIMESTAMP WITH TIME ZONE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    )
  `)
  await pool.query('ALTER TABLE nexus_contacts ADD COLUMN IF NOT EXISTS unsubscribe_token VARCHAR(96)')
  await pool.query('ALTER TABLE nexus_contacts ADD COLUMN IF NOT EXISTS unsubscribed_at TIMESTAMP WITH TIME ZONE')
  await pool.query(
    'CREATE UNIQUE INDEX IF NOT EXISTS nexus_contacts_unsubscribe_token_idx ON nexus_contacts(unsubscribe_token) WHERE unsubscribe_token IS NOT NULL'
  )
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_users (
      id SERIAL PRIMARY KEY,
      name VARCHAR(140) NOT NULL,
      email VARCHAR(180) UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    )
  `)
}

async function startServer() {
  let dbAvailable = false

  if (DATABASE_URL) {
    try {
      const pool = new Pool({ connectionString: DATABASE_URL, connectionTimeoutMillis: 3000 })
      await ensureSchema(pool)
      db = pool
      dbAvailable = true
    } catch (error) {
      if (IS_PRODUCTION) {
        console.error('[NexaCliniQ] Fatal: database connection failed in production.')
        process.exit(1)
      }
      console.warn('[NexaCliniQ] Non-production mode: database unavailable — using local in-memory fallback:', error.message)
    }
  } else {
    if (IS_PRODUCTION) {
      console.error('[NexaCliniQ] Fatal: DATABASE_URL is required in production.')
      process.exit(1)
    }
    console.warn('[NexaCliniQ] Non-production mode: DATABASE_URL not set — running in local in-memory mode')
  }

  const staticDir = path.resolve(__dirname, '../../frontend/dist')
  const app = createApp({
    query: db.query.bind(db),
    dbAvailable,
    requireJwtSecret: IS_PRODUCTION,
    isProduction: IS_PRODUCTION,
    jwtSecretOverride: jwtSecret,
    staticDir,
  })

  app.listen(PORT, HOST, () => {
    const mode = dbAvailable ? 'database' : 'local-in-memory'
    console.log(`NexaCliniQ server listening on http://${HOST}:${PORT} (${mode})`)
  })
}

startServer().catch((error) => {
  console.error('Failed to start server:', error)
  process.exit(1)
})
