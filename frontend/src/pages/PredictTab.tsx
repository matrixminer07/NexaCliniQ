import { FormEvent, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '@/services/api'
import { formatUserError, isUnauthorizedError } from '@/adapters'
import { useAppStore } from '@/store'
import { CardSkeleton } from '@/components/skeletons/CardSkeleton'
import { GlossaryTooltip } from '@/components/GlossaryTooltip'
import { getConfidenceLabel } from '@/utils/confidence'
import { DecisionRationale } from '@/components/DecisionRationale'

function verdictClass(probability: number) {
  if (probability >= 0.7) return 'bg-[#DCFCE7] text-[#166534]'
  if (probability >= 0.4) return 'bg-[#FEF3C7] text-[#92400E]'
  return 'bg-[#FEE2E2] text-[#991B1B]'
}

export function PredictTab() {
  const navigate = useNavigate()
  const features = useAppStore((s) => s.featuresA)
  const setFeatureA = useAppStore((s) => s.setFeatureA)
  const prediction = useAppStore((s) => s.prediction)
  const setPrediction = useAppStore((s) => s.setPrediction)
  const setCounterfactual = useAppStore((s) => s.setCounterfactual)
  const compoundName = useAppStore((s) => s.compoundName)

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [counterfactualWarning, setCounterfactualWarning] = useState('')

  const [formValues, setFormValues] = useState({
    toxicity: String(features.toxicity),
    bioavailability: String(features.bioavailability),
    solubility: String(features.solubility),
    binding: String(features.binding),
    molecular_weight: String(features.molecular_weight),
  })

  const ciLow = prediction?.confidence_interval?.p10 ?? null
  const ciHigh = prediction?.confidence_interval?.p90 ?? null
  const confidence =
    prediction && ciLow !== null && ciHigh !== null
      ? getConfidenceLabel(Math.max(0, ciHigh - ciLow))
      : null
  const successPct = prediction ? (prediction.success_probability * 100).toFixed(1) : '—'
  const primaryVerdict = prediction
    ? prediction.success_probability >= 0.7
      ? 'Strong Candidate'
      : prediction.success_probability >= 0.4
        ? 'Needs Optimization'
        : 'High Risk'
    : 'Not run yet'

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setLoading(true)
    setError('')
    setCounterfactualWarning('')

    try {
      const parsed = {
        compound_name: compoundName,
        toxicity: parseFloat(formValues.toxicity),
        bioavailability: parseFloat(formValues.bioavailability),
        solubility: parseFloat(formValues.solubility),
        binding: parseFloat(formValues.binding),
        molecular_weight: parseFloat(formValues.molecular_weight),
      }

      const invalidKey = (['toxicity', 'bioavailability', 'solubility', 'binding', 'molecular_weight'] as const).find(
        (key) => !Number.isFinite(parsed[key]) || parsed[key] < 0 || parsed[key] > 1
      )
      if (invalidKey) {
        setError(`Enter a valid number between 0 and 1 for ${invalidKey.replace('_', ' ')}.`)
        return
      }

      const predictionResult = await api.predict(parsed)
      setPrediction(predictionResult)

      try {
        const cf = await api.counterfactual({
          toxicity: parsed.toxicity,
          bioavailability: parsed.bioavailability,
          solubility: parsed.solubility,
          binding: parsed.binding,
          molecular_weight: parsed.molecular_weight,
          target_probability: 0.75,
        })
        setCounterfactual(cf)
      } catch (cfError) {
        setCounterfactual(null)
        setCounterfactualWarning(formatUserError(cfError, 'Counterfactual guidance is unavailable right now.'))
      }
    } catch (err) {
      if (isUnauthorizedError(err)) {
        setError('Session expired. Please sign in again and retry prediction.')
        navigate('/login', { replace: true })
      } else {
        setError(formatUserError(err, 'Prediction request failed.'))
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <section className="space-y-5">
      <div className="pn-predict-hero card-p overflow-hidden">
        <div className="pn-predict-orb" />
        <div className="relative z-10 grid gap-5 lg:grid-cols-[1.3fr_0.7fr] lg:items-end">
          <div className="space-y-3">
            <p className="pn-predict-kicker">Decision Workspace</p>
            <h2 className="pn-predict-title">Predict</h2>
            <p className="pn-predict-copy">
              Enter molecular properties and run the configured backend scoring service to inspect verdict, interval, and rationale.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-3 min-w-0">
            <div className="pn-predict-stat">
              <div className="pn-predict-stat-label">Prediction</div>
              <div className="pn-predict-stat-value">{prediction ? `${successPct}%` : '—'}</div>
            </div>
            <div className="pn-predict-stat">
              <div className="pn-predict-stat-label">Verdict</div>
              <div className="pn-predict-stat-value pn-predict-stat-value--tight">{primaryVerdict}</div>
            </div>
            <div className="pn-predict-stat">
              <div className="pn-predict-stat-label">Status</div>
              <div className="pn-predict-stat-value pn-predict-stat-value--tight">
                {loading ? 'Running' : prediction ? 'Returned' : 'Ready'}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-[1.08fr_0.92fr]">
        <form onSubmit={onSubmit} className="card-p space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="font-display text-xl">Input Panel</h3>
              <p className="text-sm text-ink-secondary">Tune normalized properties (0 to 1) and submit to run prediction.</p>
            </div>
            <span
              className={`inline-flex rounded-full px-3 py-1 text-xs font-medium ${
                prediction ? verdictClass(prediction.success_probability) : 'bg-surface-2 text-ink-secondary'
              }`}
            >
              {loading ? 'Running model' : primaryVerdict}
            </span>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {(Object.keys(formValues) as Array<keyof typeof formValues>).map((key) => (
              <label key={key} className="space-y-1">
                <div className="text-xs uppercase tracking-[0.08em] text-ink-secondary">{key.replace('_', ' ')}</div>
                <input
                  className="input"
                  placeholder="0.00"
                  value={formValues[key]}
                  onChange={(e) => {
                    const value = e.target.value
                    setFormValues((prev) => ({ ...prev, [key]: value }))
                    const parsed = parseFloat(value)
                    if (!Number.isNaN(parsed)) {
                      setFeatureA(key, parsed)
                    }
                  }}
                />
              </label>
            ))}
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <button
              type="submit"
              className="btn-primary inline-flex items-center justify-center gap-2 px-6 py-3 text-base disabled:opacity-70"
              disabled={loading}
            >
              {loading ? 'Predicting...' : 'Run Prediction'}
            </button>
            <div className="text-sm text-ink-secondary">
              Results are only shown after a verified server response.
            </div>
          </div>

          {error ? (
            <div role="alert" className="rounded-xl border border-state-fail/30 bg-state-fail/10 px-4 py-3 text-sm text-state-fail">
              {error}
            </div>
          ) : null}
          {counterfactualWarning ? (
            <div role="status" className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-100">
              {counterfactualWarning}
            </div>
          ) : null}
        </form>

        <div className="space-y-5">
          {!prediction && !loading ? (
            <div className="card-p space-y-2 border-dashed border-[rgba(148,163,184,0.24)]">
              <div className="text-sm uppercase tracking-[0.12em] text-ink-secondary">Awaiting Prediction</div>
              <p className="text-sm text-ink-secondary">
                No local preview or synthetic score is displayed before running the backend model. Submit the form to request a real prediction.
              </p>
            </div>
          ) : null}

          {prediction ? (
            <>
              <div className="card-p pn-predict-result space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm uppercase tracking-[0.12em] text-ink-secondary">Prediction Result</div>
                    <div className="text-3xl font-semibold leading-none">{successPct}%</div>
                  </div>
                  {confidence ? (
                    <span
                      className="inline-flex rounded-full px-3 py-1 text-xs font-medium"
                      style={{ background: `${confidence.colorHex}1A`, color: confidence.colorHex }}
                      title={confidence.description}
                    >
                      {confidence.label}
                    </span>
                  ) : null}
                </div>

                <div className="text-sm text-ink-secondary">
                  <GlossaryTooltip term="ci_width">Confidence interval</GlossaryTooltip>: {ciLow?.toFixed(2)} to {ciHigh?.toFixed(2)}
                </div>

                <div className="h-2 rounded-full bg-surface-2">
                  <div
                    className="h-2 rounded-full bg-gradient-to-r from-cyan-400 via-brand to-emerald-400 transition-all duration-500"
                    style={{ width: `${Math.max(0, Math.min(100, prediction.success_probability * 100))}%` }}
                  />
                </div>

                <span className={`inline-flex w-fit rounded-full px-3 py-1 text-xs font-medium ${verdictClass(prediction.success_probability)}`}>
                  {primaryVerdict}
                </span>

                <div className="space-y-2 pt-1">
                  <div className="text-xs uppercase tracking-[0.08em] text-ink-secondary">
                    <GlossaryTooltip term="phase_pos">Phase probabilities</GlossaryTooltip>
                  </div>
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                    {Object.entries(prediction.phase_probabilities).slice(0, 4).map(([key, value]) => (
                      <div key={key} className="rounded-xl border border-white/8 bg-white/5 px-3 py-3">
                        <div className="text-xs text-ink-secondary capitalize">{key.replace(/_/g, ' ')}</div>
                        <div className="font-mono text-base font-semibold">{Number(value).toFixed(1)}%</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="rounded-[1.25rem] border border-[rgba(99,102,241,0.30)] bg-[linear-gradient(180deg,rgba(99,102,241,0.10),rgba(15,23,42,0.72))] p-1 shadow-[0_0_0_1px_rgba(255,255,255,0.02),0_24px_80px_rgba(0,0,0,0.28)]">
                <DecisionRationale shapBreakdown={prediction.shap_breakdown} score={prediction.success_probability} />
              </div>
            </>
          ) : null}
        </div>
      </div>

      {loading ? (
        <div className="grid gap-3 md:grid-cols-3">
          <CardSkeleton />
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : null}
    </section>
  )
}
