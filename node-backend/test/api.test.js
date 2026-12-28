const test = require('node:test')
const assert = require('node:assert/strict')
const jwt = require('jsonwebtoken')
const bcrypt = require('bcryptjs')
const { createApp } = require('../src/app')

function startTestServer(queryImpl, options = {}) {
  const app = createApp({ query: queryImpl, ...options })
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

test('GET /api/strategies returns 3 options', async () => {
  const { server, baseUrl } = await startTestServer(async () => ({ rows: [] }))

  try {
    const res = await fetch(`${baseUrl}/api/strategies`)
    const body = await res.json()

    assert.equal(res.status, 200)
    assert.ok(Array.isArray(body.options))
    assert.equal(body.options.length, 3)
  } finally {
    server.close()
  }
})

test('POST /api/analysis validates mode and returns recommendation', async () => {
  const { server, baseUrl } = await startTestServer(async () => ({ rows: [] }))

  try {
    const okRes = await fetch(`${baseUrl}/api/analysis`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'ai-vs-traditional' }),
    })
    const okBody = await okRes.json()
    assert.equal(okRes.status, 200)
    assert.equal(okBody.betterOption, 'Hybrid Approach')

    const badRes = await fetch(`${baseUrl}/api/analysis`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'unsupported-mode' }),
    })
    assert.equal(badRes.status, 400)
  } finally {
    server.close()
  }
})

test('POST /api/contact returns 201 on success', async () => {
  let called = false
  let emailCalled = false
  let contactInsertParams = null
  const { server, baseUrl } = await startTestServer(async (_sql, params) => {
    called = true
    contactInsertParams = params
    return { rows: [] }
  }, {
    contactEmailer: {
      async sendContactEmails() {
        emailCalled = true
        return { sent: true, provider: 'test' }
      },
    },
  })

  try {
    const res = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test User',
        email: 'test@example.com',
        company: 'NovaCura',
        message: 'Hello',
      }),
    })
    const body = await res.json()

    assert.equal(res.status, 201)
    assert.equal(body.success, true)
    assert.equal(called, true)
    assert.equal(emailCalled, true)
    assert.equal(body.emailStatus, 'sent')
    assert.equal(contactInsertParams.length, 5)
    assert.ok(typeof contactInsertParams[4] === 'string' && contactInsertParams[4].length >= 40)
  } finally {
    server.close()
  }
})

test('POST /api/contact still returns 201 when email delivery fails', async () => {
  const { server, baseUrl } = await startTestServer(async () => ({ rows: [] }), {
    contactEmailer: {
      async sendContactEmails() {
        throw new Error('email provider unavailable')
      },
    },
  })

  try {
    const res = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test User',
        email: 'test@example.com',
        company: 'NovaCura',
        message: 'Hello',
      }),
    })
    const body = await res.json()

    assert.equal(res.status, 201)
    assert.equal(body.success, true)
    assert.equal(body.emailStatus, 'failed')
  } finally {
    server.close()
  }
})

test('POST /api/contact returns 400 when fields missing', async () => {
  const { server, baseUrl } = await startTestServer(async () => ({ rows: [] }))

  try {
    const res = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'test@example.com' }),
    })

    assert.equal(res.status, 400)
  } finally {
    server.close()
  }
})

test('POST /api/contact rejects invalid email and distinguishes stored request from email acceptance', async () => {
  const { server, baseUrl } = await startTestServer(async () => ({ rows: [] }), {
    dbAvailable: false,
  })

  try {
    const badEmailRes = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test User',
        email: 'not-an-email',
        company: 'NexaCliniQ',
        message: 'Hello',
      }),
    })
    assert.equal(badEmailRes.status, 400)

    const skippedRes = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Newsletter Subscriber',
        email: 'sub@example.com',
        company: 'NexaCliniQ Newsletter',
        message: 'Subscribe me',
        requestType: 'newsletter',
      }),
    })
    const skippedBody = await skippedRes.json()
    assert.equal(skippedRes.status, 201)
    assert.equal(skippedBody.requestStored, true)
    assert.equal(skippedBody.providerAccepted, false)
    assert.equal(skippedBody.requestType, 'newsletter')
    assert.equal(skippedBody.emailDelivery, 'skipped_unconfigured')
    assert.equal(skippedBody.emailStatus, 'skipped')
  } finally {
    server.close()
  }
})

