import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/types/supabase'
import { AdapterError, createMissingConfigError } from './errors'
import { mapPrivateReportDownloadError, verifyPrivateReportBlob } from './privateReportDownload'

export const SUPPORTED_CURRENCIES = [
  { code: 'USD', label: 'USD ($)', decimals: 2 },
  { code: 'EUR', label: 'EUR (€)', decimals: 2 },
  { code: 'GBP', label: 'GBP (£)', decimals: 2 },
  { code: 'CHF', label: 'CHF', decimals: 2 },
  { code: 'CAD', label: 'CAD ($)', decimals: 2 },
  { code: 'AUD', label: 'AUD ($)', decimals: 2 },
  { code: 'SGD', label: 'SGD ($)', decimals: 2 },
  { code: 'INR', label: 'INR (₹)', decimals: 2 },
  { code: 'JPY', label: 'JPY (¥)', decimals: 0 },
  { code: 'KRW', label: 'KRW (₩)', decimals: 0 },
] as const

export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number]['code']
export type FinancialMethod = 'simple_annual_npv' | 'legacy_ramp_npv'

export const CURRENCY_DECIMALS: Record<SupportedCurrency, number> = {
  USD: 2,
  EUR: 2,
  GBP: 2,
  CHF: 2,
  CAD: 2,
  AUD: 2,
  SGD: 2,
  INR: 2,
  JPY: 0,
  KRW: 0,
}

export const currencyCodeSchema = z.enum([
  'USD',
  'EUR',
  'GBP',
  'CHF',
  'CAD',
  'AUD',
  'SGD',
  'INR',
  'JPY',
  'KRW',
])

const finiteNumber = (label: string) =>
  z
    .number({ message: `${label} must be a valid number.` })
    .refine((value) => Number.isFinite(value), `${label} must be a finite number (NaN/Infinity rejected).`)

export const simpleAnnualInputSchema = z.object({
  currency: currencyCodeSchema,
  initial_outlay: finiteNumber('Initial outlay').refine(
    (value) => value >= 0,
    'Initial outlay must be 0 or greater (entered as a positive cost subtracted at Year 0).'
  ),
  annual_cash_flows: z
    .array(finiteNumber('Annual net cash flow'))
    .min(1, 'Enter at least 1 annual net cash flow.')
    .max(50, 'Maximum 50 annual cash flow periods supported.'),
  discount_rate_pct: finiteNumber('Discount rate (%)')
    .refine((value) => value > -100, 'Discount rate must be strictly greater than -100%.')
    .refine((value) => value <= 1000, 'Discount rate must be 1000% or lower.'),
})

export const legacyRampInputSchema = z.object({
  currency: currencyCodeSchema,
  capex: finiteNumber('Capex').refine((value) => value >= 0, 'Capex must be 0 or greater.'),
  peak_revenue: finiteNumber('Peak revenue').refine((value) => value >= 0, 'Peak revenue must be 0 or greater.'),
  success_probability: finiteNumber('Success probability')
    .refine((value) => value >= 0 && value <= 1, 'Success probability must be between 0 and 1.'),
  discount_rate_pct: finiteNumber('Discount rate (%)')
    .refine((value) => value > -100, 'Discount rate must be strictly greater than -100%.')
    .refine((value) => value <= 1000, 'Discount rate must be 1000% or lower.'),
  years: finiteNumber('Horizon (years)')
    .refine((value) => Number.isInteger(value) && value >= 1 && value <= 50, 'Years must be a whole integer between 1 and 50.'),
})

export type SimpleAnnualInput = z.infer<typeof simpleAnnualInputSchema>
export type LegacyRampInput = z.infer<typeof legacyRampInputSchema>

export const scheduleRowSchema = z.object({
  year: z.number().int().min(0),
  cash_flow: z.number(),
  cash_flow_exact: z.string(),
  discount_factor: z.number(),
  present_value: z.number(),
  present_value_exact: z.string(),
  cumulative_pv: z.number(),
})

