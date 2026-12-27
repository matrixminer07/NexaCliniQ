import type { FinancialRevisionRecord, NoteRecord, TagRecord } from './financialPlanning'

export interface FinancialReportProvenance {
  report_schema_version: '1.0.0'
  generated_at_utc: string
  project_id: string
  project_name: string
  scenario_id: string
  scenario_name: string
  scenario_status: 'active' | 'archived'
  revision_id: string
  revision_number: number
  owner_id: string
  created_by: string
  saved_at_utc: string
  idempotency_key: string | null
  change_summary: string
  method: string
  method_version: string
  formula: string
  rounding_rule: string
  currency: string
  currency_decimals: number
  duplicated_from_scenario_id: string | null
  duplicated_from_revision_num: number | null
}

export interface FinancialReportDocument {
  provenance: FinancialReportProvenance
  inputs: Record<string, unknown>
  results: {
    npv: number
    npv_exact: string
    rnpv: number | null
    pv_inflows_total: number
    total_undiscounted_cash_flows: number
    net_undiscounted_total: number
    profitability_index: number | null
    horizon_years: number
    computed_at_utc: string
    computed_by: string
    schedule: FinancialRevisionRecord['outputs']['schedule']
  }
  notes: Array<{ id: string; body: string; created_at: string }>
  tags: string[]
  limitations: string[]
}

export const STANDARD_FINANCIAL_LIMITATIONS = [
  'Research and planning use only; not intended for clinical decision-making, investment advice, or statutory accounting.',
  'No foreign-exchange conversion is performed across different currencies.',
  'No implicit inflation, corporate tax, or working-capital adjustments are applied unless explicitly included in net cash flows.',
  'Historical revisions are immutable snapshots; report provenance reflects the saved revision identified above.',
]