test('POST /api/contact distinguishes provider_accepted and provider_rejected delivery statuses', async () => {
  const { server: s1, baseUrl: u1 } = await startTestServer(async () => ({ rows: [] }), {
    contactEmailer: {
      async sendContactEmails() {
        return { sent: true, provider: 'test' }
      },
    },
  })
  const { server: s2, baseUrl: u2 } = await startTestServer(async () => ({ rows: [] }), {
    contactEmailer: {
      async sendContactEmails() {
        return { sent: false, rejected: true }
      },
    },
  })

  try {
    const r1 = await fetch(`${u1}/api/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'A', email: 'a@example.com', company: 'Co', message: 'Hi' }),
    })
    const b1 = await r1.json()
    assert.equal(r1.status, 201)
    assert.equal(b1.requestStored, true)
    assert.equal(b1.providerAccepted, true)
    assert.equal(b1.emailDelivery, 'provider_accepted')

    const r2 = await fetch(`${u2}/api/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'B', email: 'b@example.com', company: 'Co', message: 'Hi' }),
    })
    const b2 = await r2.json()
    assert.equal(r2.status, 201)
    assert.equal(b2.requestStored, true)
    assert.equal(b2.providerAccepted, false)
    assert.equal(b2.emailDelivery, 'provider_rejected')
  } finally {
    s1.close()
    s2.close()
  }
})

test('POST /api/contact returns 500 when query fails', async () => {
  const { server, baseUrl } = await startTestServer(async () => {
    throw new Error('db down')
  })

  try {
    const res = await fetch(`${baseUrl}/api/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test User',
        email: 'test@example.com',
        company: 'NovaCura',
        message: 'Hello',
      }),
    })

    assert.equal(res.status, 500)
  } finally {
    server.close()
  }
})

test('GET /api/unsubscribe returns 400 when token is missing', async () => {
  const { server, baseUrl } = await startTestServer(async () => ({ rows: [] }))

  try {
    const res = await fetch(`${baseUrl}/api/unsubscribe`)
    const body = await res.text()

    assert.equal(res.status, 400)
    assert.ok(body.includes('Missing token'))
  } finally {
    server.close()
  }
})

test('GET /api/unsubscribe returns 404 when token does not exist', async () => {
  const { server, baseUrl } = await startTestServer(async () => ({ rows: [] }))

  try {
    const res = await fetch(`${baseUrl}/api/unsubscribe?token=does-not-exist`)
    const body = await res.text()

    assert.equal(res.status, 404)
    assert.ok(body.includes('Link invalid'))
  } finally {
    server.close()
  }
})

test('GET /api/unsubscribe returns 200 for a valid token', async () => {
  const { server, baseUrl } = await startTestServer(async () => ({ rows: [{ id: 1 }] }))

  try {
    const res = await fetch(`${baseUrl}/api/unsubscribe?token=valid-token`)
    const body = await res.text()

    assert.equal(res.status, 200)
    assert.ok(body.includes('You are unsubscribed'))
  } finally {
    server.close()
  }
})

test('POST /api/auth/login returns 400 when idToken missing', async () => {
  const { server, baseUrl } = await startTestServer(async () => ({ rows: [] }))

  try {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })

    assert.equal(res.status, 400)
  } finally {
    server.close()
  }
})

test('POST /api/auth/login returns 500 when Google OAuth is not configured', async () => {
  const { server, baseUrl } = await startTestServer(async () => ({ rows: [] }))

  try {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'fake-token' }),
    })

    assert.equal(res.status, 500)
  } finally {
    server.close()
  }
})

test('GET /api/auth/verify validates token', async () => {
  process.env.AUTH_JWT_SECRET = process.env.AUTH_JWT_SECRET || 'test-secret'
  const { server, baseUrl } = await startTestServer(async () => ({ rows: [] }))

  try {
    const token = jwt.sign(
      {
        sub: 'admin@pharmanexus.ai',
        email: 'admin@pharmanexus.ai',
        role: 'admin',
      },
      process.env.AUTH_JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '8h' }
    )

    const verifyRes = await fetch(`${baseUrl}/api/auth/verify`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    const verifyBody = await verifyRes.json()

    assert.equal(verifyRes.status, 200)
    assert.equal(verifyBody.valid, true)
  } finally {
    server.close()
  }
})

test('POST /api/auth/register creates account and returns token', async () => {
  process.env.AUTH_JWT_SECRET = process.env.AUTH_JWT_SECRET || 'test-secret'
  let insertedParams = null
  const { server, baseUrl } = await startTestServer(async (_sql, params) => {
    insertedParams = params
    return {
      rows: [
        {
          email: params[1],
          name: params[0],
        },
      ],
    }
  })

  try {
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test User',
        email: 'test@example.com',
        password: 'secure-pass-123',
      }),
    })
    const body = await res.json()

    assert.equal(res.status, 201)
    assert.equal(body.user.email, 'test@example.com')
    assert.ok(typeof body.token === 'string' && body.token.length > 10)
    assert.equal(insertedParams[0], 'Test User')
    assert.equal(insertedParams[1], 'test@example.com')
    assert.notEqual(insertedParams[2], 'secure-pass-123')
  } finally {
    server.close()
  }
})

test('POST /api/auth/email-login validates password and returns token', async () => {
  process.env.AUTH_JWT_SECRET = process.env.AUTH_JWT_SECRET || 'test-secret'
  const passwordHash = await bcrypt.hash('secure-pass-123', 10)
  const { server, baseUrl } = await startTestServer(async () => ({
    rows: [
      {
        email: 'test@example.com',
        name: 'Test User',
        password_hash: passwordHash,
      },
    ],
  }))

  try {
    const res = await fetch(`${baseUrl}/api/auth/email-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'test@example.com',
        password: 'secure-pass-123',
      }),
    })
    const body = await res.json()

    assert.equal(res.status, 200)
    assert.equal(body.user.email, 'test@example.com')
    assert.ok(typeof body.token === 'string' && body.token.length > 10)
  } finally {
    server.close()
  }
})

