import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/types/supabase'
import { AdapterError, createMissingConfigError } from './errors'
import {
  mapPrivateReportDownloadError,
  verifyPrivateReportBlob,
  type VerifiedReportBlob,
} from './privateReportDownload'

export const riskCategorySchema = z.enum(['Data', 'Regulatory', 'Execution', 'Financial', 'Partnership', 'Clinical'])
export const riskSeveritySchema = z.enum(['high', 'medium', 'low'])
export const riskStatusSchema = z.enum(['Open', 'Mitigating', 'Monitored', 'Closed'])

export const workspaceRiskRecordSchema = z.object({
  id: z.string().uuid(),
  owner_id: z.string().uuid(),
  project_id: z.string().uuid().nullable(),
  title: z.string(),
  category: riskCategorySchema,
  severity: riskSeveritySchema,
  probability: z.number().int().min(1).max(5),
  impact: z.number().int().min(1).max(5),
  score: z.number().int().min(1).max(25),
  status: riskStatusSchema,
  description: z.string(),
  mitigation: z.string(),
  due_quarter: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
})

export type RiskRegisterItemRecord = z.infer<typeof workspaceRiskRecordSchema>
export type RiskCategory = z.infer<typeof riskCategorySchema>
export type RiskSeverity = z.infer<typeof riskSeveritySchema>
export type RiskStatus = z.infer<typeof riskStatusSchema>

export const riskInputSchema = z.object({
  project_id: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(1, 'Risk title is required.').max(180),
  category: riskCategorySchema,
  severity: riskSeveritySchema,
  probability: z.number().int().min(1).max(5),
  impact: z.number().int().min(1).max(5),
  status: riskStatusSchema.default('Open'),
  description: z.string().trim().max(4000).default(''),
  mitigation: z.string().trim().max(4000).default(''),
  due_quarter: z.string().trim().max(24).default(''),
})

export type RiskInput = z.infer<typeof riskInputSchema>

export const milestoneQuarterSchema = z.enum(['Q1', 'Q2', 'Q3', 'Q4'])
export const milestoneStatusSchema = z.enum(['Planned', 'In Progress', 'Completed', 'Delayed'])

export const roadmapMilestoneSchema = z.object({
  id: z.string().uuid(),
  owner_id: z.string().uuid(),
  project_id: z.string().uuid().nullable(),
  phase_name: z.string(),
  phase_years: z.string(),
  phase_color: z.string(),
  budget_musd: z.number().finite().min(0),
  year: z.number().int().min(1).max(5),
  quarter: milestoneQuarterSchema,
  title: z.string(),
  description: z.string(),
  kpi: z.string(),
  status: milestoneStatusSchema,
  created_at: z.string(),
  updated_at: z.string(),
})

export type RoadmapMilestoneRecord = z.infer<typeof roadmapMilestoneSchema>
export type MilestoneQuarter = z.infer<typeof milestoneQuarterSchema>
export type MilestoneStatus = z.infer<typeof milestoneStatusSchema>

export const roadmapMilestoneInputSchema = z.object({
  project_id: z.string().uuid().nullable().optional(),
  phase_name: z.string().trim().min(1, 'Phase name is required.').max(80),
  phase_years: z.string().trim().max(40).default(''),
  phase_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Use a 6-digit hex color.').default('#2563EB'),
  budget_musd: z.number({ message: 'Budget must be a valid number.' }).finite().min(0, 'Budget must be 0 or greater.'),
  year: z.number().int().min(1).max(5),
  quarter: milestoneQuarterSchema,
  title: z.string().trim().min(1, 'Milestone title is required.').max(180),
  description: z.string().trim().max(4000).default(''),
  kpi: z.string().trim().max(500).default(''),
  status: milestoneStatusSchema.default('Planned'),
})

export type RoadmapMilestoneInput = z.infer<typeof roadmapMilestoneInputSchema>

export const compoundProfileSchema = z.object({
  toxicity: z.number().finite().min(0).max(1),
  bioavailability: z.number().finite().min(0).max(1),
  solubility: z.number().finite().min(0).max(1),
  binding: z.number().finite().min(0).max(1),
  molecular_weight: z.number().finite().min(0).max(1),
})

