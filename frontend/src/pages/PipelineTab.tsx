export function PipelineTab() {
  return (
    <section className="space-y-4">
      <div className="card-p space-y-2">
        <h2 className="font-display text-lg">AI Accelerated Pipeline (Reference)</h2>
        <p className="text-ink-secondary text-sm">Illustrative comparison of traditional and AI-assisted drug development timelines.</p>
        <div className="rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
          Example company planning content — these static timeline benchmarks (8.9 yr vs. 5.5 yr) are illustrative assumptions, not measured workspace outcomes or validated ML predictions.
        </div>
      </div>
      <div className="card-p space-y-4">
        <div>
          <div className="label">Traditional (illustrative)</div>
          <div className="h-4 rounded bg-[rgba(255,107,107,0.2)] w-full" />
          <div className="text-xs text-ink-secondary mt-1">8.9 years</div>
        </div>
        <div>
          <div className="label">AI Accelerated (illustrative)</div>
          <div className="h-4 rounded bg-[rgba(0,200,150,0.3)] w-2/3 animate-fade-up" />
          <div className="text-xs text-ink-secondary mt-1">5.5 years</div>
        </div>
        <div className="metric-value">3.4 years (illustrative delta)</div>
      </div>
    </section>
  )
}
