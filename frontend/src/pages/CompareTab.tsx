import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Radar, RadarChart, PolarGrid, PolarAngleAxis, ResponsiveContainer } from 'recharts'
import { supabase } from '@/lib/supabaseClient'
import {
  AdapterError,
  createIdempotencyKey,
  createInitialLoadState,
  createPlanningWorkspaceAdapter,
  formatUserError,
  isUnauthorizedError,
  type CompoundComparisonRecord,
  type LoadState,
} from '@/adapters'
import { ConfirmDeleteDialog } from '@/components/ConfirmDeleteDialog'
import { DataStateBanner } from '@/components/DataStateBanner'
import { useAppStore } from '@/store'
import type { FeatureSet, TherapeuticArea } from '@/types'

const featureKeys: Array<keyof FeatureSet> = ['toxicity', 'bioavailability', 'solubility', 'binding', 'molecular_weight']

const featureLabels: Record<keyof FeatureSet, string> = {
  toxicity: 'Toxicity',
  bioavailability: 'Bioavailability',
  solubility: 'Solubility',
  binding: 'Binding affinity',
  molecular_weight: 'Molecular weight',
}

const therapeuticOptions: Array<{ value: TherapeuticArea; label: string }> = [
  { value: 'oncology', label: 'Oncology' },
  { value: 'cns', label: 'CNS' },
  { value: 'rare', label: 'Rare disease' },
  { value: 'cardiology', label: 'Cardiology' },
  { value: 'infectious', label: 'Infectious' },
  { value: 'metabolic', label: 'Metabolic' },
]

