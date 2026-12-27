import { useAppStore } from '@/store'

export function PredictTab() {
  const setCurrentTab = useAppStore((s) => s.setCurrentTab)

  return (
    <section className="space-y-5">
      <div className="pn-predict-hero card-p overflow-hidden space-y-3">
        <p className="pn-predict-kicker">Availability Notice</p>
        <h2 className="pn-predict-title">Predictive ML Scoring — Pending Separate Python Hosting</h2>
        <p className="pn-predict-copy max-w-3xl">
          Active prediction submission controls have been intentionally removed. No heuristic, mock, or LLM-simulated clinical predictions are served in place of a validated scientific model.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <article className="card-p space-y-3">
          <h3 className="font-display text-base">Why This Module Is Unavailable</h3>
          <ul className="space-y-2 text-sm text-ink-secondary list-disc pl-5">
            <li>
              <strong className="text-ink-primary">Runtime dependency:</strong> Requires a separate Python service hosting Flask/FastAPI with scikit-learn, XGBoost/LightGBM, SHAP, and Redis/Celery workers.
            </li>
            <li>
              <strong className="text-ink-primary">Artifact safety:</strong> Legacy serialized artifacts (<code>model.joblib</code>, <code>ensemble.joblib</code>) are intentionally not deserialized or loaded in this runtime.
            </li>
            <li>
              <strong className="text-ink-primary">Express mock removed:</strong> Previously active <code>/api/predict</code> and <code>/api/counterfactual</code> handlers returned deterministic heuristics rather than trained ML inference and are no longer invoked here.
            </li>
          </ul>
        </article>

        <article className="card-p space-y-3">
          <h3 className="font-display text-base">Recorded Metadata & Provenance (Unverified)</h3>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <dt className="text-ink-secondary">Metadata file</dt>
            <dd className="font-mono text-xs">model_metadata.json</dd>
            <dt className="text-ink-secondary">Declared data source</dt>
            <dd>ChEMBL (lineage unverified)</dd>
            <dt className="text-ink-secondary">Split sizes</dt>
            <dd className="font-mono text-xs">n_train = 126, n_test = 32</dd>
            <dt className="text-ink-secondary">Positive rate</dt>
            <dd className="font-mono text-xs">0.329</dd>
            <dt className="text-ink-secondary">Trained timestamp</dt>
            <dd className="font-mono text-xs">2026-03-21T07:43:30.564617</dd>
            <dt className="text-ink-secondary">Reported metrics</dt>
            <dd className="font-mono text-xs text-amber-300">1.00 acc / 1.00 AUC / 1.00 F1 (unverified)</dd>
          </dl>
          <div className="rounded-lg border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
            Validation status: <strong>Unverified</strong>. Perfect 1.0 scores across every metric on a 32-sample test split indicate potential leakage or overfitting and require independent external holdout validation before clinical decision use.
          </div>
        </article>
      </div>

      <article className="card-p space-y-3">
        <h3 className="font-display text-base">Preserved Source References (Pending Python Hosting)</h3>
        <div className="overflow-auto">
          <table className="w-full text-sm">
            <thead className="text-xs uppercase text-ink-secondary">
              <tr>
                <th className="text-left py-2 pr-3">Module / File</th>
                <th className="text-left pr-3">Scope</th>
                <th className="text-left">Status</th>
              </tr>
            </thead>
            <tbody>
              {[
                { file: 'app.py', scope: 'Legacy Flask monolith prediction, SHAP, counterfactual, and MFA endpoints', status: 'Pending Python hosting' },
                { file: 'backend/api.py', scope: 'Alternate Flask API entry point (contains test auth bypass flag — must not deploy)', status: 'Pending / quarantined' },
                { file: 'backend/blueprints/prediction*.py', scope: 'Modular prediction v1/v2 blueprint routes', status: 'Pending Python hosting' },
                { file: 'backend/blueprints/similarity_v2.py', scope: 'Molecular similarity & vector search', status: 'Pending Python hosting' },
                { file: 'frontend/src/components/gnn/*', scope: 'Disconnected GNN prediction UI', status: 'Pending Python hosting' },
                { file: 'frontend/src/components/chembl/*', scope: 'Disconnected ChEMBL data importer UI', status: 'Pending Python hosting' },
                { file: 'frontend/src/components/smiles/*', scope: 'Disconnected SMILES input UI', status: 'Pending Python hosting' },
              ].map((row) => (
                <tr key={row.file} className="border-t border-white/10">
                  <td className="py-2 pr-3 font-mono text-xs">{row.file}</td>
                  <td className="pr-3 text-ink-secondary">{row.scope}</td>
                  <td className="text-xs text-amber-300 whitespace-nowrap">{row.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>

      <div className="card-p flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-ink-secondary">
          Ready-to-use persisted modules remain available while Python ML hosting is pending.
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-primary text-xs px-3 py-1.5" onClick={() => setCurrentTab('financial-planning')}>
            Financial Planning →
          </button>
          <button type="button" className="btn-ghost text-xs" onClick={() => setCurrentTab('compare')}>
            Compare Profiles
          </button>
          <button type="button" className="btn-ghost text-xs" onClick={() => setCurrentTab('risk-register')}>
            Risk Register
          </button>
          <button type="button" className="btn-ghost text-xs" onClick={() => setCurrentTab('roadmap')}>
            Roadmap
          </button>
        </div>
      </div>
    </section>
  )
}
