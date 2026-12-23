const crypto = require('crypto')
const path = require('path')
const dotenv = require('dotenv')
const { Pool } = require('pg')
const { createApp } = require('./app')

dotenv.config()

const PORT = Number(process.env.PORT || 3000)
const HOST = '0.0.0.0'
const DATABASE_URL = process.env.DATABASE_URL

const jwtSecret = process.env.AUTH_JWT_SECRET || crypto.randomBytes(32).toString('hex')
if (!process.env.AUTH_JWT_SECRET) {
  console.warn('[AI Studio] AUTH_JWT_SECRET not set — using ephemeral in-memory secret for this session')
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
      console.warn('[AI Studio] Database not connected — falling back to in-memory mode:', error.message)
    }
  } else {
    console.warn('[AI Studio] DATABASE_URL not set — running in in-memory mode')
  }

  const staticDir = path.resolve(__dirname, '../../frontend/dist')
  const app = createApp({
    query: db.query.bind(db),
    dbAvailable,
    jwtSecretOverride: jwtSecret,
    staticDir,
  })

  app.listen(PORT, HOST, () => {
    const mode = dbAvailable ? 'DB available' : 'in-memory mode'
    console.log(`NexaCliniQ server listening on http://${HOST}:${PORT} (${mode})`)
  })
}

startServer().catch((error) => {
  console.error('Failed to start server:', error)
  process.exit(1)
})
