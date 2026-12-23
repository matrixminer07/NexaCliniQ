import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '@/services/api'
import {
  AdapterError,
  createInitialLoadState,
  isUnauthorizedError,
  type LoadState,
} from '@/adapters'
import { DataStateBanner } from '@/components/DataStateBanner'
import { TableSkeleton } from '@/components/skeletons/TableSkeleton'
import type { HistoryRecord } from '@/types'

export function HistoryTab() {
  const navigate = useNavigate()
  const [state, setState] = useState<LoadState<HistoryRecord[]>>(() =>
    createInitialLoadState<HistoryRecord[]>()
  )
  const [query, setQuery] = useState('')
  const latestRef = useRef<{ data: HistoryRecord[]; updatedAt: number } | null>(null)

  const load = useCallback(async () => {
    setState((prev) => ({ ...prev, status: 'loading', error: null }))
    try {
      const data = await api.history(50)
      const now = Date.now()
      latestRef.current = { data, updatedAt: now }
      setState({
        status: data.length === 0 ? 'empty' : 'success',
        data,
        error: null,
        lastUpdatedAt: now,
      })
    } catch (error) {
      const adapterError =
        error instanceof AdapterError
          ? error
          : new AdapterError({ kind: 'network', message: 'Unable to load prediction history.' })
      if (adapterError.kind === 'aborted') return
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
  }, [])

  useEffect(() => {
    void load()
    return () => {
      api.cancel('history:list')
    }
  }, [load])

  const rows = useMemo(() => state.data ?? [], [state.data])
  const filtered = useMemo(
    () => rows.filter((r) => r.compound_name.toLowerCase().includes(query.toLowerCase())),
    [rows, query]
  )

  const resultClass = (score: number) => {
    if (score >= 0.7) return 'bg-[#DCFCE7] text-[#166534]'
    if (score >= 0.4) return 'bg-[#FEF3C7] text-[#92400E]'
    return 'bg-[#FEE2E2] text-[#991B1B]'
  }

  return (
    <section className="card-p space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg">Prediction History</h2>
          <p className="text-sm text-ink-secondary">Recent model outputs and outcomes.</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn-ghost"
            aria-label="Refresh history"
            onClick={() => void load()}
            disabled={state.status === 'loading'}
          >
            ↻
          </button>
          <input
            className="input max-w-xs"
            placeholder="Search by compound"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <DataStateBanner
        status={state.status}
        error={state.error}
        lastUpdatedAt={state.lastUpdatedAt}
        emptyTitle="No predictions yet"
        emptyMessage="Run your first compound prediction to see results here."
        onRetry={() => void load()}
        onSignIn={() => navigate('/login', { replace: true })}
      />

      {state.status === 'loading' && !state.data ? <TableSkeleton rows={6} /> : null}

      {rows.length > 0 ? (
        <div className="overflow-auto max-h-[420px]">
          <table className="w-full text-sm">
            <thead className="text-ink-secondary">
              <tr>
                <th className="text-left py-2">Date</th>
                <th className="text-left">Compound</th>
                <th className="text-left">Score</th>
                <th className="text-left">Result</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.id} className="border-t border-[rgba(0,200,150,0.08)]">
                  <td className="py-2 text-ink-secondary">{new Date(r.timestamp).toLocaleString()}</td>
                  <td>{r.compound_name || r.id}</td>
                  <td className="font-mono">{(r.probability * 100).toFixed(1)}%</td>
                  <td>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${resultClass(r.probability)}`}>
                      {r.verdict}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  )
}
