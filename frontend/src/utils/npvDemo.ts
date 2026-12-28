/**
 * Pure, self-contained one-year Simple Annual NPV demo calculation.
 *
 * Uses integer BigInt cents with half-away-from-zero rounding to avoid
 * floating-point drift. Strictly in-memory with zero network, storage,
 * or account dependencies. Does not alter authenticated PostgreSQL RPCs.
 */

export const DEMO_INITIAL_OUTLAY_CENTS = 10_000n // $100.00
export const DEMO_DISCOUNT_RATE_PCT = 10
export const DEMO_BASELINE_INFLOW_CENTS = 11_000n // $110.00
export const DEMO_DEFAULT_REVISED_INFLOW_CENTS = 12_100n // $121.00
export const DEMO_DEFAULT_REVISED_INFLOW_INPUT = '121.00'
export const DEMO_MIN_INFLOW_CENTS = 0n // $0.00
export const DEMO_MAX_INFLOW_CENTS = 25_000n // $250.00
export const DEMO_MIN_INFLOW_DOLLARS = 0
export const DEMO_MAX_INFLOW_DOLLARS = 250

const DISCOUNT_NUMERATOR = 10n // 1 / 1.10 = 10 / 11
const DISCOUNT_DENOMINATOR = 11n

const MINUS_SIGN = '\u2212' // Typographic minus (−)

export type DemoInputErrorCode =
  | 'blank'
  | 'invalid_format'
  | 'excess_precision'
  | 'out_of_range'

export interface NpvDemoCalculation {
  inflowCents: bigint
  presentValueCents: bigint
  outlayCents: bigint
  npvCents: bigint
  baselineNpvCents: bigint
  deltaFromBaselineCents: bigint
  inflowExactRounded: boolean
  formattedInflow: string
  formattedOutlay: string
  formattedPresentValue: string
  formattedNpv: string
  formattedBaselineNpv: string
  formattedSignedDelta: string
  arithmeticExpression: string
  explanation: string
  outcome: 'positive' | 'breakeven' | 'negative'
  sliderDollars: number
}

export type NpvDemoParseResult =
  | { ok: true; value: NpvDemoCalculation }
  | { ok: false; code: DemoInputErrorCode; error: string }

function roundHalfAwayFromZero(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new RangeError('Denominator must be positive.')
  }
  const negative = numerator < 0n
  const absNum = negative ? -numerator : numerator
  const rounded = (absNum * 2n + denominator) / (denominator * 2n)
  if (rounded === 0n) return 0n
  return negative ? -rounded : rounded
}

export function formatCentsUsd(cents: bigint, options?: { explicitPlus?: boolean }): string {
  const normalized = cents === 0n ? 0n : cents
  const negative = normalized < 0n
  const abs = negative ? -normalized : normalized
  const whole = abs / 100n
  const frac = (abs % 100n).toString().padStart(2, '0')
  const wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const sign = negative ? MINUS_SIGN : options?.explicitPlus && normalized > 0n ? '+' : ''
  return `${sign}$${wholeFormatted}.${frac}`
}

export function formatCentsAsInputValue(cents: bigint): string {
  const normalized = cents === 0n ? 0n : cents
  const abs = normalized < 0n ? -normalized : normalized
  const whole = abs / 100n
  const frac = (abs % 100n).toString().padStart(2, '0')
  return `${whole}.${frac}`
}

function buildExplanation(
  outcome: NpvDemoCalculation['outcome'],
  formattedInflow: string,
  formattedPresentValue: string,
  formattedOutlay: string,
  absDifference: string
): string {
  if (outcome === 'positive') {
    return `A ${formattedInflow} year-one inflow is worth ${formattedPresentValue} today at 10%, exceeding the ${formattedOutlay} outlay by ${absDifference}.`
  }
  if (outcome === 'negative') {
    return `A ${formattedInflow} year-one inflow is worth ${formattedPresentValue} today at 10%, falling ${absDifference} short of the ${formattedOutlay} outlay.`
  }
  return `A ${formattedInflow} year-one inflow is worth ${formattedPresentValue} today at 10%, breaking even with the ${formattedOutlay} outlay.`
}

