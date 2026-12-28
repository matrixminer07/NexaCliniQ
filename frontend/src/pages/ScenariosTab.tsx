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
  type ActiveScenarioSummary,
  type LoadState,
} from '@/adapters'
import { DataStateBanner } from '@/components/DataStateBanner'
import { useAppStore } from '@/store'
import { useWorkspaceNavigation } from '@/hooks/useWorkspaceNavigation'
import { CardSkeleton } from '@/components/skeletons/CardSkeleton'

const SCENARIOS_PAGE_SIZE = 20

interface ScenariosPageBundle {
  items: ActiveScenarioSummary[]
  total: number
  page: number
  search: string
}

export function ScenariosTab() {
  const navigate = useNavigate()
  const { goToTab } = useWorkspaceNavigation()
  const setPendingOpenScenarioId = useAppStore((s) => s.setPendingOpenScenarioId)
  const adapter = useMemo(() => createFinancialPlanningAdapter(supabase), [])
  const [state, setState] = useState<LoadState<ScenariosPageBundle>>(() =>
    createInitialLoadState<ScenariosPageBundle>()
  )
  const [draftSearch, setDraftSearch] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null)
  const [archivingId, setArchivingId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)
  const latestRef = useRef<{ data: ScenariosPageBundle; updatedAt: number } | null>(null)
  const requestSeqRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      requestSeqRef.current += 1
    }
  }, [])

  const loadFirstPage = useCallback(
    async (searchTerm: string) => {
      const seq = ++requestSeqRef.current
      setActionError(null)
      setLoadMoreError(null)
      setState((prev) => ({ ...prev, status: 'loading', error: null }))
      try {
        const page = await adapter.listActiveScenariosPage({
          page: 1,
          pageSize: SCENARIOS_PAGE_SIZE,
          search: searchTerm || undefined,
          status: 'active',
        })
        if (!mountedRef.current || requestSeqRef.current !== seq) return
        const bundle: ScenariosPageBundle = {
          items: page.items,
          total: page.total,
          page: page.page,
          search: searchTerm,
        }
        const now = Date.now()
        latestRef.current = { data: bundle, updatedAt: now }
        setState({
          status: bundle.items.length === 0 ? 'empty' : 'success',
          data: bundle,
          error: null,
          lastUpdatedAt: now,
        })
      } catch (error) {
        if (!mountedRef.current || requestSeqRef.current !== seq) return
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
    },
    [adapter]
  )

  useEffect(() => {
    void loadFirstPage(appliedSearch)
  }, [appliedSearch, loadFirstPage])

  const loadMore = async () => {
    const current = state.data
    if (!current || loadingMore || current.items.length >= current.total) return
    const seq = requestSeqRef.current
    setLoadingMore(true)
    setLoadMoreError(null)
    try {
      const nextPageNum = current.page + 1
      const page = await adapter.listActiveScenariosPage({
        page: nextPageNum,
        pageSize: SCENARIOS_PAGE_SIZE,
        search: current.search || undefined,
        status: 'active',
      })
      if (!mountedRef.current || requestSeqRef.current !== seq) return
      const existingIds = new Set(current.items.map((item) => item.scenario_id))
      const appended = [...current.items, ...page.items.filter((item) => !existingIds.has(item.scenario_id))]
      const bundle: ScenariosPageBundle = {
        items: appended,
        total: page.total,
        page: page.page,
        search: current.search,
      }
      const now = Date.now()
      latestRef.current = { data: bundle, updatedAt: now }
      setState({
        status: 'success',
        data: bundle,
        error: null,
        lastUpdatedAt: now,
      })
    } catch (error) {
      if (!mountedRef.current || requestSeqRef.current !== seq) return
      setLoadMoreError(formatUserError(error, 'Failed to load more scenarios.'))
    } finally {
      if (mountedRef.current) {
        setLoadingMore(false)
      }
    }
  }

  const onOpenScenario = (scenarioId: string) => {
    setPendingOpenScenarioId(scenarioId)
    goToTab('financial-planning')
  }

  const onArchive = async (scenarioId: string, name: string) => {
    if (archivingId) return
    setActionError(null)
    setActionSuccess(null)
    setArchivingId(scenarioId)
    try {
      await adapter.archiveScenario(scenarioId)
      setActionSuccess(`Archived "${name}". Its immutable revision history remains preserved.`)
      await loadFirstPage(appliedSearch)
    } catch (error) {
      setActionError(formatUserError(error, 'Failed to archive scenario.'))
    } finally {
      if (mountedRef.current) {
        setArchivingId(null)
      }
    }
  }

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setAppliedSearch(draftSearch.trim())
  }

  const items = state.data?.items ?? []
  const total = state.data?.total ?? 0
  const hasMore = items.length < total
  const isFilteredEmpty = Boolean(appliedSearch) && state.status === 'empty'

  return (
    <section className="space-y-4">
      <div className="card-p space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg">Saved Financial Scenarios</h2>
            <p className="text-sm text-ink-secondary">
              One card per active scenario showing its latest immutable revision from{' '}
              <span className="font-mono text-xs text-ink-primary">scenario_latest_revision_v</span>.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn-primary text-xs px-3 py-1.5"
              onClick={() => goToTab('financial-planning')}
            >
              Open Financial Planning
            </button>
            <button
              type="button"
              className="btn-ghost"
              aria-label="Refresh scenarios"
              onClick={() => void loadFirstPage(appliedSearch)}
              disabled={state.status === 'loading'}
            >
              ↻
            </button>
          </div>
        </div>

        <form onSubmit={handleSearchSubmit} className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            aria-label="Search active scenarios"
            className="input h-9 w-full sm:max-w-xs text-xs"
            placeholder="Search scenario name or description"
            value={draftSearch}
            onChange={(e) => setDraftSearch(e.target.value)}
          />
          <button
            type="submit"
            className="btn-ghost text-xs h-9"
            disabled={state.status === 'loading'}
          >
            Search
          </button>
          {appliedSearch ? (
            <button
              type="button"
              className="btn-ghost text-xs h-9"
              onClick={() => {
                setDraftSearch('')
                setAppliedSearch('')
              }}
            >
              Clear search
            </button>
          ) : null}
          <span className="text-xs text-ink-tertiary">
            {state.data
              ? `Showing ${items.length.toLocaleString()} of ${total.toLocaleString()} active scenario${total === 1 ? '' : 's'}`
              : 'Loading scenario counts…'}
          </span>
        </form>
        <p className="text-[11px] text-ink-tertiary">
          Server-side search covers scenario name and description. Project names are not indexed on this view and are excluded from search matching.
        </p>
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

      {isFilteredEmpty ? (
        <div className="card-p flex flex-wrap items-center justify-between gap-2 text-sm text-ink-secondary">
          <span>No active scenarios match &ldquo;{appliedSearch}&rdquo;.</span>
          <button
            type="button"
            className="btn-ghost text-xs"
            onClick={() => {
              setDraftSearch('')
              setAppliedSearch('')
            }}
          >
            Clear search
          </button>
        </div>
      ) : (
        <DataStateBanner
          status={state.status}
          error={state.error}
          lastUpdatedAt={state.lastUpdatedAt}
          emptyTitle="No active scenarios yet"
          emptyMessage="Create a financial planning scenario to see its latest revision here."
          onRetry={() => void loadFirstPage(appliedSearch)}
          onSignIn={() => navigate('/login', { replace: true })}
        />
      )}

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
              <div className="font-medium text-ink-primary">{scenario.name}</div>
              <span className="rounded border border-white/15 px-2 py-0.5 text-[10px] font-mono text-ink-secondary">
                v{scenario.current_revision_num}
              </span>
            </div>
            <div className="text-xs text-ink-secondary">
              {scenario.project_name} · {scenario.method ?? 'No revision yet'}
            </div>
            <div className="font-mono text-lg text-[#00C896]">
              {scenario.npv !== null && scenario.currency
                ? formatCurrencyAmount(scenario.npv, scenario.currency)
                : 'No committed NPV'}
            </div>
            <div className="text-xs text-ink-tertiary">
              Updated {(scenario.latest_revision_created_at ?? scenario.updated_at).slice(0, 10)} (UTC)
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
                onClick={() => void onArchive(scenario.scenario_id, scenario.name)}
              >
                {archivingId === scenario.scenario_id ? 'Archiving...' : 'Archive'}
              </button>
            </div>
          </article>
        ))}
      </div>

      {loadMoreError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-400/40 bg-red-500/10 px-4 py-2 text-xs text-red-100">
          <span>{loadMoreError}</span>
          <button type="button" className="btn-ghost text-xs" onClick={() => void loadMore()}>
            Retry loading more
          </button>
        </div>
      ) : null}

      {hasMore ? (
        <div className="flex items-center justify-center pt-1">
          <button
            type="button"
            className="btn-ghost text-xs px-4 py-2"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {loadingMore
              ? 'Loading more scenarios...'
              : `Load more scenarios (${(total - items.length).toLocaleString()} remaining)`}
          </button>
        </div>
      ) : null}
    </section>
  )
}