export function buildFinancialReportDocument(
  revision: FinancialRevisionRecord,
  notes: NoteRecord[],
  tags: TagRecord[]
): FinancialReportDocument {
  const dupScenario =
    typeof revision.inputs.duplicated_from_scenario_id === 'string'
      ? revision.inputs.duplicated_from_scenario_id
      : null
  const dupRev =
    typeof revision.inputs.duplicated_from_revision_num === 'number'
      ? revision.inputs.duplicated_from_revision_num
      : null

  const methodLimitations =
    revision.method === 'legacy_ramp_npv'
      ? [
          ...STANDARD_FINANCIAL_LIMITATIONS,
          'Legacy ramp heuristic applies a fixed 4-year linear ramp, 0.45 margin factor, and 0.92 rNPV haircut; do not mix directly with simple_annual_npv.',
        ]
      : [
          ...STANDARD_FINANCIAL_LIMITATIONS,
          'Simple annual NPV assumes end-of-year cash flows discounted at a constant nominal annual rate.',
        ]

  return {
    provenance: {
      report_schema_version: '1.0.0',
      generated_at_utc: new Date().toISOString(),
      project_id: revision.project_id,
      project_name: revision.project_name,
      scenario_id: revision.scenario_id,
      scenario_name: revision.scenario_name,
      scenario_status: revision.scenario_status,
      revision_id: revision.revision_id,
      revision_number: revision.revision_number,
      owner_id: revision.owner_id,
      created_by: revision.created_by,
      saved_at_utc: revision.created_at,
      idempotency_key: revision.idempotency_key,
      change_summary: revision.change_summary,
      method: revision.outputs.method,
      method_version: revision.outputs.method_version,
      formula: revision.outputs.formula,
      rounding_rule: revision.outputs.rounding_rule,
      currency: revision.outputs.currency,
      currency_decimals: revision.outputs.currency_decimals,
      duplicated_from_scenario_id: dupScenario,
      duplicated_from_revision_num: dupRev,
    },
    inputs: revision.inputs,
    results: {
      npv: revision.outputs.npv,
      npv_exact: revision.outputs.npv_exact,
      rnpv: revision.outputs.rnpv,
      pv_inflows_total: revision.outputs.pv_inflows_total,
      total_undiscounted_cash_flows: revision.outputs.total_undiscounted_cash_flows,
      net_undiscounted_total: revision.outputs.net_undiscounted_total,
      profitability_index: revision.outputs.profitability_index,
      horizon_years: revision.outputs.horizon_years,
      computed_at_utc: revision.outputs.computed_at_utc,
      computed_by: revision.outputs.computed_by,
      schedule: revision.outputs.schedule,
    },
    notes: notes.map((n) => ({ id: n.id, body: n.body, created_at: n.created_at })),
    tags: tags.map((t) => t.name),
    limitations: methodLimitations,
  }
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '')
  // Guard against CSV formula injection in spreadsheet tools.
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`
  }
  return safe
}

export function serializeFinancialReportCsv(doc: FinancialReportDocument): string {
  const lines: string[] = [
    ['Section', 'Field', 'Value', 'Unit_Or_Note'].map(escapeCsvCell).join(','),
    ['Provenance', 'Project', doc.provenance.project_name, doc.provenance.project_id].map(escapeCsvCell).join(','),
    ['Provenance', 'Scenario', doc.provenance.scenario_name, doc.provenance.scenario_id].map(escapeCsvCell).join(','),
    ['Provenance', 'Revision', doc.provenance.revision_number, doc.provenance.revision_id].map(escapeCsvCell).join(','),
    ['Provenance', 'Owner ID', doc.provenance.owner_id, doc.provenance.created_by].map(escapeCsvCell).join(','),
    ['Provenance', 'Saved At (UTC)', doc.provenance.saved_at_utc, 'ISO-8601 UTC'].map(escapeCsvCell).join(','),
    ['Provenance', 'Report Generated (UTC)', doc.provenance.generated_at_utc, 'ISO-8601 UTC'].map(escapeCsvCell).join(','),
    ['Method', 'Method ID', doc.provenance.method, doc.provenance.method_version].map(escapeCsvCell).join(','),
    ['Method', 'Formula', doc.provenance.formula, ''].map(escapeCsvCell).join(','),
    ['Method', 'Rounding Rule', doc.provenance.rounding_rule, ''].map(escapeCsvCell).join(','),
    ['Method', 'Currency', doc.provenance.currency, `${doc.provenance.currency_decimals} decimals`].map(escapeCsvCell).join(','),
    ['Result', 'NPV', doc.results.npv, doc.provenance.currency].map(escapeCsvCell).join(','),
    ['Result', 'NPV (exact)', doc.results.npv_exact, doc.provenance.currency].map(escapeCsvCell).join(','),
    ['Result', 'rNPV', doc.results.rnpv === null ? 'N/A' : doc.results.rnpv, doc.provenance.currency].map(escapeCsvCell).join(','),
    ['Result', 'PV of Inflows', doc.results.pv_inflows_total, doc.provenance.currency].map(escapeCsvCell).join(','),
    ['Result', 'Profitability Index', doc.results.profitability_index === null ? 'N/A' : doc.results.profitability_index, 'ratio'].map(escapeCsvCell).join(','),
    ['Tags', 'Attached Tags', doc.tags.join('; '), ''].map(escapeCsvCell).join(','),
  ]

  for (const note of doc.notes) {
    lines.push(['Note', note.created_at, note.body, note.id].map(escapeCsvCell).join(','))
  }
  for (const lim of doc.limitations) {
    lines.push(['Limitation', 'Notice', lim, ''].map(escapeCsvCell).join(','))
  }

  lines.push('')
  lines.push(['Year', 'Cash_Flow', 'Cash_Flow_Exact', 'Discount_Factor', 'Present_Value', 'Present_Value_Exact', 'Cumulative_PV'].join(','))
  for (const row of doc.results.schedule) {
    lines.push(
      [
        row.year,
        row.cash_flow,
        row.cash_flow_exact,
        row.discount_factor,
        row.present_value,
        row.present_value_exact,
        row.cumulative_pv,
      ]
        .map(escapeCsvCell)
        .join(',')
    )
  }
  return `${lines.join('\n')}\n`
}

export function serializeFinancialReportJson(doc: FinancialReportDocument): string {
  return `${JSON.stringify(doc, null, 2)}\n`
}

export async function sha256Hex(content: string): Promise<string> {
  const bytes = new TextEncoder().encode(content)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * Validates actual report file bytes before saving or delivering to a user.
 */
export function validateFinancialReportContent(
  format: 'csv' | 'json',
  content: string,
  expected: { revisionId: string; currency: string; savedAtUtc: string }
): { ok: true } | { ok: false; reason: string } {
  if (!content || content.trim().length < 20) {
    return { ok: false, reason: 'Report content is empty or truncated.' }
  }
  if (format === 'json') {
    try {
      const parsed = JSON.parse(content) as Partial<FinancialReportDocument>
      if (!parsed.provenance || !parsed.results || !Array.isArray(parsed.limitations) || parsed.limitations.length === 0) {
        return { ok: false, reason: 'JSON report is missing provenance, results, or limitations sections.' }
      }
      if (parsed.provenance.revision_id !== expected.revisionId) {
        return { ok: false, reason: 'JSON report revision_id does not match the saved revision.' }
      }
      if (parsed.provenance.currency !== expected.currency) {
        return { ok: false, reason: 'JSON report currency does not match the saved revision.' }
      }
      if (parsed.provenance.saved_at_utc !== expected.savedAtUtc) {
        return { ok: false, reason: 'JSON report timestamp does not match the saved revision.' }
      }
      return { ok: true }
    } catch {
      return { ok: false, reason: 'JSON report failed syntax validation.' }
    }
  }

  if (!content.includes(expected.revisionId)) {
    return { ok: false, reason: 'CSV report is missing saved revision provenance.' }
  }
  if (!content.includes(expected.currency)) {
    return { ok: false, reason: 'CSV report is missing currency metadata.' }
  }
  if (!content.includes(expected.savedAtUtc)) {
    return { ok: false, reason: 'CSV report is missing saved UTC timestamp.' }
  }
  if (!content.includes('Limitation')) {
    return { ok: false, reason: 'CSV report is missing required limitations disclosures.' }
  }
  if (!content.includes('Cumulative_PV')) {
    return { ok: false, reason: 'CSV report is missing discounted cash flow schedule.' }
  }
  return { ok: true }
}
