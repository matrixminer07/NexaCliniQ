import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '@/lib/supabaseClient'
import {
  AdapterError,
  createDownloadGuard,
  createFinancialPlanningAdapter,
  createInitialLoadState,
  createPlanningWorkspaceAdapter,
  formatCurrencyAmount,
  formatUserError,
  isUnauthorizedError,
  redactSignedUrls,
  sanitizeReportFilename,
  triggerPrivateReportBlobDownload,
  type FinancialRevisionRecord,
  type LoadState,
  type ReportListItem,
} from '@/adapters'
import { DataStateBanner } from '@/components/DataStateBanner'
import { TableSkeleton } from '@/components/skeletons/TableSkeleton'
import { useWorkspaceNavigation } from '@/hooks/useWorkspaceNavigation'

const REVISIONS_PAGE_SIZE = 25
const REPORTS_PAGE_SIZE = 25

interface HistoryBundle {
  revisions: FinancialRevisionRecord[]
  revisionsTotal: number
  revisionsPage: number
  revisionsSearch: string
  reports: ReportListItem[]
  reportsTotal: number
  reportsPage: number
}

export function HistoryTab() {
  const navigate = useNavigate()
  const { goToTab } = useWorkspaceNavigation()
  const financialAdapter = useMemo(() => createFinancialPlanningAdapter(supabase), [])
  const workspaceAdapter = useMemo(() => createPlanningWorkspaceAdapter(supabase), [])
  const [state, setState] = useState<LoadState<HistoryBundle>>(() =>
    createInitialLoadState<HistoryBundle>()
  )
  const [query, setQuery] = useState('')
  const [appliedRevisionSearch, setAppliedRevisionSearch] = useState('')
  const [loadingMoreRevisions, setLoadingMoreRevisions] = useState(false)
  const [loadingMoreReports, setLoadingMoreReports] = useState(false)
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [downloadSuccess, setDownloadSuccess] = useState<string | null>(null)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const downloadGuardRef = useRef(createDownloadGuard())
  const latestRef = useRef<{ data: HistoryBundle; updatedAt: number } | null>(null)
  const requestSeqRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      requestSeqRef.current += 1
    }
  }, [])

  const load = useCallback(
    async (revisionSearch = appliedRevisionSearch) => {
      const seq = ++requestSeqRef.current
      setDownloadError(null)
      setDownloadSuccess(null)
      setLoadMoreError(null)
      setState((prev) => ({ ...prev, status: 'loading', error: null }))
      try {
        const [revPage, reportPage] = await Promise.all([
          financialAdapter.listRevisions({
            page: 1,
            pageSize: REVISIONS_PAGE_SIZE,
            search: revisionSearch || undefined,
          }),
          workspaceAdapter.listMyReportsPage({ page: 1, pageSize: REPORTS_PAGE_SIZE }),
        ])
        if (!mountedRef.current || requestSeqRef.current !== seq) return
        const bundle: HistoryBundle = {
          revisions: revPage.items,
          revisionsTotal: revPage.total,
          revisionsPage: revPage.page,
          revisionsSearch: revisionSearch,
          reports: reportPage.items,
          reportsTotal: reportPage.total,
          reportsPage: reportPage.page,
        }
        const now = Date.now()
        latestRef.current = { data: bundle, updatedAt: now }
        setState({
          status:
            bundle.revisions.length === 0 &&
            bundle.reports.length === 0 &&
            !revisionSearch
              ? 'empty'
              : 'success',
          data: bundle,
          error: null,
          lastUpdatedAt: now,
        })
      } catch (error) {
        if (!mountedRef.current || requestSeqRef.current !== seq) return
        const adapterError =
          error instanceof AdapterError
            ? error
            : new AdapterError({ kind: 'server', message: 'Unable to load saved history.' })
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
    [appliedRevisionSearch, financialAdapter, workspaceAdapter]
  )

  useEffect(() => {
    void load(appliedRevisionSearch)
  }, [appliedRevisionSearch, load])

  const loadMoreRevisions = async () => {
    const current = state.data
    if (!current || loadingMoreRevisions || current.revisions.length >= current.revisionsTotal) return
    const seq = requestSeqRef.current
    setLoadingMoreRevisions(true)
    setLoadMoreError(null)
    try {
      const nextPage = await financialAdapter.listRevisions({
        page: current.revisionsPage + 1,
        pageSize: REVISIONS_PAGE_SIZE,
        search: current.revisionsSearch || undefined,
      })
      if (!mountedRef.current || requestSeqRef.current !== seq) return
      const seen = new Set(current.revisions.map((r) => r.revision_id))
      const merged = [...current.revisions, ...nextPage.items.filter((r) => !seen.has(r.revision_id))]
      const bundle: HistoryBundle = {
        ...current,
        revisions: merged,
        revisionsTotal: nextPage.total,
        revisionsPage: nextPage.page,
      }
      const now = Date.now()
      latestRef.current = { data: bundle, updatedAt: now }
      setState({ status: 'success', data: bundle, error: null, lastUpdatedAt: now })
    } catch (error) {
      if (!mountedRef.current || requestSeqRef.current !== seq) return
      setLoadMoreError(formatUserError(error, 'Failed to load more revisions.'))
    } finally {
      if (mountedRef.current) setLoadingMoreRevisions(false)
    }
  }

  const loadMoreReports = async () => {
    const current = state.data
    if (!current || loadingMoreReports || current.reports.length >= current.reportsTotal) return
    const seq = requestSeqRef.current
    setLoadingMoreReports(true)
    setLoadMoreError(null)
    try {
      const nextPage = await workspaceAdapter.listMyReportsPage({
        page: current.reportsPage + 1,
        pageSize: REPORTS_PAGE_SIZE,
      })
      if (!mountedRef.current || requestSeqRef.current !== seq) return
      const seen = new Set(current.reports.map((r) => r.id))
      const merged = [...current.reports, ...nextPage.items.filter((r) => !seen.has(r.id))]
      const bundle: HistoryBundle = {
        ...current,
        reports: merged,
        reportsTotal: nextPage.total,
        reportsPage: nextPage.page,
      }
      const now = Date.now()
      latestRef.current = { data: bundle, updatedAt: now }
      setState({ status: 'success', data: bundle, error: null, lastUpdatedAt: now })
    } catch (error) {
      if (!mountedRef.current || requestSeqRef.current !== seq) return
      setLoadMoreError(formatUserError(error, 'Failed to load more reports.'))
    } finally {
      if (mountedRef.current) setLoadingMoreReports(false)
    }
  }

  const filteredRevisions = useMemo(() => {
    const items = state.data?.revisions ?? []
    const needle = query.trim().toLowerCase()
    if (!needle) return items
    return items.filter(
      (r) =>
        r.scenario_name.toLowerCase().includes(needle) ||
        r.project_name.toLowerCase().includes(needle) ||
        r.method.toLowerCase().includes(needle) ||
        r.change_summary.toLowerCase().includes(needle)
    )
  }, [state.data, query])

  const filteredReports = useMemo(() => {
    const items = state.data?.reports ?? []
    const needle = query.trim().toLowerCase()
    if (!needle) return items
    return items.filter(
      (r) =>
        r.title.toLowerCase().includes(needle) ||
        r.report_type.toLowerCase().includes(needle)
    )
  }, [state.data, query])

  const handleDownloadReport = async (report: ReportListItem) => {
    if (downloadGuardRef.current.isActive()) return
    if (!downloadGuardRef.current.acquire(report.id)) return

    setDownloadError(null)
    setDownloadSuccess(null)
    setDownloadingId(report.id)
    try {
      const verified = await workspaceAdapter.downloadPrivateReport({
        storagePath: report.storage_path,
        expectedSha256: report.sha256_checksum,
        mimeType: report.mime_type,
      })

      const rawFilename = report.storage_path.split('/').pop() || report.title
      const filename = sanitizeReportFilename(rawFilename, verified.mimeType)
      const delivered = triggerPrivateReportBlobDownload({
        blob: verified.blob,
        filename,
        mimeType: verified.mimeType,
      })

      setDownloadSuccess(
        `Verified download "${delivered.filename}" (${delivered.byteSize.toLocaleString()} bytes, SHA-256 ${verified.sha256Hex.slice(0, 12)}…) saved.`
      )
    } catch (error) {
      setDownloadError(
        redactSignedUrls(formatUserError(error, 'Unable to download private report.'))
      )
    } finally {
      downloadGuardRef.current.release(report.id)
      if (mountedRef.current) setDownloadingId(null)
    }
  }

  const handleSearchServer = (e: React.FormEvent) => {
    e.preventDefault()
    setAppliedRevisionSearch(query.trim())
  }

  const hasMoreRevisions = Boolean(
    state.data && state.data.revisions.length < state.data.revisionsTotal
  )
  const hasMoreReports = Boolean(
    state.data && state.data.reports.length < state.data.reportsTotal
  )
  const isLocalFilterActive = Boolean(query.trim())

  return (
    <section className="space-y-4">
      <div className="card-p space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg">Revision & Report History</h2>
            <p className="text-sm text-ink-secondary">
              Immutable financial scenario revisions and private storage reports belonging to your account.
            </p>
          </div>
          <form onSubmit={handleSearchServer} className="flex flex-wrap items-center gap-2">
            <input
              aria-label="Filter revisions and reports"
              className="input max-w-xs"
              placeholder="Filter by scenario, project, or report"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button type="submit" className="btn-ghost text-xs" disabled={state.status === 'loading'}>
              Search revisions
            </button>
            {appliedRevisionSearch || query ? (
              <button
                type="button"
                className="btn-ghost text-xs"
                onClick={() => {
                  setQuery('')
                  setAppliedRevisionSearch('')
                }}
              >
                Clear
              </button>
            ) : null}
            <button
              type="button"
              className="btn-ghost"
              aria-label="Refresh history"
              onClick={() => void load(appliedRevisionSearch)}
              disabled={state.status === 'loading'}
            >
              ↻
            </button>
          </form>
        </div>
        <p className="text-[11px] text-ink-tertiary">
          Search scope: &ldquo;Search revisions&rdquo; runs server-side over scenario name and change summary across all revisions. Instant text filtering applies only to loaded rows (reports have no server-side text search index yet — use &ldquo;Load more&rdquo; to inspect older entries).
        </p>
        <div className="rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
          Legacy Python ML prediction run logs are pending separate Python model hosting and are not mixed into this view.
        </div>
      </div>

      {loadMoreError ? (
        <div role="alert" className="rounded-lg border border-red-400/40 bg-red-500/10 px-4 py-2 text-xs text-red-100">
          {loadMoreError}
        </div>
      ) : null}

      {downloadError ? (
        <div role="alert" className="rounded-lg border border-red-400/40 bg-red-500/10 px-4 py-2 text-xs text-red-100">
          {downloadError}
        </div>
      ) : null}

      {downloadSuccess ? (
        <div role="status" aria-live="polite" className="rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-100">
          {downloadSuccess}
        </div>
      ) : null}

      <DataStateBanner
        status={state.status}
        error={state.error}
        lastUpdatedAt={state.lastUpdatedAt}
        emptyTitle="No saved revisions or reports yet"
        emptyMessage="Create a financial planning scenario and save a revision or export a report to see it here."
        onRetry={() => void load(appliedRevisionSearch)}
        onSignIn={() => navigate('/login', { replace: true })}
      />

      {state.status === 'loading' && !state.data ? <TableSkeleton rows={6} /> : null}

      {state.data ? (
        <>
          <div className="card-p space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base">
                  Financial Scenario Revisions ({filteredRevisions.length}
                  {isLocalFilterActive ? ' matching loaded' : ''})
                </h3>
                <p className="text-xs text-ink-tertiary">
                  Loaded {state.data.revisions.length.toLocaleString()} of{' '}
                  {state.data.revisionsTotal.toLocaleString()} total revision
                  {state.data.revisionsTotal === 1 ? '' : 's'}
                  {state.data.revisionsSearch ? ` matching "${state.data.revisionsSearch}" (server-side)` : ''}.
                </p>
              </div>
              <button type="button" className="btn-ghost text-xs" onClick={() => goToTab('financial-planning')}>
                Open Financial Planning →
              </button>
            </div>
            {filteredRevisions.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink-secondary">
                <span>
                  {state.data.revisions.length === 0 && !appliedRevisionSearch
                    ? 'No saved revisions yet.'
                    : 'No revisions match your filter.'}
                </span>
                {(query.trim() || appliedRevisionSearch) ? (
                  <button
                    type="button"
                    className="btn-ghost text-xs"
                    onClick={() => {
                      setQuery('')
                      setAppliedRevisionSearch('')
                    }}
                  >
                    Clear filter
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="overflow-auto max-h-[360px]">
                <table className="w-full text-sm">
                  <thead className="text-ink-secondary text-xs uppercase tracking-wider">
                    <tr>
                      <th className="text-left py-2 pr-3">Saved (UTC)</th>
                      <th className="text-left pr-3">Project</th>
                      <th className="text-left pr-3">Scenario</th>
                      <th className="text-left pr-3">Rev</th>
                      <th className="text-left pr-3">Method</th>
                      <th className="text-right">NPV</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRevisions.map((rev) => (
                      <tr key={rev.revision_id} className="border-t border-white/10">
                        <td className="py-2 pr-3 text-ink-secondary whitespace-nowrap">
                          {rev.created_at.replace('T', ' ').slice(0, 19)}
                        </td>
                        <td className="pr-3">{rev.project_name}</td>
                        <td className="pr-3 font-medium">{rev.scenario_name}</td>
                        <td className="pr-3 font-mono text-xs">v{rev.revision_number}</td>
                        <td className="pr-3 text-xs text-ink-secondary">{rev.method}</td>
                        <td className="text-right font-mono">{formatCurrencyAmount(rev.npv, rev.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {hasMoreRevisions ? (
              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  className="btn-ghost text-xs px-4 py-1.5"
                  disabled={loadingMoreRevisions}
                  onClick={() => void loadMoreRevisions()}
                >
                  {loadingMoreRevisions
                    ? 'Loading more revisions...'
                    : `Load more revisions (${(state.data.revisionsTotal - state.data.revisions.length).toLocaleString()} remaining)`}
                </button>
              </div>
            ) : null}
          </div>

          <div className="card-p space-y-3">
            <div>
              <h3 className="font-display text-base">
                Private Saved Reports ({filteredReports.length}
                {isLocalFilterActive ? ' matching loaded' : ''})
              </h3>
              <p className="text-xs text-ink-tertiary">
                Loaded {state.data.reports.length.toLocaleString()} of{' '}
                {state.data.reportsTotal.toLocaleString()} total saved report
                {state.data.reportsTotal === 1 ? '' : 's'}
                {isLocalFilterActive && hasMoreReports
                  ? ' — text filter checks loaded reports only.'
                  : '.'}
              </p>
            </div>
            {filteredReports.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink-secondary">
                <span>
                  {state.data.reports.length === 0
                    ? 'No saved reports yet.'
                    : hasMoreReports
                      ? 'No loaded reports match your filter. Load more reports to search older entries.'
                      : 'No reports match your filter.'}
                </span>
                <div className="flex items-center gap-2">
                  {hasMoreReports ? (
                    <button
                      type="button"
                      className="btn-ghost text-xs"
                      disabled={loadingMoreReports}
                      onClick={() => void loadMoreReports()}
                    >
                      {loadingMoreReports ? 'Loading...' : 'Load more reports'}
                    </button>
                  ) : null}
                  {query.trim() && state.data.reports.length > 0 ? (
                    <button type="button" className="btn-ghost text-xs" onClick={() => setQuery('')}>
                      Clear filter
                    </button>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="overflow-auto max-h-[320px]">
                <table className="w-full text-sm">
                  <thead className="text-ink-secondary text-xs uppercase tracking-wider">
                    <tr>
                      <th className="text-left py-2 pr-3">Created</th>
                      <th className="text-left pr-3">Title</th>
                      <th className="text-left pr-3">Type</th>
                      <th className="text-left pr-3">SHA-256</th>
                      <th className="text-right">Download</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredReports.map((report) => (
                      <tr key={report.id} className="border-t border-white/10">
                        <td className="py-2 pr-3 text-ink-secondary whitespace-nowrap">
                          {report.created_at.replace('T', ' ').slice(0, 19)}
                        </td>
                        <td className="pr-3 font-medium">{report.title}</td>
                        <td className="pr-3 text-xs text-ink-secondary">{report.report_type}</td>
                        <td className="pr-3 font-mono text-xs text-ink-tertiary">
                          {report.sha256_checksum ? `${report.sha256_checksum.slice(0, 12)}…` : '—'}
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            className="btn-ghost text-xs disabled:opacity-50"
                            disabled={downloadingId !== null}
                            onClick={() => void handleDownloadReport(report)}
                          >
                            {downloadingId === report.id ? 'Downloading...' : 'Download'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {hasMoreReports ? (
              <div className="flex justify-center pt-1">
                <button
                  type="button"
                  className="btn-ghost text-xs px-4 py-1.5"
                  disabled={loadingMoreReports}
                  onClick={() => void loadMoreReports()}
                >
                  {loadingMoreReports
                    ? 'Loading more reports...'
                    : `Load more reports (${(state.data.reportsTotal - state.data.reports.length).toLocaleString()} remaining)`}
                </button>
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  )
}
