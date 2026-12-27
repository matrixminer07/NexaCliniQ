import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '@/lib/supabaseClient'
import {
  AdapterError,
  createFinancialPlanningAdapter,
  createInitialLoadState,
  formatCurrencyAmount,
  formatUserError,
  isUnauthorizedError,
  type FinancialRevisionRecord,
  type LoadState,
} from '@/adapters'
import { DataStateBanner } from '@/components/DataStateBanner'
import { useAppStore } from '@/store'
import { CardSkeleton } from '@/components/skeletons/CardSkeleton'

export function ScenariosTab() {
  const navigate = useNavigate()
  const setCurrentTab = useAppStore((s) => s.setCurrentTab)
  const setPendingOpenScenarioId = useAppStore((s) => s.setPendingOpenScenarioId)
  const adapter = useMemo(() => createFinancialPlanningAdapter(supabase), [])
  const [state, setState] = useState<LoadState<FinancialRevisionRecord[]>>(() =>
    createInitialLoadState<FinancialRevisionRecord[]>()
  )
  const [archivingId, setArchivingId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)
  const latestRef = useRef<{ data: FinancialRevisionRecord[]; updatedAt: number } | null>(null)

  const load = useCallback(async () => {
    setActionError(null)
    setState((prev) => ({ ...prev, status: 'loading', error: null }))
    try {
      const page = await adapter.listRevisions({ page: 1, pageSize: 100, status: 'active' })
      // Keep only the latest revision per scenario_id for card overview.
      const latestByScenario = new Map<string, FinancialRevisionRecord>()
      for (const item of page.items) {
        const existing = latestByScenario.get(item.scenario_id)
        if (!existing || item.revision_number > existing.revision_number) {
          latestByScenario.set(item.scenario_id, item)
        }
      }
      const unique = [...latestByScenario.values()]
      const now = Date.now()
      latestRef.current = { data: unique, updatedAt: now }
      setState({
        status: unique.length === 0 ? 'empty' : 'success',
        data: unique,
        error: null,
        lastUpdatedAt: now,
      })
    } catch (error) {
      const adapterError =
        error instanceof AdapterError
          ? error
          : new AdapterError({ kind: 'server', message: 'Failed to load saved scenarios.' })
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

  const onOpenScenario = (scenarioId: string) => {
    setPendingOpenScenarioId(scenarioId)
    setCurrentTab('financial-planning')
  }

  const onArchive = async (scenarioId: string, name: string) => {
    if (archivingId) return
    setActionError(null)
    setActionSuccess(null)
    setArchivingId(scenarioId)
    try {
      await adapter.archiveScenario(scenarioId)
      setActionSuccess(`Archived "${name}". Its immutable revision history remains preserved.`)
      await load()
    } catch (error) {
      setActionError(formatUserError(error, 'Failed to archive scenario.'))
    } finally {
      setArchivingId(null)
    }
  }

  const items = state.data ?? []

  return (
    <section className="space-y-4">
      <div className="card-p">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg">Saved Financial Scenarios</h2>
            <p className="text-sm text-ink-secondary">
              Latest immutable revision for each active scenario stored in your private Supabase workspace.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn-primary text-xs px-3 py-1.5"
              onClick={() => setCurrentTab('financial-planning')}
            >
              Open Financial Planning
            </button>
            <button
              type="button"
              className="btn-ghost"
              aria-label="Refresh scenarios"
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

      <DataStateBanner
        status={state.status}
        error={state.error}
        lastUpdatedAt={state.lastUpdatedAt}
        emptyTitle="No active scenarios yet"
        emptyMessage="Create a financial planning scenario to see its latest revision here."
        onRetry={() => void load()}
        onSignIn={() => navigate('/login', { replace: true })}
      />

      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
        {state.status === 'loading' && !state.data ? (
          <>
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </>
        ) : null}

        {items.map((scenario) => (
          <article key={scenario.scenario_id} className="card-p space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="font-medium text-ink-primary">{scenario.scenario_name}</div>
              <span className="rounded border border-white/15 px-2 py-0.5 text-[10px] font-mono text-ink-secondary">
                v{scenario.revision_number}
              </span>
            </div>
            <div className="text-xs text-ink-secondary">{scenario.project_name} · {scenario.method}</div>
            <div className="font-mono text-lg text-[#00C896]">
              {formatCurrencyAmount(scenario.npv, scenario.currency)}
            </div>
            <div className="text-xs text-ink-tertiary">
              Updated {scenario.created_at.slice(0, 10)} (UTC)
            </div>
            <div className="pt-2 flex items-center gap-2">
              <button
                type="button"
                className="btn-ghost text-xs"
                onClick={() => onOpenScenario(scenario.scenario_id)}
              >
                Open
              </button>
              <button
                type="button"
                className="btn-ghost text-xs text-amber-200 disabled:opacity-50"
                disabled={archivingId === scenario.scenario_id}
                onClick={() => void onArchive(scenario.scenario_id, scenario.scenario_name)}
              >
                {archivingId === scenario.scenario_id ? 'Archiving...' : 'Archive'}
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}
