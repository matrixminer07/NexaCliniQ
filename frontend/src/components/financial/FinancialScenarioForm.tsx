import React from 'react'
import {
  SUPPORTED_CURRENCIES,
  type FinancialMethod,
  type ProjectRecord,
  type SupportedCurrency,
} from '@/adapters'

export type SimpleFormFields = {
  currency: SupportedCurrency
  initialOutlay: string
  discountRatePct: string
  cashFlows: string[]
}

export type LegacyFormFields = {
  currency: SupportedCurrency
  capex: string
  peakRevenue: string
  successProbability: string
  discountRatePct: string
  years: string
}

interface Props {
  projects: ProjectRecord[]
  selectedProjectId: string
  onSelectProject: (projectId: string) => void
  newProjectName: string
  onNewProjectNameChange: (value: string) => void
  onCreateProject: () => void
  creatingProject: boolean
  onArchiveProject: () => void
  archivingProject: boolean
  activeScenarioId: string | null
  activeScenarioStatus: 'active' | 'archived' | null
  expectedRevisionNum: number | null
  viewingHistoricalRevision: number | null
  scenarioName: string
  onScenarioNameChange: (value: string) => void
  scenarioDescription: string
  onScenarioDescriptionChange: (value: string) => void
  changeSummary: string
  onChangeSummaryChange: (value: string) => void
  method: FinancialMethod
  onMethodChange: (method: FinancialMethod) => void
  simpleFields: SimpleFormFields
  onSimpleFieldsChange: (next: SimpleFormFields) => void
  legacyFields: LegacyFormFields
  onLegacyFieldsChange: (next: LegacyFormFields) => void
  pendingIdempotencyKey: string | null
  saving: boolean
  conflictError: string | null
  formError: string | null
  saveSuccess: string | null
  disabled: boolean
  onSave: (e: React.FormEvent) => void
  onNewScenario: () => void
  onReloadLatest: () => void
  onApplyReferenceExample: () => void
}

