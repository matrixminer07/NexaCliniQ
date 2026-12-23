import { z } from 'zod'
import { clearAuthSession, getAuthToken, getRefreshToken, setAccessToken, setRefreshToken } from '@/auth'
import {
  AdapterError,
  adminAnalyticsStatsSchema,
  analysisResponseSchema,
  competitiveLandscapeSchema,
  contactResponseSchema,
  counterfactualResponseSchema,
  createHttpClient,
  createSupabaseAdapter,
  executiveSummaryDataSchema,
  financialDetailResponseSchema,
  formatUserError,
  historyListSchema,
  marketDataResponseSchema,
  marketSizingResponseSchema,
  partnershipsResponseSchema,
  predictionResponseSchema,
  readAppConfig,
  regulatoryTimelineResponseSchema,
  riskRegisterDataResponseSchema,
  riskRegisterResponseSchema,
  roadmapDataResponseSchema,
  roadmapResponseSchema,
  scenariosListSchema,
  strategyFeedSchema,
  strategyOptionsResponseSchema,
  type AdminAnalyticsStats,
  type AnalysisResponse,
  type ExecutiveSummaryData,
  type FinancialDetailResponse,
  type MarketDataResponse,
  type RiskRegisterDataResponse,
  type RiskRegisterDataRow,
  type RoadmapDataResponse,
  type StrategyFeedOption,
} from '@/adapters'
import { sharedApiClient } from '@/lib/safeApi'
import type {
  CompetitiveLandscape,
  CounterfactualResponse,
  FeatureSet,
  HistoryRecord,
  MarketSizingResponse,
  PartnershipItem,
  PredictionResponse,
  RegulatoryMilestone,
  RiskRegisterResponse,
  RoadmapPhase,
  Scenario,
  StrategyOptionsResponse,
  TherapeuticArea,
} from '@/types'

export type {
  AdminAnalyticsStats,
  AnalysisResponse,
  ExecutiveSummaryData,
  FinancialDetailResponse,
  MarketDataResponse,
  RiskRegisterDataResponse,
  RiskRegisterDataRow,
  RoadmapDataResponse,
  StrategyFeedOption,
}

export type AdminUserQuery = {
  limit?: number
  offset?: number
  role?: 'admin' | 'researcher' | 'viewer' | 'all'
  search?: string
}

export type AdminAuditQuery = {
  limit?: number
  offset?: number
  method?: string
  status?: string | number
  path?: string
  requestId?: string
}

export type AdminApprovalDecision = 'approved' | 'rejected'

export type AdminModelAnalytics = {
  latest: Record<string, unknown>
  history: Array<Record<string, unknown>>
  drift_alerts: Array<Record<string, unknown>>
  summary: {
    versions_tracked: number
    drift_alert_count_30d: number
  }
}

export type AdminControlApproval = {
  id: string
  title: string
  category: string
  status: string
  requested_by: string
  requested_at: string
  reviewed_by?: string
  reviewed_at?: string
  reason?: string
}

export type AdminFeatureFlag = {
  key: string
  enabled: boolean
  description?: string
}

const config = readAppConfig()

export const appConfig = config

export const supabaseAdapter = createSupabaseAdapter({
  config: config.supabase,
  getAccessToken: () => getAuthToken(),
})

let refreshInFlight: Promise<string | null> | null = null

const userRoleSchema = z.enum(['admin', 'researcher', 'viewer'])

const authUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string().optional(),
  picture: z.string().optional(),
  role: userRoleSchema.optional(),
})

const tokenResponseSchema = z.object({
  access_token: z.string().optional(),
  token: z.string().optional(),
  refresh_token: z.string().optional(),
  user: authUserSchema.optional(),
  mfa_required: z.boolean().optional(),
  mfa_session_token: z.string().optional(),
})

const adminControlApprovalSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.string(),
  status: z.string(),
  requested_by: z.string(),
  requested_at: z.string(),
  reviewed_by: z.string().optional(),
  reviewed_at: z.string().optional(),
  reason: z.string().optional(),
})

const adminFeatureFlagSchema = z.object({
  key: z.string(),
  enabled: z.boolean(),
  description: z.string().optional(),
})

const adminModelAnalyticsSchema = z.object({
  latest: z.record(z.string(), z.unknown()),
  history: z.array(z.record(z.string(), z.unknown())),
  drift_alerts: z.array(z.record(z.string(), z.unknown())),
  summary: z.object({
    versions_tracked: z.number(),
    drift_alert_count_30d: z.number(),
  }),
})

