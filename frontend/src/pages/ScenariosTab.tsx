import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '@/services/api'
import {
  AdapterError,
  createInitialLoadState,
  formatUserError,
  isUnauthorizedError,
  type LoadState,
} from '@/adapters'
import { DataStateBanner } from '@/components/DataStateBanner'
import { useAppStore } from '@/store'
import { CardSkeleton } from '@/components/skeletons/CardSkeleton'
import type { Scenario } from '@/types'

export function ScenariosTab() {
  const navigate = useNavigate()
  const setFeatureA = useAppStore((s) => s.setFeatureA)
  const setCurrentTab = useAppStore((s) => s.setCurrentTab)
  const [state, setState] = useState<LoadState<Scenario[]>>(() =>
    createInitialLoadState<Scenario[]>()
  )
  const [actionError, setActionError] = useState<string | null>(null)
  const latestRef = useRef<{ data: Scenario[]; updatedAt: number } | null>(null)

  const load = useCallback(async () => {
    setActionError(null)
    setState((prev) => ({ ...prev, status: 'loading', error: null }))
    try {
      const data = await api.scenarios()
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
          : new AdapterError({ kind: 'network', message: 'Failed to load scenarios.' })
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
      api.cancel('scenarios:list')
    }
  }, [load])

  const onDelete = async (id: string) => {
    setActionError(null)
    try {
      await api.deleteScenario(id)
      const nextItems = (state.data ?? []).filter((scenario) => scenario.id !== id)
      const now = Date.now()
      latestRef.current = { data: nextItems, updatedAt: now }
      setState({
        status: nextItems.length === 0 ? 'empty' : 'success',
        data: nextItems,
        error: null,
        lastUpdatedAt: now,
      })
    } catch (error) {
      setActionError(formatUserError(error, 'Failed to delete scenario.'))
    }
  }

  const onLoad = (scenario: Scenario) => {
    if (scenario.inputs) {
      if (typeof scenario.inputs.toxicity === 'number') setFeatureA('toxicity', scenario.inputs.toxicity)
      if (typeof scenario.inputs.bioavailability === 'number') setFeatureA('bioavailability', scenario.inputs.bioavailability)
      if (typeof scenario.inputs.solubility === 'number') setFeatureA('solubility', scenario.inputs.solubility)
      if (typeof scenario.inputs.binding === 'number') setFeatureA('binding', scenario.inputs.binding)
      if (typeof scenario.inputs.molecular_weight === 'number') setFeatureA('molecular_weight', scenario.inputs.molecular_weight)
    }
    setCurrentTab('predict')
  }

  const items = state.data ?? []

  return (
    <section className="space-y-4">
      <div className="card-p">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-lg">Saved Scenarios</h2>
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
        <p className="text-sm text-ink-secondary">Load or remove previously saved what-if scenarios.</p>
      </div>

      {actionError ? (
        <div role="alert" className="rounded-lg border border-red-400/40 bg-red-500/10 px-4 py-2 text-xs text-red-100">
          {actionError}
        </div>
      ) : null}

      <DataStateBanner
        status={state.status}
        error={state.error}
        lastUpdatedAt={state.lastUpdatedAt}
        emptyTitle="No saved scenarios yet"
        emptyMessage="Save a scenario from your modeling workflow to see it here."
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

        {items.map((scenario) => {
          const createdLabel = scenario.created_at
            ? new Date(scenario.created_at).toLocaleDateString()
            : 'N/A'

          return (
            <article key={scenario.id} className="card-p">
              <div className="font-medium text-ink-primary">{scenario.name || 'Untitled'}</div>
              <div className="text-xs text-ink-secondary mt-1">Type: {scenario.tags?.[0] || 'Scenario'}</div>
              <div className="text-xs text-ink-secondary mt-1">Date: {createdLabel}</div>
              <div className="mt-3 flex items-center gap-2">
                <button type="button" className="btn-ghost" onClick={() => onLoad(scenario)}>Load</button>
                <button type="button" className="btn-ghost" onClick={() => void onDelete(scenario.id)}>Delete</button>
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}