export function CompareTab() {
  const navigate = useNavigate()
  const adapter = useMemo(() => createPlanningWorkspaceAdapter(supabase), [])
  const a = useAppStore((s) => s.featuresA)
  const b = useAppStore((s) => s.featuresB)
  const setFeatureA = useAppStore((s) => s.setFeatureA)
  const setFeatureB = useAppStore((s) => s.setFeatureB)
  const compoundName = useAppStore((s) => s.compoundName)
  const setCompoundName = useAppStore((s) => s.setCompoundName)
  const therapeuticArea = useAppStore((s) => s.therapeuticArea)
  const setTherapeuticArea = useAppStore((s) => s.setTherapeuticArea)

  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<CompoundComparisonRecord | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)
  const [savedState, setSavedState] = useState<LoadState<CompoundComparisonRecord[]>>(() =>
    createInitialLoadState<CompoundComparisonRecord[]>()
  )
  const deleteFallbackFocusRef = useRef<HTMLHeadingElement | null>(null)

  const loadSaved = useCallback(async () => {
    setSavedState((prev) => ({ ...prev, status: 'loading', error: null }))
    try {
      const items = await adapter.listComparisons()
      setSavedState({
        status: items.length === 0 ? 'empty' : 'success',
        data: items,
        error: null,
        lastUpdatedAt: Date.now(),
      })
    } catch (error) {
      const adapterError =
        error instanceof AdapterError
          ? error
          : new AdapterError({ kind: 'server', message: 'Unable to load saved comparisons.' })
      setSavedState({
        status: isUnauthorizedError(adapterError) ? 'unauthorized' : 'error',
        data: null,
        error: adapterError,
        lastUpdatedAt: null,
      })
    }
  }, [adapter])

  useEffect(() => {
    void loadSaved()
  }, [loadSaved])

  const data = [
    { feature: 'Toxicity', A: a.toxicity, B: b.toxicity },
    { feature: 'Bioavail', A: a.bioavailability, B: b.bioavailability },
    { feature: 'Solubility', A: a.solubility, B: b.solubility },
    { feature: 'Binding', A: a.binding, B: b.binding },
    { feature: 'MolWeight', A: a.molecular_weight, B: b.molecular_weight },
  ]

  const handleSave = async () => {
    if (saving) return
    setActionError(null)
    setActionSuccess(null)
    const name = compoundName.trim() || 'Untitled Comparison'
    setSaving(true)
    try {
      await adapter.saveComparison(
        {
          name,
          therapeutic_area: therapeuticArea,
          compound_a: a,
          compound_b: b,
          notes,
        },
        createIdempotencyKey('cmp')
      )
      setActionSuccess('Comparison profile saved to Supabase.')
      setNotes('')
      await loadSaved()
    } catch (error) {
      setActionError(formatUserError(error, 'Failed to save comparison.'))
    } finally {
      setSaving(false)
    }
  }

  const handleLoadIntoSliders = (record: CompoundComparisonRecord) => {
    setCompoundName(record.name)
    setTherapeuticArea(record.therapeutic_area)
    for (const key of featureKeys) {
      setFeatureA(key, record.compound_a[key])
      setFeatureB(key, record.compound_b[key])
    }
    setNotes(record.notes)
    setActionSuccess(`Loaded "${record.name}" into editor sliders.`)
    setActionError(null)
  }

  const confirmDelete = async () => {
    if (!pendingDelete || deletingId) return
    const target = pendingDelete
    setActionError(null)
    setActionSuccess(null)
    setDeletingId(target.id)
    try {
      await adapter.deleteComparison(target.id)
      setActionSuccess(`Saved comparison "${target.name}" deleted.`)
      setPendingDelete(null)
      await loadSaved()
    } catch (error) {
      setActionError(formatUserError(error, 'Failed to delete comparison.'))
      setPendingDelete(null)
    } finally {
      setDeletingId(null)
    }
  }

  const savedRows = savedState.data ?? []

  return (
    <section className="space-y-4">
      <div className="card-p space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg">Compare Compounds</h2>
            <p className="text-xs text-ink-secondary mt-1">
              Side-by-side radar visualization of user-entered normalized properties (0–1). This does not run an ML prediction.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-primary text-xs px-3 py-1.5" disabled={saving} onClick={() => void handleSave()}>
              {saving ? 'Saving...' : 'Save Comparison'}
            </button>
            <button
              type="button"
              className="btn-ghost text-xs"
              aria-label="Refresh saved comparisons"
              onClick={() => void loadSaved()}
            >
              ↻
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-ink-secondary" htmlFor="compareCompoundName">Comparison name</label>
            <input
              id="compareCompoundName"
              className="input h-9 text-sm"
              maxLength={180}
              value={compoundName}
              onChange={(event) => setCompoundName(event.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-ink-secondary" htmlFor="compareTherapeuticArea">Therapeutic area</label>
            <select
              id="compareTherapeuticArea"
              className="input h-9 text-sm"
              value={therapeuticArea}
              onChange={(event) => setTherapeuticArea(event.target.value as TherapeuticArea)}
            >
              {therapeuticOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-ink-secondary" htmlFor="compareNotes">Notes</label>
            <input
              id="compareNotes"
              className="input h-9 text-sm"
              maxLength={4000}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Optional hypothesis or assay source"
            />
          </div>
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
      </div>

      <div className="rounded-xl border border-white/10 bg-surface-1 px-4 py-2.5 text-xs text-ink-secondary">
        Starting preset values are neutral illustrative defaults normalized on a 0–1 scale: Compound A begins at
        {' '}Toxicity 0.30, Bioavailability 0.70, Solubility 0.60, Binding affinity 0.80, Molecular weight 0.50;
        {' '}Compound B begins with higher Toxicity (0.45) and lower Binding affinity (0.65) so differences are immediately visible.
        {' '}Adjust any slider or load a saved profile below.
      </div>

      <div className="grid xl:grid-cols-2 gap-4">
        <div className="card-p space-y-2">
          <h3 className="font-display text-base">Compound A Profile (user input)</h3>
          {featureKeys.map((key) => {
            const sliderId = `compare-a-${key}`
            const labelText = `Compound A — ${featureLabels[key]}`
            return (
              <div key={`A-${key}`} className="space-y-1">
                <div className="flex items-center justify-between text-xs text-ink-secondary">
                  <label htmlFor={sliderId}>{featureLabels[key]}</label>
                  <span className="rounded border border-line px-1.5 py-0.5 text-[10px] font-mono">{a[key].toFixed(2)}</span>
                </div>
                <input
                  id={sliderId}
                  aria-label={labelText}
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={a[key]}
                  style={{ ['--val' as string]: `${a[key] * 100}%` }}
                  onChange={(e) => setFeatureA(key, Number(e.target.value))}
                />
              </div>
            )
          })}
        </div>

        <div className="card-p space-y-2">
          <h3 className="font-display text-base">Compound B Profile (user input)</h3>
          {featureKeys.map((key) => {
            const sliderId = `compare-b-${key}`
            const labelText = `Compound B — ${featureLabels[key]}`
            return (
              <div key={`B-${key}`} className="space-y-1">
                <div className="flex items-center justify-between text-xs text-ink-secondary">
                  <label htmlFor={sliderId}>{featureLabels[key]}</label>
                  <span className="rounded border border-line px-1.5 py-0.5 text-[10px] font-mono">{b[key].toFixed(2)}</span>
                </div>
                <input
                  id={sliderId}
                  aria-label={labelText}
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={b[key]}
                  style={{ ['--val' as string]: `${b[key] * 100}%` }}
                  onChange={(e) => setFeatureB(key, Number(e.target.value))}
                />
              </div>
            )
          })}
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-4 items-stretch">
        <div className="card-p">
          <h3 className="font-display text-lg mb-2">A vs B Radar</h3>
          <ResponsiveContainer width="100%" height={300}>
            <RadarChart data={data}>
              <PolarGrid stroke="rgba(0,200,150,0.2)" />
              <PolarAngleAxis dataKey="feature" stroke="var(--ink-secondary)" />
              <Radar name="Compound A" dataKey="A" stroke="var(--state-pass)" fill="rgba(0,200,150,0.2)" fillOpacity={0.6} />
              <Radar name="Compound B" dataKey="B" stroke="var(--state-info)" fill="rgba(77,166,255,0.18)" fillOpacity={0.6} />
            </RadarChart>
          </ResponsiveContainer>
        </div>

        <div className="card-p flex flex-col">
          <h3 className="font-display text-lg mb-2">Numeric Values (A vs B)</h3>
          <p className="text-xs text-ink-secondary mb-3">
            Normalized 0.00–1.00 values mirrored from the sliders and radar chart above.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs uppercase tracking-wider text-ink-secondary">
                <tr>
                  <th scope="col" className="py-2 pr-3 text-left">Metric</th>
                  <th scope="col" className="py-2 px-2 text-right">Compound A</th>
                  <th scope="col" className="py-2 px-2 text-right">Compound B</th>
                  <th scope="col" className="py-2 pl-2 text-right">Diff (A − B)</th>
                </tr>
              </thead>
              <tbody>
                {featureKeys.map((key) => {
                  const diff = a[key] - b[key]
                  const diffLabel = `${diff > 0 ? '+' : ''}${diff.toFixed(2)}`
                  return (
                    <tr key={`row-${key}`} className="border-t border-white/10">
                      <th scope="row" className="py-2 pr-3 text-left font-medium text-ink-primary">
                        {featureLabels[key]}
                      </th>
                      <td className="py-2 px-2 text-right font-mono text-[#00C896]">{a[key].toFixed(2)}</td>
                      <td className="py-2 px-2 text-right font-mono text-[#4DA6FF]">{b[key].toFixed(2)}</td>
                      <td className="py-2 pl-2 text-right font-mono text-ink-secondary">{diffLabel}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="card-p space-y-3">
        <h3 ref={deleteFallbackFocusRef} tabIndex={-1} className="font-display text-base focus:outline-none">
          Saved Comparisons
        </h3>
        <DataStateBanner
          status={savedState.status}
          error={savedState.error}
          lastUpdatedAt={savedState.lastUpdatedAt}
          emptyTitle="No saved comparisons yet"
          emptyMessage="Adjust Compound A and B profiles above and click Save Comparison to persist them."
          onRetry={() => void loadSaved()}
          onSignIn={() => navigate('/login', { replace: true })}
        />
        {savedRows.length > 0 ? (
          <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
            {savedRows.map((row) => (
              <article key={row.id} className="rounded-xl border border-white/10 bg-surface-1 p-4 space-y-2">
                <div className="font-medium text-ink-primary">{row.name}</div>
                <div className="text-xs text-ink-secondary capitalize">
                  {row.therapeutic_area} · {new Date(row.updated_at).toLocaleDateString()}
                </div>
                {row.notes ? <div className="text-xs text-ink-tertiary line-clamp-2">{row.notes}</div> : null}
                <div className="flex items-center gap-2 pt-1">
                  <button type="button" className="btn-ghost text-xs" onClick={() => handleLoadIntoSliders(row)}>
                    Load
                  </button>
                  <button
                    type="button"
                    className="btn-ghost text-xs text-red-300 disabled:opacity-50"
                    disabled={deletingId === row.id}
                    aria-label={`Delete comparison ${row.name}`}
                    onClick={() => setPendingDelete(row)}
                  >
                    {deletingId === row.id ? 'Deleting...' : 'Delete'}
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : null}
      </div>

      <ConfirmDeleteDialog
        open={pendingDelete !== null}
        itemType="comparison"
        itemName={pendingDelete?.name ?? ''}
        description="This saved compound profile comparison will be permanently removed from your workspace."
        confirmLabel="Delete comparison"
        busy={deletingId !== null}
        fallbackFocusRef={deleteFallbackFocusRef}
        onCancel={() => {
          if (!deletingId) setPendingDelete(null)
        }}
        onConfirm={() => void confirmDelete()}
      />
    </section>
  )
}
