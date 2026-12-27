import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '@/lib/supabaseClient'
import {
  AdapterError,
  createIdempotencyKey,
  createInitialLoadState,
  createPlanningWorkspaceAdapter,
  formatUserError,
  isUnauthorizedError,
  riskInputSchema,
  type LoadState,
  type RiskCategory,
  type RiskRegisterItemRecord,
  type RiskSeverity,
  type RiskStatus,
} from '@/adapters'
import { DataStateBanner } from '@/components/DataStateBanner'
import { CardSkeleton } from '@/components/skeletons/CardSkeleton'
import { downloadCsv } from '@/utils/export'

const SEV_COLORS: Record<RiskSeverity, string> = {
  high: '#FF6B6B',
  medium: '#F5A623',
  low: '#00C896',
}

const SEV_BG: Record<RiskSeverity, string> = {
  high: 'rgba(255,107,107,0.12)',
  medium: 'rgba(245,166,35,0.12)',
  low: 'rgba(0,200,150,0.12)',
}

const CATEGORIES: RiskCategory[] = ['Data', 'Regulatory', 'Execution', 'Financial', 'Partnership', 'Clinical']
const SEVERITIES: RiskSeverity[] = ['high', 'medium', 'low']
const STATUSES: RiskStatus[] = ['Open', 'Mitigating', 'Monitored', 'Closed']

type FormState = {
  title: string
  category: RiskCategory
  severity: RiskSeverity
  probability: string
  impact: string
  status: RiskStatus
  due_quarter: string
  description: string
  mitigation: string
}

const EMPTY_FORM: FormState = {
  title: '',
  category: 'Execution',
  severity: 'medium',
  probability: '3',
  impact: '3',
  status: 'Open',
  due_quarter: '',
  description: '',
  mitigation: '',
}

