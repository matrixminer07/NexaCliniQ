import crypto from 'node:crypto'
import type { BrowserContext, Page, Route } from '@playwright/test'

/**
 * Isolated local Playwright network-interception harness for NexaCliniQ.
 *
 * IMPORTANT CLASSIFICATION:
 * This harness runs exclusively inside tests/e2e/fixtures/ for MODE A (Isolated Local Testing).
 * It never modifies application source code and NEVER claims to verify live Supabase PostgreSQL RPCs
 * or live RLS policies. Live verification is handled separately by tests/e2e/live/.
 */

export const ISOLATED_SUPABASE_ORIGIN = 'https://e2e-isolated.supabase.local'

export interface IsolatedAccount {
  id: string
  email: string
  password: string
  displayName: string
  role: 'researcher' | 'viewer' | 'admin'
  organization: string
  jobTitle: string
}

export const ISOLATED_RESEARCHER: IsolatedAccount = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'researcher@nexacliniq.test',
  password: 'TestPassword!2026',
  displayName: 'Dr. Elena Vance',
  role: 'researcher',
  organization: 'NexaCliniQ Isolated Test Lab',
  jobTitle: 'Senior Clinical Researcher',
}

export const ISOLATED_SECOND_RESEARCHER: IsolatedAccount = {
  id: '22222222-2222-4222-8222-222222222222',
  email: 'peer@nexacliniq.test',
  password: 'PeerPassword!2026',
  displayName: 'Dr. Marcus Chen',
  role: 'researcher',
  organization: 'External Research Unit',
  jobTitle: 'Portfolio Analyst',
}

interface StoredSession {
  accessToken: string
  refreshToken: string
  userId: string
  expiresAt: number
  revoked: boolean
}

export interface HarnessFaults {
  loginDelayMs: number
  forceConcurrentEditOnce: boolean
  forceRiskSaveErrorOnce: boolean
  corruptNextStorageDownload: boolean
  missingNextStorageDownload: boolean
  unauthorizedNextStorageDownload: boolean
  delayNextStorageDownloadMs: number
  delayNextFinancialSaveMs: number
}

export interface IsolatedDatabaseState {
  accounts: Map<string, IsolatedAccount>
  sessionsByToken: Map<string, StoredSession>
  projects: Array<Record<string, unknown>>
  scenarios: Array<Record<string, unknown>>
  revisions: Array<Record<string, unknown>>
  notes: Array<Record<string, unknown>>
  tags: Array<Record<string, unknown>>
  scenarioTags: Array<Record<string, unknown>>
  reports: Array<Record<string, unknown>>
  risks: Array<Record<string, unknown>>
  milestones: Array<Record<string, unknown>>
  comparisons: Array<Record<string, unknown>>
  storageObjects: Map<string, { bytes: Buffer; contentType: string }>
  metrics: {
    signedUrlRequests: number
    storageDownloadRequests: number
    financialSaveRpcRequests: number
    adminRpcDeniedCount: number
  }
  faults: HarnessFaults
}

function makeUuid(prefix: string, seq: number): string {
  const hex = seq.toString(16).padStart(12, '0')
  return `${prefix}-4000-8000-${hex}`
}

function roundHalfAwayFromZero(val: number, decimals: number): number {
  const factor = 10 ** decimals
  const sign = val < 0 ? -1 : 1
  const rounded = (sign * Math.round(Math.abs(val) * factor + Number.EPSILON)) / factor
  return Object.is(rounded, -0) || rounded === 0 ? 0 : rounded
}

/**
 * Isolated fixture output builder for MODE A browser tests.
 * Uses independently verified expected values for the 4 reference cases and deterministic
 * fixture schedules for browser UI verification (never substituting for live PostgreSQL RPC testing).
 */