export const npvOutputSchema = z.object({
  method: z.enum(['simple_annual_npv', 'legacy_ramp_npv']),
  method_version: z.string(),
  formula: z.string(),
  rounding_rule: z.string(),
  currency: currencyCodeSchema,
  currency_decimals: z.number().int().min(0).max(4),
  horizon_years: z.number().int().min(1).max(50),
  npv: z.number(),
  npv_exact: z.string(),
  rnpv: z.number().nullable(),
  pv_inflows_total: z.number(),
  total_undiscounted_cash_flows: z.number(),
  net_undiscounted_total: z.number(),
  profitability_index: z.number().nullable(),
  schedule: z.array(scheduleRowSchema),
  assumptions: z.array(z.string()),
  computed_at_utc: z.string(),
  computed_by: z.string(),
})

export type NpvOutput = z.infer<typeof npvOutputSchema>
export type ScheduleRow = z.infer<typeof scheduleRowSchema>

export const projectRecordSchema = z.object({
  id: z.string().uuid(),
  owner_id: z.string().uuid(),
  name: z.string(),
  description: z.string(),
  status: z.enum(['active', 'archived']),
  created_at: z.string(),
  updated_at: z.string(),
})

export type ProjectRecord = z.infer<typeof projectRecordSchema>

export const noteRecordSchema = z.object({
  id: z.string().uuid(),
  scenario_id: z.string().uuid().nullable(),
  body: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
})

export type NoteRecord = z.infer<typeof noteRecordSchema>

export const tagRecordSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  color: z.string().nullable(),
})

export type TagRecord = z.infer<typeof tagRecordSchema>

export const financialRevisionRowSchema = z.object({
  revision_id: z.string().uuid(),
  scenario_id: z.string().uuid(),
  project_id: z.string().uuid(),
  project_name: z.string(),
  owner_id: z.string().uuid(),
  created_by: z.string().uuid(),
  scenario_name: z.string(),
  scenario_description: z.string(),
  scenario_status: z.enum(['active', 'archived']),
  current_revision_num: z.number().int().min(1),
  revision_number: z.number().int().min(1),
  change_summary: z.string(),
  idempotency_key: z.string().nullable(),
  created_at: z.string(),
  method: z.enum(['simple_annual_npv', 'legacy_ramp_npv']),
  method_version: z.string(),
  currency: currencyCodeSchema,
  npv: z.number(),
  rnpv: z.number().nullable(),
  inputs: z.record(z.string(), z.unknown()),
  outputs: npvOutputSchema,
})

export type FinancialRevisionRecord = z.infer<typeof financialRevisionRowSchema>

export interface SaveFinancialRevisionResult {
  scenario_id: string
  revision_id: string
  revision_number: number
  owner_id: string
  created_at: string
  inputs: Record<string, unknown>
  outputs: NpvOutput
  replayed: boolean
}

export interface RevisionHistoryFilters {
  projectId?: string
  scenarioId?: string
  method?: FinancialMethod | 'all'
  status?: 'active' | 'archived' | 'all'
  search?: string
  tagId?: string
  dateFrom?: string // YYYY-MM-DD (UTC)
  dateTo?: string // YYYY-MM-DD (UTC)
  page?: number
  pageSize?: number
}

export interface PaginatedRevisions {
  items: FinancialRevisionRecord[]
  total: number
  page: number
  pageSize: number
}

export const scenarioLatestRevisionRowSchema = z.object({
  scenario_id: z.string().uuid(),
  owner_id: z.string().uuid(),
  project_id: z.string().uuid(),
  name: z.string(),
  description: z.string(),
  status: z.enum(['active', 'archived']),
  current_revision_num: z.number().int().min(0),
  created_at: z.string(),
  updated_at: z.string(),
  archived_at: z.string().nullable(),
  latest_revision_id: z.string().uuid().nullable(),
  latest_inputs: z.record(z.string(), z.unknown()).nullable(),
  latest_outputs: z.record(z.string(), z.unknown()).nullable(),
  latest_change_summary: z.string().nullable(),
  latest_revision_created_at: z.string().nullable(),
})

