import { formatCurrencyAmount, type FinancialRevisionRecord } from '@/adapters'
import {
  compareRevisionsAgainstBaseline,
  formatPercentagePointDelta,
  formatSignedCurrencyDelta,
} from '@/lib/revisionCompare'

interface Props {
  revisions: FinancialRevisionRecord[]
  baselineRevisionId?: string | null
  onSetBaseline?: (revisionId: string) => void
  onRemove: (revisionId: string) => void
  onClear: () => void
}

function deltaBadgeClass(delta: number): string {
  if (delta > 0) return 'text-emerald-300'
  if (delta < 0) return 'text-rose-300'
  return 'text-slate-400'
}

export function FinancialComparePanel({
  revisions,
  baselineRevisionId,
  onSetBaseline,
  onRemove,
  onClear,
}: Props) {
  if (revisions.length === 0) {
    return (
      <section
        id="compare-revisions-panel"
        className="scroll-mt-24 rounded-2xl border border-dashed border-white/15 bg-slate-900/50 p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">Compare revisions (0/4)</h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Select up to 4 checkboxes in Revision History below to compare initial outlay, discount rate, annual cash flows, and NPV deltas against a baseline.
            </p>
          </div>
          <a
            href="#revision-history-section"
            className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10"
          >
            Jump to history ↓
          </a>
        </div>
      </section>
    )
  }

  const comparison = compareRevisionsAgainstBaseline(revisions, baselineRevisionId)
  const years = Array.from({ length: comparison.maxHorizon }, (_, idx) => idx + 1)
  const currencies = new Set(comparison.currencies)
  const methods = new Set(comparison.methods)
  const mismatchLabel =
    comparison.mismatchReason === 'mixed_both'
      ? 'N/A (mixed currency & method)'
      : comparison.mismatchReason === 'mixed_currency'
        ? 'N/A (mixed currency)'
        : comparison.mismatchReason === 'mixed_method'
          ? 'N/A (mixed method)'
          : null

  return (
    <section
      id="compare-revisions-panel"
      className="scroll-mt-24 space-y-3 rounded-2xl border border-blue-400/25 bg-slate-900/80 p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-white">
            Scenario & Revision Comparison ({revisions.length}/4)
          </h3>
          <p className="text-xs text-slate-400">
            Side-by-side comparison of immutable committed revisions using stored values. Deltas are computed against the selected baseline.
          </p>
        </div>
        <button
          type="button"
          onClick={onClear}
          className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10"
        >
          Clear comparison
        </button>
      </div>

      {(currencies.size > 1 || methods.size > 1) && (
        <div role="alert" className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-2 text-xs text-amber-100">
          {currencies.size > 1 && 'Warning: selected revisions use different currencies — no FX conversion is applied. '}
          {methods.size > 1 && 'Warning: selected revisions use different calculation methods (simple_annual_npv vs legacy_ramp_npv). '}
          Combined deltas are withheld to prevent misleading comparisons.
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-white/10 bg-slate-950/60">
        <table className="w-full min-w-[680px] text-left text-xs">
          <thead className="border-b border-white/10 text-[11px] uppercase tracking-wide text-slate-400">
            <tr>
              <th className="px-3 py-2.5 align-top">Metric</th>
              {comparison.items.map((item) => {
                const rev = item.revision
                return (
                  <th key={rev.revision_id} className="px-3 py-2.5 align-top">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-white">{rev.scenario_name}</span>
                          {item.isBaseline ? (
                            <span className="rounded border border-blue-400/45 bg-blue-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-blue-200">
                              Baseline
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 font-normal text-slate-400">
                          Rev {rev.revision_number} • {rev.project_name}
                        </div>
                        {!item.isBaseline && onSetBaseline ? (
                          <button
                            type="button"
                            onClick={() => onSetBaseline(rev.revision_id)}
                            className="mt-1.5 rounded border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] font-medium normal-case tracking-normal text-slate-200 hover:bg-white/10"
                          >
                            Set as baseline
                          </button>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemove(rev.revision_id)}
                        aria-label={`Remove ${rev.scenario_name} rev ${rev.revision_number} from comparison`}
                        className="text-slate-400 hover:text-white"
                      >
                        ×
                      </button>
                    </div>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5 font-mono text-slate-200">
            <tr>
              <td className="px-3 py-2 font-sans text-slate-400">Method</td>
              {comparison.items.map((item) => (
                <td key={item.revision.revision_id} className="px-3 py-2">
                  {item.revision.method}@{item.revision.method_version}
                </td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-slate-400">Currency</td>
              {comparison.items.map((item) => (
                <td key={item.revision.revision_id} className="px-3 py-2">{item.revision.currency}</td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-slate-400">
                {comparison.hasInitialOutlayDifferenceLabel ? 'Initial outlay / Capex' : comparison.items[0]?.initialOutlayLabel ?? 'Initial outlay'}
              </td>
              {comparison.items.map((item) => (
                <td key={item.revision.revision_id} className="px-3 py-2">
                  <div>
                    {item.initialOutlay === null
                      ? '—'
                      : formatCurrencyAmount(item.initialOutlay, item.revision.outputs.currency)}
                  </div>
                  {item.isBaseline ? (
                    <div className="text-[10px] text-slate-500">Baseline</div>
                  ) : item.initialOutlayDelta !== null ? (
                    <div className={`text-[10px] ${deltaBadgeClass(item.initialOutlayDelta)}`}>
                      {formatSignedCurrencyDelta(item.initialOutlayDelta, item.revision.outputs.currency)} vs base
                    </div>
                  ) : mismatchLabel ? (
                    <div className="text-[10px] text-amber-300/80">{mismatchLabel}</div>
                  ) : null}
                </td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-slate-400">Discount rate</td>
              {comparison.items.map((item) => (
                <td key={item.revision.revision_id} className="px-3 py-2">
                  <div>{item.discountRatePct === null ? '—' : `${item.discountRatePct}% / yr`}</div>
                  {item.isBaseline ? (
                    <div className="text-[10px] text-slate-500">Baseline</div>
                  ) : item.discountRatePpDelta !== null ? (
                    <div className={`text-[10px] ${deltaBadgeClass(item.discountRatePpDelta)}`}>
                      {formatPercentagePointDelta(item.discountRatePpDelta)} vs base
                    </div>
                  ) : mismatchLabel ? (
                    <div className="text-[10px] text-amber-300/80">{mismatchLabel}</div>
                  ) : null}
                </td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-slate-400">Horizon</td>
              {comparison.items.map((item) => (
                <td key={item.revision.revision_id} className="px-3 py-2">{item.horizonYears} yr</td>
              ))}
            </tr>
            {years.map((year) => (
              <tr key={`cf-year-${year}`} className="bg-slate-900/35">
                <td className="px-3 py-2 font-sans text-slate-300">Year {year} cash flow</td>
                {comparison.items.map((item) => {
                  const val = item.annualCashFlowsByYear[year] ?? null
                  const delta = item.annualCashFlowDeltasByYear[year] ?? null
                  return (
                    <td key={item.revision.revision_id} className="px-3 py-2">
                      {val === null ? (
                        <div className="font-sans text-[11px] text-slate-500">— Not modeled</div>
                      ) : (
                        <>
                          <div>{formatCurrencyAmount(val, item.revision.outputs.currency)}</div>
                          {item.isBaseline ? (
                            <div className="text-[10px] text-slate-500">Baseline</div>
                          ) : delta !== null ? (
                            <div className={`text-[10px] ${deltaBadgeClass(delta)}`}>
                              {formatSignedCurrencyDelta(delta, item.revision.outputs.currency)} inflow vs base
                            </div>
                          ) : mismatchLabel ? (
                            <div className="text-[10px] text-amber-300/80">{mismatchLabel}</div>
                          ) : (
                            <div className="font-sans text-[10px] text-slate-500">— Baseline not modeled</div>
                          )}
                        </>
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
            <tr className="bg-blue-500/10">
              <td className="px-3 py-2.5 font-sans font-semibold text-white">NPV</td>
              {comparison.items.map((item) => (
                <td key={item.revision.revision_id} className="px-3 py-2.5 font-semibold text-white">
                  <div>{formatCurrencyAmount(item.npv, item.revision.outputs.currency)}</div>
                  {item.isBaseline ? (
                    <div className="text-[10px] font-normal text-blue-200/80">Baseline</div>
                  ) : item.npvDelta !== null ? (
                    <div className={`text-[10px] font-medium ${deltaBadgeClass(item.npvDelta)}`}>
                      {formatSignedCurrencyDelta(item.npvDelta, item.revision.outputs.currency)} NPV vs base
                    </div>
                  ) : mismatchLabel ? (
                    <div className="text-[10px] font-normal text-amber-300">{mismatchLabel}</div>
                  ) : null}
                </td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-slate-400">PV of inflows</td>
              {comparison.items.map((item) => (
                <td key={item.revision.revision_id} className="px-3 py-2">
                  <div>{formatCurrencyAmount(item.pvInflows, item.revision.outputs.currency)}</div>
                  {!item.isBaseline && item.pvInflowsDelta !== null ? (
                    <div className={`text-[10px] ${deltaBadgeClass(item.pvInflowsDelta)}`}>
                      {formatSignedCurrencyDelta(item.pvInflowsDelta, item.revision.outputs.currency)} vs base
                    </div>
                  ) : null}
                </td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-slate-400">Profitability index</td>
              {comparison.items.map((item) => (
                <td key={item.revision.revision_id} className="px-3 py-2">
                  {item.profitabilityIndex === null ? 'N/A' : item.profitabilityIndex.toFixed(4)}
                </td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-slate-400">Saved UTC</td>
              {comparison.items.map((item) => (
                <td key={item.revision.revision_id} className="px-3 py-2 text-[11px]">{item.revision.created_at}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  )
}