export function calculateOneYearNpvDemo(inflowCents: bigint): NpvDemoCalculation {
  if (inflowCents < DEMO_MIN_INFLOW_CENTS || inflowCents > DEMO_MAX_INFLOW_CENTS) {
    throw new RangeError('Year-one inflow must be between $0.00 and $250.00.')
  }

  const pvNumerator = inflowCents * DISCOUNT_NUMERATOR
  const presentValueCents = roundHalfAwayFromZero(pvNumerator, DISCOUNT_DENOMINATOR)
  const inflowExactRounded = pvNumerator % DISCOUNT_DENOMINATOR !== 0n
  const npvCents = presentValueCents - DEMO_INITIAL_OUTLAY_CENTS

  const baselinePresentValueCents = roundHalfAwayFromZero(
    DEMO_BASELINE_INFLOW_CENTS * DISCOUNT_NUMERATOR,
    DISCOUNT_DENOMINATOR
  )
  const baselineNpvCents = baselinePresentValueCents - DEMO_INITIAL_OUTLAY_CENTS
  const deltaFromBaselineCents = npvCents - baselineNpvCents

  const outcome: NpvDemoCalculation['outcome'] =
    npvCents > 0n ? 'positive' : npvCents < 0n ? 'negative' : 'breakeven'

  const formattedInflow = formatCentsUsd(inflowCents)
  const formattedOutlay = formatCentsUsd(DEMO_INITIAL_OUTLAY_CENTS)
  const formattedPresentValue = formatCentsUsd(presentValueCents)
  const formattedNpv = formatCentsUsd(npvCents)
  const formattedBaselineNpv = formatCentsUsd(baselineNpvCents)
  const formattedSignedDelta = formatCentsUsd(deltaFromBaselineCents, { explicitPlus: true })
  const absDifference = formatCentsUsd(npvCents < 0n ? -npvCents : npvCents)

  const arithmeticExpression = `${formattedInflow} \u00F7 1.10 ${MINUS_SIGN} ${formattedOutlay} = ${formattedNpv}`
  const explanation = buildExplanation(
    outcome,
    formattedInflow,
    formattedPresentValue,
    formattedOutlay,
    absDifference
  )

  const sliderDollars = Math.min(
    DEMO_MAX_INFLOW_DOLLARS,
    Math.max(DEMO_MIN_INFLOW_DOLLARS, Math.round(Number(inflowCents) / 100))
  )

  return {
    inflowCents,
    presentValueCents,
    outlayCents: DEMO_INITIAL_OUTLAY_CENTS,
    npvCents,
    baselineNpvCents,
    deltaFromBaselineCents,
    inflowExactRounded,
    formattedInflow,
    formattedOutlay,
    formattedPresentValue,
    formattedNpv,
    formattedBaselineNpv,
    formattedSignedDelta,
    arithmeticExpression,
    explanation,
    outcome,
    sliderDollars,
  }
}

export function evaluateDemoInflowInput(rawInput: string): NpvDemoParseResult {
  const cleaned = rawInput.trim()

  if (!cleaned) {
    return {
      ok: false,
      code: 'blank',
      error: 'Enter a year-one inflow amount between $0.00 and $250.00.',
    }
  }

  // Reject negative numeric entries with a clear range error instead of a generic format error.
  if (/^-(?:\d+(?:\.\d+)?|\.\d+)$/.test(cleaned)) {
    return {
      ok: false,
      code: 'out_of_range',
      error: 'Year-one inflow must be between $0.00 and $250.00.',
    }
  }

  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(cleaned)) {
    return {
      ok: false,
      code: 'invalid_format',
      error: 'Enter a valid USD amount using digits and up to 2 decimal places.',
    }
  }

  const [wholePart = '0', fracPart = ''] = cleaned.split('.')
  if (fracPart.length > 2) {
    return {
      ok: false,
      code: 'excess_precision',
      error: 'Use at most 2 decimal places (cents).',
    }
  }

  const wholeDigits = wholePart === '' ? '0' : wholePart
  const cents = BigInt(wholeDigits) * 100n + BigInt(fracPart.padEnd(2, '0'))

  if (cents < DEMO_MIN_INFLOW_CENTS || cents > DEMO_MAX_INFLOW_CENTS) {
    return {
      ok: false,
      code: 'out_of_range',
      error: 'Year-one inflow must be between $0.00 and $250.00.',
    }
  }

  return {
    ok: true,
    value: calculateOneYearNpvDemo(cents),
  }
}

export const DEMO_BASELINE_RESULT = calculateOneYearNpvDemo(DEMO_BASELINE_INFLOW_CENTS)
