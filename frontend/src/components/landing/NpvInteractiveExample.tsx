import { useState, type ChangeEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  DEMO_BASELINE_RESULT,
  DEMO_DEFAULT_REVISED_INFLOW_CENTS,
  DEMO_DEFAULT_REVISED_INFLOW_INPUT,
  DEMO_DISCOUNT_RATE_PCT,
  DEMO_MAX_INFLOW_DOLLARS,
  DEMO_MIN_INFLOW_DOLLARS,
  evaluateDemoInflowInput,
  formatCentsAsInputValue,
  formatCentsUsd,
} from '@/utils/npvDemo'

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00c2ff] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a0f1e]'

const INPUT_ID = 'example-year-one-inflow'
const SLIDER_ID = 'example-year-one-inflow-slider'
const ERROR_ID = 'example-year-one-inflow-error'
const SOURCE_URL = 'https://github.com/matrixminer07/NexaCliniQ'

export function NpvInteractiveExample() {
  const [rawInput, setRawInput] = useState<string>(DEMO_DEFAULT_REVISED_INFLOW_INPUT)
  const [sliderDollars, setSliderDollars] = useState<number>(
    Math.round(Number(DEMO_DEFAULT_REVISED_INFLOW_CENTS) / 100)
  )

  const parsed = evaluateDemoInflowInput(rawInput)
  const revised = parsed.ok ? parsed.value : null
  const isDefault =
    revised !== null && revised.inflowCents === DEMO_DEFAULT_REVISED_INFLOW_CENTS

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    const nextRaw = event.target.value
    setRawInput(nextRaw)
    const nextParsed = evaluateDemoInflowInput(nextRaw)
    if (nextParsed.ok) {
      setSliderDollars(nextParsed.value.sliderDollars)
    }
  }

  function handleSliderChange(event: ChangeEvent<HTMLInputElement>) {
    const dollars = Number(event.target.value)
    if (!Number.isFinite(dollars)) return
    const clamped = Math.min(
      DEMO_MAX_INFLOW_DOLLARS,
      Math.max(DEMO_MIN_INFLOW_DOLLARS, Math.round(dollars))
    )
    setSliderDollars(clamped)
    setRawInput(formatCentsAsInputValue(BigInt(clamped) * 100n))
  }

  function handleReset() {
    setRawInput(DEMO_DEFAULT_REVISED_INFLOW_INPUT)
    setSliderDollars(Math.round(Number(DEMO_DEFAULT_REVISED_INFLOW_CENTS) / 100))
  }

  const sliderValueText = revised
    ? revised.formattedInflow
    : formatCentsUsd(BigInt(sliderDollars) * 100n)

  const npvAccentClass =
    revised === null
      ? 'text-[#9cb6cf]'
      : revised.outcome === 'positive'
        ? 'text-[#00c2ff]'
        : revised.outcome === 'negative'
          ? 'text-[#fda4af]'
          : 'text-[#e2edf8]'

  const deltaAccentClass =
    revised === null
      ? 'text-[#9cb6cf]'
      : revised.deltaFromBaselineCents > 0n
        ? 'text-[#7dd3fc]'
        : revised.deltaFromBaselineCents < 0n
          ? 'text-[#fda4af]'
          : 'text-[#e2edf8]'

  return (
    <section id="example" className="scroll-mt-24 max-w-6xl mx-auto px-4 sm:px-6 py-20 sm:py-24">
      <div className="grid lg:grid-cols-12 gap-8 lg:gap-10 items-start">
        <div className="lg:col-span-5 min-w-0">
          <p className="text-xs uppercase tracking-[0.22em] text-[#00c2ff]">
            Illustrative example · USD
          </p>
          <h2 className="mt-3 font-display text-3xl sm:text-4xl">
            See how a revision changes NPV
          </h2>
          <p className="mt-4 text-[#b7cde2] leading-relaxed">
            Keep the {DEMO_BASELINE_RESULT.formattedOutlay} upfront outlay and {DEMO_DISCOUNT_RATE_PCT}% annual discount
            rate fixed. Baseline year-one inflow of {DEMO_BASELINE_RESULT.formattedInflow} breaks even at{' '}
            {DEMO_BASELINE_RESULT.formattedNpv}. Adjust the revised year-one inflow to see how net present value shifts.
          </p>
          <p className="mt-5 text-xs text-[#9cb6cf]">
            Illustrative example. Changes stay on this page.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-4 text-sm">
            <Link
              to="/login"
              className={`rounded-full bg-[#1a6bb5] px-5 py-2.5 font-semibold text-white hover:bg-[#00c2ff] hover:text-[#0a0f1e] transition-colors ${FOCUS_RING}`}
            >
              Sign in to workspace
            </Link>
            <a
              href={SOURCE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={`rounded-full border border-[rgba(255,255,255,0.22)] bg-[rgba(255,255,255,0.04)] px-5 py-2.5 font-semibold text-[#d6e5f3] hover:border-[#00c2ff] hover:text-white transition-colors ${FOCUS_RING}`}
            >
              View source
            </a>
          </div>
        </div>

        <div className="lg:col-span-7 min-w-0 pn-glass rounded-2xl p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[rgba(255,255,255,0.08)]">
            <span className="text-sm font-semibold text-white">Simple Annual NPV Comparison</span>
            <span className="text-xs font-medium text-[#9ddff6]">Illustrative example · USD</span>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-[11px] sm:text-sm tabular-nums">
              <thead>
                <tr className="border-b border-[rgba(255,255,255,0.08)] text-[10px] sm:text-xs uppercase tracking-[0.06em] sm:tracking-[0.12em] text-[#9cb6cf]">
                  <th scope="col" className="py-2 pr-1.5 sm:pr-3 font-medium">Scenario</th>
                  <th scope="col" className="py-2 px-1 sm:px-2.5 font-medium text-right">
                    <span className="sm:hidden">Outlay</span>
                    <span className="hidden sm:inline">Initial outlay</span>
                  </th>
                  <th scope="col" className="py-2 px-1 sm:px-2.5 font-medium text-right">
                    <span className="sm:hidden">Rate</span>
                    <span className="hidden sm:inline">Discount rate</span>
                  </th>
                  <th scope="col" className="py-2 px-1 sm:px-2.5 font-medium text-right">
                    <span className="sm:hidden">Yr 1</span>
                    <span className="hidden sm:inline">Year 1 inflow</span>
                  </th>
                  <th scope="col" className="py-2 pl-1 sm:pl-2.5 font-medium text-right">NPV</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-[rgba(255,255,255,0.08)]">
                  <th scope="row" className="py-3 pr-1.5 sm:pr-3 font-medium text-white whitespace-nowrap">
                    <span className="sm:hidden">Base (v1)</span>
                    <span className="hidden sm:inline">Baseline (v1)</span>
                  </th>
                  <td className="py-3 px-1 sm:px-2.5 text-right text-[#c8daea]">
                    {DEMO_BASELINE_RESULT.formattedOutlay}
                  </td>
                  <td className="py-3 px-1 sm:px-2.5 text-right text-[#c8daea]">
                    {DEMO_DISCOUNT_RATE_PCT}%
                  </td>
                  <td className="py-3 px-1 sm:px-2.5 text-right text-[#c8daea]">
                    {DEMO_BASELINE_RESULT.formattedInflow}
                  </td>
                  <td className="py-3 pl-1 sm:pl-2.5 text-right font-mono font-semibold text-[#e2edf8]">
                    {DEMO_BASELINE_RESULT.formattedNpv}
                  </td>
                </tr>
                <tr>
                  <th scope="row" className="py-3 pr-1.5 sm:pr-3 font-medium text-white whitespace-nowrap">
                    <span className="sm:hidden">Revised (v2)</span>
                    <span className="hidden sm:inline">Revised inflow (v2)</span>
                  </th>
                  <td className="py-3 px-1 sm:px-2.5 text-right text-[#c8daea]">
                    {DEMO_BASELINE_RESULT.formattedOutlay}
                  </td>
                  <td className="py-3 px-1 sm:px-2.5 text-right text-[#c8daea]">
                    {DEMO_DISCOUNT_RATE_PCT}%
                  </td>
                  <td
                    data-testid="demo-revised-inflow-cell"
                    className="py-3 px-1 sm:px-2.5 text-right text-white font-medium"
                  >
                    {revised ? revised.formattedInflow : '—'}
                  </td>
                  <td
                    data-testid="demo-revised-npv-cell"
                    className={`py-3 pl-1 sm:pl-2.5 text-right font-mono font-semibold ${npvAccentClass}`}
                  >
                    {revised ? revised.formattedNpv : '—'}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="mt-5 pt-5 border-t border-[rgba(255,255,255,0.08)] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div className="flex-1 min-w-0">
                <label
                  htmlFor={INPUT_ID}
                  className="block text-xs font-medium uppercase tracking-[0.14em] text-[#b7cde2]"
                >
                  Revised year-one inflow (USD)
                </label>
                <div className="mt-2 relative flex items-center">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3.5 text-sm font-medium text-[#9cb6cf]"
                  >
                    $
                  </span>
                  <input
                    id={INPUT_ID}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={rawInput}
                    onChange={handleInputChange}
                    aria-invalid={!parsed.ok}
                    aria-describedby={!parsed.ok ? ERROR_ID : undefined}
                    className={`w-full rounded-lg border bg-[rgba(10,15,30,0.72)] pl-8 pr-3 py-2.5 text-sm font-mono tabular-nums text-white transition-colors ${FOCUS_RING} ${
                      parsed.ok
                        ? 'border-[rgba(255,255,255,0.18)] hover:border-[rgba(0,194,255,0.5)]'
                        : 'border-[#fb7185]'
                    }`}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={handleReset}
                disabled={isDefault}
                className={`rounded-lg border border-[rgba(255,255,255,0.2)] bg-[rgba(255,255,255,0.04)] px-4 py-2.5 text-sm font-medium text-[#d6e5f3] hover:border-[#00c2ff] hover:text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed shrink-0 ${FOCUS_RING}`}
              >
                Reset example
              </button>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs text-[#9cb6cf] tabular-nums mb-2">
                <label htmlFor={SLIDER_ID} className="sr-only">
                  Adjust revised year-one inflow slider (USD)
                </label>
                <span>${DEMO_MIN_INFLOW_DOLLARS}</span>
                <span>Drag or use arrow keys</span>
                <span>${DEMO_MAX_INFLOW_DOLLARS}</span>
              </div>
              <input
                id={SLIDER_ID}
                type="range"
                min={DEMO_MIN_INFLOW_DOLLARS}
                max={DEMO_MAX_INFLOW_DOLLARS}
                step={1}
                value={sliderDollars}
                onChange={handleSliderChange}
                aria-valuetext={sliderValueText}
                className="pn-range"
              />
            </div>

            {!parsed.ok ? (
              <p
                id={ERROR_ID}
                role="alert"
                aria-live="polite"
                className="rounded-lg border border-[rgba(251,113,133,0.45)] bg-[rgba(251,113,133,0.1)] px-3.5 py-2.5 text-sm text-[#fecdd3]"
              >
                {parsed.error}
              </p>
            ) : (
              <div
                data-testid="demo-results-panel"
                aria-live="polite"
                className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[rgba(10,15,30,0.48)] p-4 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 tabular-nums">
                  <div>
                    <p className="text-[11px] uppercase tracking-[0.14em] text-[#9cb6cf]">
                      Revised NPV
                    </p>
                    <p
                      data-testid="demo-revised-npv"
                      className={`mt-1 font-mono text-2xl font-semibold ${npvAccentClass}`}
                    >
                      {parsed.value.formattedNpv}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] uppercase tracking-[0.14em] text-[#9cb6cf]">
                      Change from baseline
                    </p>
                    <p
                      data-testid="demo-npv-delta"
                      className={`mt-1 font-mono text-2xl font-semibold ${deltaAccentClass}`}
                    >
                      {parsed.value.formattedSignedDelta}
                    </p>
                  </div>
                </div>

                <div className="pt-3 border-t border-[rgba(255,255,255,0.08)] space-y-1.5">
                  <p className="text-xs font-mono tabular-nums text-[#d6e5f3] break-words">
                    <span data-testid="demo-arithmetic">{parsed.value.arithmeticExpression}</span>
                    {parsed.value.inflowExactRounded && (
                      <span className="ml-2 font-sans text-[#9cb6cf]">(rounded to nearest cent)</span>
                    )}
                  </p>
                  <p data-testid="demo-explanation" className="text-sm leading-relaxed text-[#b7cde2]">
                    {parsed.value.explanation}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