export function RiskRegisterTab() {
  const navigate = useNavigate()
  const adapter = useMemo(() => createPlanningWorkspaceAdapter(supabase), [])
  const [state, setState] = useState<LoadState<RiskRegisterItemRecord[]>>(() =>
    createInitialLoadState<RiskRegisterItemRecord[]>()
  )
  const [severityFilter, setSeverityFilter] = useState<'all' | RiskSeverity>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | RiskStatus>('all')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const latestRef = useRef<{ data: RiskRegisterItemRecord[]; updatedAt: number } | null>(null)

  const load = useCallback(async () => {
    setExportError(null)
    setState((prev) => ({ ...prev, status: 'loading', error: null }))
    try {
      const rows = await adapter.listRisks()
      const now = Date.now()
      latestRef.current = { data: rows, updatedAt: now }
      setState({
        status: rows.length === 0 ? 'empty' : 'success',
        data: rows,
        error: null,
        lastUpdatedAt: now,
      })
    } catch (error) {
      const adapterError =
        error instanceof AdapterError
          ? error
          : new AdapterError({ kind: 'server', message: 'Unable to load risk register.' })
      if (isUnauthorizedError(adapterError)) {
        setState({ status: 'unauthorized', data: null, error: adapterError, lastUpdatedAt: null })
        return
      }
      if (latestRef.current) {
        setState({
          status: 'stale',
          data: latestRef.current.data,
          error: adapterError,
          lastUpdatedAt: latestRef.current.updatedAt,
        })
        return
      }
      setState({ status: 'error', data: null, error: adapterError, lastUpdatedAt: null })
    }
  }, [adapter])

  useEffect(() => {
    void load()
  }, [load])

  const rows = useMemo(() => state.data ?? [], [state.data])

  const summary = useMemo(
    () => ({
      total: rows.length,
      high: rows.filter((item) => item.severity === 'high').length,
      medium: rows.filter((item) => item.severity === 'medium').length,
      low: rows.filter((item) => item.severity === 'low').length,
      open: rows.filter((item) => item.status !== 'Closed').length,
    }),
    [rows]
  )

  const filtered = useMemo(
    () =>
      rows.filter((item) => {
        if (severityFilter !== 'all' && item.severity !== severityFilter) return false
        if (statusFilter !== 'all' && item.status !== statusFilter) return false
        return true
      }),
    [rows, severityFilter, statusFilter]
  )

  const startCreate = () => {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setActionError(null)
    setActionSuccess(null)
    setShowForm(true)
  }

  const startEdit = (risk: RiskRegisterItemRecord) => {
    setEditingId(risk.id)
    setForm({
      title: risk.title,
      category: risk.category,
      severity: risk.severity,
      probability: String(risk.probability),
      impact: String(risk.impact),
      status: risk.status,
      due_quarter: risk.due_quarter,
      description: risk.description,
      mitigation: risk.mitigation,
    })
    setActionError(null)
    setActionSuccess(null)
    setShowForm(true)
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving) return
    setActionError(null)
    setActionSuccess(null)

    const probability = Number(form.probability)
    const impact = Number(form.impact)
    const parsed = riskInputSchema.safeParse({
      title: form.title,
      category: form.category,
      severity: form.severity,
      probability,
      impact,
      status: form.status,
      due_quarter: form.due_quarter,
      description: form.description,
      mitigation: form.mitigation,
    })

    if (!parsed.success) {
      setActionError(parsed.error.issues[0]?.message ?? 'Please review risk fields and try again.')
      return
    }

    setSaving(true)
    try {
      if (editingId) {
        await adapter.updateRisk(editingId, parsed.data)
        setActionSuccess('Risk item updated and verified from Supabase.')
      } else {
        await adapter.createRisk(parsed.data, createIdempotencyKey('risk'))
        setActionSuccess('Risk item saved to your private workspace.')
      }
      setShowForm(false)
      setEditingId(null)
      setForm(EMPTY_FORM)
      await load()
    } catch (error) {
      setActionError(formatUserError(error, 'Failed to save risk item.'))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id: string) => {
    if (deletingId) return
    setActionError(null)
    setActionSuccess(null)
    setDeletingId(id)
    try {
      await adapter.deleteRisk(id)
      setActionSuccess('Risk item removed.')
      if (expanded === id) setExpanded(null)
      await load()
    } catch (error) {
      setActionError(formatUserError(error, 'Failed to delete risk item.'))
    } finally {
      setDeletingId(null)
    }
  }

  const handleExportCsv = () => {
    setExportError(null)
    try {
      downloadCsv(
        'risk-register.csv',
        filtered.map((risk) => ({
          id: risk.id,
          title: risk.title,
          category: risk.category,
          severity: risk.severity,
          probability: risk.probability,
          impact: risk.impact,
          score: risk.score,
          status: risk.status,
          due_quarter: risk.due_quarter,
          mitigation: risk.mitigation,
        }))
      )
    } catch (error) {
      setExportError(formatUserError(error, 'CSV export unavailable.'))
    }
  }

  return (
    <section className="space-y-4">
      <div className="card-p">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg">Risk Register</h2>
            <p className="text-sm text-ink-secondary">
              Your workspace-persisted risks stored in Supabase under owner-only access policies.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-primary text-xs px-3 py-1.5" onClick={startCreate}>
              + Add Risk
            </button>
            <button
              type="button"
              className="btn-ghost"
              aria-label="Export risk register CSV"
              onClick={handleExportCsv}
              disabled={state.status === 'loading' || filtered.length === 0}
            >
              Export CSV
            </button>
            <button
              type="button"
              className="btn-ghost"
              aria-label="Refresh risk register"
              onClick={() => void load()}
              disabled={state.status === 'loading'}
            >
              ↻
            </button>
          </div>
        </div>
      </div>

      {actionError ? (
        <div role="alert" className="rounded-lg border border-red-400/40 bg-red-500/10 px-4 py-2 text-xs text-red-100">
          {actionError}
        </div>
      ) : null}
      {actionSuccess ? (
        <div role="status" className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-100">
          {actionSuccess}
        </div>
      ) : null}
      {exportError ? (
        <div role="alert" className="rounded-lg border border-red-400/40 bg-red-500/10 px-4 py-2 text-xs text-red-100">
          {exportError}
        </div>
      ) : null}

      {showForm ? (
        <form onSubmit={(e) => void handleSubmit(e)} className="card-p space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base">{editingId ? 'Edit Risk Item' : 'New Risk Item'}</h3>
            <button
              type="button"
              className="btn-ghost text-xs"
              onClick={() => {
                setShowForm(false)
                setEditingId(null)
              }}
            >
              Cancel
            </button>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1 md:col-span-2">
              <span className="text-xs text-ink-secondary">Risk title *</span>
              <input
                className="input"
                maxLength={180}
                required
                value={form.title}
                onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                placeholder="e.g. Delayed Phase II biomarker assay validation"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-ink-secondary">Category</span>
              <select
                className="input"
                value={form.category}
                onChange={(e) => setForm((prev) => ({ ...prev, category: e.target.value as RiskCategory }))}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-xs text-ink-secondary">Severity</span>
              <select
                className="input"
                value={form.severity}
                onChange={(e) => setForm((prev) => ({ ...prev, severity: e.target.value as RiskSeverity }))}
              >
                {SEVERITIES.map((s) => (
                  <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-xs text-ink-secondary">Probability (1–5)</span>
              <input
                type="number"
                min={1}
                max={5}
                step={1}
                className="input"
                value={form.probability}
                onChange={(e) => setForm((prev) => ({ ...prev, probability: e.target.value }))}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-ink-secondary">Impact (1–5)</span>
              <input
                type="number"
                min={1}
                max={5}
                step={1}
                className="input"
                value={form.impact}
                onChange={(e) => setForm((prev) => ({ ...prev, impact: e.target.value }))}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-ink-secondary">Status</span>
              <select
                className="input"
                value={form.status}
                onChange={(e) => setForm((prev) => ({ ...prev, status: e.target.value as RiskStatus }))}
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-xs text-ink-secondary">Target review quarter</span>
              <input
                className="input"
                maxLength={24}
                value={form.due_quarter}
                onChange={(e) => setForm((prev) => ({ ...prev, due_quarter: e.target.value }))}
                placeholder="e.g. 2027 Q2"
              />
            </label>
            <label className="space-y-1 md:col-span-2">
              <span className="text-xs text-ink-secondary">Description</span>
              <textarea
                className="input min-h-[72px]"
                maxLength={4000}
                value={form.description}
                onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
              />
            </label>
            <label className="space-y-1 md:col-span-2">
              <span className="text-xs text-ink-secondary">Mitigation plan</span>
              <textarea
                className="input min-h-[72px]"
                maxLength={4000}
                value={form.mitigation}
                onChange={(e) => setForm((prev) => ({ ...prev, mitigation: e.target.value }))}
              />
            </label>
          </div>
          <div className="flex items-center gap-3">
            <button type="submit" className="btn-primary text-sm px-4 py-2" disabled={saving}>
              {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Create Risk'}
            </button>
            <span className="text-xs text-ink-secondary">
              Score (probability × impact) is computed automatically by the database.
            </span>
          </div>
        </form>
      ) : null}

      <DataStateBanner
        status={state.status}
        error={state.error}
        lastUpdatedAt={state.lastUpdatedAt}
        emptyTitle="No risks recorded yet"
        emptyMessage="Add your first risk item above to track mitigation coverage in your private workspace."
        onRetry={() => void load()}
        onSignIn={() => navigate('/login', { replace: true })}
      />

      {state.status === 'loading' && !state.data ? (
        <div className="grid gap-3 md:grid-cols-4">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : null}

      {rows.length > 0 ? (
        <>
          <div className="grid md:grid-cols-5 gap-3">
            {[
              { label: 'Total risks', value: summary.total, color: '#E8F5F2' },
              { label: 'Open / active', value: summary.open, color: '#4DA6FF' },
              { label: 'High', value: summary.high, color: '#FF6B6B' },
              { label: 'Medium', value: summary.medium, color: '#F5A623' },
              { label: 'Low', value: summary.low, color: '#00C896' },
            ].map((item) => (
              <div key={item.label} className="card-p">
                <div className="text-xs uppercase tracking-[0.12em] text-ink-secondary">{item.label}</div>
                <div className="text-2xl font-semibold mt-1" style={{ color: item.color }}>{item.value}</div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(['all', ...SEVERITIES] as const).map((item) => (
              <button
                key={item}
                type="button"
                className="btn-ghost"
                style={{
                  borderColor: severityFilter === item ? '#00C896' : 'rgba(0,200,150,0.2)',
                  color: severityFilter === item ? '#00C896' : undefined,
                }}
                onClick={() => setSeverityFilter(item)}
              >
                {item === 'all' ? 'All severities' : `${item[0].toUpperCase()}${item.slice(1)}`}
              </button>
            ))}
            <select
              aria-label="Filter by status"
              className="input h-9 w-auto text-xs"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | RiskStatus)}
            >
              <option value="all">All statuses</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>

          {filtered.length === 0 ? (
            <div className="card-p text-sm text-ink-secondary">No risks match the selected filters.</div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {filtered.map((risk) => (
                <div
                  key={risk.id}
                  className="rounded-r-xl border border-white/10 bg-[#162220] px-5 py-4"
                  style={{ borderLeft: `3px solid ${SEV_COLORS[risk.severity]}` }}
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      className="flex-1 text-left min-w-[200px]"
                      onClick={() => setExpanded(expanded === risk.id ? null : risk.id)}
                    >
                      <div className="text-sm font-semibold text-[#E8F5F2]">{risk.title}</div>
                      <div className="text-xs text-[#8BA89F] mt-0.5">
                        {risk.category} · Score {risk.score}/25 (P{risk.probability}×I{risk.impact}) · {risk.status}
                        {risk.due_quarter ? ` · Due ${risk.due_quarter}` : ''}
                      </div>
                    </button>
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase"
                      style={{ background: SEV_BG[risk.severity], color: SEV_COLORS[risk.severity] }}
                    >
                      {risk.severity}
                    </span>
                    <button type="button" className="btn-ghost text-xs" onClick={() => startEdit(risk)}>
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn-ghost text-xs text-red-300 disabled:opacity-50"
                      disabled={deletingId === risk.id}
                      onClick={() => void handleDelete(risk.id)}
                    >
                      {deletingId === risk.id ? 'Deleting...' : 'Delete'}
                    </button>
                  </div>
                  {expanded === risk.id ? (
                    <div className="mt-3 pt-3 border-t border-white/10 space-y-2">
                      <div>
                        <div className="text-[11px] uppercase tracking-wider text-ink-tertiary">Description</div>
                        <p className="text-sm text-ink-secondary">{risk.description || 'No description entered.'}</p>
                      </div>
                      <div>
                        <div className="text-[11px] uppercase tracking-wider text-ink-tertiary">Mitigation</div>
                        <p className="text-sm text-[#00C896]">{risk.mitigation || 'No mitigation plan entered.'}</p>
                      </div>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </>
      ) : null}
    </section>
  )
}