export const compoundComparisonSchema = z.object({
  id: z.string().uuid(),
  owner_id: z.string().uuid(),
  project_id: z.string().uuid().nullable(),
  name: z.string(),
  therapeutic_area: z.enum(['oncology', 'cns', 'rare', 'cardiology', 'infectious', 'metabolic']),
  compound_a: compoundProfileSchema,
  compound_b: compoundProfileSchema,
  notes: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
})

export type CompoundComparisonRecord = z.infer<typeof compoundComparisonSchema>

export const reportListItemSchema = z.object({
  id: z.string().uuid(),
  project_id: z.string().uuid().nullable(),
  scenario_id: z.string().uuid().nullable(),
  title: z.string(),
  report_type: z.string(),
  storage_path: z.string(),
  mime_type: z.string(),
  byte_size: z.number().int().min(0),
  sha256_checksum: z.string().nullable(),
  created_at: z.string(),
})

export type ReportListItem = z.infer<typeof reportListItemSchema>

export interface PaginatedReports {
  items: ReportListItem[]
  total: number
  page: number
  pageSize: number
}

export const workspaceSummaryCountsSchema = z.object({
  projects: z.number().int().min(0),
  scenarios: z.number().int().min(0),
  revisions: z.number().int().min(0),
  reports: z.number().int().min(0),
  risks_total: z.number().int().min(0),
  risks_high: z.number().int().min(0),
  risks_open: z.number().int().min(0),
  milestones_total: z.number().int().min(0),
  milestones_completed: z.number().int().min(0),
  comparisons: z.number().int().min(0),
  verified_runs: z.number().int().min(0),
  generated_at_utc: z.string(),
})

export type WorkspaceSummaryCounts = z.infer<typeof workspaceSummaryCountsSchema>

export const adminOverviewSchema = z.object({
  total_users: z.number().int().min(0),
  total_projects: z.number().int().min(0),
  total_scenarios: z.number().int().min(0),
  total_revisions: z.number().int().min(0),
  total_reports: z.number().int().min(0),
  total_risks: z.number().int().min(0),
  total_milestones: z.number().int().min(0),
  total_comparisons: z.number().int().min(0),
  active_subscriptions: z.number().int().min(0),
  unsubscribed_count: z.number().int().min(0),
  audit_events_24h: z.number().int().min(0),
  generated_at_utc: z.string(),
})

export type AdminOverview = z.infer<typeof adminOverviewSchema>

export const adminProfileRowSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  display_name: z.string(),
  organization: z.string().nullable(),
  job_title: z.string().nullable(),
  role: z.enum(['viewer', 'researcher', 'admin']),
  created_at: z.string(),
  updated_at: z.string(),
})

export type AdminProfileRow = z.infer<typeof adminProfileRowSchema>

export const adminAuditEventSchema = z.object({
  id: z.string().uuid(),
  actor_id: z.string().uuid().nullable(),
  event_type: z.string(),
  entity_table: z.string(),
  http_method: z.string().nullable(),
  request_path: z.string().nullable(),
  http_status: z.number().int().nullable(),
  request_id: z.string().nullable(),
  created_at: z.string(),
})

export type AdminAuditEvent = z.infer<typeof adminAuditEventSchema>

export const adminSubscriptionSchema = z.object({
  id: z.string().uuid(),
  request_type: z.enum(['contact', 'newsletter']),
  name: z.string(),
  email: z.string(),
  company: z.string(),
  message: z.string(),
  unsubscribed_at: z.string().nullable(),
  email_status: z.enum(['not_attempted', 'skipped_unconfigured', 'provider_accepted', 'provider_rejected', 'failed']),
  provider_name: z.string().nullable(),
  created_at: z.string(),
})

export type AdminSubscriptionRow = z.infer<typeof adminSubscriptionSchema>

function assertClient(client: SupabaseClient<Database> | null, action: string): SupabaseClient<Database> {
  if (!client) {
    throw createMissingConfigError(['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'], `Supabase (${action})`)
  }
  return client
}

async function requireUserId(client: SupabaseClient<Database>): Promise<string> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new AdapterError({
      kind: 'network',
      code: 'OFFLINE',
      message: 'You are offline. Reconnect to load or save workspace records.',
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
    })
  }
  return data.user.id
}