function buildIsolatedNpvOutputs(method: string, inputs: Record<string, unknown>, computedAtUtc: string) {
  const currency = String(inputs.currency || 'USD').toUpperCase()
  const decimals = currency === 'JPY' || currency === 'KRW' ? 0 : 2

  if (method === 'simple_annual_npv') {
    const outlay = Number(inputs.initial_outlay)
    const ratePct = Number(inputs.discount_rate_pct)
    const flows = (inputs.annual_cash_flows as number[]).map(Number)
    const r = ratePct / 100

    let discountFactor = 1
    let pvInflows = 0
    let totalUndisc = 0
    const schedule: Array<Record<string, unknown>> = [
      {
        year: 0,
        cash_flow: roundHalfAwayFromZero(-outlay, decimals),
        cash_flow_exact: String(-outlay),
        discount_factor: 1,
        present_value: roundHalfAwayFromZero(-outlay, decimals),
        present_value_exact: String(-outlay),
        cumulative_pv: roundHalfAwayFromZero(-outlay, decimals),
      },
    ]

    for (let i = 0; i < flows.length; i += 1) {
      const cf = flows[i]
      discountFactor = Number((discountFactor * (1 + r)).toFixed(12))
      const pv = cf / discountFactor
      pvInflows += pv
      totalUndisc += cf
      schedule.push({
        year: i + 1,
        cash_flow: roundHalfAwayFromZero(cf, decimals),
        cash_flow_exact: String(cf),
        discount_factor: Number(discountFactor.toFixed(10)),
        present_value: roundHalfAwayFromZero(pv, decimals),
        present_value_exact: pv.toFixed(12),
        cumulative_pv: roundHalfAwayFromZero(-outlay + pvInflows, decimals),
      })
    }

    const npvExact = -outlay + pvInflows
    const npvRounded = roundHalfAwayFromZero(npvExact, decimals)
    const pi = outlay > 0 ? roundHalfAwayFromZero(pvInflows / outlay, 4) : null

    return {
      method: 'simple_annual_npv',
      method_version: '1.0.0',
      formula: 'NPV = -initial_outlay + sum(CF_t / (1 + r)^t, t=1..N), r = discount_rate_pct / 100',
      rounding_rule: `Isolated E2E fixture (mirrors PostgreSQL exact NUMERIC half-away-from-zero to ${decimals} decimal places, ${currency})`,
      currency,
      currency_decimals: decimals,
      horizon_years: flows.length,
      npv: npvRounded,
      npv_exact: npvRounded === 0 && Math.abs(npvExact) < 1e-12 ? '0' : npvExact.toFixed(10),
      rnpv: null,
      pv_inflows_total: roundHalfAwayFromZero(pvInflows, decimals),
      total_undiscounted_cash_flows: roundHalfAwayFromZero(totalUndisc, decimals),
      net_undiscounted_total: roundHalfAwayFromZero(-outlay + totalUndisc, decimals),
      profitability_index: pi,
      schedule,
      assumptions: ['End-of-year annual net cash flows discounted at a constant annual nominal rate.'],
      computed_at_utc: computedAtUtc,
      computed_by: 'isolated_e2e_fixture',
    }
  }

  // legacy_ramp_npv isolated fixture
  const capex = Number(inputs.capex)
  const peakRevenue = Number(inputs.peak_revenue)
  const prob = Number(inputs.success_probability)
  const ratePct = Number(inputs.discount_rate_pct)
  const years = Number(inputs.years)
  const r = ratePct / 100
  let discountFactor = 1
  let pvInflows = 0
  let totalUndisc = 0
  const schedule: Array<Record<string, unknown>> = [
    {
      year: 0,
      cash_flow: roundHalfAwayFromZero(-capex, decimals),
      cash_flow_exact: String(-capex),
      discount_factor: 1,
      present_value: roundHalfAwayFromZero(-capex, decimals),
      present_value_exact: String(-capex),
      cumulative_pv: roundHalfAwayFromZero(-capex, decimals),
    },
  ]
  for (let y = 1; y <= years; y += 1) {
    const ramp = Math.min(1, y / 4)
    const cf = peakRevenue * ramp * prob * 0.45
    discountFactor = Number((discountFactor * (1 + r)).toFixed(12))
    const pv = cf / discountFactor
    pvInflows += pv
    totalUndisc += cf
    schedule.push({
      year: y,
      cash_flow: roundHalfAwayFromZero(cf, decimals),
      cash_flow_exact: cf.toFixed(8),
      discount_factor: Number(discountFactor.toFixed(10)),
      present_value: roundHalfAwayFromZero(pv, decimals),
      present_value_exact: pv.toFixed(8),
      cumulative_pv: roundHalfAwayFromZero(-capex + pvInflows, decimals),
    })
  }
  const npvExact = -capex + pvInflows
  const npvRounded = roundHalfAwayFromZero(npvExact, decimals)
  const rnpvRounded = roundHalfAwayFromZero(npvExact * 0.92, decimals)
  return {
    method: 'legacy_ramp_npv',
    method_version: 'legacy-1.0.0',
    formula: 'ramp(y)=min(1,y/4); CF_y=peak_revenue*ramp(y)*p_success*0.45; NPV=-capex+sum(CF_y/(1+r)^y); rNPV=NPV*0.92',
    rounding_rule: `Isolated E2E fixture (${decimals} decimals, ${currency})`,
    currency,
    currency_decimals: decimals,
    horizon_years: years,
    npv: npvRounded,
    npv_exact: npvExact.toFixed(10),
    rnpv: rnpvRounded,
    pv_inflows_total: roundHalfAwayFromZero(pvInflows, decimals),
    total_undiscounted_cash_flows: roundHalfAwayFromZero(totalUndisc, decimals),
    net_undiscounted_total: roundHalfAwayFromZero(-capex + totalUndisc, decimals),
    profitability_index: capex > 0 ? roundHalfAwayFromZero(pvInflows / capex, 4) : null,
    schedule,
    assumptions: ['Legacy ramp heuristic preserved for historical comparability only.'],
    computed_at_utc: computedAtUtc,
    computed_by: 'isolated_e2e_fixture',
  }
}

export class IsolatedSupabaseHarness {
  public readonly state: IsolatedDatabaseState
  private seq = 100

  constructor(accounts: IsolatedAccount[] = [ISOLATED_RESEARCHER, ISOLATED_SECOND_RESEARCHER]) {
    this.state = {
      accounts: new Map(accounts.map((a) => [a.id, a])),
      sessionsByToken: new Map(),
      projects: [],
      scenarios: [],
      revisions: [],
      notes: [],
      tags: [],
      scenarioTags: [],
      reports: [],
      risks: [],
      milestones: [],
      comparisons: [],
      storageObjects: new Map(),
      metrics: {
        signedUrlRequests: 0,
        storageDownloadRequests: 0,
        financialSaveRpcRequests: 0,
        adminRpcDeniedCount: 0,
      },
      faults: {
        loginDelayMs: 0,
        forceConcurrentEditOnce: false,
        forceRiskSaveErrorOnce: false,
        corruptNextStorageDownload: false,
        missingNextStorageDownload: false,
        unauthorizedNextStorageDownload: false,
        delayNextStorageDownloadMs: 0,
        delayNextFinancialSaveMs: 0,
      },
    }
  }

  private nextSeq(): number {
    this.seq += 1
    return this.seq
  }

  public expireAllSessions(): void {
    for (const s of this.state.sessionsByToken.values()) {
      s.revoked = true
      s.expiresAt = Math.floor(Date.now() / 1000) - 60
    }
  }

  public seedProject(ownerId: string, name: string): Record<string, unknown> {
    const now = new Date().toISOString()
    const proj = {
      id: makeUuid('aaaaaaaa-1000', this.nextSeq()),
      owner_id: ownerId,
      name,
      description: 'Isolated test project',
      status: 'active',
      idempotency_key: `seed-prj-${this.seq}`,
      created_at: now,
      updated_at: now,
    }
    this.state.projects.push(proj)
    return proj
  }

  public seedFinancialRevision(params: {
    ownerId: string
    projectId: string
    projectName: string
    scenarioName: string
    currency?: string
    initialOutlay: number
    cashFlows: number[]
    discountRatePct: number
    changeSummary?: string
    scenarioId?: string
    revisionNumber?: number
    createdAt?: string
  }): Record<string, unknown> {
    const createdAt = params.createdAt ?? new Date(Date.now() - 60_000 + this.nextSeq() * 1000).toISOString()
    const scenarioId = params.scenarioId ?? makeUuid('bbbbbbbb-2000', this.nextSeq())
    const revNum = params.revisionNumber ?? 1
    const existingScenario = this.state.scenarios.find((s) => s.id === scenarioId)
    if (existingScenario) {
      const maxRev = Math.max(Number(existingScenario.current_revision_num), revNum)
      existingScenario.current_revision_num = maxRev
      existingScenario.name = params.scenarioName
      existingScenario.updated_at =
        !existingScenario.updated_at || String(createdAt) > String(existingScenario.updated_at)
          ? createdAt
          : existingScenario.updated_at
      for (const r of this.state.revisions) {
        if (r.scenario_id === scenarioId) r.current_revision_num = maxRev
      }
    } else {
      this.state.scenarios.push({
        id: scenarioId,
        owner_id: params.ownerId,
        project_id: params.projectId,
        name: params.scenarioName,
        description: '',
        status: 'active',
        current_revision_num: revNum,
        created_at: createdAt,
        updated_at: createdAt,
        archived_at: null,
      })
    }

    const currency = params.currency ?? 'USD'
    const inputs = {
      domain: 'financial_planning',
      method: 'simple_annual_npv',
      method_version: '1.0.0',
      currency,
      initial_outlay: params.initialOutlay,
      annual_cash_flows: params.cashFlows,
      discount_rate_pct: params.discountRatePct,
    }
    const outputs = buildIsolatedNpvOutputs('simple_annual_npv', inputs, createdAt)
    const revId = makeUuid('cccccccc-3000', this.nextSeq())
    const rev = {
      revision_id: revId,
      scenario_id: scenarioId,
      project_id: params.projectId,
      project_name: params.projectName,
      owner_id: params.ownerId,
      created_by: params.ownerId,
      scenario_name: params.scenarioName,
      scenario_description: '',
      scenario_status: 'active',
      current_revision_num: revNum,
      revision_number: revNum,
      change_summary: params.changeSummary ?? `Seed rev ${revNum}`,
      idempotency_key: `seed-rev-${this.seq}`,
      created_at: createdAt,
      method: 'simple_annual_npv',
      method_version: '1.0.0',
      currency,
      npv: outputs.npv,
      rnpv: outputs.rnpv,
      inputs,
      outputs,
    }
    this.state.revisions.push(rev)
    return rev
  }