test('emailService defaults to NexaCliniQ branding, honors CONTACT_BRAND_NAME override, escapes HTML, and preserves unsubscribe links', () => {
  const { buildContactEmailContent } = require('../src/emailService')
  const prevBrand = process.env.CONTACT_BRAND_NAME

  try {
    delete process.env.CONTACT_BRAND_NAME
    const defaultContent = buildContactEmailContent({
      name: 'Taylor <Researcher>',
      email: 'taylor@example.com',
      company: 'Acme & Bio',
      message: 'Please add me to updates.',
      unsubscribeUrl: 'https://api.example.com/api/unsubscribe?token=abc&mode=1',
    })

    assert.equal(defaultContent.user.subject, 'You are subscribed to NexaCliniQ updates')
    assert.match(defaultContent.user.text, /NexaCliniQ updates/)
    assert.match(defaultContent.user.text, /- NexaCliniQ Team/)
    assert.doesNotMatch(defaultContent.user.subject, /PharmaNexus/i)
    assert.doesNotMatch(defaultContent.user.text, /PharmaNexus/i)
    assert.doesNotMatch(defaultContent.user.html, /PharmaNexus/i)
    assert.match(defaultContent.user.html, /Taylor &lt;Researcher&gt;/)
    assert.match(
      defaultContent.user.html,
      /href="https:\/\/api\.example\.com\/api\/unsubscribe\?token=abc&amp;mode=1"/
    )
    assert.match(defaultContent.team.html, /Acme &amp; Bio/)

    process.env.CONTACT_BRAND_NAME = 'Custom <R&D> Brand'
    const customContent = buildContactEmailContent({
      name: 'Taylor',
      email: 'taylor@example.com',
      company: 'BioLab',
      message: 'Hello',
      unsubscribeUrl: 'https://api.example.com/api/unsubscribe?token=xyz',
    })

    assert.equal(customContent.user.subject, 'You are subscribed to Custom <R&D> Brand updates')
    assert.match(customContent.user.text, /- Custom <R&D> Brand Team/)
    assert.match(customContent.user.html, /Custom &lt;R&amp;D&gt; Brand/)
    assert.doesNotMatch(customContent.user.html, /Custom <R&D> Brand/)
  } finally {
    if (prevBrand === undefined) {
      delete process.env.CONTACT_BRAND_NAME
    } else {
      process.env.CONTACT_BRAND_NAME = prevBrand
    }
  }
})