const genericRecordSchema = z.record(z.string(), z.unknown())

function pickAccessToken(payload: { access_token?: string; token?: string }): string {
  return payload.access_token ?? payload.token ?? ''
}

async function attemptRefreshAccessToken(): Promise<string | null> {
  if (!config.apiBaseUrl) return null
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const refreshToken = getRefreshToken()
        const response = await fetch(`${config.apiBaseUrl}/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(refreshToken ? { refresh_token: refreshToken } : {}),
        })
        if (!response.ok) {
          setAccessToken(null)
          return null
        }
        const json: unknown = await response.json()
        const raw =
          json && typeof json === 'object' && 'data' in json && (json as { data?: unknown }).data
            ? (json as { data: unknown }).data
            : json
        const parsed = tokenResponseSchema.safeParse(raw)
        if (!parsed.success) {
          setAccessToken(null)
          return null
        }
        const token = pickAccessToken(parsed.data) || null
        setAccessToken(token)
        return token
      } catch {
        setAccessToken(null)
        return null
      } finally {
        refreshInFlight = null
      }
    })()
  }
  return refreshInFlight
}

function handleUnauthorized(): void {
  clearAuthSession()
}

const adminClient = createHttpClient({
  baseUrl: config.adminBaseUrl,
  timeoutMs: 12_000,
  maxRetries: 1,
  getAuthToken: () => getAuthToken(),
  onRefreshToken: attemptRefreshAccessToken,
  onUnauthorized: handleUnauthorized,
  serviceLabel: 'NexaCliniQ Admin API',
})

const nodeClient = createHttpClient({
  baseUrl: config.nodeApiBaseUrl,
  timeoutMs: 12_000,
  maxRetries: 1,
  getAuthToken: () => getAuthToken(),
  onRefreshToken: attemptRefreshAccessToken,
  onUnauthorized: handleUnauthorized,
  serviceLabel: 'NexaCliniQ Platform API',
})

function rethrowAdapterError(error: unknown): never {
  if (error instanceof AdapterError) {
    throw error
  }
  throw new AdapterError({
    kind: 'network',
    message: formatUserError(error),
    retryable: false,
  })
}

export const api = {
  config,
  supabase: supabaseAdapter,

  cancel(requestKey: string) {
    sharedApiClient.cancelByKey(requestKey)
    adminClient.cancelByKey(requestKey)
    nodeClient.cancelByKey(requestKey)
  },

  async getGoogleOAuthState() {
    try {
      return await sharedApiClient.get(
        '/auth/google/state',
        z.object({
          configured: z.boolean().optional(),
          state: z.string().nullable(),
          expires_in: z.number(),
        }),
        { skipAuthRetry: true }
      )
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async me() {
    try {
      return await sharedApiClient.get('/auth/me', authUserSchema)
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async logout() {
    try {
      return await sharedApiClient.post(
        '/auth/logout',
        undefined,
        z.object({ success: z.boolean() }),
        { skipAuthRetry: true }
      )
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async refreshAccessToken() {
    const token = await attemptRefreshAccessToken()
    if (!token) {
      throw new AdapterError({
        kind: 'unauthorized',
        status: 401,
        message: 'Session refresh failed. Please sign in again.',
        retryable: false,
      })
    }
    return { access_token: token }
  },

  async forgotPassword(email: string) {
    try {
      return await nodeClient.post(
        '/auth/forgot-password',
        { email },
        z.object({ success: z.boolean(), message: z.string() }),
        { skipAuthRetry: true }
      )
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async loginWithGoogle(idToken: string) {
    try {
      const oauthState = await api.getGoogleOAuthState()
      if (oauthState.configured === false || !oauthState.state) {
        throw new AdapterError({
          kind: 'missing_config',
          message: 'Google sign-in is not configured.',
          actionHint: 'Use email/password sign-in or configure Google OAuth.',
          missingKeys: ['GOOGLE_CLIENT_ID'],
        })
      }
      const payload = await sharedApiClient.post(
        '/auth/google/verify',
        { idToken, state: oauthState.state },
        tokenResponseSchema,
        { skipAuthRetry: true }
      )
      if (!payload.user) {
        throw new AdapterError({
          kind: 'validation',
          message: 'Sign-in response omitted user profile details.',
        })
      }
      const token = pickAccessToken(payload)
      setAccessToken(token)
      setRefreshToken(payload.refresh_token ?? null)
      return { token, user: payload.user }
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async loginWithEmail(email: string, password: string) {
    try {
      const payload = await sharedApiClient.post(
        '/auth/login',
        { email, password },
        tokenResponseSchema,
        { skipAuthRetry: true }
      )
      if (payload.mfa_required) {
        return {
          token: '',
          user: { id: '', email },
          mfa_required: true,
          mfa_session_token: payload.mfa_session_token,
        }
      }
      if (!payload.user) {
        throw new AdapterError({
          kind: 'validation',
          message: 'Sign-in response omitted user profile details.',
        })
      }
      const token = pickAccessToken(payload)
      setAccessToken(token)
      setRefreshToken(payload.refresh_token ?? null)
      return { token, user: payload.user }
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async registerWithEmail(name: string, email: string, password: string) {
    try {
      const payload = await sharedApiClient.post(
        '/auth/register',
        { name, email, password },
        tokenResponseSchema,
        { skipAuthRetry: true }
      )
      if (!payload.user) {
        throw new AdapterError({
          kind: 'validation',
          message: 'Registration response omitted user profile details.',
        })
      }
      const token = pickAccessToken(payload)
      setAccessToken(token)
      setRefreshToken(payload.refresh_token ?? null)
      return { token, user: payload.user }
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async verifyMfaLogin(mfaSessionToken: string, code: string) {
    try {
      const payload = await sharedApiClient.post(
        '/auth/mfa/verify',
        { mfa_session_token: mfaSessionToken, code },
        tokenResponseSchema,
        { skipAuthRetry: true }
      )
      if (!payload.user) {
        throw new AdapterError({
          kind: 'validation',
          message: 'MFA response omitted user profile details.',
        })
      }
      const token = pickAccessToken(payload)
      setAccessToken(token)
      setRefreshToken(payload.refresh_token ?? null)
      return { token, user: payload.user }
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async setupMfa() {
    try {
      return await sharedApiClient.post(
        '/auth/mfa/setup',
        undefined,
        z.object({ secret: z.string(), qr_code_base64: z.string(), mfa_setup_token: z.string() })
      )
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async verifyMfaSetup(code: string, mfaSetupToken: string) {
    try {
      return await sharedApiClient.post(
        '/auth/mfa/verify-setup',
        { code, mfa_setup_token: mfaSetupToken },
        z.object({ mfa_enabled: z.boolean() })
      )
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async adminSystemHealth() {
    try {
      return await adminClient.get('/admin/system-health', genericRecordSchema, {
        requestKey: 'admin:health',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async adminListUsers(query: AdminUserQuery = {}) {
    const { limit = 50, offset = 0, role, search } = query
    const params: Record<string, string | number | undefined> = { limit, offset }
    if (role && role !== 'all') params.role = role
    if (search) params.search = search

    try {
      return await adminClient.get(
        '/admin/users',
        z.object({
          items: z.array(
            z.object({
              id: z.string(),
              email: z.string(),
              name: z.string(),
              role: userRoleSchema,
              mfa_enabled: z.boolean().optional(),
              created_at: z.string().optional(),
              last_login: z.string().nullable().optional(),
            })
          ),
          count: z.number(),
          limit: z.number(),
          offset: z.number(),
          total: z.number(),
        }),
        { params, requestKey: 'admin:users' }
      )
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async adminUpdateUserRole(userId: string, role: 'admin' | 'researcher' | 'viewer') {
    try {
      return await adminClient.patch(
        `/admin/users/${encodeURIComponent(userId)}/role`,
        { role },
        z.object({
          id: z.string(),
          email: z.string(),
          name: z.string(),
          role: userRoleSchema,
        })
      )
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async adminAuditLogs(query: AdminAuditQuery = {}) {
    const { limit = 100, offset = 0, method, status, path, requestId } = query
    const params: Record<string, string | number | undefined> = { limit, offset }
    if (method && method.toLowerCase() !== 'all') params.method = method
    if (status && status !== 'all') params.status = String(status)
    if (path) params.path = path
    if (requestId) params.request_id = requestId

    try {
      return await adminClient.get(
        '/admin/audit-logs',
        z.object({
          items: z.array(
            z.object({
              id: z.string(),
              timestamp: z.string(),
              method: z.string(),
              path: z.string(),
              status: z.number(),
              request_id: z.string().nullable().optional(),
            })
          ),
          count: z.number(),
          limit: z.number(),
          offset: z.number(),
          total: z.number(),
        }),
        { params, requestKey: 'admin:audit' }
      )
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async adminAnalyticsStats(): Promise<AdminAnalyticsStats> {
    try {
      return await adminClient.get('/admin/analytics/stats', adminAnalyticsStatsSchema, {
        requestKey: 'admin:stats',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async adminAnalyticsModels(): Promise<AdminModelAnalytics> {
    try {
      return await adminClient.get('/admin/analytics/models', adminModelAnalyticsSchema, {
        requestKey: 'admin:models-analytics',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async adminControlsOverview() {
    try {
      return await adminClient.get(
        '/admin/controls/overview',
        z.object({
          approvals: z.object({
            pending_count: z.number(),
            items: z.array(adminControlApprovalSchema),
          }),
          feature_flags: z.record(
            z.string(),
            z.object({ enabled: z.boolean(), description: z.string().optional() })
          ),
          rollback_candidates: z.array(genericRecordSchema),
        }),
        { requestKey: 'admin:controls-overview' }
      )
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async adminControlsApprovals(status?: string) {
    try {
      return await adminClient.get(
        '/admin/controls/approvals',
        z.object({ items: z.array(adminControlApprovalSchema), count: z.number() }),
        { params: status ? { status } : undefined }
      )
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async adminControlsDecision(approvalId: string, decision: AdminApprovalDecision) {
    try {
      return await adminClient.post(
        `/admin/controls/approvals/${encodeURIComponent(approvalId)}`,
        { decision },
        adminControlApprovalSchema
      )
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async adminControlsFeatureFlags() {
    try {
      return await adminClient.get(
        '/admin/controls/feature-flags',
        z.object({ items: z.array(adminFeatureFlagSchema), count: z.number() })
      )
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async adminControlsUpdateFeatureFlag(
    flagKey: string,
    payload: { enabled?: boolean; description?: string }
  ) {
    try {
      return await adminClient.patch(
        `/admin/controls/feature-flags/${encodeURIComponent(flagKey)}`,
        payload,
        adminFeatureFlagSchema
      )
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async adminControlsModels(limit = 20) {
    try {
      return await adminClient.get(
        '/admin/controls/models',
        z.object({
          items: z.array(genericRecordSchema),
          count: z.number(),
          limit: z.number(),
        }),
        { params: { limit }, requestKey: 'admin:models' }
      )
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async adminControlsRollback(version: string, reason: string) {
    try {
      return await adminClient.post(
        '/admin/controls/models/rollback',
        { version, reason },
        z.object({
          accepted: z.boolean(),
          version: z.string(),
          event: adminControlApprovalSchema,
        })
      )
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async predict(payload: FeatureSet & { compound_name?: string }): Promise<PredictionResponse> {
    try {
      return await sharedApiClient.post('/predict', payload, predictionResponseSchema, {
        requestKey: 'predict:submit',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async predictTA(payload: FeatureSet & { therapeutic_area: TherapeuticArea; compare_all?: boolean }) {
    try {
      return await sharedApiClient.post('/predict-ta', payload, genericRecordSchema)
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async predictSmiles(smiles: string, compound_name: string) {
    try {
      return await sharedApiClient.post('/predict-smiles', { smiles, compound_name }, genericRecordSchema)
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async counterfactual(payload: FeatureSet & { target_probability: number }): Promise<CounterfactualResponse> {
    try {
      return await sharedApiClient.post('/counterfactual', payload, counterfactualResponseSchema, {
        requestKey: 'predict:counterfactual',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async history(limit = 50, verdict?: string, signal?: AbortSignal): Promise<HistoryRecord[]> {
    try {
      return await sharedApiClient.get('/history', historyListSchema, {
        params: { limit, verdict },
        signal,
        requestKey: 'history:list',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async stats() {
    try {
      return await sharedApiClient.get('/stats', genericRecordSchema, {
        requestKey: 'stats',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async scenarios(signal?: AbortSignal): Promise<Scenario[]> {
    try {
      return await sharedApiClient.get('/scenarios', scenariosListSchema, {
        signal,
        requestKey: 'scenarios:list',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async saveScenario(payload: {
    name: string
    inputs: FeatureSet
    outputs: Record<string, unknown>
    tags: string[]
  }) {
    try {
      return await sharedApiClient.post('/scenarios', payload, genericRecordSchema)
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async deleteScenario(id: string) {
    try {
      return await sharedApiClient.delete(`/scenarios/${encodeURIComponent(id)}`, genericRecordSchema)
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async financialNPV(payload: Record<string, number>) {
    try {
      return await sharedApiClient.post('/financial/npv', payload, genericRecordSchema)
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async financialSensitivity(payload: Record<string, unknown>) {
    try {
      return await sharedApiClient.post('/financial/sensitivity', payload, genericRecordSchema)
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async modelInfo() {
    try {
      return await sharedApiClient.get('/model/info', genericRecordSchema)
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async strategyOptions(): Promise<StrategyOptionsResponse> {
    try {
      return await sharedApiClient.get('/strategy/options', strategyOptionsResponseSchema, {
        requestKey: 'strategy:options',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async competitiveLandscape(): Promise<CompetitiveLandscape> {
    try {
      return await sharedApiClient.get('/strategy/competitive-landscape', competitiveLandscapeSchema, {
        requestKey: 'strategy:competitive-landscape',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async regulatoryTimeline(): Promise<{ timeline: RegulatoryMilestone[] }> {
    try {
      return await sharedApiClient.get('/strategy/regulatory-timeline', regulatoryTimelineResponseSchema, {
        requestKey: 'strategy:regulatory-timeline',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async partnerships(): Promise<{ partners: PartnershipItem[] }> {
    try {
      return await sharedApiClient.get('/strategy/partnerships', partnershipsResponseSchema, {
        requestKey: 'strategy:partnerships',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async roadmap(): Promise<{ roadmap: RoadmapPhase[] }> {
    try {
      return await sharedApiClient.get('/strategy/roadmap', roadmapResponseSchema, {
        requestKey: 'strategy:roadmap',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async marketSizing(): Promise<MarketSizingResponse> {
    try {
      return await sharedApiClient.get('/strategy/market-sizing', marketSizingResponseSchema, {
        requestKey: 'strategy:market-sizing',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async riskRegister(): Promise<RiskRegisterResponse> {
    try {
      return await sharedApiClient.get('/strategy/risk-register', riskRegisterResponseSchema, {
        requestKey: 'strategy:risk-register',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async financialDetail(signal?: AbortSignal): Promise<FinancialDetailResponse> {
    try {
      return await sharedApiClient.get('/strategy/financial-detail', financialDetailResponseSchema, {
        signal,
        requestKey: 'strategy:financial-detail',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async executiveSummary(): Promise<ExecutiveSummaryData> {
    try {
      return await sharedApiClient.get('/strategy/executive-summary', executiveSummaryDataSchema, {
        requestKey: 'strategy:executive-summary',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async roadmapData(signal?: AbortSignal): Promise<RoadmapDataResponse> {
    try {
      return await sharedApiClient.get('/roadmap', roadmapDataResponseSchema, {
        signal,
        requestKey: 'data:roadmap',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async marketData(signal?: AbortSignal): Promise<MarketDataResponse> {
    try {
      return await sharedApiClient.get('/market-data', marketDataResponseSchema, {
        signal,
        requestKey: 'data:market',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async riskRegisterData(signal?: AbortSignal): Promise<RiskRegisterDataResponse> {
    try {
      return await sharedApiClient.get('/risk-register', riskRegisterDataResponseSchema, {
        signal,
        requestKey: 'data:risk-register',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async executiveSummaryData(signal?: AbortSignal): Promise<ExecutiveSummaryData> {
    try {
      return await sharedApiClient.get('/executive-summary', executiveSummaryDataSchema, {
        signal,
        requestKey: 'data:executive-summary',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async strategiesFeed(signal?: AbortSignal): Promise<{ options: StrategyFeedOption[] }> {
    try {
      return await nodeClient.get('/strategies', strategyFeedSchema, {
        signal,
        requestKey: 'landing:strategies',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async analysisFeed(payload: Record<string, string>, signal?: AbortSignal): Promise<AnalysisResponse> {
    try {
      return await nodeClient.post('/analysis', payload, analysisResponseSchema, {
        signal,
        requestKey: 'landing:analysis',
      })
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  async submitContact(payload: { name: string; email: string; company: string; message: string }) {
    try {
      return await nodeClient.post('/contact', payload, contactResponseSchema)
    } catch (error) {
      rethrowAdapterError(error)
    }
  },

  // Backward-compatible aliases tracked in docs/migration-map.md
  nexusStrategies(signal?: AbortSignal) {
    return api.strategiesFeed(signal)
  },
  nexusAnalysis(payload: Record<string, string>, signal?: AbortSignal) {
    return api.analysisFeed(payload, signal)
  },
  nexusContact(payload: { name: string; email: string; company: string; message: string }) {
    return api.submitContact(payload)
  },
}
