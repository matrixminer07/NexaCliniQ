import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Card, Typography } from 'antd'
import {
  CartesianGrid,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts'
import { api } from '@/services/api'
import {
  AdapterError,
  createInitialLoadState,
  isUnauthorizedError,
  type LoadState,
} from '@/adapters'
import { marketAreaColors } from '@/components/strategy/novacuraData'
import { DarkTooltip } from '@/components/DarkTooltip'
import { DataStateBanner } from '@/components/DataStateBanner'
import { CardSkeleton } from '@/components/skeletons/CardSkeleton'

type PlayerPoint = {
  name: string
  maturity: number
  aiIntegration: number
  marketCap: number
  area: 'Oncology' | 'Rare Disease' | 'CNS' | 'Platform'
}

type ScatterShapeProps = {
  cx?: number
  cy?: number
  fill?: string
  payload?: PlayerPoint
}

const AREAS: ReadonlyArray<PlayerPoint['area']> = ['Oncology', 'Rare Disease', 'CNS', 'Platform']

function classifyArea(ta: string): PlayerPoint['area'] {
  if (ta.includes('Oncology')) return 'Oncology'
  if (ta.includes('CNS')) return 'CNS'
  if (ta.includes('Rare')) return 'Rare Disease'
  return 'Platform'
}

export function CompetitiveTab() {
  const navigate = useNavigate()
  const [state, setState] = useState<LoadState<PlayerPoint[]>>(() =>
    createInitialLoadState<PlayerPoint[]>()
  )
  const latestRef = useRef<{ data: PlayerPoint[]; updatedAt: number } | null>(null)

  const load = useCallback(async () => {
    setState((prev) => ({ ...prev, status: 'loading', error: null }))
    try {
      const response = await api.marketData()
      const topPlayers = response.top_players ?? []
      const normalized: PlayerPoint[] = topPlayers.map((player) => ({
        name: player.name,
        maturity: player.maturity,
        aiIntegration: player.ai_level,
        marketCap: player.valuation_bn * 1000,
        area: classifyArea(player.ta),
      }))
      const now = Date.now()
      latestRef.current = { data: normalized, updatedAt: now }
      setState({
        status: normalized.length === 0 ? 'empty' : 'success',
        data: normalized,
        error: null,
        lastUpdatedAt: now,
      })
    } catch (error) {
      const adapterError =
        error instanceof AdapterError
          ? error
          : new AdapterError({ kind: 'network', message: 'Unable to load competitive landscape data.' })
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

  const points = useMemo(() => state.data ?? [], [state.data])

  const byArea = useMemo(
    () =>
      AREAS.map((area) => ({
        area,
        data: points.filter((item) => item.area === area),
      })),
    [points]
  )

  const maxMarketCap = useMemo(
    () => Math.max(...points.map((item) => item.marketCap), 1),
    [points]
  )

  return (
    <section className="space-y-4">
      <Card>
        <div className="flex items-start justify-between gap-3">
          <div>
            <Typography.Title level={4} style={{ marginBottom: 8 }}>Market Landscape Chart (Reference)</Typography.Title>
            <Typography.Paragraph style={{ marginBottom: 8 }}>
              Compare illustrative AI-native biotech players by market maturity and AI integration level, with bubble size representing reference market scale.
            </Typography.Paragraph>
            <div className="rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
              Example company reference content — not live market capitalization feeds or user workspace analytics.
            </div>
          </div>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => void load()}
            disabled={state.status === 'loading'}
          >
            Refresh
          </button>
        </div>
      </Card>

      <DataStateBanner
        status={state.status}
        error={state.error}
        lastUpdatedAt={state.lastUpdatedAt}
        emptyTitle="No competitive players returned"
        emptyMessage="The market data endpoint returned zero competitive player profiles."
        onRetry={() => void load()}
        onSignIn={() => navigate('/login', { replace: true })}
      />

      {state.status === 'loading' && !state.data ? <CardSkeleton /> : null}

      {points.length > 0 ? (
        <Card title="AI Biopharma Positioning">
          <ResponsiveContainer width="100%" aspect={2}>
            <ScatterChart margin={{ top: 20, right: 40, bottom: 40, left: 40 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.12)" />
              <XAxis
                type="number"
                dataKey="maturity"
                name="Market Maturity"
                domain={[0, 10]}
                tickCount={6}
                tick={{ fill: '#8BA89F', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                label={{ value: 'Market Maturity (0-10)', position: 'insideBottom', offset: -8, fill: '#506860', fontSize: 12 }}
              />
              <YAxis
                type="number"
                dataKey="aiIntegration"
                name="AI Integration"
                domain={[0, 10]}
                tickCount={6}
                tick={{ fill: '#8BA89F', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                label={{ value: 'AI Integration Level', angle: -90, position: 'insideLeft', fill: '#506860', fontSize: 12 }}
              />
              <ZAxis type="number" dataKey="marketCap" range={[80, 700]} name="Market cap" />
              <Tooltip
                cursor={{ strokeDasharray: '4 4' }}
                content={<DarkTooltip formatter={(value) => `${Number(value).toFixed(1)}`} />}
              />
              {byArea.map((entry) => (
                <Scatter
                  key={entry.area}
                  name={entry.area}
                  data={entry.data.map((item) => ({ ...item, z: item.marketCap, fill: marketAreaColors[item.area] }))}
                  fill={marketAreaColors[entry.area]}
                  shape={(rawProps: unknown) => {
                    const props = rawProps as ScatterShapeProps
                    const cx = props.cx ?? 0
                    const cy = props.cy ?? 0
                    const cap = props.payload?.marketCap ?? 0
                    const isNexaCliniQ = props.payload?.name.toLowerCase() === 'nexacliniq'
                    const radius = Math.max(8, (cap / maxMarketCap) * 26)
                    return (
                      <g>
                        <circle
                          cx={cx}
                          cy={cy}
                          r={radius}
                          fill={props.fill}
                          opacity={isNexaCliniQ ? 0.95 : 0.7}
                          stroke={isNexaCliniQ ? '#ffffff' : 'rgba(255,255,255,0.35)'}
                          strokeWidth={isNexaCliniQ ? 3 : 1.2}
                        />
                        {isNexaCliniQ ? <text x={cx} y={cy + 3} textAnchor="middle" fontSize="9" fill="#0b1220">NC</text> : null}
                      </g>
                    )
                  }}
                />
              ))}
            </ScatterChart>
          </ResponsiveContainer>
        </Card>
      ) : null}

      <Card title="Legend and Reading Guide">
        <div className="grid sm:grid-cols-2 gap-3 text-sm">
          <div className="p-3 rounded-xl bg-surface-1 border border-white/10">
            <div className="text-ink-secondary mb-1">Bubbles</div>
            <div>Size reflects company market cap/revenue proxy from backend records.</div>
          </div>
          <div className="p-3 rounded-xl bg-surface-1 border border-white/10">
            <div className="text-ink-secondary mb-1">Highlight</div>
            <div>NexaCliniQ is outlined in white for quick strategic comparison.</div>
          </div>
        </div>
      </Card>
    </section>
  )
}
