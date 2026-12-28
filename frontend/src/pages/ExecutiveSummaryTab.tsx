import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { supabase } from '@/lib/supabaseClient'
import {
  AdapterError,
  createInitialLoadState,
  createPlanningWorkspaceAdapter,
  isUnauthorizedError,
  type LoadState,
  type WorkspaceSummaryCounts,
} from '@/adapters'
import { DarkTooltip } from '@/components/DarkTooltip'
import { DataStateBanner } from '@/components/DataStateBanner'
import { CardSkeleton } from '@/components/skeletons/CardSkeleton'
import { useWorkspaceNavigation } from '@/hooks/useWorkspaceNavigation'

export function ExecutiveSummaryTab() {
  const navigate = useNavigate()
  const { goToTab } = useWorkspaceNavigation()
  const adapter = useMemo(() => createPlanningWorkspaceAdapter(supabase), [])
  const [state, setState] = useState<LoadState<WorkspaceSummaryCounts>>(() =>
    createInitialLoadState<WorkspaceSummaryCounts>()
  )
  const latestRef = useRef<{ data: WorkspaceSummaryCounts; updatedAt: number } | null>(null)

  const load = useCallback(async () => {
    setState((prev) => ({ ...prev, status: 'loading', error: null }))
    try {
      const response = await adapter.getWorkspaceSummary()
      const now = Date.now()
      latestRef.current = { data: response, updatedAt: now }
      setState({
        status: 'success',
        data: response,
        error: null,
        lastUpdatedAt: now,
      })
    } catch (error) {
      const adapterError =
        error instanceof AdapterError
          ? error
          : new AdapterError({ kind: 'server', message: 'Unable to load workspace summary.' })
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

  const data = state.data

  const chartData = useMemo(() => {
    if (!data) return []
    return [
      { name: 'Projects', count: data.projects, color: '#4DA6FF' },
      { name: 'Scenarios', count: data.scenarios, color: '#00C896' },
      { name: 'Revisions', count: data.revisions, color: '#7F77DD' },
      { name: 'Reports', count: data.reports, color: '#F5A623' },
      { name: 'Risks', count: data.risks_total, color: '#FF6B6B' },
      { name: 'Milestones', count: data.milestones_total, color: '#22D3EE' },
      { name: 'Comparisons', count: data.comparisons, color: '#A3E635' },
    ]
  }, [data])

  const totalRecords = data
    ? data.projects +
      data.scenarios +
      data.revisions +
      data.reports +
      data.risks_total +
      data.milestones_total +
      data.comparisons +
      data.verified_runs
    : 0

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-lg">Workspace Summary</h2>
          <p className="text-sm text-ink-secondary">
            Real authorized counts from your Supabase workspace — kept strictly separate from illustrative company planning templates.
          </p>
        </div>
        <button
          type="button"
          className="btn-ghost"
          aria-label="Refresh executive summary"
          onClick={() => void load()}
          disabled={state.status === 'loading'}
        >
          ↻
        </button>
      </div>

      <DataStateBanner
        status={state.status}
        error={state.error}
        lastUpdatedAt={state.lastUpdatedAt}
        onRetry={() => void load()}
        onSignIn={() => navigate('/login', { replace: true })}
      />

      {state.status === 'loading' && !data ? (
        <div className="grid gap-3 md:grid-cols-4">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : null}

      {data ? (
        <>
          {totalRecords === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface-1 px-4 py-3.5">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-ink-primary">Get started with your workspace</p>
                <p className="text-xs text-ink-secondary">
                  Your account has zero saved records yet. Create your first project and cash-flow scenario in Financial Planning — no demo numbers are injected.
                </p>
              </div>
              <button
                type="button"
                className="btn-primary text-xs px-3.5 py-2 shrink-0"
                onClick={() => goToTab('financial-planning')}
              >
                Start in Financial Planning
              </button>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: 'Projects', value: data.projects, sub: 'active & archived', tab: 'financial-planning' as const },
              { label: 'Financial Scenarios', value: data.scenarios, sub: `${data.revisions} immutable revisions`, tab: 'financial-planning' as const },
              { label: 'Saved Reports', value: data.reports, sub: 'private storage metadata', tab: 'history' as const },
              { label: 'Open Risks', value: data.risks_open, sub: `${data.risks_high} high severity`, tab: 'risk-register' as const },
              { label: 'Roadmap Milestones', value: data.milestones_total, sub: `${data.milestones_completed} completed`, tab: 'roadmap' as const },
              { label: 'Saved Comparisons', value: data.comparisons, sub: 'compound A/B profiles', tab: 'compare' as const },
              { label: 'Verified Runs', value: data.verified_runs, sub: 'trusted server results', tab: 'history' as const },
              { label: 'Last Synced (UTC)', value: data.generated_at_utc.slice(11, 19), sub: data.generated_at_utc.slice(0, 10), tab: null },
            ].map((card) => (
              <div
                key={card.label}
                className="rounded-2xl border border-[rgba(0,200,150,0.15)] bg-[#162220] p-4"
              >
                <div className="text-[11px] uppercase tracking-wider text-[#506860] mb-1.5">{card.label}</div>
                <div className="font-mono text-2xl font-bold text-[#E8F5F2]">{card.value}</div>
                <div className="flex items-center justify-between gap-2 mt-1">
                  <span className="text-xs text-[#8BA89F]">{card.sub}</span>
                  {card.tab ? (
                    <button
                      type="button"
                      className="text-[11px] text-[#00C896] hover:underline"
                      onClick={() => goToTab(card.tab)}
                    >
                      Open →
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-[rgba(0,200,150,0.15)] bg-[#162220] p-4">
            <h3 className="text-[15px] font-semibold text-[#E8F5F2] mb-3">Saved Workspace Records by Module</h3>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,200,150,0.08)" />
                <XAxis dataKey="name" tick={{ fill: '#8BA89F', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fill: '#8BA89F', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip content={<DarkTooltip />} />
                <Bar dataKey="count" radius={[6, 6, 0, 0]} name="Records">
                  {chartData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
            ML prediction metrics (accuracy, pass rate, and AI time-advantage estimates) are intentionally omitted here until a validated Python ML service is hosted and connected.
          </div>
        </>
      ) : null}
    </section>
  )
}