function mapError(error: unknown, fallback: string): AdapterError {
  if (error instanceof AdapterError) return error
  const raw = (error && typeof error === 'object' ? error : {}) as { code?: string; message?: string; status?: number }
  const code = String(raw.code ?? '').toUpperCase()
  const message = String(raw.message ?? '').trim() || fallback
  if (code === '42501' || raw.status === 403 || message.toLowerCase().includes('admin role required')) {
    return new AdapterError({ kind: 'forbidden', status: 403, code: code || 'FORBIDDEN', message })
  }
  if (code === '22023' || code === '23514' || code === '22P02') {
    return new AdapterError({ kind: 'validation', status: 400, code, message })
  }
  return new AdapterError({ kind: 'server', code: code || 'DATABASE_ERROR', message })
}

export function createPlanningWorkspaceAdapter(client: SupabaseClient<Database> | null) {
  return {
    // ── Risk Register CRUD ────────────────────────────────────────────────────
    async listRisks(): Promise<RiskRegisterItemRecord[]> {
      const sb = assertClient(client, 'list risks')
      await requireUserId(sb)
      const { data, error } = await sb
        .from('risk_register_items')
        .select('id, owner_id, project_id, title, category, severity, probability, impact, score, status, description, mitigation, due_quarter, created_at, updated_at')
        .order('score', { ascending: false })
        .order('updated_at', { ascending: false })
      if (error) throw mapError(error, 'Failed to load risk register.')
      return z.array(workspaceRiskRecordSchema).parse(data ?? [])
    },

    async createRisk(input: RiskInput, idempotencyKey: string): Promise<RiskRegisterItemRecord> {
      const sb = assertClient(client, 'create risk')
      const userId = await requireUserId(sb)
      const validated = riskInputSchema.parse(input)
      const { data, error } = await sb
        .from('risk_register_items')
        .insert({
          owner_id: userId,
          project_id: validated.project_id ?? null,
          title: validated.title,
          category: validated.category,
          severity: validated.severity,
          probability: validated.probability,
          impact: validated.impact,
          status: validated.status,
          description: validated.description,
          mitigation: validated.mitigation,
          due_quarter: validated.due_quarter,
          idempotency_key: idempotencyKey,
        })
        .select('id, owner_id, project_id, title, category, severity, probability, impact, score, status, description, mitigation, due_quarter, created_at, updated_at')
        .single()
      if (error) throw mapError(error, 'Failed to save risk item.')
      return workspaceRiskRecordSchema.parse(data)
    },

    async updateRisk(id: string, input: RiskInput): Promise<RiskRegisterItemRecord> {
      const sb = assertClient(client, 'update risk')
      await requireUserId(sb)
      const validated = riskInputSchema.parse(input)
      const patch: Database['public']['Tables']['risk_register_items']['Update'] = {
        title: validated.title,
        category: validated.category,
        severity: validated.severity,
        probability: validated.probability,
        impact: validated.impact,
        status: validated.status,
        description: validated.description,
        mitigation: validated.mitigation,
        due_quarter: validated.due_quarter,
      }
      // Only modify project_id when caller explicitly supplies a UUID or null.
      if (validated.project_id !== undefined) {
        patch.project_id = validated.project_id
      }
      const { data, error } = await sb
        .from('risk_register_items')
        .update(patch)
        .eq('id', id)
        .select('id, owner_id, project_id, title, category, severity, probability, impact, score, status, description, mitigation, due_quarter, created_at, updated_at')
        .single()
      if (error) throw mapError(error, 'Failed to update risk item.')
      return workspaceRiskRecordSchema.parse(data)
    },

    async deleteRisk(id: string): Promise<void> {
      const sb = assertClient(client, 'delete risk')
      await requireUserId(sb)
      const { error } = await sb.from('risk_register_items').delete().eq('id', id)
      if (error) throw mapError(error, 'Failed to delete risk item.')
    },

    // ── Roadmap Milestones CRUD ───────────────────────────────────────────────
    async listMilestones(): Promise<RoadmapMilestoneRecord[]> {
      const sb = assertClient(client, 'list roadmap milestones')
      await requireUserId(sb)
      const { data, error } = await sb
        .from('roadmap_milestones')
        .select('id, owner_id, project_id, phase_name, phase_years, phase_color, budget_musd, year, quarter, title, description, kpi, status, created_at, updated_at')
        .order('year', { ascending: true })
        .order('quarter', { ascending: true })
      if (error) throw mapError(error, 'Failed to load roadmap milestones.')
      return z.array(roadmapMilestoneSchema).parse(data ?? [])
    },

    async createMilestone(input: RoadmapMilestoneInput, idempotencyKey: string): Promise<RoadmapMilestoneRecord> {
      const sb = assertClient(client, 'create roadmap milestone')
      const userId = await requireUserId(sb)
      const validated = roadmapMilestoneInputSchema.parse(input)
      const { data, error } = await sb
        .from('roadmap_milestones')
        .insert({
          owner_id: userId,
          project_id: validated.project_id ?? null,
          phase_name: validated.phase_name,
          phase_years: validated.phase_years,
          phase_color: validated.phase_color,
          budget_musd: validated.budget_musd,
          year: validated.year,
          quarter: validated.quarter,
          title: validated.title,
          description: validated.description,
          kpi: validated.kpi,
          status: validated.status,
          idempotency_key: idempotencyKey,
        })
        .select('id, owner_id, project_id, phase_name, phase_years, phase_color, budget_musd, year, quarter, title, description, kpi, status, created_at, updated_at')
        .single()
      if (error) throw mapError(error, 'Failed to save milestone.')
      return roadmapMilestoneSchema.parse(data)
    },

    async updateMilestone(id: string, input: RoadmapMilestoneInput): Promise<RoadmapMilestoneRecord> {
      const sb = assertClient(client, 'update roadmap milestone')
      await requireUserId(sb)
      const validated = roadmapMilestoneInputSchema.parse(input)
      const patch: Database['public']['Tables']['roadmap_milestones']['Update'] = {
        phase_name: validated.phase_name,
        phase_years: validated.phase_years,
        phase_color: validated.phase_color,
        budget_musd: validated.budget_musd,
        year: validated.year,
        quarter: validated.quarter,
        title: validated.title,
        description: validated.description,
        kpi: validated.kpi,
        status: validated.status,
      }
      // Only modify project_id when caller explicitly supplies a UUID or null.
      if (validated.project_id !== undefined) {
        patch.project_id = validated.project_id
      }
      const { data, error } = await sb
        .from('roadmap_milestones')
        .update(patch)
        .eq('id', id)
        .select('id, owner_id, project_id, phase_name, phase_years, phase_color, budget_musd, year, quarter, title, description, kpi, status, created_at, updated_at')
        .single()
      if (error) throw mapError(error, 'Failed to update milestone.')
      return roadmapMilestoneSchema.parse(data)
    },

    async deleteMilestone(id: string): Promise<void> {
      const sb = assertClient(client, 'delete roadmap milestone')
      await requireUserId(sb)
      const { error } = await sb.from('roadmap_milestones').delete().eq('id', id)
      if (error) throw mapError(error, 'Failed to delete milestone.')
    },

    // ── Compound Comparisons CRUD ─────────────────────────────────────────────
    async listComparisons(): Promise<CompoundComparisonRecord[]> {
      const sb = assertClient(client, 'list compound comparisons')
      await requireUserId(sb)
      const { data, error } = await sb
        .from('compound_comparisons')
        .select('id, owner_id, project_id, name, therapeutic_area, compound_a, compound_b, notes, created_at, updated_at')
        .order('updated_at', { ascending: false })
      if (error) throw mapError(error, 'Failed to load compound comparisons.')
      return z.array(compoundComparisonSchema).parse(data ?? [])
    },

    async saveComparison(
      payload: {
        name: string
        therapeutic_area: 'oncology' | 'cns' | 'rare' | 'cardiology' | 'infectious' | 'metabolic'
        compound_a: z.infer<typeof compoundProfileSchema>
        compound_b: z.infer<typeof compoundProfileSchema>
        notes?: string
      },
      idempotencyKey: string
    ): Promise<CompoundComparisonRecord> {
      const sb = assertClient(client, 'save compound comparison')
      const userId = await requireUserId(sb)
      const cleanName = payload.name.trim()
      if (!cleanName || cleanName.length > 180) {
        throw new AdapterError({ kind: 'validation', code: 'INVALID_NAME', message: 'Comparison name must be 1–180 characters.' })
      }
      const a = compoundProfileSchema.parse(payload.compound_a)
      const b = compoundProfileSchema.parse(payload.compound_b)
      const { data, error } = await sb
        .from('compound_comparisons')
        .insert({
          owner_id: userId,
          name: cleanName,
          therapeutic_area: payload.therapeutic_area,
          compound_a: a as unknown as Json,
          compound_b: b as unknown as Json,
          notes: (payload.notes ?? '').trim().slice(0, 4000),
          idempotency_key: idempotencyKey,
        })
        .select('id, owner_id, project_id, name, therapeutic_area, compound_a, compound_b, notes, created_at, updated_at')
        .single()
      if (error) throw mapError(error, 'Failed to save comparison.')
      return compoundComparisonSchema.parse(data)
    },

    async deleteComparison(id: string): Promise<void> {
      const sb = assertClient(client, 'delete compound comparison')
      await requireUserId(sb)
      const { error } = await sb.from('compound_comparisons').delete().eq('id', id)
      if (error) throw mapError(error, 'Failed to delete comparison.')
    },

    // ── Saved Private Reports ─────────────────────────────────────────────────
    async listMyReportsPage(options: { page?: number; pageSize?: number } = {}): Promise<PaginatedReports> {
      const sb = assertClient(client, 'list saved reports')
      await requireUserId(sb)
      const page = Math.max(1, options.page ?? 1)
      const pageSize = Math.min(50, Math.max(1, options.pageSize ?? 25))
      const from = (page - 1) * pageSize
      const to = from + pageSize - 1
      const { data, error, count } = await sb
        .from('report_metadata')
        .select(
          'id, project_id, scenario_id, title, report_type, storage_path, mime_type, byte_size, sha256_checksum, created_at',
          { count: 'exact' }
        )
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to)
      if (error) throw mapError(error, 'Failed to load saved reports.')
      const items = z.array(reportListItemSchema).parse(data ?? [])
      return {
        items,
        total: count ?? items.length,
        page,
        pageSize,
      }
    },

    async listMyReports(): Promise<ReportListItem[]> {
      const res = await this.listMyReportsPage({ page: 1, pageSize: 50 })
      return res.items
    },

    async downloadPrivateReport(params: {
      storagePath: string
      expectedSha256?: string | null
      mimeType?: string
    }): Promise<VerifiedReportBlob> {
      const sb = assertClient(client, 'download report')
      const userId = await requireUserId(sb)
      const cleanPath = params.storagePath.replace(/^\/+/, '')
      if (!cleanPath.startsWith(`${userId}/`) || cleanPath.includes('..')) {
        throw new AdapterError({
          kind: 'forbidden',
          code: 'INVALID_STORAGE_PATH',
          message: 'Report path is outside your private storage namespace.',
        })
      }
      const { data, error } = await sb.storage.from('reports').download(cleanPath)
      if (error || !data) {
        throw mapPrivateReportDownloadError(
          error ?? new Error('Report download unavailable'),
          'Failed to download private report.'
        )
      }
      return verifyPrivateReportBlob(data, {
        expectedSha256: params.expectedSha256,
        mimeType: params.mimeType,
      })
    },

    async getReportSignedUrl(storagePath: string): Promise<string> {
      const sb = assertClient(client, 'download report')
      const userId = await requireUserId(sb)
      const cleanPath = storagePath.replace(/^\/+/, '')
      if (!cleanPath.startsWith(`${userId}/`) || cleanPath.includes('..')) {
        throw new AdapterError({
          kind: 'forbidden',
          code: 'INVALID_STORAGE_PATH',
          message: 'Report path is outside your private storage namespace.',
        })
      }
      const { data, error } = await sb.storage.from('reports').createSignedUrl(cleanPath, 60)
      if (error || !data?.signedUrl) {
        throw mapPrivateReportDownloadError(
          error ?? new Error('Signed URL unavailable'),
          'Failed to create report download link.'
        )
      }
      return data.signedUrl
    },

    // ── Authenticated User Workspace Summary (Real RLS-Scoped Counts) ─────────
    async getWorkspaceSummary(): Promise<WorkspaceSummaryCounts> {
      const sb = assertClient(client, 'load workspace summary')
      await requireUserId(sb)

      const [
        projectsRes,
        scenariosRes,
        revisionsRes,
        reportsRes,
        risksRes,
        milestonesRes,
        comparisonsRes,
        runsRes,
      ] = await Promise.all([
        sb.from('projects').select('id', { count: 'exact', head: true }),
        sb.from('scenarios').select('id', { count: 'exact', head: true }),
        sb.from('scenario_revisions').select('id', { count: 'exact', head: true }),
        sb.from('report_metadata').select('id', { count: 'exact', head: true }),
        sb.from('risk_register_items').select('severity, status'),
        sb.from('roadmap_milestones').select('status'),
        sb.from('compound_comparisons').select('id', { count: 'exact', head: true }),
        sb.from('run_history').select('id', { count: 'exact', head: true }),
      ])

      const firstError =
        projectsRes.error ||
        scenariosRes.error ||
        revisionsRes.error ||
        reportsRes.error ||
        risksRes.error ||
        milestonesRes.error ||
        comparisonsRes.error ||
        runsRes.error
      if (firstError) throw mapError(firstError, 'Failed to load workspace summary counts.')

      const risks = risksRes.data ?? []
      const milestones = milestonesRes.data ?? []

      return {
        projects: projectsRes.count ?? 0,
        scenarios: scenariosRes.count ?? 0,
        revisions: revisionsRes.count ?? 0,
        reports: reportsRes.count ?? 0,
        risks_total: risks.length,
        risks_high: risks.filter((r) => r.severity === 'high').length,
        risks_open: risks.filter((r) => r.status !== 'Closed').length,
        milestones_total: milestones.length,
        milestones_completed: milestones.filter((m) => m.status === 'Completed').length,
        comparisons: comparisonsRes.count ?? 0,
        verified_runs: runsRes.count ?? 0,
        generated_at_utc: new Date().toISOString(),
      }
    },

    // ── Admin-Only Authorized Supabase Operations ─────────────────────────────
    async getAdminOverview(): Promise<AdminOverview> {
      const sb = assertClient(client, 'admin overview')
      await requireUserId(sb)
      const { data, error } = await sb.rpc('admin_workspace_overview')
      if (error) throw mapError(error, 'Failed to load admin overview.')
      return adminOverviewSchema.parse(data)
    },

    async listAdminProfiles(limit = 50, offset = 0): Promise<AdminProfileRow[]> {
      const sb = assertClient(client, 'admin list profiles')
      await requireUserId(sb)
      const { data, error } = await sb.rpc('admin_list_profiles', { p_limit: limit, p_offset: offset })
      if (error) throw mapError(error, 'Failed to load user profiles.')
      return z.array(adminProfileRowSchema).parse(data ?? [])
    },

    async listAdminAuditEvents(limit = 50): Promise<AdminAuditEvent[]> {
      const sb = assertClient(client, 'admin audit events')
      await requireUserId(sb)
      const { data, error } = await sb
        .from('audit_events')
        .select('id, actor_id, event_type, entity_table, http_method, request_path, http_status, request_id, created_at')
        .order('created_at', { ascending: false })
        .limit(Math.min(100, Math.max(1, limit)))
      if (error) throw mapError(error, 'Failed to load audit events.')
      return z.array(adminAuditEventSchema).parse(data ?? [])
    },

    async listAdminSubscriptions(limit = 50): Promise<AdminSubscriptionRow[]> {
      const sb = assertClient(client, 'admin subscriptions')
      await requireUserId(sb)
      const { data, error } = await sb
        .from('contact_subscriptions')
        .select('id, request_type, name, email, company, message, unsubscribed_at, email_status, provider_name, created_at')
        .order('created_at', { ascending: false })
        .limit(Math.min(100, Math.max(1, limit)))
      if (error) throw mapError(error, 'Failed to load contact and subscription requests.')
      return z.array(adminSubscriptionSchema).parse(data ?? [])
    },
  }
}
