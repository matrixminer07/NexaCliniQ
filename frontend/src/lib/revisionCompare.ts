import {
  CURRENCY_DECIMALS,
  formatCurrencyAmount,
  type FinancialRevisionRecord,
  type SupportedCurrency,
} from '@/adapters/financialPlanning'

export type ComparisonMismatchReason = 'mixed_currency' | 'mixed_method' | 'mixed_both' | null

export interface RevisionComparisonItem {
  revision: FinancialRevisionRecord
  isBaseline: boolean
  initialOutlay: number | null
  initialOutlayLabel: 'Initial outlay' | 'Capex'
  discountRatePct: number | null
  horizonYears: number
  /** 1-indexed year cash flows: key = year (1..maxHorizon). Null when not modeled in this revision. */
  annualCashFlowsByYear: Record<number, number | null>
  npv: number
  pvInflows: number
  profitabilityIndex: number | null
  /** Deltas vs baseline (null when baseline, mismatched currency/method, or missing data). */
  initialOutlayDelta: number | null
  discountRatePpDelta: number | null
  annualCashFlowDeltasByYear: Record<number, number | null>
  npvDelta: number | null
  pvInflowsDelta: number | null
  /** Percentage change vs baseline NPV; null when baseline NPV is 0, baseline, or mismatched. */
  npvPctChange: number | null
}

export interface RevisionComparisonResult {
  baselineRevisionId: string | null
  currencies: SupportedCurrency[]
  methods: string[]
  canComputeDeltas: boolean
  mismatchReason: ComparisonMismatchReason
  maxHorizon: number
  hasInitialOutlayDifferenceLabel: boolean
  items: RevisionComparisonItem[]
}

function readFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function normalizeZero(value: number): number {
  return Object.is(value, -0) || Math.abs(value) === 0 ? 0 : value
}

function readAnnualCashFlows(rev: FinancialRevisionRecord): {
  horizonYears: number
  byYear: Record<number, number | null>
} {
  const byYear: Record<number, number | null> = {}
  const rawFlows = rev.inputs.annual_cash_flows
  if (rev.method === 'simple_annual_npv' && Array.isArray(rawFlows)) {
    rawFlows.forEach((val, idx) => {
      byYear[idx + 1] = readFiniteNumber(val)
    })
    return {
      horizonYears: Math.max(rev.outputs.horizon_years, rawFlows.length),
      byYear,
    }
  }

  // Fallback to authoritative output schedule for year >= 1 (e.g. legacy_ramp_npv)
  let maxYear = rev.outputs.horizon_years
  for (const row of rev.outputs.schedule) {
    if (row.year >= 1) {
      byYear[row.year] = Number.isFinite(row.cash_flow) ? row.cash_flow : null
      if (row.year > maxYear) maxYear = row.year
    }
  }
  return { horizonYears: maxYear, byYear }
}

/**
 * Pure revision comparison engine.
 * - Uses only stored values (no FX conversion, no recalculation or inventing missing years as zero).
 * - Withholds monetary and percentage-point deltas when currencies or calculation methods differ.
 * - Never returns percentage change from a zero baseline.
 */
