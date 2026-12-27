import { formatCurrencyAmount, type FinancialRevisionRecord } from '@/adapters'

interface Props {
  revisions: FinancialRevisionRecord[]
  onRemove: (revisionId: string) => void
  onClear: () => void
}

export function FinancialComparePanel({ revisions, onRemove, onClear }: Props) {
  if (revisions.length === 0) return null

  const currencies = new Set(revisions.map((r) => r.currency))
  const methods = new Set(revisions.map((r) => r.method))

  return (
    <section className="space-y-3 rounded-2xl border border-blue-400/25 bg-slate-900/80 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-white">Scenario & Revision Comparison ({revisions.length}/4)</h3>
          <p className="text-xs text-slate-400">Side-by-side comparison of immutable committed revisions.</p>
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
          {methods.size > 1 && 'Warning: selected revisions use different calculation methods (simple_annual_npv vs legacy_ramp_npv).'}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-white/10 bg-slate-950/60">
        <table className="w-full min-w-[640px] text-left text-xs">
          <thead className="border-b border-white/10 text-[11px] uppercase tracking-wide text-slate-400">
            <tr>
              <th className="px-3 py-2">Metric</th>
              {revisions.map((rev) => (
                <th key={rev.revision_id} className="px-3 py-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-white">{rev.scenario_name}</div>
                      <div className="font-normal text-slate-400">Rev {rev.revision_number} • {rev.project_name}</div>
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
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5 font-mono text-slate-200">
            <tr>
              <td className="px-3 py-2 font-sans text-slate-400">Method</td>
              {revisions.map((rev) => (
                <td key={rev.revision_id} className="px-3 py-2">{rev.method}@{rev.method_version}</td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-slate-400">Currency</td>
              {revisions.map((rev) => (
                <td key={rev.revision_id} className="px-3 py-2">{rev.currency}</td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-slate-400">Discount rate</td>
              {revisions.map((rev) => (
                <td key={rev.revision_id} className="px-3 py-2">{String(rev.inputs.discount_rate_pct ?? '—')}% / yr</td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-slate-400">Horizon</td>
              {revisions.map((rev) => (
                <td key={rev.revision_id} className="px-3 py-2">{rev.outputs.horizon_years} yr</td>
              ))}
            </tr>
            <tr className="bg-blue-500/5">
              <td className="px-3 py-2 font-sans font-semibold text-white">NPV</td>
              {revisions.map((rev) => (
                <td key={rev.revision_id} className="px-3 py-2 font-semibold text-white">
                  {formatCurrencyAmount(rev.outputs.npv, rev.outputs.currency)}
                </td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-slate-400">PV of inflows</td>
              {revisions.map((rev) => (
                <td key={rev.revision_id} className="px-3 py-2">
                  {formatCurrencyAmount(rev.outputs.pv_inflows_total, rev.outputs.currency)}
                </td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-slate-400">Profitability index</td>
              {revisions.map((rev) => (
                <td key={rev.revision_id} className="px-3 py-2">
                  {rev.outputs.profitability_index === null ? 'N/A' : rev.outputs.profitability_index.toFixed(4)}
                </td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-slate-400">Saved UTC</td>
              {revisions.map((rev) => (
                <td key={rev.revision_id} className="px-3 py-2 text-[11px]">{rev.created_at}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  )
}
