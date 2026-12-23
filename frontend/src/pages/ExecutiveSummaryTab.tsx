import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, type ExecutiveSummaryData } from '@/services/api'
import {
  AdapterError,
  createInitialLoadState,
  isUnauthorizedError,
  type LoadState,
} from '@/adapters'
import { DarkTooltip } from '@/components/DarkTooltip'
import { DataStateBanner } from '@/components/DataStateBanner'
import { CardSkeleton } from '@/components/skeletons/CardSkeleton'

export function ExecutiveSummaryTab() {
  const navigate = useNavigate()
  const [state, setState] = useState<LoadState<ExecutiveSummaryData>>(() =>
    createInitialLoadState<ExecutiveSummaryData>()
  )
  const latestDataRef = useRef<{ data: ExecutiveSummaryData; updatedAt: number } | null>(null)

  const load = useCallback(async () => {
    setState((prev) => ({
      ...prev,
      status: 'loading',
      error: null,
    }))

    try {
      const response = await api.executiveSummaryData()
      const now = Date.now()
      latestDataRef.current = { data: response, updatedAt: now }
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
          : new AdapterError({ kind: 'network', message: 'Unable to load executive summary.' })
      if (adapterError.kind === 'aborted') {
        return
      }
      if (isUnauthorizedError(adapterError)) {
        setState({
          status: 'unauthorized',
          data: null,
          error: adapterError,
          lastUpdatedAt: null,
        })
        return
      }
      const cached = latestDataRef.current
      if (cached) {
        setState({
          status: 'stale',
          data: cached.data,
          error: adapterError,
          lastUpdatedAt: cached.updatedAt,
        })
        return
      }
      setState({
        status: 'error',
        data: null,
        error: adapterError,
        lastUpdatedAt: null,
      })
    }
  }, [])

  useEffect(() => {
    void load()
    return () => {
      api.cancel('data:executive-summary')
    }
  }, [load])

  const data = state.data

  const verdictData = useMemo(() => {
    if (!data) return []
    return [
      { name: 'Ready', value: data.verdict_breakdown.PASS, color: '#00C896' },
      { name: 'Almost there', value: data.verdict_breakdown.CAUTION, color: '#F5A623' },
      { name: 'Needs work', value: data.verdict_breakdown.FAIL, color: '#FF6B6B' },
    ]
  }, [data])

  const cards = useMemo(() => {
    if (!data) return []
    return [
      { label: 'Compounds analysed', value: data.compounds_in_pipeline.toLocaleString(), sub: 'total predictions' },
      { label: 'Pass rate', value: `${data.pass_rate.toFixed(1)}%`, sub: 'compounds cleared' },
      { label: 'Avg success prob.', value: `${(data.average_probability * 100).toFixed(1)}%`, sub: 'model output' },
      { label: 'AI time advantage', value: `${data.ai_advantage_years}yr`, sub: 'faster than traditional' },
    ]
  }, [data])

  const hasAnyPredictions =
    data !== null &&
    (data.total_predictions > 0 ||
      data.verdict_breakdown.PASS > 0 ||
      data.verdict_breakdown.CAUTION > 0 ||
      data.verdict_breakdown.FAIL > 0 ||
      data.daily_trend.length > 0)

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-sm text-ink-secondary">Executive KPI overview from live API responses.</div>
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
          {!hasAnyPredictions ? (
            <div className="rounded-xl border border-line bg-surface-1 px-4 py-3 text-xs text-ink-secondary">
              Zero predictions recorded so far. Legitimate zero metrics are shown below.
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {cards.map((card) => (
              <div
                key={card.label}
                style={{
                  background: '#162220',
                  border: '1px solid rgba(0,200,150,0.15)',
                  borderRadius: 16,
                  padding: 16,
                  opacity: state.status === 'loading' ? 0.75 : 1,
                }}
              >
                <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, color: '#506860', marginBottom: 6 }}>
                  {card.label}
                </div>
                <div style={{ fontSize: 28, fontWeight: 700, color: '#E8F5F2', fontFamily: 'IBM Plex Mono' }}>{card.value}</div>
                <div style={{ fontSize: 12, color: '#8BA89F', marginTop: 4 }}>{card.sub}</div>
              </div>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div style={{ background: '#162220', border: '1px solid rgba(0,200,150,0.15)', borderRadius: 16, padding: 16 }}>
              <h3 style={{ fontSize: 15, fontWeight: 600, color: '#E8F5F2', marginBottom: 12 }}>Daily prediction volume</h3>
              {data.daily_trend.length === 0 ? (
                <div className="flex h-[220px] items-center justify-center text-sm text-ink-secondary">
                  No daily prediction entries yet.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={220}>
                  <LineChart data={data.daily_trend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,200,150,0.08)" />
                    <XAxis dataKey="date" tick={{ fill: '#8BA89F', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: '#8BA89F', fontSize: 11 }} axisLine={false} tickLine={false} />
                    <Tooltip content={<DarkTooltip />} />
                    <Line type="monotone" dataKey="count" stroke="#00C896" strokeWidth={2} dot={{ r: 3, fill: '#00C896' }} name="Predictions" />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>

            <div style={{ background: '#162220', border: '1px solid rgba(0,200,150,0.15)', borderRadius: 16, padding: 16 }}>
              <h3 style={{ fontSize: 15, fontWeight: 600, color: '#E8F5F2', marginBottom: 12 }}>Verdict distribution</h3>
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={verdictData} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,200,150,0.08)" horizontal={false} />
                  <XAxis type="number" tick={{ fill: '#8BA89F', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="name" tick={{ fill: '#8BA89F', fontSize: 11 }} axisLine={false} tickLine={false} width={90} />
                  <Tooltip content={<DarkTooltip />} />
                  <Bar dataKey="value" radius={[0, 6, 6, 0]} name="Count">
                    {verdictData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-3">
            <div className="card-p">
              <div className="text-xs uppercase tracking-[0.12em] text-ink-secondary">AI Cost Savings</div>
              <div className="text-2xl font-semibold mt-1">{data.ai_cost_saving_pct}%</div>
            </div>
            <div className="card-p">
              <div className="text-xs uppercase tracking-[0.12em] text-ink-secondary">Model Accuracy</div>
              <div className="text-2xl font-semibold mt-1">{(data.model_accuracy * 100).toFixed(1)}%</div>
            </div>
          </div>
        </>
      ) : null}
    </section>
  )
}