export function compareRevisionsAgainstBaseline(
  revisions: FinancialRevisionRecord[],
  preferredBaselineId?: string | null
): RevisionComparisonResult {
  if (revisions.length === 0) {
    return {
      baselineRevisionId: null,
      currencies: [],
      methods: [],
      canComputeDeltas: false,
      mismatchReason: null,
      maxHorizon: 0,
      hasInitialOutlayDifferenceLabel: false,
      items: [],
    }
  }

  const currencies = [...new Set(revisions.map((r) => r.outputs.currency))]
  const methods = [...new Set(revisions.map((r) => r.method))]
  const hasMixedCurrency = currencies.length > 1
  const hasMixedMethod = methods.length > 1
  const mismatchReason: ComparisonMismatchReason =
    hasMixedCurrency && hasMixedMethod
      ? 'mixed_both'
      : hasMixedCurrency
        ? 'mixed_currency'
        : hasMixedMethod
          ? 'mixed_method'
          : null

  const canComputeDeltas = mismatchReason === null

  const baselineRev =
    (preferredBaselineId ? revisions.find((r) => r.revision_id === preferredBaselineId) : null) ??
    revisions[0]

  const extracted = revisions.map((rev) => {
    const isLegacy = rev.method === 'legacy_ramp_npv'
    const initialOutlay = isLegacy
      ? readFiniteNumber(rev.inputs.capex)
      : readFiniteNumber(rev.inputs.initial_outlay)
    const discountRatePct = readFiniteNumber(rev.inputs.discount_rate_pct)
    const { horizonYears, byYear } = readAnnualCashFlows(rev)
    return {
      rev,
      initialOutlay,
      initialOutlayLabel: (isLegacy ? 'Capex' : 'Initial outlay') as 'Initial outlay' | 'Capex',
      discountRatePct,
      horizonYears,
      byYear,
    }
  })

  const maxHorizon = extracted.reduce((max, item) => Math.max(max, item.horizonYears), 0)
  const hasInitialOutlayDifferenceLabel =
    new Set(extracted.map((item) => item.initialOutlayLabel)).size > 1

  const baselineData = extracted.find((item) => item.rev.revision_id === baselineRev.revision_id)!

  const items: RevisionComparisonItem[] = extracted.map((entry) => {
    const isBaseline = entry.rev.revision_id === baselineRev.revision_id
    const annualCashFlowsByYear: Record<number, number | null> = {}
    const annualCashFlowDeltasByYear: Record<number, number | null> = {}

    for (let year = 1; year <= maxHorizon; year += 1) {
      const value = Object.prototype.hasOwnProperty.call(entry.byYear, year)
        ? entry.byYear[year]
        : null
      annualCashFlowsByYear[year] = value

      const baseValue = Object.prototype.hasOwnProperty.call(baselineData.byYear, year)
        ? baselineData.byYear[year]
        : null

      if (!canComputeDeltas || isBaseline || value === null || baseValue === null) {
        annualCashFlowDeltasByYear[year] = null
      } else {
        annualCashFlowDeltasByYear[year] = normalizeZero(value - baseValue)
      }
    }

    const initialOutlayDelta =
      !canComputeDeltas ||
      isBaseline ||
      entry.initialOutlay === null ||
      baselineData.initialOutlay === null
        ? null
        : normalizeZero(entry.initialOutlay - baselineData.initialOutlay)

    const discountRatePpDelta =
      !canComputeDeltas ||
      isBaseline ||
      entry.discountRatePct === null ||
      baselineData.discountRatePct === null
        ? null
        : normalizeZero(entry.discountRatePct - baselineData.discountRatePct)

    const npvDelta =
      !canComputeDeltas || isBaseline
        ? null
        : normalizeZero(entry.rev.outputs.npv - baselineData.rev.outputs.npv)

    const pvInflowsDelta =
      !canComputeDeltas || isBaseline
        ? null
        : normalizeZero(entry.rev.outputs.pv_inflows_total - baselineData.rev.outputs.pv_inflows_total)

    const npvPctChange =
      !canComputeDeltas ||
      isBaseline ||
      npvDelta === null ||
      baselineData.rev.outputs.npv === 0
        ? null
        : normalizeZero((npvDelta / Math.abs(baselineData.rev.outputs.npv)) * 100)

    return {
      revision: entry.rev,
      isBaseline,
      initialOutlay: entry.initialOutlay,
      initialOutlayLabel: entry.initialOutlayLabel,
      discountRatePct: entry.discountRatePct,
      horizonYears: entry.horizonYears,
      annualCashFlowsByYear,
      npv: entry.rev.outputs.npv,
      pvInflows: entry.rev.outputs.pv_inflows_total,
      profitabilityIndex: entry.rev.outputs.profitability_index,
      initialOutlayDelta,
      discountRatePpDelta,
      annualCashFlowDeltasByYear,
      npvDelta,
      pvInflowsDelta,
      npvPctChange,
    }
  })

  return {
    baselineRevisionId: baselineRev.revision_id,
    currencies,
    methods,
    canComputeDeltas,
    mismatchReason,
    maxHorizon,
    hasInitialOutlayDifferenceLabel,
    items,
  }
}

export function formatSignedCurrencyDelta(delta: number, currency: SupportedCurrency): string {
  const decimals = CURRENCY_DECIMALS[currency]
  const factor = 10 ** decimals
  const rounded = normalizeZero(Math.round(delta * factor) / factor)
  if (rounded === 0) {
    return formatCurrencyAmount(0, currency)
  }
  const absFormatted = formatCurrencyAmount(Math.abs(rounded), currency)
  return rounded > 0 ? `+${absFormatted}` : `-${absFormatted}`
}

export function formatPercentagePointDelta(delta: number): string {
  const rounded = normalizeZero(Math.round(delta * 100) / 100)
  if (rounded === 0) return '0.00 pp'
  return `${rounded > 0 ? '+' : '-'}${Math.abs(rounded).toFixed(2)} pp`
}