export interface ActiveScenarioSummary {
  scenario_id: string
  project_id: string
  project_name: string
  name: string
  description: string
  status: 'active' | 'archived'
  current_revision_num: number
  updated_at: string
  latest_revision_id: string | null
  latest_revision_created_at: string | null
  method: FinancialMethod | null
  currency: SupportedCurrency | null
  npv: number | null
}

export interface PaginatedActiveScenarios {
  items: ActiveScenarioSummary[]
  total: number
  page: number
  pageSize: number
}

export function formatCurrencyAmount(value: number, currency: SupportedCurrency): string {
  const decimals = CURRENCY_DECIMALS[currency]
  const normalized = Object.is(value, -0) || value === 0 ? 0 : value
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(normalized)
  } catch {
    return `${currency} ${normalized.toFixed(decimals)}`
  }
}

export function parseFiniteDecimalInput(raw: string, label: string): { ok: true; value: number } | { ok: false; error: string } {
  const cleaned = raw.trim()
  if (!cleaned) return { ok: false, error: `${label} is required.` }
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(cleaned)) {
    return { ok: false, error: `${label} must be a valid finite decimal number.` }
  }
  const num = Number(cleaned)
  if (!Number.isFinite(num)) {
    return { ok: false, error: `${label} must be a finite number.` }
  }
  return { ok: true, value: num }
}

