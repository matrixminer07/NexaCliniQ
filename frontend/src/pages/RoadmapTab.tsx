import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Card, Typography } from 'antd'
import { supabase } from '@/lib/supabaseClient'
import {
  AdapterError,
  createIdempotencyKey,
  createInitialLoadState,
  createPlanningWorkspaceAdapter,
  formatUserError,
  isUnauthorizedError,
  roadmapMilestoneInputSchema,
  type LoadState,
  type MilestoneQuarter,
  type MilestoneStatus,
  type RoadmapMilestoneRecord,
} from '@/adapters'
import { DataStateBanner } from '@/components/DataStateBanner'
import { CardSkeleton } from '@/components/skeletons/CardSkeleton'

const QUARTERS: MilestoneQuarter[] = ['Q1', 'Q2', 'Q3', 'Q4']
const STATUSES: MilestoneStatus[] = ['Planned', 'In Progress', 'Completed', 'Delayed']

type FormState = {
  phase_name: string
  phase_years: string
  phase_color: string
  budget_musd: string
  year: string
  quarter: MilestoneQuarter
  title: string
  description: string
  kpi: string
  status: MilestoneStatus
}

const EMPTY_FORM: FormState = {
  phase_name: 'Foundation',
  phase_years: 'Y1',
  phase_color: '#2563EB',
  budget_musd: '0',
  year: '1',
  quarter: 'Q1',
  title: '',
  description: '',
  kpi: '',
  status: 'Planned',
}

