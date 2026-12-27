const test = require('node:test')
const assert = require('node:assert/strict')
const { createApp } = require('../src/app')
const { createSupabaseAuthVerifier } = require('../src/supabaseAuth')

function startServer(options = {}) {
  const app = createApp(options)
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      const address = server.address()
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${address.port}`,
      })
    })
  })
}

test('production fails fast without AUTH_JWT_SECRET (no ephemeral secret)', () => {
  const prevSecret = process.env.AUTH_JWT_SECRET
  delete process.env.AUTH_JWT_SECRET
  try {
    assert.throws(
      () => createApp({ isProduction: true, dbAvailable: true, query: async () => ({ rows: [] }) }),
      /AUTH_JWT_SECRET is required/
    )
  } finally {
    if (prevSecret !== undefined) process.env.AUTH_JWT_SECRET = prevSecret
  }
})

test('production retires legacy auth endpoints (410) and fails closed on contact/predict', async () => {
  const { server, baseUrl } = await startServer({
    isProduction: true,
    dbAvailable: false,
    jwtSecretOverride: 'test-production-secret-at-least-32-chars',
    supabaseAuthVerifier: createSupabaseAuthVerifier({ env: {} }),
  })

  try {
    const healthRes = await fetch(`${baseUrl}/health`)
    assert.equal(healthRes.status, 503)

    for (const [method, endpoint, body] of [
      ['POST', '/api/auth/login', { email: 'alice@example.com', password: 'password123' }],
      ['POST', '/api/auth/email-login', { email: 'alice@example.com', password: 'password123' }],
      ['POST', '/api/auth/register', { name: 'Alice', email: 'alice@example.com', password: 'password123' }],
      ['POST', '/api/auth/google/verify', { idToken: 'fake-token' }],
      ['GET', '/api/auth/google/state', null],
      ['POST', '/api/auth/refresh', { refresh_token: 'old' }],
      ['POST', '/api/auth/forgot-password', { email: 'alice@example.com' }],
    ]) {
      const res = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      })
      assert.equal(res.status, 410, `${method} ${endpoint} should return 410 in production`)
      assert.equal((await res.json()).code, 'LEGACY_AUTH_REMOVED')
    }

    // Without Supabase auth configured, protected routes fail closed with 503.
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: 'Bearer fake-token' },
    })
    assert.equal(meRes.status, 503)
    assert.equal((await meRes.json()).code, 'AUTH_UNAVAILABLE')

    const contactRes = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Alice', email: 'alice@example.com', company: 'Lab', message: 'Hi' }),
    })
    assert.equal(contactRes.status, 503)

    const predictRes = await fetch(`${baseUrl}/api/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toxicity: 0.2 }),
    })
    assert.equal(predictRes.status, 503)
    assert.equal((await predictRes.json()).code, 'SERVICE_UNAVAILABLE')
  } finally {
    server.close()
  }
})

test('production enforces Supabase-verified claims and rejects non-admin roles on admin routes', async () => {
  const { server, baseUrl } = await startServer({
    isProduction: true,
    dbAvailable: true,
    query: async () => ({ rows: [] }),
    jwtSecretOverride: 'test-production-secret-at-least-32-chars',
    supabaseAuthVerifier: {
      configured: true,
      async verifyBearerToken(header) {
        if (header === 'Bearer researcher-token') {
          return { ok: true, user: { id: 'u-1', sub: 'u-1', email: 'alice@example.com', role: 'researcher' } }
        }
        if (header === 'Bearer admin-token') {
          return { ok: true, user: { id: 'u-2', sub: 'u-2', email: 'admin@example.com', role: 'admin' } }
        }
        return { ok: false, reason: 'invalid_token', status: 401 }
      },
    },
  })

  try {
    const anonAdmin = await fetch(`${baseUrl}/admin/system-health`)
    assert.equal(anonAdmin.status, 401)

    const researcherAdmin = await fetch(`${baseUrl}/admin/system-health`, {
      headers: { Authorization: 'Bearer researcher-token' },
    })
    assert.equal(researcherAdmin.status, 403)
    assert.equal((await researcherAdmin.json()).code, 'FORBIDDEN')

    const okAdmin = await fetch(`${baseUrl}/admin/system-health`, {
      headers: { Authorization: 'Bearer admin-token' },
    })
    assert.equal(okAdmin.status, 200)

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: 'Bearer researcher-token' },
    })
    assert.equal(meRes.status, 200)
    const me = await meRes.json()
    assert.equal(me.id, 'u-1')
    assert.equal(me.role, 'researcher')
  } finally {
    server.close()
  }
})