  public seedPrivateReport(params: {
    ownerId: string
    projectId: string
    scenarioId: string
    title: string
    reportType: 'financial_csv' | 'transparency_json'
    mimeType: 'text/csv' | 'application/json'
    filename: string
    content: string
    omitStorageObject?: boolean
    createdAt?: string
  }): Record<string, unknown> {
    const bytes = Buffer.from(params.content, 'utf8')
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex')
    const storagePath = `${params.ownerId}/financial/${params.scenarioId}/${params.filename}`
    if (!params.omitStorageObject) {
      this.state.storageObjects.set(storagePath, { bytes, contentType: params.mimeType })
    }
    const report = {
      id: makeUuid('dddddddd-4000', this.nextSeq()),
      owner_id: params.ownerId,
      project_id: params.projectId,
      scenario_id: params.scenarioId,
      title: params.title,
      report_type: params.reportType,
      storage_bucket: 'reports',
      storage_path: storagePath,
      mime_type: params.mimeType,
      byte_size: bytes.byteLength,
      sha256_checksum: sha256,
      created_at: params.createdAt ?? new Date().toISOString(),
    }
    this.state.reports.push(report)
    return report
  }

  public async attachToContext(context: BrowserContext): Promise<void> {
    await context.route(`${ISOLATED_SUPABASE_ORIGIN}/**`, (route) => this.handleSupabaseRoute(route))
    await context.route('**/api/strategies**', (route) => this.handleLandingApiRoute(route))
    await context.route('**/api/analysis**', (route) => this.handleLandingApiRoute(route))
    await context.route('**/api/nexus-contact**', (route) => this.handleLandingApiRoute(route))
  }

  public async attachToPage(page: Page): Promise<void> {
    await page.route(`${ISOLATED_SUPABASE_ORIGIN}/**`, (route) => this.handleSupabaseRoute(route))
    await page.route('**/api/strategies**', (route) => this.handleLandingApiRoute(route))
    await page.route('**/api/analysis**', (route) => this.handleLandingApiRoute(route))
    await page.route('**/api/nexus-contact**', (route) => this.handleLandingApiRoute(route))
  }

