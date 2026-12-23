const express = require('express')
const cors = require('cors')
const jwt = require('jsonwebtoken')
const bcrypt = require('bcryptjs')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { OAuth2Client } = require('google-auth-library')
const { createContactEmailService } = require('./emailService')
const {
  TA_MULTIPLIERS,
  computePrediction,
  computeCounterfactual,
  getStrategyOptions,
  getMarketData,
  getStrategyMarketSizing,
  getRiskRegisterData,
  getRoadmapData,
  getFinancialDetailData,
  getExecutiveSummaryData,
  getSeedHistory,
} = require('./mockData')

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function createApp({
  query,
  dbAvailable = false,
  requireJwtSecret = false,
  contactEmailer,
  staticDir,
  jwtSecretOverride,
} = {}) {
  const app = express()
  const resolvedContactEmailer = contactEmailer || createContactEmailService()
  const googleClientId = process.env.GOOGLE_CLIENT_ID
  const googleClient = googleClientId ? new OAuth2Client(googleClientId) : null
  const jwtSecret = jwtSecretOverride || process.env.AUTH_JWT_SECRET || (requireJwtSecret ? '' : crypto.randomBytes(32).toString('hex'))
  if (requireJwtSecret && !jwtSecret) {
    throw new Error('AUTH_JWT_SECRET is required to start the backend')
  }
  const jwtAlgorithm = 'HS256'

  const inMemoryUsers = new Map()
  const inMemoryContacts = new Map()
  const inMemoryHistory = getSeedHistory()
  const inMemoryScenarios = new Map([
    [
      'scen-seed-1',
      {
        id: 'scen-seed-1',
        name: 'Oncology Lead Optimization',
        created_at: new Date().toISOString(),
        inputs: { toxicity: 0.24, bioavailability: 0.76, solubility: 0.68, binding: 0.82, molecular_weight: 0.46 },
        outputs: { success_probability: 0.71, verdict: 'PASS' },
        tags: ['oncology', 'baseline'],
      },
    ],
  ])
  const inMemoryAuditLogs = []
  const inMemoryApprovals = [
    {
      id: 'apr-001',
      title: 'Promote Ensemble v2.4 to production',
      category: 'model_release',
      status: 'pending',
      requested_by: 'ml-pipeline@nexacliniq.local',
      requested_at: new Date(Date.now() - 86400 * 1000).toISOString(),
      reason: 'Validation AUC improved from 0.89 to 0.92 on ChEMBL holdout set.',
    },
  ]
  const inMemoryFeatureFlags = new Map([
    ['active_learning', { key: 'active_learning', enabled: true, description: 'Enable uncertainty-based active learning queue' }],
    ['gnn_inference', { key: 'gnn_inference', enabled: false, description: 'Enable experimental GNN molecular inference' }],
    ['audit_export', { key: 'audit_export', enabled: true, description: 'Allow CSV exports of audit logs' }],
  ])
  const modelHistory = [
    {
      id: 'model-v2.4',
      version: 'v2.4.0',
      algorithm: 'ensemble (XGB + LGBM + RF)',
      training_dataset_size: 1260,
      val_auc: 0.92,
      val_f1: 0.88,
      val_brier: 0.08,
      created_at: '2026-03-21T07:43:30Z',
      deployed: true,
    },
    {
      id: 'model-v2.3',
      version: 'v2.3.1',
      algorithm: 'ensemble (XGB + RF)',
      training_dataset_size: 980,
      val_auc: 0.89,
      val_f1: 0.84,
      val_brier: 0.11,
      created_at: '2026-02-10T11:20:00Z',
      deployed: false,
    },
  ]

  function issueSessionToken(user) {
    return jwt.sign(
      {
        sub: user.id || user.email,
        id: user.id || user.email,
        email: user.email,
        name: user.name || user.email.split('@')[0],
        role: user.role || 'admin',
        picture: user.picture,
      },
      jwtSecret,
      { algorithm: jwtAlgorithm, expiresIn: '8h' }
    )
  }

  function extractBearerPayload(req) {
    const authHeader = req.headers.authorization || ''
    if (!authHeader.startsWith('Bearer ')) return null
    const token = authHeader.slice(7).trim()
    try {
      return jwt.verify(token, jwtSecret, { algorithms: [jwtAlgorithm] })
    } catch {
      return null
    }
  }

  function requireAuth(req, res, next) {
    const payload = extractBearerPayload(req)
    if (!payload) {
      return res.status(401).json({ error: 'Authorization token required.' })
    }
    req.user = payload
    return next()
  }

  function requireAdmin(req, res, next) {
    const payload = extractBearerPayload(req)
    if (!payload) {
      return res.status(401).json({ error: 'Authorization token required.' })
    }
    if (String(payload.role || '').toLowerCase() !== 'admin') {
      return res.status(403).json({ error: 'Admin privileges required.' })
    }
    req.user = payload
    return next()
  }

  function renderUnsubscribeHtml({ title, message, statusCode }) {
    const headingColor = statusCode >= 400 ? '#7a1f1f' : '#18436f'
    const safeTitle = escapeHtml(title)
    const safeMessage = escapeHtml(message)
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${safeTitle}</title>
</head>
<body style="margin:0;background:#f4f8fc;font-family:Verdana,Segoe UI,Arial,sans-serif;color:#11263d;">
  <div style="max-width:620px;margin:40px auto;padding:0 16px;">
    <div style="background:#ffffff;border:1px solid #d8e5f2;border-radius:14px;overflow:hidden;">
      <div style="padding:18px 22px;background:linear-gradient(120deg,#0f4c81,#1d7bd8);color:#ffffff;">NexaCliniQ</div>
      <div style="padding:22px;">
        <h1 style="margin:0 0 12px 0;color:${headingColor};font-size:22px;">${safeTitle}</h1>
        <p style="margin:0;font-size:15px;line-height:1.6;">${safeMessage}</p>
      </div>
    </div>
  </div>
</body>
</html>`
  }

  app.use(cors({ origin: true, credentials: true }))
  app.use(express.json())

  app.use((req, res, next) => {
    const requestId = req.headers['x-request-id'] || crypto.randomUUID()
    res.setHeader('X-Request-ID', String(requestId))
    res.on('finish', () => {
      if (req.path.startsWith('/api') || req.path.startsWith('/admin')) {
        inMemoryAuditLogs.unshift({
          id: `aud-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
          method: req.method,
          path: req.path,
          status: res.statusCode,
          request_id: String(requestId),
        })
        if (inMemoryAuditLogs.length > 200) {
          inMemoryAuditLogs.pop()
        }
      }
    })
    next()
  })

  app.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'nexacliniq-node-backend', mode: dbAvailable ? 'database' : 'in-memory' })
  })

  // ── STRATEGY / ANALYSIS / CONTACT (Original node-backend routes) ──────────
  app.get('/api/strategies', (_req, res) => {
    res.json({
      options: [
        {
          id: 'basic',
          name: 'Traditional Pharma',
          summary: 'Optimize incumbent workflows with measured digital augmentation.',
          timeline: '5-year roadmap',
          focus: 'Operational stability and capital discipline',
        },
        {
          id: 'standard',
          name: 'Hybrid Approach',
          summary: 'Balance AI acceleration with validated stage-gate controls across R&D and commercialization.',
          timeline: '3-5 year roadmap',
          focus: 'Risk-adjusted growth and translational speed',
        },
        {
          id: 'premium',
          name: 'AI-First',
          summary: 'Re-architect the discovery pipeline around platform AI, adaptive trials, and model-driven prioritization.',
          timeline: '3-year roadmap',
          focus: 'Maximum innovation velocity and portfolio optionality',
        },
      ],
    })
  })

  app.post('/api/analysis', (req, res) => {
    const { mode = 'ai-vs-traditional' } = req.body || {}
    if (mode !== 'ai-vs-traditional') {
      return res.status(400).json({ error: 'Unsupported analysis mode.' })
    }
    return res.json({
      betterOption: 'Hybrid Approach',
      rationale:
        'The hybrid path captures most AI speed gains while preserving regulatory confidence and execution continuity.',
      riskNote:
        'Primary risk is data governance maturity; establish a 2-quarter quality and validation runway before scale-out.',
    })
  })

  app.post('/api/contact', async (req, res) => {
    const { name, email, company, message } = req.body || {}
    if (!name || !email || !company || !message) {
      return res.status(400).json({ success: false, message: 'All fields are required.' })
    }

    try {
      const unsubscribeToken = crypto.randomBytes(24).toString('hex')
      if (dbAvailable && typeof query === 'function') {
        await query(
          'INSERT INTO nexus_contacts (name, email, company, message, unsubscribe_token, unsubscribed_at) VALUES ($1, $2, $3, $4, $5, NULL)',
          [name, email, company, message, unsubscribeToken]
        )
      } else {
        inMemoryContacts.set(unsubscribeToken, {
          name,
          email,
          company,
          message,
          createdAt: new Date().toISOString(),
          unsubscribedAt: null,
        })
      }

      let emailStatus = 'skipped'
      if (resolvedContactEmailer && typeof resolvedContactEmailer.sendContactEmails === 'function') {
        try {
          const unsubscribeUrl = `${req.protocol}://${req.get('host')}/api/unsubscribe?token=${encodeURIComponent(unsubscribeToken)}`
          const emailResult = await resolvedContactEmailer.sendContactEmails({
            name,
            email,
            company,
            message,
            unsubscribeUrl,
          })
          emailStatus = emailResult && emailResult.sent ? 'sent' : 'skipped'
        } catch (emailError) {
          emailStatus = 'failed'
          console.error('Contact email delivery failed:', emailError)
        }
      }

      return res.status(201).json({
        success: true,
        message: 'Thanks. Our strategy team will reach out shortly.',
        emailStatus,
        persistence: dbAvailable ? 'database' : 'memory',
      })
    } catch (error) {
      console.error('Contact insert failed:', error)
      return res.status(500).json({ success: false, message: 'Unable to store your request at this time.' })
    }
  })

  app.get('/api/unsubscribe', async (req, res) => {
    const token = String(req.query.token || '').trim()
    if (!token) {
      return res.status(400).type('html').send(
        renderUnsubscribeHtml({
          title: 'Missing token',
          message: 'Your unsubscribe link is missing a token. Please use the original link from your email.',
          statusCode: 400,
        })
      )
    }

    try {
      let found = false
      if (dbAvailable && typeof query === 'function') {
        const result = await query(
          'UPDATE nexus_contacts SET unsubscribed_at = COALESCE(unsubscribed_at, CURRENT_TIMESTAMP) WHERE unsubscribe_token = $1 RETURNING id',
          [token]
        )
        found = result.rows.length > 0
      } else {
        const contact = inMemoryContacts.get(token)
        if (contact) {
          if (!contact.unsubscribedAt) contact.unsubscribedAt = new Date().toISOString()
          found = true
        }
      }

      if (!found) {
        return res.status(404).type('html').send(
          renderUnsubscribeHtml({
            title: 'Link invalid',
            message: 'This unsubscribe link is invalid or already expired.',
            statusCode: 404,
          })
        )
      }

      return res.status(200).type('html').send(
        renderUnsubscribeHtml({
          title: 'You are unsubscribed',
          message: 'You have been removed from future newsletter emails. You can subscribe again anytime from our site.',
          statusCode: 200,
        })
      )
    } catch (error) {
      console.error('Unsubscribe failed:', error)
      return res.status(500).type('html').send(
        renderUnsubscribeHtml({
          title: 'Unsubscribe failed',
          message: 'We were unable to process your request. Please try again later.',
          statusCode: 500,
        })
      )
    }
  })

  // ── AUTH ROUTES ────────────────────────────────────────────────────────────
  async function handleEmailLogin(req, res) {
    const { email, password } = req.body || {}
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' })
    }

    try {
      const normalizedEmail = String(email).trim().toLowerCase()
      let user = null
      if (!dbAvailable || typeof query !== 'function') {
        user = inMemoryUsers.get(normalizedEmail)
        if (!user) return res.status(401).json({ error: 'Invalid email or password.' })
      } else {
        const result = await query(
          'SELECT id, email, name, password_hash FROM app_users WHERE email = $1 LIMIT 1',
          [normalizedEmail]
        )
        if (!result.rows.length) return res.status(401).json({ error: 'Invalid email or password.' })
        user = result.rows[0]
      }

      const ok = await bcrypt.compare(String(password), user.password_hash)
      if (!ok) return res.status(401).json({ error: 'Invalid email or password.' })

      const safeUser = {
        id: String(user.id || user.email),
        email: user.email,
        name: user.name,
        role: user.role || 'admin',
      }
      user.last_login = new Date().toISOString()
      const token = issueSessionToken(safeUser)
      return res.json({ token, access_token: token, refresh_token: token, user: safeUser })
    } catch (error) {
      console.error('Email login failed:', error)
      return res.status(500).json({ error: 'Unable to sign in right now.' })
    }
  }

  async function handleGoogleIdToken(req, res) {
    const { idToken } = req.body || {}
    if (!idToken) return res.status(400).json({ error: 'ID token is required.' })
    if (!googleClient) return res.status(500).json({ error: 'Google OAuth not configured.' })

    try {
      const ticket = await googleClient.verifyIdToken({ idToken, audience: googleClientId })
      const payload = ticket.getPayload()
      const safeUser = {
        id: payload.sub || payload.email,
        email: payload.email,
        name: payload.name,
        picture: payload.picture,
        role: 'admin',
      }
      const token = issueSessionToken(safeUser)
      return res.json({ token, access_token: token, refresh_token: token, user: safeUser })
    } catch (error) {
      console.error('Google token verification failed:', error)
      return res.status(401).json({ error: 'Invalid or expired token.' })
    }
  }

  async function handleRegister(req, res) {
    const { name, email, password } = req.body || {}
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Name, email, and password are required.' })
    }

    const normalizedEmail = String(email).trim().toLowerCase()
    if (!normalizedEmail.includes('@')) {
      return res.status(400).json({ error: 'Please enter a valid email address.' })
    }
    if (String(password).length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters long.' })
    }

    try {
      const passwordHash = await bcrypt.hash(String(password), 12)
      let safeUser
      if (!dbAvailable || typeof query !== 'function') {
        if (inMemoryUsers.has(normalizedEmail)) {
          return res.status(409).json({ error: 'An account with this email already exists.' })
        }
        const now = new Date().toISOString()
        const user = {
          id: `usr-${crypto.randomBytes(6).toString('hex')}`,
          email: normalizedEmail,
          name: String(name).trim(),
          role: 'admin',
          password_hash: passwordHash,
          created_at: now,
          last_login: now,
        }
        inMemoryUsers.set(normalizedEmail, user)
        safeUser = { id: user.id, email: user.email, name: user.name, role: user.role }
      } else {
        const created = await query(
          'INSERT INTO app_users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id, email, name',
          [String(name).trim(), normalizedEmail, passwordHash]
        )
        const row = created.rows[0]
        safeUser = { id: String(row.id || row.email), email: row.email, name: row.name, role: 'admin' }
      }

      const token = issueSessionToken(safeUser)
      return res.status(201).json({ token, access_token: token, refresh_token: token, user: safeUser })
    } catch (error) {
      if (error && error.code === '23505') {
        return res.status(409).json({ error: 'An account with this email already exists.' })
      }
      console.error('Account registration failed:', error)
      return res.status(500).json({ error: 'Unable to create account right now.' })
    }
  }

  app.get('/api/auth/google/state', (_req, res) => {
    if (!googleClient) {
      return res.json({ configured: false, state: null, expires_in: 0 })
    }
    return res.json({ configured: true, state: crypto.randomBytes(16).toString('hex'), expires_in: 300 })
  })
  app.post('/api/auth/google/verify', handleGoogleIdToken)

  app.post('/api/auth/login', (req, res) => {
    if (req.body && req.body.idToken && !req.body.email) {
      return handleGoogleIdToken(req, res)
    }
    return handleEmailLogin(req, res)
  })
  app.post('/api/v1/auth/login', handleEmailLogin)
  app.post('/api/auth/email-login', handleEmailLogin)
  app.post('/api/auth/register', handleRegister)
  app.post('/api/v1/auth/register', handleRegister)

  app.post('/api/auth/refresh', (req, res) => {
    const bodyToken = req.body && req.body.refresh_token ? String(req.body.refresh_token).trim() : ''
    const headerPayload = extractBearerPayload(req)
    let payload = headerPayload
    if (!payload && bodyToken) {
      try {
        payload = jwt.verify(bodyToken, jwtSecret, { algorithms: [jwtAlgorithm] })
      } catch {
        payload = null
      }
    }
    if (!payload) {
      return res.status(401).json({ error: 'Invalid or expired refresh token.' })
    }
    const safeUser = {
      id: payload.id || payload.sub,
      email: payload.email,
      name: payload.name,
      picture: payload.picture,
      role: payload.role || 'admin',
    }
    const token = issueSessionToken(safeUser)
    return res.json({ token, access_token: token, refresh_token: token, user: safeUser })
  })

  app.post('/api/auth/forgot-password', (req, res) => {
    const { email } = req.body || {}
    if (!email) return res.status(400).json({ error: 'Email is required.' })
    return res.json({ success: true, message: 'If an account matches this email, reset instructions have been queued.' })
  })

  app.get('/api/auth/verify', (req, res) => {
    const payload = extractBearerPayload(req)
    if (!payload) return res.status(401).json({ error: 'Invalid or expired token.' })
    return res.json({ valid: true, user: { id: payload.id || payload.sub, email: payload.email || payload.sub, role: payload.role || 'admin' } })
  })

  app.get('/api/auth/me', (req, res) => {
    const payload = extractBearerPayload(req)
    if (!payload) return res.status(401).json({ error: 'Invalid or expired token.' })
    return res.json({
      id: payload.id || payload.sub,
      email: payload.email,
      name: payload.name,
      picture: payload.picture,
      role: payload.role || 'admin',
    })
  })

  app.post('/api/auth/logout', (_req, res) => {
    return res.json({ success: true, message: 'Logged out successfully.' })
  })

  // ── PREDICTION & ANALYTICS ROUTES (In-memory port of Python ML endpoints) ──
  app.post('/api/predict', (req, res) => {
    const { features, response } = computePrediction(req.body || {})
    const record = {
      id: `pred-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      ...features,
      probability: response.success_probability,
      verdict: response.verdict.verdict,
      warnings: response.warnings,
      tags: ['interactive'],
      notes: '',
      compound_name: String((req.body && req.body.compound_name) || 'Candidate Compound'),
      shap_breakdown: response.shap_breakdown,
    }
    inMemoryHistory.unshift(record)
    if (inMemoryHistory.length > 200) inMemoryHistory.pop()
    return res.json(response)
  })

  app.post('/api/predict-ta', (req, res) => {
    const ta = String((req.body && req.body.therapeutic_area) || 'oncology').toLowerCase()
    const mult = TA_MULTIPLIERS[ta] ?? 1.0
    const { response } = computePrediction(req.body || {})
    const adjusted = Number(Math.min(1, Math.max(0, response.success_probability * mult)).toFixed(4))
    return res.json({
      ...response,
      therapeutic_area: ta,
      success_probability: adjusted,
      verdict: {
        ...response.verdict,
        score: Number((adjusted * 100).toFixed(1)),
      },
      all_areas: Object.fromEntries(
        Object.entries(TA_MULTIPLIERS).map(([key, value]) => [key, Number(Math.min(1, Math.max(0, response.success_probability * value)).toFixed(4))])
      ),
    })
  })

  app.post('/api/predict-smiles', (req, res) => {
    const smiles = String((req.body && req.body.smiles) || 'CC(=O)OC1=CC=CC=C1C(=O)O').trim()
    const compoundName = String((req.body && req.body.compound_name) || 'SMILES Candidate').trim()
    const lenFactor = Math.min(1, Math.max(0.2, smiles.length / 48))
    const { response } = computePrediction({
      toxicity: Number((0.18 + (lenFactor * 0.35)).toFixed(2)),
      bioavailability: Number((0.82 - (lenFactor * 0.28)).toFixed(2)),
      solubility: Number((0.75 - (lenFactor * 0.2)).toFixed(2)),
      binding: Number((0.55 + (lenFactor * 0.32)).toFixed(2)),
      molecular_weight: Number(lenFactor.toFixed(2)),
    })
    return res.json({ smiles, compound_name: compoundName, ...response })
  })

  app.post('/api/counterfactual', (req, res) => {
    return res.json(computeCounterfactual(req.body || {}))
  })

  app.get('/api/history', (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)))
    const verdict = req.query.verdict ? String(req.query.verdict).toUpperCase() : ''
    const filtered = verdict ? inMemoryHistory.filter((item) => item.verdict === verdict) : inMemoryHistory
    return res.json(filtered.slice(0, limit))
  })

  app.get('/api/stats', (_req, res) => {
    return res.json(getExecutiveSummaryData(inMemoryHistory))
  })

  app.get('/api/model/info', (_req, res) => {
    return res.json({
      model_name: 'NexaCliniQ Heuristic Scoring Engine (in-memory)',
      version: 'v2.4.0',
      data_source: 'ChEMBL reference schema',
      trained_at: '2026-03-21T07:43:30.564617',
      features: ['toxicity', 'bioavailability', 'solubility', 'binding', 'molecular_weight'],
      mode: 'node-in-memory',
    })
  })

  // ── SCENARIOS CRUD ─────────────────────────────────────────────────────────
  app.get('/api/scenarios', (_req, res) => {
    return res.json(Array.from(inMemoryScenarios.values()))
  })

  app.post('/api/scenarios', (req, res) => {
    const body = req.body || {}
    const id = `scen-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`
    const scenario = {
      id,
      name: String(body.name || 'Untitled Scenario'),
      created_at: new Date().toISOString(),
      inputs: body.inputs || {},
      outputs: body.outputs || {},
      tags: Array.isArray(body.tags) ? body.tags : [],
    }
    inMemoryScenarios.set(id, scenario)
    return res.status(201).json(scenario)
  })

  app.delete('/api/scenarios/:id', (req, res) => {
    const deleted = inMemoryScenarios.delete(String(req.params.id))
    return res.json({ deleted, id: req.params.id })
  })

  // ── FINANCIAL ──────────────────────────────────────────────────────────────
  app.post('/api/financial/npv', (req, res) => {
    const {
      capex_musd = 230,
      discount_rate = 0.1,
      peak_revenue_musd = 240,
      success_probability = 0.62,
      years = 7,
    } = req.body || {}
    const r = Number(discount_rate) || 0.1
    const prob = Number(success_probability) || 0.62
    const annualFlows = []
    let npv = -Number(capex_musd)
    for (let y = 1; y <= Number(years); y++) {
      const ramp = Math.min(1, y / 4)
      const cf = Number(peak_revenue_musd) * ramp * prob * 0.45
      const pv = cf / Math.pow(1 + r, y)
      npv += pv
      annualFlows.push({ year: y, cashflow: Number(cf.toFixed(1)), pv: Number(pv.toFixed(1)) })
    }
    return res.json({
      npv_musd: Number(npv.toFixed(1)),
      rnpv_musd: Number((npv * 0.92).toFixed(1)),
      capex_musd: Number(capex_musd),
      discount_rate: r,
      annual_cashflows: annualFlows,
    })
  })

  app.post('/api/financial/sensitivity', (req, res) => {
    const baseNpv = Number((req.body && req.body.base_npv_musd) || 214)
    return res.json({
      base_npv_musd: baseNpv,
      factors: [
        { name: 'Success Probability', low: Number((baseNpv * 0.68).toFixed(1)), high: Number((baseNpv * 1.32).toFixed(1)) },
        { name: 'Peak Revenue', low: Number((baseNpv * 0.74).toFixed(1)), high: Number((baseNpv * 1.28).toFixed(1)) },
        { name: 'R&D Capex', low: Number((baseNpv * 0.85).toFixed(1)), high: Number((baseNpv * 1.15).toFixed(1)) },
        { name: 'Discount Rate', low: Number((baseNpv * 0.82).toFixed(1)), high: Number((baseNpv * 1.18).toFixed(1)) },
      ],
    })
  })

  // ── STRATEGY / EXECUTIVE / MARKET / RISK / ROADMAP ─────────────────────────
  app.get('/api/strategy/options', (_req, res) => res.json(getStrategyOptions()))
  app.get('/api/strategy/competitive-landscape', (_req, res) =>
    res.json({
      positioning_axes: { x: 'Market Maturity', y: 'AI Integration' },
      players: getMarketData().top_players,
      regional_signal: [
        { region: 'North America', summary: '40% global share; highest FDA AI pre-submission activity.' },
        { region: 'Europe', summary: '35% global share; EU AI Act governance readiness accelerating.' },
      ],
    })
  )
  app.get('/api/strategy/regulatory-timeline', (_req, res) =>
    res.json({
      timeline: [
        { year: 2026, agency: 'FDA', milestone: 'AI/ML drug discovery pre-submission guidance update', impact: 'Requires transparent validation protocols' },
        { year: 2026, agency: 'EMA', milestone: 'EU AI Act high-risk governance enforcement', impact: 'Audit logging and HITL review mandatory' },
        { year: 2027, agency: 'ICH', milestone: 'Harmonized GxP digital evidence annex', impact: 'Streamlines global multi-region filings' },
      ],
    })
  )
  app.get('/api/strategy/partnerships', (_req, res) =>
    res.json({
      partners: [
        { name: 'Computational Biology CRO', type: 'CRO', rationale: 'Accelerate wet-lab validation loops', priority: 'High' },
        { name: 'Pharma Data Consortium', type: 'Data Partnership', rationale: 'Access validated clinical outcomes', priority: 'High' },
        { name: 'Cloud HPC Provider', type: 'Infrastructure', rationale: 'Scalable GPU training clusters', priority: 'Medium' },
      ],
    })
  )
  app.get('/api/strategy/roadmap', (_req, res) =>
    res.json({
      roadmap: [
        { phase: 'Foundation', window: 'Y1', focus: 'Data, team, and governance foundation', outcomes: ['Platform v1.0', 'Data governance council'] },
        { phase: 'Validation', window: 'Y2', focus: 'IND candidates and Phase 1 initiation', outcomes: ['3 IND candidates', 'Phase 1 trial start'] },
        { phase: 'Scale', window: 'Y3-Y5', focus: 'Multi-TA pipeline and licensing revenue', outcomes: ['20 active programs', 'First NDA submission'] },
      ],
    })
  )
  app.get('/api/strategy/market-sizing', (_req, res) => res.json(getStrategyMarketSizing()))
  app.get('/api/strategy/risk-register', (_req, res) => res.json(getRiskRegisterData()))
  app.get('/api/strategy/financial-detail', (_req, res) => res.json(getFinancialDetailData()))
  app.get('/api/strategy/executive-summary', (_req, res) => res.json(getExecutiveSummaryData(inMemoryHistory)))

  app.get('/api/market-data', (_req, res) => res.json(getMarketData()))
  app.get('/api/risk-register', (_req, res) => res.json(getRiskRegisterData()))
  app.get('/api/roadmap', (_req, res) => res.json(getRoadmapData()))
  app.get('/api/executive-summary', (_req, res) => res.json(getExecutiveSummaryData(inMemoryHistory)))

  // ── ADMIN ROUTES ───────────────────────────────────────────────────────────
  app.get('/admin/system-health', requireAdmin, (_req, res) => {
    res.json({
      status: 'healthy',
      mode: dbAvailable ? 'database' : 'in-memory',
      auth: { oauth_configured: Boolean(googleClient), allowed_origins: ['*'] },
      features: { database: dbAvailable, active_learning: true, llm_analyst: false, gnn: false },
    })
  })

  app.get('/admin/users', requireAdmin, (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)))
    const offset = Math.max(0, Number(req.query.offset || 0))
    const search = String(req.query.search || '').toLowerCase()
    const roleFilter = String(req.query.role || '').toLowerCase()
    let items = Array.from(inMemoryUsers.values()).map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role || 'admin',
      mfa_enabled: false,
      created_at: u.created_at,
      last_login: u.last_login,
    }))
    if (roleFilter && roleFilter !== 'all') items = items.filter((u) => u.role === roleFilter)
    if (search) items = items.filter((u) => u.email.toLowerCase().includes(search) || u.name.toLowerCase().includes(search))
    return res.json({ items: items.slice(offset, offset + limit), count: items.length, limit, offset, total: items.length })
  })

  app.patch('/admin/users/:userId/role', requireAdmin, (req, res) => {
    const userId = String(req.params.userId)
    const nextRole = String((req.body && req.body.role) || 'researcher')
    for (const user of inMemoryUsers.values()) {
      if (user.id === userId || user.email === userId) {
        user.role = nextRole
        return res.json({ id: user.id, email: user.email, name: user.name, role: user.role })
      }
    }
    return res.status(404).json({ error: 'User not found.' })
  })

  app.get('/admin/audit-logs', requireAdmin, (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)))
    const offset = Math.max(0, Number(req.query.offset || 0))
    return res.json({
      items: inMemoryAuditLogs.slice(offset, offset + limit),
      count: inMemoryAuditLogs.length,
      limit,
      offset,
      total: inMemoryAuditLogs.length,
    })
  })

  app.get('/admin/analytics/stats', requireAdmin, (_req, res) => {
    const summary = getExecutiveSummaryData(inMemoryHistory)
    res.json({
      total_predictions: summary.total_predictions,
      average_probability: summary.average_probability,
      pass_rate: summary.pass_rate,
      verdict_breakdown: summary.verdict_breakdown,
      daily_volume_7d: summary.daily_trend.map((d) => ({ date: d.date, count: d.count })),
      model_version: modelHistory[0].version,
      features_monitored: 5,
      database_type: dbAvailable ? 'postgresql' : 'in-memory',
      total_users: inMemoryUsers.size,
      audit_events_24h: inMemoryAuditLogs.length,
      audit_anomalies_24h: inMemoryAuditLogs.filter((l) => l.status >= 500).length,
      drift_alert_count_30d: 0,
      latest_model: modelHistory[0],
    })
  })

  app.get('/admin/analytics/models', requireAdmin, (_req, res) => {
    res.json({
      latest: modelHistory[0],
      history: modelHistory,
      drift_alerts: [],
      summary: { versions_tracked: modelHistory.length, drift_alert_count_30d: 0 },
    })
  })

  app.get('/admin/controls/overview', requireAdmin, (_req, res) => {
    res.json({
      approvals: {
        pending_count: inMemoryApprovals.filter((a) => a.status === 'pending').length,
        items: inMemoryApprovals,
      },
      feature_flags: Object.fromEntries(Array.from(inMemoryFeatureFlags.entries()).map(([k, v]) => [k, { enabled: v.enabled, description: v.description }])),
      rollback_candidates: modelHistory,
    })
  })

  app.get('/admin/controls/approvals', requireAdmin, (req, res) => {
    const status = req.query.status ? String(req.query.status) : ''
    const items = status ? inMemoryApprovals.filter((a) => a.status === status) : inMemoryApprovals
    res.json({ items, count: items.length })
  })

  app.post('/admin/controls/approvals/:id', requireAdmin, (req, res) => {
    const item = inMemoryApprovals.find((a) => a.id === String(req.params.id))
    if (!item) return res.status(404).json({ error: 'Approval item not found.' })
    item.status = req.body && req.body.decision === 'rejected' ? 'rejected' : 'approved'
    item.reviewed_by = req.user.email
    item.reviewed_at = new Date().toISOString()
    return res.json(item)
  })

  app.get('/admin/controls/feature-flags', requireAdmin, (_req, res) => {
    const items = Array.from(inMemoryFeatureFlags.values())
    res.json({ items, count: items.length })
  })

  app.patch('/admin/controls/feature-flags/:key', requireAdmin, (req, res) => {
    const key = String(req.params.key)
    const existing = inMemoryFeatureFlags.get(key)
    if (!existing) return res.status(404).json({ error: 'Feature flag not found.' })
    if (typeof req.body?.enabled === 'boolean') existing.enabled = req.body.enabled
    if (typeof req.body?.description === 'string') existing.description = req.body.description
    return res.json(existing)
  })

  app.get('/admin/controls/models', requireAdmin, (req, res) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)))
    res.json({ items: modelHistory.slice(0, limit), count: modelHistory.length, limit })
  })

  app.post('/admin/controls/models/rollback', requireAdmin, (req, res) => {
    const version = String((req.body && req.body.version) || modelHistory[1].version)
    const reason = String((req.body && req.body.reason) || 'Manual rollback')
    const event = {
      id: `apr-${Date.now()}`,
      title: `Rollback to ${version}`,
      category: 'model_rollback',
      status: 'approved',
      requested_by: req.user.email,
      requested_at: new Date().toISOString(),
      reviewed_by: req.user.email,
      reviewed_at: new Date().toISOString(),
      reason,
    }
    inMemoryApprovals.unshift(event)
    modelHistory.forEach((m) => {
      m.deployed = m.version === version
    })
    return res.json({ accepted: true, version, event })
  })

  // ── STATIC FRONTEND & SPA FALLBACK ─────────────────────────────────────────
  const resolvedStaticDir = staticDir || path.resolve(__dirname, '../../frontend/dist')
  const indexHtmlPath = path.join(resolvedStaticDir, 'index.html')
  if (fs.existsSync(resolvedStaticDir) && fs.existsSync(indexHtmlPath)) {
    app.use(express.static(resolvedStaticDir))
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/admin/') || req.path === '/health') {
        return next()
      }
      return res.sendFile(indexHtmlPath)
    })
  }

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' })
  })

  app.use((err, _req, res, _next) => {
    console.error('Unhandled server error:', err)
    res.status(500).json({ error: 'Internal server error' })
  })

  return app
}

module.exports = { createApp }