export function createIdempotencyKey(prefix = 'fin'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 12)}`
}

function mapSupabaseDbError(error: unknown, fallback: string): AdapterError {
  if (error instanceof AdapterError) return error
  const raw = (error && typeof error === 'object' ? error : {}) as {
    code?: string
    message?: string
    details?: string
    status?: number
  }
  const code = String(raw.code ?? '').toUpperCase()
  const msg = String(raw.message ?? '').trim() || fallback
  const lower = msg.toLowerCase()

  if (code === '40001' || msg.includes('CONCURRENT_EDIT')) {
    return new AdapterError({
      kind: 'validation',
      status: 409,
      code: 'CONCURRENT_EDIT',
      message: msg,
      actionHint: 'Reload the latest revision before saving your changes.',
      retryable: false,
    })
  }
  if (code === '42501' || lower.includes('authentication required') || raw.status === 401) {
    return new AdapterError({
      kind: raw.status === 401 || lower.includes('authentication required') ? 'unauthorized' : 'forbidden',
      status: raw.status === 401 ? 401 : 403,
      code: code || 'FORBIDDEN',
      message: msg,
      actionHint: 'Verify your session and workspace ownership.',
      retryable: false,
    })
  }
  if (code === '22023' || code === '22P02' || code === '23514') {
    return new AdapterError({
      kind: 'validation',
      status: 400,
      code: code || 'INVALID_INPUT',
      message: msg,
      retryable: false,
    })
  }
  if (lower.includes('failed to fetch') || lower.includes('network') || lower.includes('offline')) {
    return new AdapterError({
      kind: 'network',
      code: 'OFFLINE_OR_NETWORK_ERROR',
      message: 'Unable to reach Supabase. No changes were committed.',
      actionHint: 'Reconnect and retry — the same idempotency key prevents duplicate saves.',
      retryable: true,
    })
  }
  return new AdapterError({
    kind: 'server',
    code: code || 'DATABASE_ERROR',
    message: msg,
    retryable: false,
  })
}

function assertClient(client: SupabaseClient<Database> | null, action: string): SupabaseClient<Database> {
  if (!client) {
    throw createMissingConfigError(['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'], `Supabase (${action})`)
  }
  return client
}

async function requireVerifiedSessionUserId(client: SupabaseClient<Database>): Promise<string> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new AdapterError({
      kind: 'network',
      code: 'OFFLINE',
      message: 'You appear to be offline. Changes cannot be saved until your connection is restored.',
      actionHint: 'Reconnect and retry safely using the preserved idempotency key.',
      retryable: true,
    })
  }
  const { data, error } = await client.auth.getUser()
  if (error || !data.user?.id) {
    throw new AdapterError({
      kind: 'unauthorized',
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Your session is missing or expired. Sign in again to continue.',
      retryable: false,
    })
  }
  return data.user.id
}

export function createFinancialPlanningAdapter(client: SupabaseClient<Database> | null) {
  return {
    async listProjects(includeArchived = false): Promise<ProjectRecord[]> {
      const sb = assertClient(client, 'list projects')
      await requireVerifiedSessionUserId(sb)

      let query = sb
        .from('projects')
        .select('id, owner_id, name, description, status, created_at, updated_at')
        .order('updated_at', { ascending: false })

      if (!includeArchived) {
        query = query.eq('status', 'active')
      }

      const { data, error } = await query
      if (error) throw mapSupabaseDbError(error, 'Failed to load projects.')
      return z.array(projectRecordSchema).parse(data ?? [])
    },

    async createProject(payload: { name: string; description?: string; idempotencyKey: string }): Promise<ProjectRecord> {
      const sb = assertClient(client, 'create project')
      const userId = await requireVerifiedSessionUserId(sb)
      const trimmedName = payload.name.trim()
      if (!trimmedName || trimmedName.length > 160) {
        throw new AdapterError({
          kind: 'validation',
          code: 'INVALID_NAME',
          message: 'Project name must be between 1 and 160 characters.',
        })
      }

      // Check existing idempotency key first so retries never create duplicates.
      const existing = await sb
        .from('projects')
        .select('id, owner_id, name, description, status, created_at, updated_at')
        .eq('owner_id', userId)
        .eq('idempotency_key', payload.idempotencyKey)
        .maybeSingle()

      if (existing.data) {
        return projectRecordSchema.parse(existing.data)
      }

      const { data, error } = await sb
        .from('projects')
        .insert({
          owner_id: userId,
          name: trimmedName,
          description: (payload.description ?? '').trim().slice(0, 4000),
          idempotency_key: payload.idempotencyKey,
        })
        .select('id, owner_id, name, description, status, created_at, updated_at')
        .single()

      if (error) throw mapSupabaseDbError(error, 'Failed to create project.')
      return projectRecordSchema.parse(data)
    },

    async archiveProject(projectId: string): Promise<boolean> {
      const sb = assertClient(client, 'archive project')
      await requireVerifiedSessionUserId(sb)
      const { data, error } = await sb.rpc('archive_project', { p_project_id: projectId })
      if (error) throw mapSupabaseDbError(error, 'Failed to archive project.')
      return Boolean(data)
    },

    async saveFinancialRevision(params: {
      projectId: string
      scenarioId: string | null
      name: string
      description: string
      method: FinancialMethod
      inputs: SimpleAnnualInput | LegacyRampInput
      changeSummary: string
      expectedRevisionNum: number | null
      idempotencyKey: string
    }): Promise<SaveFinancialRevisionResult> {
      const sb = assertClient(client, 'save financial revision')
      await requireVerifiedSessionUserId(sb)

      const validatedInputs =
        params.method === 'simple_annual_npv'
          ? simpleAnnualInputSchema.parse(params.inputs)
          : legacyRampInputSchema.parse(params.inputs)

      const { data, error } = await sb.rpc('save_financial_scenario_revision', {
        p_project_id: params.projectId,
        p_scenario_id: params.scenarioId,
        p_name: params.name.trim(),
        p_description: params.description.trim(),
        p_method: params.method,
        p_inputs: validatedInputs as unknown as Json,
        p_change_summary: params.changeSummary.trim(),
        p_expected_revision_num: params.expectedRevisionNum,
        p_idempotency_key: params.idempotencyKey,
      })

      if (error) throw mapSupabaseDbError(error, 'Failed to calculate and save financial revision.')
      const row = Array.isArray(data) ? data[0] : data
      if (!row) {
        throw new AdapterError({
          kind: 'server',
          code: 'SAVE_NOT_CONFIRMED',
          message: 'Server did not return a committed revision receipt.',
        })
      }

      const outputs = npvOutputSchema.parse(row.outputs)
      return {
        scenario_id: row.scenario_id,
        revision_id: row.revision_id,
        revision_number: row.revision_number,
        owner_id: row.owner_id,
        created_at: row.created_at,
        inputs: (row.inputs && typeof row.inputs === 'object' ? row.inputs : {}) as Record<string, unknown>,
        outputs,
        replayed: Boolean(row.replayed),
      }
    },

    async duplicateScenario(params: {
      sourceScenarioId: string
      newName: string
      sourceRevisionId?: string | null
      idempotencyKey: string
    }): Promise<SaveFinancialRevisionResult> {
      const sb = assertClient(client, 'duplicate scenario')
      await requireVerifiedSessionUserId(sb)

      const { data, error } = await sb.rpc('duplicate_financial_scenario', {
        p_source_scenario_id: params.sourceScenarioId,
        p_new_name: params.newName.trim(),
        p_source_revision_id: params.sourceRevisionId ?? null,
        p_idempotency_key: params.idempotencyKey,
      })

      if (error) throw mapSupabaseDbError(error, 'Failed to duplicate financial scenario.')
      const row = Array.isArray(data) ? data[0] : data
      if (!row) {
        throw new AdapterError({
          kind: 'server',
          code: 'DUPLICATE_NOT_CONFIRMED',
          message: 'Server did not confirm the duplicated scenario.',
        })
      }
      return {
        scenario_id: row.scenario_id,
        revision_id: row.revision_id,
        revision_number: row.revision_number,
        owner_id: row.owner_id,
        created_at: row.created_at,
        inputs: (row.inputs && typeof row.inputs === 'object' ? row.inputs : {}) as Record<string, unknown>,
        outputs: npvOutputSchema.parse(row.outputs),
        replayed: Boolean(row.replayed),
      }
    },

    async archiveScenario(scenarioId: string): Promise<boolean> {
      const sb = assertClient(client, 'archive scenario')
      await requireVerifiedSessionUserId(sb)
      const { data, error } = await sb.rpc('archive_financial_scenario', { p_scenario_id: scenarioId })
      if (error) throw mapSupabaseDbError(error, 'Failed to archive scenario.')
      return Boolean(data)
    },

    async listRevisions(filters: RevisionHistoryFilters = {}): Promise<PaginatedRevisions> {
      const sb = assertClient(client, 'list financial revision history')
      await requireVerifiedSessionUserId(sb)

      const page = Math.max(1, filters.page ?? 1)
      const pageSize = Math.min(50, Math.max(1, filters.pageSize ?? 10))
      const from = (page - 1) * pageSize
      const to = from + pageSize - 1

      let scenarioIdsForTag: string[] | null = null
      if (filters.tagId) {
        const tagResp = await sb
          .from('scenario_tags')
          .select('scenario_id')
          .eq('tag_id', filters.tagId)
        if (tagResp.error) throw mapSupabaseDbError(tagResp.error, 'Failed to apply tag filter.')
        scenarioIdsForTag = (tagResp.data ?? []).map((row) => row.scenario_id)
        if (scenarioIdsForTag.length === 0) {
          return { items: [], total: 0, page, pageSize }
        }
      }

      let query = sb
        .from('financial_revision_history_v')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .order('revision_id', { ascending: false })

      if (filters.projectId) {
        query = query.eq('project_id', filters.projectId)
      }
      if (filters.scenarioId) {
        query = query.eq('scenario_id', filters.scenarioId)
      }
      if (filters.method && filters.method !== 'all') {
        query = query.eq('method', filters.method)
      }
      if (filters.status && filters.status !== 'all') {
        query = query.eq('scenario_status', filters.status)
      }
      if (scenarioIdsForTag) {
        query = query.in('scenario_id', scenarioIdsForTag)
      }
      if (filters.search && filters.search.trim()) {
        const term = filters.search.trim().replace(/[%_,]/g, '')
        if (term) {
          query = query.or(`scenario_name.ilike.%${term}%,change_summary.ilike.%${term}%`)
        }
      }
      if (filters.dateFrom) {
        query = query.gte('created_at', `${filters.dateFrom}T00:00:00.000Z`)
      }
      if (filters.dateTo) {
        query = query.lte('created_at', `${filters.dateTo}T23:59:59.999Z`)
      }

      const { data, error, count } = await query.range(from, to)
      if (error) throw mapSupabaseDbError(error, 'Failed to load financial revision history.')

      const items = (data ?? []).map((row) => financialRevisionRowSchema.parse(row))
      return {
        items,
        total: count ?? items.length,
        page,
        pageSize,
      }
    },

    async listActiveScenariosPage(options: {
      page?: number
      pageSize?: number
      search?: string
      status?: 'active' | 'archived' | 'all'
    } = {}): Promise<PaginatedActiveScenarios> {
      const sb = assertClient(client, 'list active scenarios')
      await requireVerifiedSessionUserId(sb)

      const page = Math.max(1, options.page ?? 1)
      const pageSize = Math.min(50, Math.max(1, options.pageSize ?? 20))
      const from = (page - 1) * pageSize
      const to = from + pageSize - 1
      const statusFilter = options.status ?? 'active'

      let query = sb
        .from('scenario_latest_revision_v')
        .select('*', { count: 'exact' })
        .order('updated_at', { ascending: false })
        .order('scenario_id', { ascending: false })

      if (statusFilter !== 'all') {
        query = query.eq('status', statusFilter)
      }
      if (options.search && options.search.trim()) {
        const term = options.search.trim().replace(/[%_,]/g, '')
        if (term) {
          query = query.or(`name.ilike.%${term}%,description.ilike.%${term}%`)
        }
      }

      const [viewRes, projectRows] = await Promise.all([
        query.range(from, to),
        sb
          .from('projects')
          .select('id, name')
          .order('updated_at', { ascending: false }),
      ])

      if (viewRes.error) throw mapSupabaseDbError(viewRes.error, 'Failed to load saved scenarios.')
      const projectNameById = new Map<string, string>()
      if (!projectRows.error && Array.isArray(projectRows.data)) {
        for (const p of projectRows.data) {
          projectNameById.set(p.id, p.name)
        }
      }

      const items: ActiveScenarioSummary[] = (viewRes.data ?? []).map((raw) => {
        const row = scenarioLatestRevisionRowSchema.parse(raw)
        const parsedOut = row.latest_outputs ? npvOutputSchema.safeParse(row.latest_outputs) : null
        const out = parsedOut?.success ? parsedOut.data : null
        return {
          scenario_id: row.scenario_id,
          project_id: row.project_id,
          project_name: projectNameById.get(row.project_id) ?? 'Unknown project',
          name: row.name,
          description: row.description,
          status: row.status,
          current_revision_num: row.current_revision_num,
          updated_at: row.updated_at,
          latest_revision_id: row.latest_revision_id,
          latest_revision_created_at: row.latest_revision_created_at,
          method: out?.method ?? null,
          currency: out?.currency ?? null,
          npv: out?.npv ?? null,
        }
      })

      return {
        items,
        total: viewRes.count ?? items.length,
        page,
        pageSize,
      }
    },

    async listNotesForScenario(scenarioId: string): Promise<NoteRecord[]> {
      const sb = assertClient(client, 'list scenario notes')
      await requireVerifiedSessionUserId(sb)
      const { data, error } = await sb
        .from('notes')
        .select('id, scenario_id, body, created_at, updated_at')
        .eq('scenario_id', scenarioId)
        .order('created_at', { ascending: false })
      if (error) throw mapSupabaseDbError(error, 'Failed to load notes.')
      return z.array(noteRecordSchema).parse(data ?? [])
    },

    async addNoteToScenario(scenarioId: string, body: string): Promise<NoteRecord> {
      const sb = assertClient(client, 'add scenario note')
      const userId = await requireVerifiedSessionUserId(sb)
      const trimmed = body.trim()
      if (!trimmed || trimmed.length > 8000) {
        throw new AdapterError({
          kind: 'validation',
          code: 'INVALID_NOTE',
          message: 'Note text must be between 1 and 8,000 characters.',
        })
      }
      const { data, error } = await sb
        .from('notes')
        .insert({ owner_id: userId, scenario_id: scenarioId, body: trimmed })
        .select('id, scenario_id, body, created_at, updated_at')
        .single()
      if (error) throw mapSupabaseDbError(error, 'Failed to save note.')
      return noteRecordSchema.parse(data)
    },

    async deleteNote(noteId: string): Promise<void> {
      const sb = assertClient(client, 'delete note')
      await requireVerifiedSessionUserId(sb)
      const { error } = await sb.from('notes').delete().eq('id', noteId)
      if (error) throw mapSupabaseDbError(error, 'Failed to delete note.')
    },

    async listAllTags(): Promise<TagRecord[]> {
      const sb = assertClient(client, 'list tags')
      await requireVerifiedSessionUserId(sb)
      const { data, error } = await sb
        .from('tags')
        .select('id, name, color')
        .order('name', { ascending: true })
      if (error) throw mapSupabaseDbError(error, 'Failed to load tags.')
      return z.array(tagRecordSchema).parse(data ?? [])
    },

    async listScenarioTags(scenarioId: string): Promise<TagRecord[]> {
      const sb = assertClient(client, 'list scenario tags')
      await requireVerifiedSessionUserId(sb)
      const { data: links, error } = await sb
        .from('scenario_tags')
        .select('tag_id')
        .eq('scenario_id', scenarioId)
      if (error) throw mapSupabaseDbError(error, 'Failed to load scenario tags.')
      const ids = (links ?? []).map((r) => r.tag_id)
      if (ids.length === 0) return []
      const { data: tags, error: tagError } = await sb
        .from('tags')
        .select('id, name, color')
        .in('id', ids)
        .order('name', { ascending: true })
      if (tagError) throw mapSupabaseDbError(tagError, 'Failed to load tag details.')
      return z.array(tagRecordSchema).parse(tags ?? [])
    },

    async attachTagToScenario(scenarioId: string, rawTagName: string): Promise<TagRecord> {
      const sb = assertClient(client, 'attach tag')
      const userId = await requireVerifiedSessionUserId(sb)
      const cleanName = rawTagName.trim()
      if (!cleanName || cleanName.length > 64) {
        throw new AdapterError({
          kind: 'validation',
          code: 'INVALID_TAG',
          message: 'Tag name must be between 1 and 64 characters.',
        })
      }

      const existing = await sb
        .from('tags')
        .select('id, name, color')
        .eq('owner_id', userId)
        .ilike('name', cleanName)
        .maybeSingle()

      let tag: TagRecord
      if (existing.data) {
        tag = tagRecordSchema.parse(existing.data)
      } else {
        const created = await sb
          .from('tags')
          .insert({ owner_id: userId, name: cleanName })
          .select('id, name, color')
          .single()
        if (created.error) throw mapSupabaseDbError(created.error, 'Failed to create tag.')
        tag = tagRecordSchema.parse(created.data)
      }

      const link = await sb
        .from('scenario_tags')
        .upsert(
          { scenario_id: scenarioId, tag_id: tag.id, owner_id: userId },
          { onConflict: 'scenario_id,tag_id', ignoreDuplicates: true }
        )
      if (link.error) throw mapSupabaseDbError(link.error, 'Failed to attach tag to scenario.')
      return tag
    },

    async detachTagFromScenario(scenarioId: string, tagId: string): Promise<void> {
      const sb = assertClient(client, 'detach tag')
      await requireVerifiedSessionUserId(sb)
      const { error } = await sb
        .from('scenario_tags')
        .delete()
        .eq('scenario_id', scenarioId)
        .eq('tag_id', tagId)
      if (error) throw mapSupabaseDbError(error, 'Failed to detach tag.')
    },

    async storeAndDownloadReport(params: {
      projectId: string
      scenarioId: string
      storagePath: string
      title: string
      reportType: 'financial_csv' | 'transparency_json'
      mimeType: 'text/csv' | 'application/json'
      content: string
      sha256Hex: string
      idempotencyKey: string
    }): Promise<{
      storagePath: string
      byteSize: number
      sha256Hex: string
      mimeType: string
      blob: Blob
    }> {
      const sb = assertClient(client, 'store financial report')
      const userId = await requireVerifiedSessionUserId(sb)

      // Enforce owner-prefixed path before storage write (matches storage RLS policy)
      const normalizedPath = params.storagePath.replace(/^\/+/, '')
      if (!normalizedPath.startsWith(`${userId}/`) || normalizedPath.includes('..')) {
        throw new AdapterError({
          kind: 'forbidden',
          code: 'INVALID_STORAGE_PATH',
          message: 'Report path must reside inside your own private storage namespace.',
        })
      }

      const bytes = new TextEncoder().encode(params.content)
      if (bytes.byteLength === 0) {
        throw new AdapterError({
          kind: 'validation',
          code: 'EMPTY_REPORT',
          message: 'Generated report content is empty.',
        })
      }

      const uploadRes = await sb.storage
        .from('reports')
        .upload(normalizedPath, bytes, {
          contentType: params.mimeType,
          upsert: false,
        })
      if (uploadRes.error) {
        throw mapPrivateReportDownloadError(uploadRes.error, 'Failed to upload report to private storage.')
      }

      const metaRes = await sb
        .from('report_metadata')
        .insert({
          owner_id: userId,
          project_id: params.projectId,
          scenario_id: params.scenarioId,
          title: params.title.trim().slice(0, 200),
          report_type: params.reportType,
          storage_bucket: 'reports',
          storage_path: normalizedPath,
          mime_type: params.mimeType,
          byte_size: bytes.byteLength,
          sha256_checksum: params.sha256Hex,
          idempotency_key: params.idempotencyKey,
        })
        .select('storage_path')
        .single()

      if (metaRes.error) {
        throw mapSupabaseDbError(metaRes.error, 'Report uploaded but failed to persist report metadata.')
      }

      // Download back via authenticated owner-scoped RLS, verify SHA-256 integrity,
      // and reuse the verified Blob directly for local object-URL download without exposing signed URLs.
      const downloadRes = await sb.storage.from('reports').download(normalizedPath)
      if (downloadRes.error || !downloadRes.data) {
        throw mapPrivateReportDownloadError(
          downloadRes.error ?? new Error('Download verification failed'),
          'Failed to verify stored report access.'
        )
      }

      const verified = await verifyPrivateReportBlob(downloadRes.data, {
        expectedSha256: params.sha256Hex,
        mimeType: params.mimeType,
      })

      return {
        storagePath: normalizedPath,
        byteSize: verified.byteSize,
        sha256Hex: verified.sha256Hex,
        mimeType: verified.mimeType,
        blob: verified.blob,
      }
    },
  }
}
