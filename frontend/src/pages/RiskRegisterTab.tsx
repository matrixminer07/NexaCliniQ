import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type RiskRegisterDataRow } from '@/services/api'
import {
  AdapterError,
  createInitialLoadState,
  formatUserError,
  isUnauthorizedError,
  type LoadState,
} from '@/adapters'
import { DataStateBanner } from '@/components/DataStateBanner'
import { CardSkeleton } from '@/components/skeletons/CardSkeleton'
import { downloadCsv } from '@/utils/export'

const SEV_COLORS: Record<RiskRegisterDataRow['severity'], string> = {
  high: '#FF6B6B',
  medium: '#F5A623',
  low: '#00C896',
}

const SEV_BG: Record<RiskRegisterDataRow['severity'], string> = {
  high: 'rgba(255,107,107,0.1)',
  medium: 'rgba(245,166,35,0.1)',
  low: 'rgba(0,200,150,0.1)',
}

export function RiskRegisterTab() {
  const navigate = useNavigate()
  const [state, setState] = useState<LoadState<RiskRegisterDataRow[]>>(() =>
    createInitialLoadState<RiskRegisterDataRow[]>()
  )
  const [filter, setFilter] = useState<'all' | 'high' | 'medium' | 'low'>('all')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const latestRef = useRef<{ data: RiskRegisterDataRow[]; updatedAt: number } | null>(null)

  const load = useCallback(async () => {
    setExportError(null)
    setState((prev) => ({ ...prev, status: 'loading', error: null }))
    try {
      const response = await api.riskRegisterData()
      const now = Date.now()
      latestRef.current = { data: response.risks, updatedAt: now }
      setState({
        status: response.risks.length === 0 ? 'empty' : 'success',
        data: response.risks,
        error: null,
        lastUpdatedAt: now,
      })
    } catch (error) {
      const adapterError =
        error instanceof AdapterError
          ? error
          : new AdapterError({ kind: 'network', message: 'Unable to load risk register.' })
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
      api.cancel('data:risk-register')
    }
  }, [load])

  const rows = useMemo(() => state.data ?? [], [state.data])

  const summary = useMemo(
    () => ({
      total: rows.length,
      high: rows.filter((item) => item.severity === 'high').length,
      medium: rows.filter((item) => item.severity === 'medium').length,
      low: rows.filter((item) => item.severity === 'low').length,
    }),
    [rows]
  )

  const filtered = useMemo(
    () => (filter === 'all' ? rows : rows.filter((item) => item.severity === filter)),
    [filter, rows]
  )

  const handleExportCsv = () => {
    setExportError(null)
    try {
      downloadCsv(
        'risk-register.csv',
        filtered.map((risk) => ({
          id: risk.id,
          category: risk.category,
          severity: risk.severity,
          title: risk.title,
          score: risk.score,
          status: risk.status,
        }))
      )
    } catch (error) {
      setExportError(formatUserError(error, 'CSV export unavailable.'))
    }
  }

  return (
    <section className="space-y-4">
      <div className="card-p">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-lg">Risk Register</h2>
          <div className="flex items-center gap-2">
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
        <p className="text-sm text-ink-secondary">Strategic and operational risks with mitigation coverage.</p>
      </div>

      {exportError ? (
        <div role="alert" className="rounded-lg border border-red-400/40 bg-red-500/10 px-4 py-2 text-xs text-red-100">
          {exportError}
        </div>
      ) : null}

      <DataStateBanner
        status={state.status}
        error={state.error}
        lastUpdatedAt={state.lastUpdatedAt}
        emptyTitle="No risks recorded"
        emptyMessage="Zero risk register items were returned by the backend."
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

      {state.data ? (
        <>
          <div className="grid md:grid-cols-4 gap-3">
            {[
              { label: 'Total risks', value: summary.total, color: '#E8F5F2' },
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

          <div className="flex flex-wrap gap-2">
            {(['all', 'high', 'medium', 'low'] as const).map((item) => (
              <button
                key={item}
                type="button"
                className="btn-ghost"
                style={{
                  borderColor: filter === item ? '#00C896' : 'rgba(0,200,150,0.2)',
                  color: filter === item ? '#00C896' : undefined,
                }}
                onClick={() => setFilter(item)}
              >
                {item === 'all' ? 'All risks' : `${item[0].toUpperCase()}${item.slice(1)}`}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {filtered.map((risk) => (
              <div
                key={risk.id}
                onClick={() => setExpanded(expanded === risk.id ? null : risk.id)}
                style={{
                  background: '#162220',
                  border: `1px solid ${SEV_COLORS[risk.severity]}25`,
                  borderLeft: `3px solid ${SEV_COLORS[risk.severity]}`,
                  borderRadius: '0 12px 12px 0',
                  padding: '16px 20px',
                  cursor: 'pointer',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#E8F5F2', marginBottom: 2 }}>{risk.title}</div>
                    <div style={{ fontSize: 11, color: '#8BA89F' }}>{risk.category} · ID: {risk.id}</div>
                  </div>
                  <span
                    style={{
                      padding: '3px 10px',
                      borderRadius: 20,
                      fontSize: 10,
                      fontWeight: 600,
                      background: SEV_BG[risk.severity],
                      color: SEV_COLORS[risk.severity],
                      textTransform: 'uppercase',
                    }}
                  >
                    {risk.severity}
                  </span>
                </div>
                {expanded === risk.id ? (
                  <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid rgba(0,200,150,0.1)' }}>
                    <p style={{ fontSize: 13, color: '#8BA89F', lineHeight: 1.6, marginBottom: 10 }}>{risk.description}</p>
                    <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, color: '#506860', marginBottom: 4 }}>Mitigation</div>
                    <p style={{ fontSize: 13, color: '#00C896', lineHeight: 1.5 }}>{risk.mitigation}</p>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </>
      ) : null}
    </section>
  )
}
