import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Card, Typography } from 'antd'
import { api, type RoadmapDataResponse } from '@/services/api'
import {
  AdapterError,
  createInitialLoadState,
  isUnauthorizedError,
  type LoadState,
} from '@/adapters'
import { DataStateBanner } from '@/components/DataStateBanner'
import { CardSkeleton } from '@/components/skeletons/CardSkeleton'

export function RoadmapTab() {
  const navigate = useNavigate()
  const [state, setState] = useState<LoadState<RoadmapDataResponse>>(() =>
    createInitialLoadState<RoadmapDataResponse>()
  )
  const [filterYear, setFilterYear] = useState(0)
  const latestRef = useRef<{ data: RoadmapDataResponse; updatedAt: number } | null>(null)

  const load = useCallback(async () => {
    setState((prev) => ({ ...prev, status: 'loading', error: null }))
    try {
      const res = await api.roadmapData()
      const now = Date.now()
      latestRef.current = { data: res, updatedAt: now }
      setState({
        status: res.phases.length === 0 && res.milestones.length === 0 ? 'empty' : 'success',
        data: res,
        error: null,
        lastUpdatedAt: now,
      })
    } catch (error) {
      const adapterError =
        error instanceof AdapterError
          ? error
          : new AdapterError({ kind: 'network', message: 'Unable to load roadmap data.' })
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
      api.cancel('data:roadmap')
    }
  }, [load])

  const milestones = useMemo(() => {
    const items = state.data?.milestones ?? []
    if (filterYear === 0) return items
    return items.filter((item) => item.year === filterYear)
  }, [state.data, filterYear])

  return (
    <section className="space-y-4">
      <Card>
        <div className="flex items-start justify-between gap-3">
          <div>
            <Typography.Title level={4} style={{ marginBottom: 8 }}>Strategy Milestone Gantt (Year 1-5)</Typography.Title>
            <Typography.Paragraph style={{ marginBottom: 0 }}>
              Track NexaCliniQ execution from platform build through NDA submission, with milestones color-coded by phase.
            </Typography.Paragraph>
          </div>
          <button
            type="button"
            className="btn-ghost"
            aria-label="Refresh roadmap"
            onClick={() => void load()}
            disabled={state.status === 'loading'}
          >
            ↻
          </button>
        </div>
      </Card>

      <DataStateBanner
        status={state.status}
        error={state.error}
        lastUpdatedAt={state.lastUpdatedAt}
        emptyTitle="No roadmap milestones returned"
        emptyMessage="Zero roadmap phases or milestones are currently configured."
        onRetry={() => void load()}
        onSignIn={() => navigate('/login', { replace: true })}
      />

      {state.status === 'loading' && !state.data ? (
        <div className="grid gap-3 md:grid-cols-3">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : null}

      {state.data ? (
        <>
          <div className="grid md:grid-cols-5 gap-3">
            {state.data.phases.map((phase) => (
              <div key={phase.name} className="card-p" style={{ borderColor: `${phase.color}44` }}>
                <div className="text-xs uppercase tracking-[0.12em] text-ink-secondary">{phase.years}</div>
                <div className="text-sm font-semibold" style={{ color: phase.color }}>{phase.name}</div>
                <div className="text-sm text-ink-secondary">${phase.budget_m}M</div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            {[0, 1, 2, 3, 4, 5].map((year) => (
              <button
                key={year}
                type="button"
                className="btn-ghost"
                style={{ borderColor: filterYear === year ? '#00C896' : 'rgba(0,200,150,0.2)', color: filterYear === year ? '#00C896' : undefined }}
                onClick={() => setFilterYear(year)}
              >
                {year === 0 ? 'All years' : `Year ${year}`}
              </button>
            ))}
          </div>

          <Card>
            <h3 className="font-display text-base mb-4">Timeline</h3>
            <div className="space-y-4 border-l-2 border-[#2563EB] pl-4">
              {milestones.length === 0 ? (
                <div className="text-sm text-ink-secondary">No milestones match the selected year filter.</div>
              ) : (
                milestones.map((milestone) => (
                  <div key={milestone.id} className="grid grid-cols-[120px,1fr] gap-4">
                    <div className="text-[13px] text-ink-secondary">Y{milestone.year} {milestone.quarter}</div>
                    <div>
                      <div className="text-[14px] font-medium text-ink-primary">{milestone.title}</div>
                      <div className="text-[13px] text-ink-secondary">{milestone.description}</div>
                      <div className="text-[12px] text-[#00C896] mt-1">KPI: {milestone.kpi}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </>
      ) : null}
    </section>
  )
}