export function FinancialScenarioForm(props: Props) {
  const {
    projects,
    selectedProjectId,
    onSelectProject,
    newProjectName,
    onNewProjectNameChange,
    onCreateProject,
    creatingProject,
    onArchiveProject,
    archivingProject,
    activeScenarioId,
    activeScenarioStatus,
    expectedRevisionNum,
    viewingHistoricalRevision,
    scenarioName,
    onScenarioNameChange,
    scenarioDescription,
    onScenarioDescriptionChange,
    changeSummary,
    onChangeSummaryChange,
    method,
    onMethodChange,
    simpleFields,
    onSimpleFieldsChange,
    legacyFields,
    onLegacyFieldsChange,
    pendingIdempotencyKey,
    saving,
    conflictError,
    formError,
    saveSuccess,
    disabled,
    onSave,
    onNewScenario,
    onReloadLatest,
    onApplyReferenceExample,
  } = props

  const [confirmArchiveProject, setConfirmArchiveProject] = React.useState(false)

  React.useEffect(() => {
    setConfirmArchiveProject(false)
  }, [selectedProjectId])

  const isArchived = activeScenarioStatus === 'archived'
  const currentCurrency = method === 'simple_annual_npv' ? simpleFields.currency : legacyFields.currency

  function updateCashFlow(index: number, value: string) {
    const next = [...simpleFields.cashFlows]
    next[index] = value
    onSimpleFieldsChange({ ...simpleFields, cashFlows: next })
  }

  function addCashFlowYear() {
    if (simpleFields.cashFlows.length >= 50) return
    onSimpleFieldsChange({
      ...simpleFields,
      cashFlows: [...simpleFields.cashFlows, ''],
    })
  }

  function removeCashFlowYear(index: number) {
    if (simpleFields.cashFlows.length <= 1) return
    onSimpleFieldsChange({
      ...simpleFields,
      cashFlows: simpleFields.cashFlows.filter((_, i) => i !== index),
    })
  }

  return (
    <div className="space-y-4 rounded-2xl border border-white/10 bg-slate-900/75 p-5">
      {/* Project row */}
      <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
        <div>
          <label htmlFor="fp-project" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-300">
            Project
          </label>
          <div className="flex items-center gap-2">
            <select
              id="fp-project"
              value={selectedProjectId}
              onChange={(e) => onSelectProject(e.target.value)}
              disabled={disabled || projects.length === 0 || archivingProject}
              className="h-9 w-full rounded-lg border border-white/15 bg-slate-950 px-3 text-sm text-white focus:border-blue-400 focus:outline-none"
            >
              {projects.length === 0 ? (
                <option value="">No active projects yet</option>
              ) : (
                projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))
              )}
            </select>
            {selectedProjectId && !confirmArchiveProject ? (
              <button
                type="button"
                onClick={() => setConfirmArchiveProject(true)}
                disabled={disabled || archivingProject || saving}
                className="h-9 shrink-0 rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20 disabled:opacity-50"
              >
                Archive
              </button>
            ) : null}
            {selectedProjectId && confirmArchiveProject ? (
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmArchiveProject(false)
                    onArchiveProject()
                  }}
                  disabled={disabled || archivingProject}
                  aria-busy={archivingProject}
                  className="h-9 rounded-lg border border-red-400/50 bg-red-500/20 px-2.5 text-xs font-semibold text-red-100 hover:bg-red-500/30 disabled:opacity-50"
                >
                  {archivingProject ? 'Archiving...' : 'Confirm'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmArchiveProject(false)}
                  disabled={archivingProject}
                  className="h-9 rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs text-slate-300 hover:bg-white/10"
                >
                  Cancel
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <div>
          <label htmlFor="fp-new-project" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-300">
            Create new project
          </label>
          <input
            id="fp-new-project"
            type="text"
            value={newProjectName}
            onChange={(e) => onNewProjectNameChange(e.target.value)}
            placeholder="e.g. Oncology Portfolio 2027"
            maxLength={160}
            disabled={disabled || creatingProject}
            className="h-9 w-full rounded-lg border border-white/15 bg-slate-950 px-3 text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none"
          />
        </div>

        <button
          type="button"
          onClick={onCreateProject}
          disabled={disabled || creatingProject || !newProjectName.trim()}
          aria-busy={creatingProject}
          className="h-9 rounded-lg border border-emerald-400/40 bg-emerald-600/20 px-4 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-600/30 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {creatingProject ? 'Creating...' : 'Create project'}
        </button>
      </div>

      {/* Scenario form */}
      <form onSubmit={onSave} className="space-y-4 border-t border-white/10 pt-4" noValidate>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-white">
              {activeScenarioId ? `Editing scenario (base rev ${expectedRevisionNum ?? '—'})` : 'New financial planning scenario'}
            </h3>
            {viewingHistoricalRevision !== null && expectedRevisionNum !== null && viewingHistoricalRevision !== expectedRevisionNum && (
              <p className="mt-0.5 text-xs text-amber-200">
                Loaded historical revision {viewingHistoricalRevision} (read-only snapshot). Saving commits a new immutable revision {expectedRevisionNum + 1}.
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onApplyReferenceExample}
              disabled={disabled || saving}
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 transition hover:bg-white/10"
            >
              Load 100 / 110 / 10% check
            </button>
            <button
              type="button"
              onClick={onNewScenario}
              disabled={disabled || saving}
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 transition hover:bg-white/10"
            >
              Start new scenario
            </button>
          </div>
        </div>

        {isArchived && (
          <div role="alert" className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-2 text-xs text-amber-100">
            This scenario is archived and cannot receive new revisions. Duplicate it to create an active editable copy.
          </div>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label htmlFor="fp-scenario-name" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-300">
              Scenario name
            </label>
            <input
              id="fp-scenario-name"
              type="text"
              value={scenarioName}
              onChange={(e) => onScenarioNameChange(e.target.value)}
              maxLength={180}
              placeholder="Base case — Phase II expansion"
              disabled={disabled || saving || isArchived}
              required
              className="h-9 w-full rounded-lg border border-white/15 bg-slate-950 px-3 text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="fp-method" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-300">
              Calculation method
            </label>
            <select
              id="fp-method"
              value={method}
              onChange={(e) => onMethodChange(e.target.value as FinancialMethod)}
              disabled={disabled || saving || isArchived}
              className="h-9 w-full rounded-lg border border-white/15 bg-slate-950 px-3 text-sm text-white focus:border-blue-400 focus:outline-none"
            >
              <option value="simple_annual_npv">Simple Annual NPV (v1.0.0 — exact NUMERIC)</option>
              <option value="legacy_ramp_npv">Legacy Ramp NPV (legacy-1.0.0 — fixed 0.45 / 0.92 factors)</option>
            </select>
          </div>
        </div>

        <div className="rounded-lg border border-white/10 bg-slate-950/60 px-3 py-2 text-xs text-slate-300">
          {method === 'simple_annual_npv' ? (
            <>
              <span className="font-semibold text-emerald-300">Formula (v1.0.0):</span>{' '}
              <span className="font-mono">NPV = -initial_outlay + Σ CF_t / (1 + r)^t</span>{' '}
              where <span className="font-mono">r = discount_rate_pct / 100</span>. Computed on the server with exact PostgreSQL{' '}
              <span className="font-mono">NUMERIC</span> arithmetic and rounded to currency precision (
              {currentCurrency === 'JPY' || currentCurrency === 'KRW' ? '0' : '2'} decimals). No hidden assumptions.
            </>
          ) : (
            <>
              <span className="font-semibold text-amber-300">Legacy Formula (legacy-1.0.0):</span>{' '}
              <span className="font-mono">ramp(y)=min(1,y/4); CF_y=peak_revenue·ramp(y)·p_success·0.45; rNPV=NPV·0.92</span>.{' '}
              Preserved strictly for historical comparability — requires explicit inputs.
            </>
          )}
        </div>

        {method === 'simple_annual_npv' ? (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="fp-currency" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-300">
                  Currency (unit)
                </label>
                <select
                  id="fp-currency"
                  value={simpleFields.currency}
                  onChange={(e) => onSimpleFieldsChange({ ...simpleFields, currency: e.target.value as SupportedCurrency })}
                  disabled={disabled || saving || isArchived}
                  className="h-9 w-full rounded-lg border border-white/15 bg-slate-950 px-3 text-sm text-white focus:border-blue-400 focus:outline-none"
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label} — {c.decimals} dec
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="fp-outlay" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-300">
                  Initial outlay ({simpleFields.currency}, Year 0)
                </label>
                <input
                  id="fp-outlay"
                  type="text"
                  inputMode="decimal"
                  value={simpleFields.initialOutlay}
                  onChange={(e) => onSimpleFieldsChange({ ...simpleFields, initialOutlay: e.target.value })}
                  placeholder="e.g. 100"
                  disabled={disabled || saving || isArchived}
                  className="h-9 w-full rounded-lg border border-white/15 bg-slate-950 px-3 font-mono text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="fp-rate" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-300">
                  Discount rate (% per year, &gt; -100)
                </label>
                <input
                  id="fp-rate"
                  type="text"
                  inputMode="decimal"
                  value={simpleFields.discountRatePct}
                  onChange={(e) => onSimpleFieldsChange({ ...simpleFields, discountRatePct: e.target.value })}
                  placeholder="e.g. 10"
                  disabled={disabled || saving || isArchived}
                  className="h-9 w-full rounded-lg border border-white/15 bg-slate-950 px-3 font-mono text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-300">
                  Annual net cash flows ({simpleFields.currency}, end of year)
                </span>
                <button
                  type="button"
                  onClick={addCashFlowYear}
                  disabled={disabled || saving || isArchived || simpleFields.cashFlows.length >= 50}
                  className="rounded-md border border-blue-400/35 bg-blue-500/15 px-2.5 py-1 text-xs font-medium text-blue-100 hover:bg-blue-500/25 disabled:opacity-50"
                >
                  + Add year
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {simpleFields.cashFlows.map((cf, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <label htmlFor={`fp-cf-${idx}`} className="w-16 shrink-0 text-xs text-slate-400">
                      Year {idx + 1}
                    </label>
                    <input
                      id={`fp-cf-${idx}`}
                      type="text"
                      inputMode="decimal"
                      value={cf}
                      onChange={(e) => updateCashFlow(idx, e.target.value)}
                      placeholder="e.g. 110"
                      disabled={disabled || saving || isArchived}
                      className="h-9 w-full rounded-lg border border-white/15 bg-slate-950 px-3 font-mono text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none"
                    />
                    {simpleFields.cashFlows.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeCashFlowYear(idx)}
                        disabled={disabled || saving || isArchived}
                        aria-label={`Remove Year ${idx + 1}`}
                        className="h-9 rounded-lg border border-white/15 px-2.5 text-xs text-slate-300 hover:bg-white/10"
                      >
                        ×
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label htmlFor="fp-legacy-currency" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-300">
                Currency (unit)
              </label>
              <select
                id="fp-legacy-currency"
                value={legacyFields.currency}
                onChange={(e) => onLegacyFieldsChange({ ...legacyFields, currency: e.target.value as SupportedCurrency })}
                disabled={disabled || saving || isArchived}
                className="h-9 w-full rounded-lg border border-white/15 bg-slate-950 px-3 text-sm text-white focus:border-blue-400 focus:outline-none"
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="fp-legacy-capex" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-300">
                Capex ({legacyFields.currency}, Year 0)
              </label>
              <input
                id="fp-legacy-capex"
                type="text"
                inputMode="decimal"
                value={legacyFields.capex}
                onChange={(e) => onLegacyFieldsChange({ ...legacyFields, capex: e.target.value })}
                disabled={disabled || saving || isArchived}
                className="h-9 w-full rounded-lg border border-white/15 bg-slate-950 px-3 font-mono text-sm text-white focus:border-blue-400 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="fp-legacy-peak" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-300">
                Peak annual revenue ({legacyFields.currency})
              </label>
              <input
                id="fp-legacy-peak"
                type="text"
                inputMode="decimal"
                value={legacyFields.peakRevenue}
                onChange={(e) => onLegacyFieldsChange({ ...legacyFields, peakRevenue: e.target.value })}
                disabled={disabled || saving || isArchived}
                className="h-9 w-full rounded-lg border border-white/15 bg-slate-950 px-3 font-mono text-sm text-white focus:border-blue-400 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="fp-legacy-prob" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-300">
                Success probability (0 to 1)
              </label>
              <input
                id="fp-legacy-prob"
                type="text"
                inputMode="decimal"
                value={legacyFields.successProbability}
                onChange={(e) => onLegacyFieldsChange({ ...legacyFields, successProbability: e.target.value })}
                disabled={disabled || saving || isArchived}
                className="h-9 w-full rounded-lg border border-white/15 bg-slate-950 px-3 font-mono text-sm text-white focus:border-blue-400 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="fp-legacy-rate" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-300">
                Discount rate (% per year)
              </label>
              <input
                id="fp-legacy-rate"
                type="text"
                inputMode="decimal"
                value={legacyFields.discountRatePct}
                onChange={(e) => onLegacyFieldsChange({ ...legacyFields, discountRatePct: e.target.value })}
                disabled={disabled || saving || isArchived}
                className="h-9 w-full rounded-lg border border-white/15 bg-slate-950 px-3 font-mono text-sm text-white focus:border-blue-400 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="fp-legacy-years" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-300">
                Horizon (whole years, 1–50)
              </label>
              <input
                id="fp-legacy-years"
                type="text"
                inputMode="numeric"
                value={legacyFields.years}
                onChange={(e) => onLegacyFieldsChange({ ...legacyFields, years: e.target.value })}
                disabled={disabled || saving || isArchived}
                className="h-9 w-full rounded-lg border border-white/15 bg-slate-950 px-3 font-mono text-sm text-white focus:border-blue-400 focus:outline-none"
              />
            </div>
          </div>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label htmlFor="fp-description" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-300">
              Description (optional)
            </label>
            <input
              id="fp-description"
              type="text"
              value={scenarioDescription}
              onChange={(e) => onScenarioDescriptionChange(e.target.value)}
              maxLength={4000}
              placeholder="Scope or basis of estimate"
              disabled={disabled || saving || isArchived}
              className="h-9 w-full rounded-lg border border-white/15 bg-slate-950 px-3 text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="fp-change-summary" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-300">
              Revision change summary (optional)
            </label>
            <input
              id="fp-change-summary"
              type="text"
              value={changeSummary}
              onChange={(e) => onChangeSummaryChange(e.target.value)}
              maxLength={1000}
              placeholder="What changed in this revision?"
              disabled={disabled || saving || isArchived}
              className="h-9 w-full rounded-lg border border-white/15 bg-slate-950 px-3 text-sm text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none"
            />
          </div>
        </div>

        {conflictError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-2 text-xs text-amber-100">
            <span>{conflictError}</span>
            <button
              type="button"
              onClick={onReloadLatest}
              className="rounded border border-amber-300/50 bg-amber-400/15 px-2.5 py-1 text-xs font-semibold text-amber-100 hover:bg-amber-400/25"
            >
              Reload latest revision
            </button>
          </div>
        )}

        {formError && (
          <div role="alert" className="rounded-lg border border-red-400/45 bg-red-500/15 px-3 py-2 text-xs text-red-100">
            {formError}
          </div>
        )}

        {saveSuccess && (
          <div role="status" aria-live="polite" className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-100">
            {saveSuccess}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="text-[11px] text-slate-400">
            {pendingIdempotencyKey ? (
              <span>Retry-safe idempotency key active: <span className="font-mono">{pendingIdempotencyKey.slice(0, 18)}…</span></span>
            ) : (
              <span>Calculations commit atomically in Supabase PostgreSQL.</span>
            )}
          </div>
          <button
            type="submit"
            disabled={disabled || saving || isArchived || !selectedProjectId}
            aria-busy={saving}
            className="h-10 rounded-lg bg-blue-600 px-5 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving
              ? 'Calculating & saving...'
              : activeScenarioId
                ? 'Calculate & save new revision'
                : 'Calculate & save scenario'}
          </button>
        </div>
      </form>
    </div>
  )
}
