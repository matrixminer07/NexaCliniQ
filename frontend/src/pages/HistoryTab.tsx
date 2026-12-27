import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '@/lib/supabaseClient'
import {
  AdapterError,
  createFinancialPlanningAdapter,
  createInitialLoadState,
  createPlanningWorkspaceAdapter,
  formatCurrencyAmount,
  formatUserError,
  isUnauthorizedError,
  type FinancialRevisionRecord,
  type LoadState,
  type ReportListItem,
} from '@/adapters'
import { DataStateBanner } from '@/components/DataStateBanner'
import { TableSkeleton } from '@/components/skeletons/TableSkeleton'
import { useAppStore } from '@/store'

interface HistoryBundle {
  revisions: FinancialRevisionRecord[]
  reports: ReportListItem[]
}

export function HistoryTab() {
  const navigate = useNavigate()
  const setCurrentTab = useAppStore((s) => s.setCurrentTab)
  const financialAdapter = useMemo(() => createFinancialPlanningAdapter(supabase), [])
  const workspaceAdapter = useMemo(() => createPlanningWorkspaceAdapter(supabase), [])
  const [state, setState] = useState<LoadState<HistoryBundle>>(() =>
    createInitialLoadState<HistoryBundle>()
  )
  const [query, setQuery] = useState('')
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const latestRef = useRef<{ data: HistoryBundle; updatedAt: number } | null>(null)

  const load = useCallback(async () => {
    setDownloadError(null)
    setState((prev) => ({ ...prev, status: 'loading', error: null }))
    try {
      const [revPage, reports] = await Promise.all([
        financialAdapter.listRevisions({ page: 1, pageSize: 50 }),
        workspaceAdapter.listMyReports(),
      ])
      const bundle: HistoryBundle = { revisions: revPage.items, reports }
      const now = Date.now()
      latestRef.current = { data: bundle, updatedAt: now }
      setState({
        status: bundle.revisions.length === 0 && bundle.reports.length === 0 ? 'empty' : 'success',
        data: bundle,
        error: null,
        lastUpdatedAt: now,
      })
    } catch (error) {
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
  }, [financialAdapter, workspaceAdapter])

  useEffect(() => {
    void load()
  }, [load])

  const filteredRevisions = useMemo(() => {
    const items = state.data?.revisions ?? []
    const needle = query.trim().toLowerCase()
    if (!needle) return items
    return items.filter(
      (r) =>
        r.scenario_name.toLowerCase().includes(needle) ||
        r.project_name.toLowerCase().includes(needle) ||
        r.method.toLowerCase().includes(needle)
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
    if (downloadingId) return
    setDownloadError(null)
    setDownloadingId(report.id)
    try {
      const signedUrl = await workspaceAdapter.getReportSignedUrl(report.storage_path)
      const anchor = document.createElement('a')
      anchor.href = signedUrl
      anchor.rel = 'noopener noreferrer'
      anchor.download = report.storage_path.split('/').pop() || report.title
      anchor.click()
    } catch (error) {
      setDownloadError(formatUserError(error, 'Unable to generate private download link.'))
    } finally {
      setDownloadingId(null)
    }
  }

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
          <div className="flex items-center gap-2">
            <input
              className="input max-w-xs"
              placeholder="Filter by scenario, project, or report"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
              type="button"
              className="btn-ghost"
              aria-label="Refresh history"
              onClick={() => void load()}
              disabled={state.status === 'loading'}
            >
              ↻
            </button>
          </div>
        </div>
        <div className="rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
          Legacy Python ML prediction run logs are pending separate Python model hosting and are not mixed into this view.
        </div>
      </div>

      {downloadError ? (
        <div role="alert" className="rounded-lg border border-red-400/40 bg-red-500/10 px-4 py-2 text-xs text-red-100">
          {downloadError}
        </div>
      ) : null}

      <DataStateBanner
        status={state.status}
        error={state.error}
        lastUpdatedAt={state.lastUpdatedAt}
        emptyTitle="No saved revisions or reports yet"
        emptyMessage="Create a financial planning scenario and save a revision or export a report to see it here."
        onRetry={() => void load()}
        onSignIn={() => navigate('/login', { replace: true })}
      />

      {state.status === 'loading' && !state.data ? <TableSkeleton rows={6} /> : null}

      {state.data ? (
        <>
          <div className="card-p space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base">Financial Scenario Revisions ({filteredRevisions.length})</h3>
              <button type="button" className="btn-ghost text-xs" onClick={() => setCurrentTab('financial-planning')}>
                Open Financial Planning →
              </button>
            </div>
            {filteredRevisions.length === 0 ? (
              <p className="text-sm text-ink-secondary">No matching revisions.</p>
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
          </div>

          <div className="card-p space-y-3">
            <h3 className="font-display text-base">Private Saved Reports ({filteredReports.length})</h3>
            {filteredReports.length === 0 ? (
              <p className="text-sm text-ink-secondary">No saved reports found.</p>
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
                            className="btn-ghost text-xs"
                            disabled={downloadingId === report.id}
                            onClick={() => void handleDownloadReport(report)}
                          >
                            {downloadingId === report.id ? 'Preparing...' : 'Download'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : null}
    </section>
  )
}
