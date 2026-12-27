import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Card } from 'antd'
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { api, type MarketDataResponse } from '@/services/api'
import {
  AdapterError,
  createInitialLoadState,
  formatUserError,
  isUnauthorizedError,
  type LoadState,
} from '@/adapters'
import { DarkTooltip } from '@/components/DarkTooltip'
import { DataStateBanner } from '@/components/DataStateBanner'
import { CardSkeleton } from '@/components/skeletons/CardSkeleton'
import { downloadCsv, exportChartAsPng } from '@/utils/export'

const SEGMENT_PALETTE = ['#00C896', '#4DA6FF', '#7F77DD', '#F5A623', '#FF6B6B', '#9FE1CB', '#FAC775']

export function MarketSizingTab() {
  const navigate = useNavigate()
  const [state, setState] = useState<LoadState<MarketDataResponse>>(() =>
    createInitialLoadState<MarketDataResponse>()
  )
  const [exportError, setExportError] = useState<string | null>(null)
  const latestRef = useRef<{ data: MarketDataResponse; updatedAt: number } | null>(null)
  const chartRef = useRef<HTMLDivElement | null>(null)

  const load = useCallback(async () => {
    setExportError(null)
    setState((prev) => ({ ...prev, status: 'loading', error: null }))
    try {
      const response = await api.marketData()
      const now = Date.now()
      latestRef.current = { data: response, updatedAt: now }
      setState({
        status: response.therapeutic_breakdown.length === 0 ? 'empty' : 'success',
        data: response,
        error: null,
        lastUpdatedAt: now,
      })
    } catch (error) {
      const adapterError =
        error instanceof AdapterError
          ? error
          : new AdapterError({ kind: 'network', message: 'Unable to load market sizing data.' })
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
      api.cancel('data:market')
    }
  }, [load])

  const breakdownWithColors = useMemo(() => {
    if (!state.data) return []
    return state.data.therapeutic_breakdown.map((item, idx) => ({
      ...item,
      color: item.color || SEGMENT_PALETTE[idx % SEGMENT_PALETTE.length],
    }))
  }, [state.data])

  const exportRows = useMemo(
    () =>
      breakdownWithColors.map((item) => ({
        area: item.area,
        share_pct: item.share_pct,
        size_bn: item.size_bn,
        growth_pct: item.growth_pct,
      })),
    [breakdownWithColors]
  )

  const handleExportCsv = () => {
    setExportError(null)
    try {
      downloadCsv('market-sizing-data.csv', exportRows)
    } catch (error) {
      setExportError(formatUserError(error, 'CSV export unavailable.'))
    }
  }

  const handleExportPng = async () => {
    setExportError(null)
    try {
      await exportChartAsPng(chartRef.current, 'market-sizing-chart')
    } catch (error) {
      setExportError(formatUserError(error, 'PNG export unavailable.'))
    }
  }

  const data = state.data

  return (
    <section className="space-y-4">
      <div className="flex justify-end gap-2">
        <button
          type="button"
          className="btn-ghost"
          aria-label="Export market data CSV"
          onClick={handleExportCsv}
          disabled={state.status === 'loading' || exportRows.length === 0}
        >
          Export CSV
        </button>
        <button
          type="button"
          className="btn-ghost"
          aria-label="Export market chart as PNG"
          onClick={() => void handleExportPng()}
          disabled={state.status === 'loading' || exportRows.length === 0}
        >
          Export PNG
        </button>
        <button
          type="button"
          className="btn-ghost"
          aria-label="Refresh market sizing"
          onClick={() => void load()}
          disabled={state.status === 'loading'}
        >
          ↻
        </button>
      </div>

      <Card>
        <h2 className="font-display text-lg" style={{ marginBottom: 8 }}>
          Market Opportunity Model (Reference)
        </h2>
        <p style={{ marginBottom: 8 }}>
          Illustrative TAM/SAM/SOM sizing dataset — kept separate from your persisted workspace analytics.
        </p>
        <div className="rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
          Example company reference content — sourced from the optional API dataset, not verified live market feeds or user-specific analytics.
        </div>
      </Card>

      {exportError ? (
        <div role="alert" className="rounded-lg border border-red-400/40 bg-red-500/10 px-4 py-2 text-xs text-red-100">
          {exportError}
        </div>
      ) : null}

      <DataStateBanner
        status={state.status}
        error={state.error}
        lastUpdatedAt={state.lastUpdatedAt}
        emptyTitle="No therapeutic area segments returned"
        emptyMessage="The market data endpoint returned zero therapeutic area rows."
        onRetry={() => void load()}
        onSignIn={() => navigate('/login', { replace: true })}
      />

      {state.status === 'loading' && !data ? (
        <div className="grid gap-3 md:grid-cols-3">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : null}

      {data ? (
        <>
          <div className="grid md:grid-cols-3 gap-3">
            <div className="card-p">
              <div className="text-xs uppercase tracking-[0.12em] text-ink-secondary">TAM</div>
              <div className="text-3xl font-semibold mt-1" style={{ color: '#4DA6FF' }}>{data.global_pharma.TAM_label}</div>
            </div>
            <div className="card-p">
              <div className="text-xs uppercase tracking-[0.12em] text-ink-secondary">SAM</div>
              <div className="text-3xl font-semibold mt-1" style={{ color: '#00C896' }}>{data.global_pharma.SAM_label}</div>
            </div>
            <div className="card-p">
              <div className="text-xs uppercase tracking-[0.12em] text-ink-secondary">SOM</div>
              <div className="text-3xl font-semibold mt-1" style={{ color: '#F5A623' }}>{data.global_pharma.SOM_label}</div>
            </div>
          </div>

          {breakdownWithColors.length > 0 ? (
            <div className="card-p" ref={chartRef}>
              <h3 className="font-display text-base mb-3">Therapeutic area market mix</h3>
              <div className="grid md:grid-cols-2 gap-4 items-center">
                <div style={{ height: 300 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={breakdownWithColors}
                        cx="50%"
                        cy="50%"
                        innerRadius={70}
                        outerRadius={120}
                        dataKey="share_pct"
                        paddingAngle={2}
                      >
                        {breakdownWithColors.map((item) => (
                          <Cell key={item.area} fill={item.color} />
                        ))}
                      </Pie>
                      <Tooltip content={<DarkTooltip formatter={(value) => `${value}%`} />} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div>
                  {breakdownWithColors.map((item) => (
                    <div key={item.area} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 0', borderBottom: '1px solid rgba(0,200,150,0.06)' }}>
                      <div style={{ width: 10, height: 10, borderRadius: '50%', background: item.color, flexShrink: 0 }} />
                      <div style={{ flex: 1, fontSize: 13 }}>{item.area}</div>
                      <div style={{ fontFamily: 'IBM Plex Mono', fontSize: 13, color: '#00C896' }}>${item.size_bn}B</div>
                      <div style={{ fontFamily: 'IBM Plex Mono', fontSize: 12, color: '#F5A623' }}>+{item.growth_pct}%</div>
                      <div style={{ fontFamily: 'IBM Plex Mono', fontSize: 12, color: '#8BA89F', width: 36, textAlign: 'right' }}>{item.share_pct}%</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  )
}