export function RoadmapTab() {
  const navigate = useNavigate()
  const adapter = useMemo(() => createPlanningWorkspaceAdapter(supabase), [])
  const [state, setState] = useState<LoadState<RoadmapMilestoneRecord[]>>(() =>
    createInitialLoadState<RoadmapMilestoneRecord[]>()
  )
  const [filterYear, setFilterYear] = useState(0)
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)
  const latestRef = useRef<{ data: RoadmapMilestoneRecord[]; updatedAt: number } | null>(null)

  const load = useCallback(async () => {
    setState((prev) => ({ ...prev, status: 'loading', error: null }))
    try {
      const items = await adapter.listMilestones()
      const now = Date.now()
      latestRef.current = { data: items, updatedAt: now }
      setState({
        status: items.length === 0 ? 'empty' : 'success',
        data: items,
        error: null,
        lastUpdatedAt: now,
      })
    } catch (error) {
      const adapterError =
        error instanceof AdapterError
          ? error
          : new AdapterError({ kind: 'server', message: 'Unable to load roadmap milestones.' })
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

  const allItems = useMemo(() => state.data ?? [], [state.data])

  const phaseSummaries = useMemo(() => {
    const map = new Map<string, { name: string; years: string; color: string; budget: number; count: number }>()
    for (const item of allItems) {
      const key = item.phase_name.trim()
      const existing = map.get(key)
      if (existing) {
        existing.budget += item.budget_musd
        existing.count += 1
      } else {
        map.set(key, {
          name: item.phase_name,
          years: item.phase_years || `Y${item.year}`,
          color: item.phase_color,
          budget: item.budget_musd,
          count: 1,
        })
      }
    }
    return [...map.values()]
  }, [allItems])

  const milestones = useMemo(() => {
    if (filterYear === 0) return allItems
    return allItems.filter((item) => item.year === filterYear)
  }, [allItems, filterYear])

  const startCreate = () => {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setActionError(null)
    setActionSuccess(null)
    setShowForm(true)
  }

  const startEdit = (item: RoadmapMilestoneRecord) => {
    setEditingId(item.id)
    setForm({
      phase_name: item.phase_name,
      phase_years: item.phase_years,
      phase_color: item.phase_color,
      budget_musd: String(item.budget_musd),
      year: String(item.year),
      quarter: item.quarter,
      title: item.title,
      description: item.description,
      kpi: item.kpi,
      status: item.status,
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

    const parsed = roadmapMilestoneInputSchema.safeParse({
      phase_name: form.phase_name,
      phase_years: form.phase_years,
      phase_color: form.phase_color,
      budget_musd: Number(form.budget_musd),
      year: Number(form.year),
      quarter: form.quarter,
      title: form.title,
      description: form.description,
      kpi: form.kpi,
      status: form.status,
    })

    if (!parsed.success) {
      setActionError(parsed.error.issues[0]?.message ?? 'Please review milestone fields.')
      return
    }

    setSaving(true)
    try {
      if (editingId) {
        await adapter.updateMilestone(editingId, parsed.data)
        setActionSuccess('Milestone updated and persisted.')
      } else {
        await adapter.createMilestone(parsed.data, createIdempotencyKey('mile'))
        setActionSuccess('Milestone added to your roadmap.')
      }
      setShowForm(false)
      setEditingId(null)
      setForm(EMPTY_FORM)
      await load()
    } catch (error) {
      setActionError(formatUserError(error, 'Failed to save milestone.'))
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
      await adapter.deleteMilestone(id)
      setActionSuccess('Milestone removed.')
      await load()
    } catch (error) {
      setActionError(formatUserError(error, 'Failed to delete milestone.'))
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <section className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <Typography.Title level={4} style={{ marginBottom: 8 }}>Strategy Milestone Roadmap (Year 1–5)</Typography.Title>
            <Typography.Paragraph style={{ marginBottom: 0 }}>
              Persisted execution milestones stored in Supabase. Phase totals are calculated strictly from your saved milestones.
            </Typography.Paragraph>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-primary text-xs px-3 py-1.5" onClick={startCreate}>
              + Add Milestone
            </button>
            <button
              type="button"
              className="btn-ghost"
              aria-label="Refresh roadmap"
              onClick={() => void load()}
              disabled={state.status === 'loading'}
            >
              ↻
            </button>
          </div>
        </div>
      </Card>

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

      {showForm ? (
        <form onSubmit={(e) => void handleSubmit(e)} className="card-p space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base">{editingId ? 'Edit Milestone' : 'New Milestone'}</h3>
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
          <div className="grid gap-3 md:grid-cols-3">
            <label className="space-y-1 md:col-span-2">
              <span className="text-xs text-ink-secondary">Milestone title *</span>
              <input
                className="input"
                maxLength={180}
                required
                value={form.title}
                onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                placeholder="e.g. Complete GLP toxicology package"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-ink-secondary">Status</span>
              <select
                className="input"
                value={form.status}
                onChange={(e) => setForm((prev) => ({ ...prev, status: e.target.value as MilestoneStatus }))}
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-xs text-ink-secondary">Phase name *</span>
              <input
                className="input"
                maxLength={80}
                required
                value={form.phase_name}
                onChange={(e) => setForm((prev) => ({ ...prev, phase_name: e.target.value }))}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-ink-secondary">Phase years label</span>
              <input
                className="input"
                maxLength={40}
                value={form.phase_years}
                onChange={(e) => setForm((prev) => ({ ...prev, phase_years: e.target.value }))}
                placeholder="e.g. Y1–Y2"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-ink-secondary">Budget ($M)</span>
              <input
                type="number"
                min={0}
                step="0.1"
                className="input"
                value={form.budget_musd}
                onChange={(e) => setForm((prev) => ({ ...prev, budget_musd: e.target.value }))}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-ink-secondary">Year (1–5)</span>
              <select
                className="input"
                value={form.year}
                onChange={(e) => setForm((prev) => ({ ...prev, year: e.target.value }))}
              >
                {[1, 2, 3, 4, 5].map((y) => (
                  <option key={y} value={String(y)}>Year {y}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-xs text-ink-secondary">Quarter</span>
              <select
                className="input"
                value={form.quarter}
                onChange={(e) => setForm((prev) => ({ ...prev, quarter: e.target.value as MilestoneQuarter }))}
              >
                {QUARTERS.map((q) => (
                  <option key={q} value={q}>{q}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-xs text-ink-secondary">Phase color (hex)</span>
              <input
                className="input"
                value={form.phase_color}
                onChange={(e) => setForm((prev) => ({ ...prev, phase_color: e.target.value }))}
                placeholder="#2563EB"
              />
            </label>
            <label className="space-y-1 md:col-span-3">
              <span className="text-xs text-ink-secondary">KPI / Exit criteria</span>
              <input
                className="input"
                maxLength={500}
                value={form.kpi}
                onChange={(e) => setForm((prev) => ({ ...prev, kpi: e.target.value }))}
                placeholder="e.g. IND submission accepted with zero clinical hold"
              />
            </label>
            <label className="space-y-1 md:col-span-3">
              <span className="text-xs text-ink-secondary">Description</span>
              <textarea
                className="input min-h-[72px]"
                maxLength={4000}
                value={form.description}
                onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
              />
            </label>
          </div>
          <button type="submit" className="btn-primary text-sm px-4 py-2" disabled={saving}>
            {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Create Milestone'}
          </button>
        </form>
      ) : null}

      <DataStateBanner
        status={state.status}
        error={state.error}
        lastUpdatedAt={state.lastUpdatedAt}
        emptyTitle="No roadmap milestones yet"
        emptyMessage="Add your first milestone above to build your persisted 5-year execution plan."
        onRetry={() => void load()}
        onSignIn={() => navigate('/login', { replace: true })}
      />

      {state.status === 'loading' && !state.data ? (
        <div className="grid gap-3 md:grid-cols-3">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : null}

      {allItems.length > 0 ? (
        <>
          <div className="grid md:grid-cols-5 gap-3">
            {phaseSummaries.map((phase) => (
              <div key={phase.name} className="card-p" style={{ borderColor: `${phase.color}55` }}>
                <div className="text-xs uppercase tracking-[0.12em] text-ink-secondary">{phase.years}</div>
                <div className="text-sm font-semibold" style={{ color: phase.color }}>{phase.name}</div>
                <div className="text-sm text-ink-secondary">${phase.budget.toFixed(1)}M · {phase.count} items</div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            {[0, 1, 2, 3, 4, 5].map((year) => (
              <button
                key={year}
                type="button"
                className="btn-ghost"
                style={{
                  borderColor: filterYear === year ? '#00C896' : 'rgba(0,200,150,0.2)',
                  color: filterYear === year ? '#00C896' : undefined,
                }}
                onClick={() => setFilterYear(year)}
              >
                {year === 0 ? 'All years' : `Year ${year}`}
              </button>
            ))}
          </div>

          <Card>
            <h3 className="font-display text-base mb-4">Timeline</h3>
            <div className="space-y-4 border-l-2 border-[#2563EB] pl-4">
              {milestones.length === 0 ? (
                <div className="text-sm text-ink-secondary">No milestones match the selected year filter.</div>
              ) : (
                milestones.map((milestone) => (
                  <div key={milestone.id} className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-3">
                    <div className="grid grid-cols-[100px,1fr] gap-4 flex-1 min-w-[260px]">
                      <div className="text-[13px] text-ink-secondary">
                        <div>Y{milestone.year} {milestone.quarter}</div>
                        <div className="text-[11px]" style={{ color: milestone.phase_color }}>{milestone.phase_name}</div>
                      </div>
                      <div>
                        <div className="text-[14px] font-medium text-ink-primary">{milestone.title}</div>
                        <div className="text-xs text-ink-tertiary mt-0.5">
                          Status: {milestone.status} · Budget: ${milestone.budget_musd.toFixed(1)}M
                        </div>
                        {milestone.description ? (
                          <div className="text-[13px] text-ink-secondary mt-1">{milestone.description}</div>
                        ) : null}
                        {milestone.kpi ? (
                          <div className="text-[12px] text-[#00C896] mt-1">KPI: {milestone.kpi}</div>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button type="button" className="btn-ghost text-xs" onClick={() => startEdit(milestone)}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn-ghost text-xs text-red-300 disabled:opacity-50"
                        disabled={deletingId === milestone.id}
                        onClick={() => void handleDelete(milestone.id)}
                      >
                        {deletingId === milestone.id ? 'Deleting...' : 'Delete'}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </>
      ) : null}
    </section>
  )
}