  private async handleLandingApiRoute(route: Route): Promise<void> {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/api/strategies')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          strategies: [
            {
              id: 'ai-first-1',
              name: 'AI-First Discovery Sprint',
              focus: 'Translational biomarker screening',
              timeline: 'Near-term accelerated cycle',
              summary: 'Combines computational target scoring with adaptive Phase I/II design.',
              confidence: 84,
            },
            {
              id: 'hybrid-1',
              name: 'Hybrid Clinical Development',
              focus: 'Hybrid regulatory and biomarker gating',
              timeline: 'Balanced 18-month path',
              summary: 'Pairs established clinical governance with targeted translational modeling.',
              confidence: 78,
            },
          ],
        }),
      })
      return
    }
    if (url.pathname.endsWith('/api/analysis')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          mode: 'ai-vs-traditional',
          aiScore: 86,
          traditionalScore: 68,
          summary: 'Isolated test strategy feed for landing page verification.',
        }),
      })
      return
    }
    if (url.pathname.endsWith('/api/nexus-contact')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          emailDelivery: 'skipped_unconfigured',
          message: 'Request stored.',
        }),
      })
      return
    }
    await route.continue()
  }

  private getSessionFromRequest(route: Route): { account: IsolatedAccount; session: StoredSession } | null {
    const authHeader = route.request().headers()['authorization'] || ''
    const match = /^Bearer\s+(.+)$/i.exec(authHeader)
    if (!match) return null
    const token = match[1].trim()
    const session = this.state.sessionsByToken.get(token)
    if (!session || session.revoked || session.expiresAt <= Math.floor(Date.now() / 1000)) {
      return null
    }
    const account = this.state.accounts.get(session.userId)
    if (!account) return null
    return { account, session }
  }

  private toSupabaseUser(account: IsolatedAccount) {
    return {
      id: account.id,
      aud: 'authenticated',
      role: 'authenticated',
      email: account.email,
      email_confirmed_at: '2026-01-01T00:00:00.000Z',
      confirmed_at: '2026-01-01T00:00:00.000Z',
      user_metadata: {
        full_name: account.displayName,
        name: account.displayName,
      },
      app_metadata: { provider: 'email', providers: ['email'] },
      created_at: '2026-01-01T00:00:00.000Z',
    }
  }

  private async handleSupabaseRoute(route: Route): Promise<void> {
    const req = route.request()
    if (req.method().toUpperCase() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS',
          'access-control-allow-headers': '*',
          'access-control-expose-headers': 'content-range',
        },
        body: '',
      })
      return
    }
    const url = new URL(req.url())
    const pathname = url.pathname

    if (pathname.startsWith('/auth/v1/')) {
      await this.handleAuth(route, url)
      return
    }
    if (pathname.startsWith('/rest/v1/rpc/')) {
      await this.handleRpc(route, url)
      return
    }
    if (pathname.startsWith('/rest/v1/')) {
      await this.handleRestTable(route, url)
      return
    }
    if (pathname.startsWith('/storage/v1/')) {
      await this.handleStorage(route, url)
      return
    }
    await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Not found' }) })
  }

  private async handleAuth(route: Route, url: URL): Promise<void> {
    const req = route.request()
    const method = req.method().toUpperCase()

    if (url.pathname === '/auth/v1/token' && method === 'POST') {
      if (this.state.faults.loginDelayMs > 0) {
        await new Promise((r) => setTimeout(r, this.state.faults.loginDelayMs))
      }
      const grantType = url.searchParams.get('grant_type')
      const body = (req.postDataJSON() ?? {}) as Record<string, string>

      if (grantType === 'password') {
        const email = (body.email ?? '').trim().toLowerCase()
        const password = body.password ?? ''
        const account = [...this.state.accounts.values()].find(
          (a) => a.email.toLowerCase() === email && a.password === password
        )
        if (!account) {
          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({
              error: 'invalid_grant',
              error_description: 'Invalid login credentials',
              code: 'invalid_credentials',
              msg: 'Invalid login credentials',
            }),
          })
          return
        }

        const accessToken = `isolated-access-${account.id}-${this.nextSeq()}`
        const refreshToken = `isolated-refresh-${account.id}-${this.nextSeq()}`
        const expiresIn = 3600
        const expiresAt = Math.floor(Date.now() / 1000) + expiresIn
        this.state.sessionsByToken.set(accessToken, {
          accessToken,
          refreshToken,
          userId: account.id,
          expiresAt,
          revoked: false,
        })

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            access_token: accessToken,
            token_type: 'bearer',
            expires_in: expiresIn,
            expires_at: expiresAt,
            refresh_token: refreshToken,
            user: this.toSupabaseUser(account),
          }),
        })
        return
      }

      if (grantType === 'refresh_token') {
        const refresh = body.refresh_token
        const existing = [...this.state.sessionsByToken.values()].find(
          (s) => s.refreshToken === refresh && !s.revoked
        )
        if (!existing) {
          await route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'invalid_grant', msg: 'Invalid Refresh Token' }),
          })
          return
        }
        const account = this.state.accounts.get(existing.userId)!
        const newAccess = `isolated-access-${account.id}-${this.nextSeq()}`
        const newRefresh = `isolated-refresh-${account.id}-${this.nextSeq()}`
        const expiresAt = Math.floor(Date.now() / 1000) + 3600
        this.state.sessionsByToken.set(newAccess, {
          accessToken: newAccess,
          refreshToken: newRefresh,
          userId: account.id,
          expiresAt,
          revoked: false,
        })
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            access_token: newAccess,
            token_type: 'bearer',
            expires_in: 3600,
            expires_at: expiresAt,
            refresh_token: newRefresh,
            user: this.toSupabaseUser(account),
          }),
        })
        return
      }
    }

    if (url.pathname === '/auth/v1/user' && method === 'GET') {
      const auth = this.getSessionFromRequest(route)
      if (!auth) {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Invalid JWT', status: 401 }),
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(this.toSupabaseUser(auth.account)),
      })
      return
    }

    if (url.pathname === '/auth/v1/logout' && method === 'POST') {
      const auth = this.getSessionFromRequest(route)
      if (auth) {
        auth.session.revoked = true
      }
      await route.fulfill({ status: 204, body: '' })
      return
    }

    await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Auth endpoint not mocked' }) })
  }

  private async handleRpc(route: Route, url: URL): Promise<void> {
    const auth = this.getSessionFromRequest(route)
    if (!auth) {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ code: '42501', message: 'Authentication required' }),
      })
      return
    }

    const fnName = url.pathname.replace('/rest/v1/rpc/', '')
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>

    if (fnName === 'get_my_role') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(auth.account.role),
      })
      return
    }

    if (fnName === 'admin_workspace_overview' || fnName === 'admin_list_profiles') {
      if (auth.account.role !== 'admin') {
        this.state.metrics.adminRpcDeniedCount += 1
        await route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ code: '42501', message: 'Admin privileges required.' }),
        })
        return
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) })
      return
    }

    if (fnName === 'save_financial_scenario_revision') {
      this.state.metrics.financialSaveRpcRequests += 1
      if (this.state.faults.delayNextFinancialSaveMs > 0) {
        const delay = this.state.faults.delayNextFinancialSaveMs
        this.state.faults.delayNextFinancialSaveMs = 0
        await new Promise((r) => setTimeout(r, delay))
      }

      if (this.state.faults.forceConcurrentEditOnce) {
        this.state.faults.forceConcurrentEditOnce = false
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            code: '40001',
            message: 'CONCURRENT_EDIT: Scenario was modified in another session. Reload before saving.',
          }),
        })
        return
      }

      const idemKey = String(body.p_idempotency_key ?? '').trim()
      if (idemKey) {
        const existing = this.state.revisions.find(
          (r) => r.owner_id === auth.account.id && r.idempotency_key === idemKey
        )
        if (existing) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify([
              {
                scenario_id: existing.scenario_id,
                revision_id: existing.revision_id,
                revision_number: existing.revision_number,
                owner_id: existing.owner_id,
                created_at: existing.created_at,
                inputs: existing.inputs,
                outputs: existing.outputs,
                replayed: true,
              },
            ]),
          })
          return
        }
      }

      const projectId = String(body.p_project_id)
      const project = this.state.projects.find(
        (p) => p.id === projectId && p.owner_id === auth.account.id && p.status === 'active'
      )
      if (!project) {
        await route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ code: '42501', message: 'Target project not found, archived, or owned by another user' }),
        })
        return
      }

      const method = String(body.p_method)
      const rawInputs = (body.p_inputs ?? {}) as Record<string, unknown>
      const now = new Date().toISOString()
      const outputs = buildIsolatedNpvOutputs(method, rawInputs, now)

      let scenarioId = body.p_scenario_id ? String(body.p_scenario_id) : null
      let nextRev = 1
      if (scenarioId) {
        const sc = this.state.scenarios.find(
          (s) => s.id === scenarioId && s.owner_id === auth.account.id && s.status === 'active'
        )
        if (!sc) {
          await route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify({ code: '42501', message: 'Scenario not found, archived, or owned by another user' }),
          })
          return
        }
        const expected = body.p_expected_revision_num
        if (expected !== null && expected !== undefined && Number(sc.current_revision_num) !== Number(expected)) {
          await route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({
              code: '40001',
              message: `CONCURRENT_EDIT: Scenario was modified in another session (expected revision ${expected}, current revision ${sc.current_revision_num}). Reload before saving.`,
            }),
          })
          return
        }
        sc.name = String(body.p_name)
        sc.description = String(body.p_description ?? '')
        sc.current_revision_num = Number(sc.current_revision_num) + 1
        nextRev = Number(sc.current_revision_num)
        // Update current_revision_num on view rows for this scenario while preserving each revision's immutable inputs/outputs
        for (const r of this.state.revisions) {
          if (r.scenario_id === scenarioId) {
            r.current_revision_num = nextRev
            r.scenario_name = sc.name
          }
        }
      } else {
        scenarioId = makeUuid('bbbbbbbb-2000', this.nextSeq())
        this.state.scenarios.push({
          id: scenarioId,
          owner_id: auth.account.id,
          project_id: projectId,
          name: String(body.p_name),
          description: String(body.p_description ?? ''),
          status: 'active',
          current_revision_num: 1,
          created_at: now,
        })
      }

      const revId = makeUuid('cccccccc-3000', this.nextSeq())
      const canonicalInputs = {
        domain: 'financial_planning',
        method,
        method_version: outputs.method_version,
        ...rawInputs,
      }
      const revRow = {
        revision_id: revId,
        scenario_id: scenarioId,
        project_id: projectId,
        project_name: String(project.name),
        owner_id: auth.account.id,
        created_by: auth.account.id,
        scenario_name: String(body.p_name),
        scenario_description: String(body.p_description ?? ''),
        scenario_status: 'active',
        current_revision_num: nextRev,
        revision_number: nextRev,
        change_summary: String(body.p_change_summary ?? ''),
        idempotency_key: idemKey || null,
        created_at: now,
        method,
        method_version: outputs.method_version,
        currency: outputs.currency,
        npv: outputs.npv,
        rnpv: outputs.rnpv,
        inputs: canonicalInputs,
        outputs,
      }
      this.state.revisions.push(revRow)

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            scenario_id: scenarioId,
            revision_id: revId,
            revision_number: nextRev,
            owner_id: auth.account.id,
            created_at: now,
            inputs: canonicalInputs,
            outputs,
            replayed: false,
          },
        ]),
      })
      return
    }

    if (fnName === 'duplicate_financial_scenario') {
      const sourceScenarioId = String(body.p_source_scenario_id)
      const sourceRevId = body.p_source_revision_id ? String(body.p_source_revision_id) : null
      const src = this.state.revisions.find(
        (r) =>
          r.owner_id === auth.account.id &&
          r.scenario_id === sourceScenarioId &&
          (!sourceRevId || r.revision_id === sourceRevId)
      )
      if (!src) {
        await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'P0002', message: 'Source revision not found' }) })
        return
      }
      const newScenarioId = makeUuid('bbbbbbbb-2000', this.nextSeq())
      const newRevId = makeUuid('cccccccc-3000', this.nextSeq())
      const now = new Date().toISOString()
      const newName = String(body.p_new_name || `${src.scenario_name} (Copy)`)
      this.state.scenarios.push({
        id: newScenarioId,
        owner_id: auth.account.id,
        project_id: src.project_id,
        name: newName,
        description: src.scenario_description,
        status: 'active',
        current_revision_num: 1,
        created_at: now,
      })
      const dupInputs = {
        ...(src.inputs as Record<string, unknown>),
        duplicated_from_scenario_id: src.scenario_id,
        duplicated_from_revision_num: src.revision_number,
      }
      const dupRow = {
        ...src,
        revision_id: newRevId,
        scenario_id: newScenarioId,
        scenario_name: newName,
        scenario_status: 'active',
        current_revision_num: 1,
        revision_number: 1,
        created_at: now,
        inputs: dupInputs,
      }
      this.state.revisions.push(dupRow)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            scenario_id: newScenarioId,
            revision_id: newRevId,
            revision_number: 1,
            owner_id: auth.account.id,
            created_at: now,
            inputs: dupInputs,
            outputs: src.outputs,
            replayed: false,
          },
        ]),
      })
      return
    }

    if (fnName === 'archive_financial_scenario') {
      const scenarioId = String(body.p_scenario_id)
      const sc = this.state.scenarios.find((s) => s.id === scenarioId && s.owner_id === auth.account.id)
      if (!sc || sc.status !== 'active') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(false) })
        return
      }
      sc.status = 'archived'
      for (const r of this.state.revisions) {
        if (r.scenario_id === scenarioId) r.scenario_status = 'archived'
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(true) })
      return
    }

    if (fnName === 'archive_project') {
      const projectId = String(body.p_project_id)
      const proj = this.state.projects.find((p) => p.id === projectId && p.owner_id === auth.account.id)
      if (!proj) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(false) })
        return
      }
      proj.status = 'archived'
      for (const s of this.state.scenarios) {
        if (s.project_id === projectId) s.status = 'archived'
      }
      for (const r of this.state.revisions) {
        if (r.project_id === projectId) r.scenario_status = 'archived'
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(true) })
      return
    }

    await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: `Unknown RPC ${fnName}` }) })
  }

  private applyFilters(rows: Array<Record<string, unknown>>, url: URL): Array<Record<string, unknown>> {
    let result = rows.slice()
    for (const [key, val] of url.searchParams.entries()) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(key)) continue
      if (key === 'or') {
        // Match requested columns inside PostgREST or=(col1.ilike.%q%,col2.ilike.%q%)
        const m = /ilike\.%([^%]+)%/.exec(val)
        if (m) {
          const needle = m[1].toLowerCase()
          const cols = [...val.matchAll(/([a-z_]+)\.ilike\./g)].map((hit) => hit[1])
          const fields = cols.length > 0 ? cols : ['scenario_name', 'change_summary']
          result = result.filter((r) =>
            fields.some((field) => String(r[field] ?? '').toLowerCase().includes(needle))
          )
        }
        continue
      }
      if (val.startsWith('eq.')) {
        const expected = val.slice(3)
        result = result.filter((r) => String(r[key] ?? '') === expected)
      } else if (val.startsWith('ilike.')) {
        const expected = val.slice(6).replace(/%/g, '').toLowerCase()
        result = result.filter((r) => String(r[key] ?? '').toLowerCase() === expected)
      } else if (val.startsWith('in.(') && val.endsWith(')')) {
        const list = val.slice(4, -1).split(',').map((s) => s.trim())
        result = result.filter((r) => list.includes(String(r[key] ?? '')))
      } else if (val.startsWith('gte.')) {
        const bound = val.slice(4)
        result = result.filter((r) => String(r[key] ?? '') >= bound)
      } else if (val.startsWith('lte.')) {
        const bound = val.slice(4)
        result = result.filter((r) => String(r[key] ?? '') <= bound)
      }
    }

    const orderParam = url.searchParams.get('order')
    if (orderParam) {
      const clauses = orderParam.split(',').map((part) => {
        const [col, dir] = part.split('.')
        return { col, desc: dir === 'desc' }
      })
      result.sort((a, b) => {
        for (const { col, desc } of clauses) {
          const va = a[col]
          const vb = b[col]
          if (va === vb) continue
          if (typeof va === 'number' && typeof vb === 'number') return desc ? vb - va : va - vb
          const cmp = String(vb ?? '').localeCompare(String(va ?? ''))
          if (cmp !== 0) return desc ? cmp : -cmp
        }
        return 0
      })
    }
    return result
  }

  private async fulfillPostgrestSelect(
    route: Route,
    rows: Array<Record<string, unknown>>,
    method: string
  ): Promise<void> {
    const reqHeaders = route.request().headers()
    const accept = reqHeaders['accept'] || ''
    const isSingleObject = accept.includes('application/vnd.pgrst.object+json')
    const rangeHeader = reqHeaders['range']
    const reqUrl = new URL(route.request().url())
    const offsetParam = reqUrl.searchParams.get('offset')
    const limitParam = reqUrl.searchParams.get('limit')
    const total = rows.length

    let sliced = rows
    let start = 0
    if (rangeHeader) {
      const m = /^(\d+)-(\d+)$/.exec(rangeHeader)
      if (m) {
        start = Number(m[1])
        const end = Number(m[2])
        sliced = rows.slice(start, end + 1)
      }
    } else if (offsetParam !== null || limitParam !== null) {
      start = offsetParam !== null ? Math.max(0, Number(offsetParam)) : 0
      const limitVal = limitParam !== null ? Math.max(0, Number(limitParam)) : total
      sliced = rows.slice(start, start + limitVal)
    }

    const contentRange = sliced.length === 0 ? `*/${total}` : `${start}-${start + sliced.length - 1}/${total}`

    const corsHeaders = {
      'content-range': contentRange,
      'access-control-allow-origin': '*',
      'access-control-expose-headers': 'content-range',
    }

    if (method === 'HEAD') {
      await route.fulfill({
        status: 200,
        headers: corsHeaders,
        body: '',
      })
      return
    }

    if (isSingleObject) {
      if (sliced.length === 0) {
        await route.fulfill({
          status: 406,
          contentType: 'application/json',
          headers: corsHeaders,
          body: JSON.stringify({
            code: 'PGRST116',
            details: 'The result contains 0 rows',
            hint: null,
            message: 'JSON object requested, multiple (or no) rows returned',
          }),
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify(sliced[0]),
      })
      return
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: corsHeaders,
      body: JSON.stringify(sliced),
    })
  }

  private async handleRestTable(route: Route, url: URL): Promise<void> {
    const auth = this.getSessionFromRequest(route)
    if (!auth) {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ code: '42501', message: 'Authentication required' }),
      })
      return
    }

    const table = url.pathname.replace('/rest/v1/', '')
    const method = route.request().method().toUpperCase()
    const uid = auth.account.id

    // Admin-only tables deny researchers
    if (table === 'audit_events' || table === 'contact_subscriptions') {
      if (auth.account.role !== 'admin') {
        await route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ code: '42501', message: 'Admin privileges required.' }),
        })
        return
      }
      await this.fulfillPostgrestSelect(route, [], method)
      return
    }

    if (table === 'profiles') {
      if (method === 'GET' || method === 'HEAD') {
        const row = {
          id: auth.account.id,
          display_name: auth.account.displayName,
          organization: auth.account.organization,
          job_title: auth.account.jobTitle,
          avatar_path: null,
        }
        await this.fulfillPostgrestSelect(route, this.applyFilters([row], url), method)
        return
      }
      if (method === 'PATCH') {
        const patch = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
        if (typeof patch.display_name === 'string') auth.account.displayName = patch.display_name
        if (patch.organization !== undefined) auth.account.organization = String(patch.organization ?? '')
        if (patch.job_title !== undefined) auth.account.jobTitle = String(patch.job_title ?? '')
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) })
        return
      }
    }

    if (table === 'projects') {
      if (method === 'GET' || method === 'HEAD') {
        const owned = this.state.projects.filter((p) => p.owner_id === uid)
        await this.fulfillPostgrestSelect(route, this.applyFilters(owned, url), method)
        return
      }
      if (method === 'POST') {
        const payload = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
        const now = new Date().toISOString()
        const row = {
          id: makeUuid('aaaaaaaa-1000', this.nextSeq()),
          owner_id: uid,
          name: String(payload.name ?? ''),
          description: String(payload.description ?? ''),
          status: 'active',
          idempotency_key: payload.idempotency_key ?? null,
          created_at: now,
          updated_at: now,
        }
        this.state.projects.push(row)
        await this.fulfillPostgrestSelect(route, [row], 'POST')
        return
      }
    }

    if (table === 'scenarios') {
      const owned = this.state.scenarios.filter((s) => s.owner_id === uid)
      await this.fulfillPostgrestSelect(route, this.applyFilters(owned, url), method)
      return
    }

    if (table === 'scenario_revisions') {
      const owned = this.state.revisions.filter((r) => r.owner_id === uid)
      await this.fulfillPostgrestSelect(route, this.applyFilters(owned, url), method)
      return
    }

    if (table === 'financial_revision_history_v') {
      const owned = this.state.revisions.filter((r) => r.owner_id === uid)
      await this.fulfillPostgrestSelect(route, this.applyFilters(owned, url), method)
      return
    }

    if (table === 'scenario_latest_revision_v') {
      const ownedScenarios = this.state.scenarios.filter((s) => s.owner_id === uid)
      const viewRows = ownedScenarios.map((s) => {
        const matchingRevs = this.state.revisions.filter(
          (r) =>
            r.owner_id === uid &&
            r.scenario_id === s.id &&
            Number(r.revision_number) === Number(s.current_revision_num)
        )
        const latestRev = matchingRevs[matchingRevs.length - 1] ?? null
        return {
          scenario_id: s.id,
          owner_id: s.owner_id,
          project_id: s.project_id,
          name: s.name,
          description: s.description ?? '',
          status: s.status,
          current_revision_num: s.current_revision_num,
          created_at: s.created_at,
          updated_at: s.updated_at ?? s.created_at,
          archived_at: s.archived_at ?? null,
          latest_revision_id: latestRev?.revision_id ?? null,
          latest_inputs: latestRev?.inputs ?? null,
          latest_outputs: latestRev?.outputs ?? null,
          latest_change_summary: latestRev?.change_summary ?? null,
          latest_revision_created_at: latestRev?.created_at ?? null,
        }
      })
      await this.fulfillPostgrestSelect(route, this.applyFilters(viewRows, url), method)
      return
    }

    if (table === 'notes') {
      if (method === 'GET' || method === 'HEAD') {
        const owned = this.state.notes.filter((n) => n.owner_id === uid)
        await this.fulfillPostgrestSelect(route, this.applyFilters(owned, url), method)
        return
      }
      if (method === 'POST') {
        const payload = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
        const now = new Date().toISOString()
        const row = {
          id: makeUuid('eeeeeeee-5000', this.nextSeq()),
          owner_id: uid,
          scenario_id: payload.scenario_id ?? null,
          body: String(payload.body ?? ''),
          created_at: now,
          updated_at: now,
        }
        this.state.notes.push(row)
        await this.fulfillPostgrestSelect(route, [row], 'POST')
        return
      }
      if (method === 'DELETE') {
        const idEq = url.searchParams.get('id')?.replace(/^eq\./, '')
        this.state.notes = this.state.notes.filter((n) => !(n.owner_id === uid && n.id === idEq))
        await route.fulfill({ status: 204, body: '' })
        return
      }
    }

    if (table === 'tags') {
      if (method === 'GET' || method === 'HEAD') {
        const owned = this.state.tags.filter((t) => t.owner_id === uid)
        await this.fulfillPostgrestSelect(route, this.applyFilters(owned, url), method)
        return
      }
      if (method === 'POST') {
        const payload = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
        const row = {
          id: makeUuid('ffffffff-6000', this.nextSeq()),
          owner_id: uid,
          name: String(payload.name ?? ''),
          color: payload.color ?? null,
        }
        this.state.tags.push(row)
        await this.fulfillPostgrestSelect(route, [row], 'POST')
        return
      }
    }

    if (table === 'scenario_tags') {
      if (method === 'GET' || method === 'HEAD') {
        const owned = this.state.scenarioTags.filter((t) => t.owner_id === uid)
        await this.fulfillPostgrestSelect(route, this.applyFilters(owned, url), method)
        return
      }
      if (method === 'POST') {
        const payload = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
        const exists = this.state.scenarioTags.some(
          (l) => l.scenario_id === payload.scenario_id && l.tag_id === payload.tag_id
        )
        if (!exists) {
          this.state.scenarioTags.push({
            owner_id: uid,
            scenario_id: payload.scenario_id,
            tag_id: payload.tag_id,
          })
        }
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify([]) })
        return
      }
      if (method === 'DELETE') {
        const scId = url.searchParams.get('scenario_id')?.replace(/^eq\./, '')
        const tagId = url.searchParams.get('tag_id')?.replace(/^eq\./, '')
        this.state.scenarioTags = this.state.scenarioTags.filter(
          (l) => !(l.owner_id === uid && l.scenario_id === scId && l.tag_id === tagId)
        )
        await route.fulfill({ status: 204, body: '' })
        return
      }
    }

    if (table === 'report_metadata') {
      if (method === 'GET' || method === 'HEAD') {
        const owned = this.state.reports.filter((r) => r.owner_id === uid)
        await this.fulfillPostgrestSelect(route, this.applyFilters(owned, url), method)
        return
      }
      if (method === 'POST') {
        const payload = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
        const row = {
          id: makeUuid('dddddddd-4000', this.nextSeq()),
          owner_id: uid,
          project_id: payload.project_id ?? null,
          scenario_id: payload.scenario_id ?? null,
          title: String(payload.title ?? ''),
          report_type: String(payload.report_type ?? ''),
          storage_bucket: String(payload.storage_bucket ?? 'reports'),
          storage_path: String(payload.storage_path ?? ''),
          mime_type: String(payload.mime_type ?? 'application/octet-stream'),
          byte_size: Number(payload.byte_size ?? 0),
          sha256_checksum: payload.sha256_checksum ?? null,
          created_at: new Date().toISOString(),
        }
        this.state.reports.push(row)
        await this.fulfillPostgrestSelect(route, [row], 'POST')
        return
      }
    }

    if (table === 'risk_register_items') {
      if (method === 'GET' || method === 'HEAD') {
        const owned = this.state.risks.filter((r) => r.owner_id === uid)
        await this.fulfillPostgrestSelect(route, this.applyFilters(owned, url), method)
        return
      }
      if (method === 'POST') {
        if (this.state.faults.forceRiskSaveErrorOnce) {
          this.state.faults.forceRiskSaveErrorOnce = false
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ code: '50000', message: 'Simulated database persistence failure.' }),
          })
          return
        }
        const payload = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
        const now = new Date().toISOString()
        const prob = Number(payload.probability)
        const impact = Number(payload.impact)
        const row = {
          id: makeUuid('11111111-7000', this.nextSeq()),
          owner_id: uid,
          project_id: payload.project_id ?? null,
          title: String(payload.title ?? ''),
          category: String(payload.category ?? 'Execution'),
          severity: String(payload.severity ?? 'medium'),
          probability: prob,
          impact,
          score: prob * impact,
          status: String(payload.status ?? 'Open'),
          due_quarter: String(payload.due_quarter ?? ''),
          description: String(payload.description ?? ''),
          mitigation: String(payload.mitigation ?? ''),
          created_at: now,
          updated_at: now,
        }
        this.state.risks.push(row)
        await this.fulfillPostgrestSelect(route, [row], 'POST')
        return
      }
      if (method === 'PATCH') {
        const idEq = url.searchParams.get('id')?.replace(/^eq\./, '')
        const patch = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
        const target = this.state.risks.find((r) => r.owner_id === uid && r.id === idEq)
        if (!target) {
          await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Risk not found' }) })
          return
        }
        Object.assign(target, patch, { updated_at: new Date().toISOString() })
        target.score = Number(target.probability) * Number(target.impact)
        await this.fulfillPostgrestSelect(route, [target], 'PATCH')
        return
      }
      if (method === 'DELETE') {
        const idEq = url.searchParams.get('id')?.replace(/^eq\./, '')
        this.state.risks = this.state.risks.filter((r) => !(r.owner_id === uid && r.id === idEq))
        await route.fulfill({ status: 204, body: '' })
        return
      }
    }

    if (table === 'roadmap_milestones') {
      if (method === 'GET' || method === 'HEAD') {
        const owned = this.state.milestones.filter((m) => m.owner_id === uid)
        await this.fulfillPostgrestSelect(route, this.applyFilters(owned, url), method)
        return
      }
      if (method === 'POST') {
        const payload = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
        const now = new Date().toISOString()
        const row = {
          id: makeUuid('22222222-8000', this.nextSeq()),
          owner_id: uid,
          project_id: payload.project_id ?? null,
          phase_name: String(payload.phase_name ?? 'Foundation'),
          phase_years: String(payload.phase_years ?? 'Y1'),
          phase_color: String(payload.phase_color ?? '#2563EB'),
          budget_musd: Number(payload.budget_musd ?? 0),
          year: Number(payload.year ?? 1),
          quarter: String(payload.quarter ?? 'Q1'),
          title: String(payload.title ?? ''),
          description: String(payload.description ?? ''),
          kpi: String(payload.kpi ?? ''),
          status: String(payload.status ?? 'Planned'),
          created_at: now,
          updated_at: now,
        }
        this.state.milestones.push(row)
        await this.fulfillPostgrestSelect(route, [row], 'POST')
        return
      }
      if (method === 'PATCH') {
        const idEq = url.searchParams.get('id')?.replace(/^eq\./, '')
        const patch = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
        const target = this.state.milestones.find((m) => m.owner_id === uid && m.id === idEq)
        if (!target) {
          await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Milestone not found' }) })
          return
        }
        Object.assign(target, patch, { updated_at: new Date().toISOString() })
        await this.fulfillPostgrestSelect(route, [target], 'PATCH')
        return
      }
      if (method === 'DELETE') {
        const idEq = url.searchParams.get('id')?.replace(/^eq\./, '')
        this.state.milestones = this.state.milestones.filter((m) => !(m.owner_id === uid && m.id === idEq))
        await route.fulfill({ status: 204, body: '' })
        return
      }
    }

    if (table === 'compound_comparisons') {
      if (method === 'GET' || method === 'HEAD') {
        const owned = this.state.comparisons.filter((c) => c.owner_id === uid)
        await this.fulfillPostgrestSelect(route, this.applyFilters(owned, url), method)
        return
      }
      if (method === 'POST') {
        const payload = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
        const now = new Date().toISOString()
        const row = {
          id: makeUuid('33333333-9000', this.nextSeq()),
          owner_id: uid,
          project_id: payload.project_id ?? null,
          name: String(payload.name ?? ''),
          therapeutic_area: String(payload.therapeutic_area ?? 'oncology'),
          compound_a: payload.compound_a,
          compound_b: payload.compound_b,
          notes: String(payload.notes ?? ''),
          created_at: now,
          updated_at: now,
        }
        this.state.comparisons.push(row)
        await this.fulfillPostgrestSelect(route, [row], 'POST')
        return
      }
      if (method === 'DELETE') {
        const idEq = url.searchParams.get('id')?.replace(/^eq\./, '')
        this.state.comparisons = this.state.comparisons.filter((c) => !(c.owner_id === uid && c.id === idEq))
        await route.fulfill({ status: 204, body: '' })
        return
      }
    }

    if (table === 'run_history') {
      await this.fulfillPostgrestSelect(route, [], method)
      return
    }

    await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: `Table ${table} not mocked` }) })
  }

  private async handleStorage(route: Route, url: URL): Promise<void> {
    const req = route.request()
    const method = req.method().toUpperCase()
    const auth = this.getSessionFromRequest(route)

    // Track any unexpected signed URL requests
    if (url.pathname.includes('/storage/v1/object/sign/')) {
      this.state.metrics.signedUrlRequests += 1
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Signed URL generation is not expected in private Blob download flow.' }),
      })
      return
    }

    if (!auth) {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: '401', error: 'Unauthorized', message: 'Invalid JWT' }),
      })
      return
    }

    // Match /storage/v1/object/reports/<path> or /storage/v1/object/authenticated/reports/<path>
    const pathMatch = /^\/storage\/v1\/object\/(?:authenticated\/)?reports\/(.+)$/.exec(url.pathname)
    if (!pathMatch) {
      await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Bucket not found' }) })
      return
    }
    const objectPath = decodeURIComponent(pathMatch[1])

    // Enforce owner-scoped storage namespace matching RLS policy
    if (!objectPath.startsWith(`${auth.account.id}/`) || objectPath.includes('..')) {
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: '403', error: 'Forbidden', message: 'Access denied' }),
      })
      return
    }

    if (method === 'POST' || method === 'PUT') {
      const buf = req.postDataBuffer() ?? Buffer.from('')
      const contentType = req.headers()['content-type'] || 'application/octet-stream'
      // Supabase JS v2 browser upload may send multipart/form-data OR raw body
      let rawBytes = buf
      if (contentType.startsWith('multipart/form-data')) {
        const boundaryMatch = /boundary=([^\s;]+)/i.exec(contentType)
        if (boundaryMatch) {
          const rawStr = buf.toString('utf8')
          const parts = rawStr.split(`--${boundaryMatch[1]}`)
          for (const part of parts) {
            const sepIdx = part.indexOf('\r\n\r\n')
            if (sepIdx !== -1 && part.includes('name=""')) {
              const payload = part.slice(sepIdx + 4).replace(/\r\n$/, '')
              rawBytes = Buffer.from(payload, 'utf8')
              break
            }
          }
        }
      }
      this.state.storageObjects.set(objectPath, {
        bytes: rawBytes,
        contentType: contentType.startsWith('multipart/') ? 'application/octet-stream' : contentType,
      })
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ Key: `reports/${objectPath}`, Id: makeUuid('99999999-1000', this.nextSeq()) }),
      })
      return
    }

    if (method === 'GET') {
      this.state.metrics.storageDownloadRequests += 1
      if (this.state.faults.delayNextStorageDownloadMs > 0) {
        const delay = this.state.faults.delayNextStorageDownloadMs
        this.state.faults.delayNextStorageDownloadMs = 0
        await new Promise((r) => setTimeout(r, delay))
      }
      if (this.state.faults.unauthorizedNextStorageDownload) {
        this.state.faults.unauthorizedNextStorageDownload = false
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: '401', error: 'Unauthorized', message: 'Session expired' }),
        })
        return
      }
      if (this.state.faults.missingNextStorageDownload) {
        this.state.faults.missingNextStorageDownload = false
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: '404', error: 'not_found', message: 'Object not found' }),
        })
        return
      }
      const stored = this.state.storageObjects.get(objectPath)
      if (!stored) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: '404', error: 'not_found', message: 'Object not found' }),
        })
        return
      }
      if (this.state.faults.corruptNextStorageDownload) {
        this.state.faults.corruptNextStorageDownload = false
        await route.fulfill({
          status: 200,
          contentType: stored.contentType,
          body: Buffer.from('CORRUPTED_BYTES_TAMPERED_IN_TRANSIT', 'utf8'),
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: stored.contentType,
        body: stored.bytes,
      })
      return
    }

    await route.fulfill({ status: 405, contentType: 'application/json', body: JSON.stringify({ message: 'Method not allowed' }) })
  }
}
