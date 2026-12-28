import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { webcrypto } from 'node:crypto'

if (!globalThis.crypto) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
}

const ROOT = process.cwd()
const frontendRequire = createRequire(pathToFileURL(path.join(ROOT, 'frontend/package.json')))
const moduleCache = new Map()

function read(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8')
}

async function bundleTsModule(entryRelPath) {
  if (moduleCache.has(entryRelPath)) {
    return moduleCache.get(entryRelPath)
  }
  const esbuild = frontendRequire('esbuild')
  const result = await esbuild.build({
    entryPoints: [path.join(ROOT, entryRelPath)],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    tsconfig: path.join(ROOT, 'frontend/tsconfig.json'),
    absWorkingDir: path.join(ROOT, 'frontend'),
  })
  const code = result.outputFiles[0].text
  const dataUrl = `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`
  const mod = await import(dataUrl)
  moduleCache.set(entryRelPath, mod)
  return mod
}

async function withOfflineNavigator(fn) {
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: false },
    configurable: true,
  })
  try {
    return await fn()
  } finally {
    if (originalNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc)
    } else {
      delete globalThis.navigator
    }
  }
}

function makeMockRevision(overrides = {}) {
  const revisionId = overrides.revision_id ?? 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const scenarioId = overrides.scenario_id ?? 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const projectId = overrides.project_id ?? 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  const ownerId = overrides.owner_id ?? '11111111-1111-4111-8111-111111111111'
  const createdAt = overrides.created_at ?? '2026-12-23T10:00:00.000Z'
  const currency = overrides.currency ?? 'USD'
  const npv = overrides.npv ?? 0
  return {
    revision_id: revisionId,
    scenario_id: scenarioId,
    project_id: projectId,
    project_name: 'Oncology Planning',
    owner_id: ownerId,
    created_by: ownerId,
    scenario_name: 'Reference zero-NPV check',
    scenario_description: '100 outlay, 110 inflow at year 1, 10% discount',
    scenario_status: 'active',
    current_revision_num: 1,
    revision_number: 1,
    change_summary: 'Initial commit',
    idempotency_key: 'npv-ref-key-001',
    created_at: createdAt,
    method: 'simple_annual_npv',
    method_version: '1.0.0',
    currency,
    npv,
    rnpv: null,
    inputs: {
      domain: 'financial_planning',
      method: 'simple_annual_npv',
      method_version: '1.0.0',
      currency,
      initial_outlay: 100,
      annual_cash_flows: [110],
      discount_rate_pct: 10,
    },
    outputs: {
      method: 'simple_annual_npv',
      method_version: '1.0.0',
      formula: 'NPV = -initial_outlay + sum(CF_t / (1 + r)^t, t=1..N), r = discount_rate_pct / 100',
      rounding_rule: `PostgreSQL exact NUMERIC arithmetic; round half away from zero to ${currency === 'JPY' || currency === 'KRW' ? 0 : 2} decimal places (${currency})`,
      currency,
      currency_decimals: currency === 'JPY' || currency === 'KRW' ? 0 : 2,
      horizon_years: 1,
      npv,
      npv_exact: String(npv),
      rnpv: null,
      pv_inflows_total: 100,
      total_undiscounted_cash_flows: 110,
      net_undiscounted_total: 10,
      profitability_index: 1,
      schedule: [
        {
          year: 0,
          cash_flow: -100,
          cash_flow_exact: '-100',
          discount_factor: 1,
          present_value: -100,
          present_value_exact: '-100',
          cumulative_pv: -100,
        },
        {
          year: 1,
          cash_flow: 110,
          cash_flow_exact: '110',
          discount_factor: 1.1,
          present_value: 100,
          present_value_exact: '100',
          cumulative_pv: 0,
        },
      ],
      assumptions: ['End-of-year annual net cash flows discounted at a constant annual nominal rate.'],
      computed_at_utc: createdAt,
      computed_by: 'supabase_postgres_rpc',
    },
    ...overrides,
  }
}

// =============================================================================
// 1. Input Validation & Non-Finite / Boundary Rejection
// =============================================================================
test('input validation rejects non-finite numbers, rates <= -100%, negative outlays, >50 years, unsupported currencies, and non-integer years', async () => {
  const {
    simpleAnnualInputSchema,
    legacyRampInputSchema,
    parseFiniteDecimalInput,
    createFinancialPlanningAdapter,
  } = await bundleTsModule('frontend/src/adapters/financialPlanning.ts')

  // Reference exact-zero input parses cleanly
  assert.equal(
    simpleAnnualInputSchema.safeParse({
      currency: 'USD',
      initial_outlay: 100,
      annual_cash_flows: [110],
      discount_rate_pct: 10,
    }).success,
    true
  )

  // Legitimate zero and boundary inputs parse cleanly
  assert.equal(
    simpleAnnualInputSchema.safeParse({
      currency: 'USD',
      initial_outlay: 0,
      annual_cash_flows: [0],
      discount_rate_pct: 0,
    }).success,
    true
  )
  assert.equal(
    simpleAnnualInputSchema.safeParse({
      currency: 'EUR',
      initial_outlay: 100,
      annual_cash_flows: Array.from({ length: 50 }, () => 10),
      discount_rate_pct: -99.99,
    }).success,
    true
  )
  assert.equal(
    simpleAnnualInputSchema.safeParse({
      currency: 'JPY',
      initial_outlay: 100,
      annual_cash_flows: [-25, 0, 150],
      discount_rate_pct: 1000,
    }).success,
    true
  )

  // Reject non-finite values in every numeric field
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(
      simpleAnnualInputSchema.safeParse({
        currency: 'USD',
        initial_outlay: bad,
        annual_cash_flows: [10],
        discount_rate_pct: 10,
      }).success,
      false
    )
    assert.equal(
      simpleAnnualInputSchema.safeParse({
        currency: 'USD',
        initial_outlay: 10,
        annual_cash_flows: [bad],
        discount_rate_pct: 10,
      }).success,
      false
    )
    assert.equal(
      simpleAnnualInputSchema.safeParse({
        currency: 'USD',
        initial_outlay: 10,
        annual_cash_flows: [10],
        discount_rate_pct: bad,
      }).success,
      false
    )
  }

  // Reject rate <= -100% and > 1000%
  for (const badRate of [-100, -100.01, -500, 1000.01]) {
    assert.equal(
      simpleAnnualInputSchema.safeParse({
        currency: 'USD',
        initial_outlay: 100,
        annual_cash_flows: [110],
        discount_rate_pct: badRate,
      }).success,
      false
    )
  }

  // Reject negative outlay, empty cash flows, >50 cash flows, and unsupported currency
  assert.equal(
    simpleAnnualInputSchema.safeParse({
      currency: 'USD',
      initial_outlay: -1,
      annual_cash_flows: [10],
      discount_rate_pct: 5,
    }).success,
    false
  )
  assert.equal(
    simpleAnnualInputSchema.safeParse({
      currency: 'USD',
      initial_outlay: 100,
      annual_cash_flows: [],
      discount_rate_pct: 5,
    }).success,
    false
  )
  assert.equal(
    simpleAnnualInputSchema.safeParse({
      currency: 'USD',
      initial_outlay: 100,
      annual_cash_flows: Array.from({ length: 51 }, () => 10),
      discount_rate_pct: 5,
    }).success,
    false
  )
  assert.equal(
    simpleAnnualInputSchema.safeParse({
      currency: 'BTC',
      initial_outlay: 100,
      annual_cash_flows: [110],
      discount_rate_pct: 10,
    }).success,
    false
  )

  // Legacy schema rejects non-integer years, out-of-range probabilities, and negative capex/revenue
  for (const badLegacy of [
    { currency: 'USD', capex: 230, peak_revenue: 240, success_probability: 0.62, discount_rate_pct: 10, years: 7.5 },
    { currency: 'USD', capex: 230, peak_revenue: 240, success_probability: 0.62, discount_rate_pct: 10, years: 0 },
    { currency: 'USD', capex: 230, peak_revenue: 240, success_probability: 0.62, discount_rate_pct: 10, years: 51 },
    { currency: 'USD', capex: 230, peak_revenue: 240, success_probability: 1.2, discount_rate_pct: 10, years: 7 },
    { currency: 'USD', capex: 230, peak_revenue: 240, success_probability: -0.05, discount_rate_pct: 10, years: 7 },
    { currency: 'USD', capex: -10, peak_revenue: 240, success_probability: 0.5, discount_rate_pct: 10, years: 7 },
    { currency: 'USD', capex: 230, peak_revenue: -1, success_probability: 0.5, discount_rate_pct: 10, years: 7 },
  ]) {
    assert.equal(legacyRampInputSchema.safeParse(badLegacy).success, false)
  }

  // String parser rejects NaN, Infinity, blank, malformed signs, and text
  for (const raw of ['', '   ', 'NaN', 'Infinity', '-Infinity', '12abc', '1e309', '--5', '12.3.4']) {
    assert.equal(parseFiniteDecimalInput(raw, 'Amount').ok, false, `Should reject "${raw}"`)
  }
  assert.deepEqual(parseFiniteDecimalInput('110.25', 'CF'), { ok: true, value: 110.25 })
  assert.deepEqual(parseFiniteDecimalInput('-20.5', 'CF'), { ok: true, value: -20.5 })
  assert.deepEqual(parseFiniteDecimalInput('-0', 'CF'), { ok: true, value: -0 })

  // Adapter enforces Zod validation BEFORE sending invalid payloads to Supabase RPC
  let rpcCalls = 0
  const adapter = createFinancialPlanningAdapter({
    auth: {
      getUser: async () => ({
        data: { user: { id: '11111111-1111-4111-8111-111111111111' } },
        error: null,
      }),
    },
    rpc: async () => {
      rpcCalls += 1
      return { data: [], error: null }
    },
  })
  await assert.rejects(() =>
    adapter.saveFinancialRevision({
      projectId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      scenarioId: null,
      name: 'Invalid NaN save',
      description: '',
      method: 'simple_annual_npv',
      inputs: {
        currency: 'USD',
        initial_outlay: 100,
        annual_cash_flows: [Number.NaN],
        discount_rate_pct: 10,
      },
      changeSummary: '',
      expectedRevisionNum: null,
      idempotencyKey: 'invalid-nan-1',
    })
  )
  assert.equal(rpcCalls, 0)
})

// =============================================================================
// 2. Decimal Precision, Currency Formatting & Rounding Contract
// =============================================================================
test('decimal precision and currency formatting normalize -0, respect 0-decimal vs 2-decimal currencies, and match SQL rounding contract', async () => {
  const {
    CURRENCY_DECIMALS,
    SUPPORTED_CURRENCIES,
    formatCurrencyAmount,
    npvOutputSchema,
  } = await bundleTsModule('frontend/src/adapters/financialPlanning.ts')
  const migrationSql = read('supabase/migrations/20261223000005_financial_npv_rpc.sql')

  // Currency decimal precision table matches ISO 4217 subset in SQL migration
  assert.equal(SUPPORTED_CURRENCIES.length, 10)
  for (const twoDec of ['USD', 'EUR', 'GBP', 'CHF', 'CAD', 'AUD', 'SGD', 'INR']) {
    assert.equal(CURRENCY_DECIMALS[twoDec], 2)
  }
  for (const zeroDec of ['JPY', 'KRW']) {
    assert.equal(CURRENCY_DECIMALS[zeroDec], 0)
  }

  // Negative zero normalizes to positive zero without minus sign
  const zeroUsd = formatCurrencyAmount(-0, 'USD')
  assert.doesNotMatch(zeroUsd, /-/)
  assert.match(zeroUsd, /0\.00/)

  // 2-decimal formatting preserves exact cents for Case 1..4 outputs
  assert.match(formatCurrencyAmount(0, 'USD'), /0\.00/)
  assert.match(formatCurrencyAmount(10, 'USD'), /10\.00/)
  assert.match(formatCurrencyAmount(4.13, 'USD'), /4\.13/)
  assert.match(formatCurrencyAmount(-20, 'USD'), /-.*20\.00|20\.00/)
  assert.match(formatCurrencyAmount(-20, 'USD'), /-/)

  // 0-decimal currencies omit fractional digits
  assert.doesNotMatch(formatCurrencyAmount(1234.5, 'JPY'), /\./)
  assert.doesNotMatch(formatCurrencyAmount(9876.4, 'KRW'), /\./)

  // Output schema preserves exact string representation alongside rounded numeric value
  const parsed = npvOutputSchema.parse(
    makeMockRevision({
      npv: 4.13,
      outputs: {
        ...makeMockRevision().outputs,
        horizon_years: 2,
        npv: 4.13,
        npv_exact: '4.13223140495867768595',
        pv_inflows_total: 104.13,
        total_undiscounted_cash_flows: 120,
        net_undiscounted_total: 20,
        profitability_index: 1.0413,
      },
    }).outputs
  )
  assert.equal(parsed.npv, 4.13)
  assert.equal(parsed.npv_exact, '4.13223140495867768595')

  // SQL contract: exact NUMERIC, half-away-from-zero round(v_npv_exact, v_decimals), and -0 normalization
  assert.match(migrationSql, /v_npv_rounded := round\(v_npv_exact, v_decimals\);/)
  assert.match(migrationSql, /IF v_npv_rounded = 0 THEN\s+v_npv_rounded := 0;/)
  assert.match(migrationSql, /round half away from zero/i)
})

// =============================================================================
// 3. Four Independent NPV Reference Cases (Application Schema, Adapter, Report & Contract)
//    NOTE: Production NPV arithmetic runs inside Supabase PostgreSQL RPC
//    public.calculate_npv_simple_annual. Local Node tests verify the real
//    frontend schemas, adapter RPC payload/response parsing, formatting, and
//    CSV/JSON report serialization against the 4 independent reference cases;
//    executing the PostgreSQL RPC itself requires a live database instance.
// =============================================================================
test('four NPV reference cases validate, pass through adapter save contract, format, and serialize accurately to CSV and JSON', async () => {
  const {
    simpleAnnualInputSchema,
    createFinancialPlanningAdapter,
    formatCurrencyAmount,
    buildFinancialReportDocument,
    serializeFinancialReportCsv,
    serializeFinancialReportJson,
    validateFinancialReportContent,
  } = await bundleTsModule('frontend/src/adapters/index.ts')

  const referenceCases = [
    {
      label: 'Case 1: 100 / [110] / 10% -> 0.00',
      idempotencyKey: 'npv-case-1',
      revisionId: '10000000-0000-4000-8000-000000000001',
      input: {
        currency: 'USD',
        initial_outlay: 100,
        annual_cash_flows: [110],
        discount_rate_pct: 10,
      },
      expectedNpv: 0,
      expectedNpvExact: '0.00000000000000000000',
      expectedFormattedPattern: /0\.00/,
      expectedPvInflows: 100,
      expectedUndiscounted: 110,
      expectedNetUndiscounted: 10,
      expectedPi: 1,
      schedule: [
        { year: 0, cash_flow: -100, cash_flow_exact: '-100', discount_factor: 1, present_value: -100, present_value_exact: '-100', cumulative_pv: -100 },
        { year: 1, cash_flow: 110, cash_flow_exact: '110', discount_factor: 1.1, present_value: 100, present_value_exact: '100', cumulative_pv: 0 },
      ],
    },
    {
      label: 'Case 2: 100 / [121] / 10% -> 10.00',
      idempotencyKey: 'npv-case-2',
      revisionId: '10000000-0000-4000-8000-000000000002',
      input: {
        currency: 'USD',
        initial_outlay: 100,
        annual_cash_flows: [121],
        discount_rate_pct: 10,
      },
      expectedNpv: 10,
      expectedNpvExact: '10.00000000000000000000',
      expectedFormattedPattern: /10\.00/,
      expectedPvInflows: 110,
      expectedUndiscounted: 121,
      expectedNetUndiscounted: 21,
      expectedPi: 1.1,
      schedule: [
        { year: 0, cash_flow: -100, cash_flow_exact: '-100', discount_factor: 1, present_value: -100, present_value_exact: '-100', cumulative_pv: -100 },
        { year: 1, cash_flow: 121, cash_flow_exact: '121', discount_factor: 1.1, present_value: 110, present_value_exact: '110', cumulative_pv: 10 },
      ],
    },
    {
      label: 'Case 3: 100 / [60, 60] / 10% -> 4.13',
      idempotencyKey: 'npv-case-3',
      revisionId: '10000000-0000-4000-8000-000000000003',
      input: {
        currency: 'USD',
        initial_outlay: 100,
        annual_cash_flows: [60, 60],
        discount_rate_pct: 10,
      },
      expectedNpv: 4.13,
      expectedNpvExact: '4.13223140495867768595',
      expectedFormattedPattern: /4\.13/,
      expectedPvInflows: 104.13,
      expectedUndiscounted: 120,
      expectedNetUndiscounted: 20,
      expectedPi: 1.0413,
      schedule: [
        { year: 0, cash_flow: -100, cash_flow_exact: '-100', discount_factor: 1, present_value: -100, present_value_exact: '-100', cumulative_pv: -100 },
        { year: 1, cash_flow: 60, cash_flow_exact: '60', discount_factor: 1.1, present_value: 54.55, present_value_exact: '54.54545454545454545455', cumulative_pv: -45.45 },
        { year: 2, cash_flow: 60, cash_flow_exact: '60', discount_factor: 1.21, present_value: 49.59, present_value_exact: '49.58677685950413223140', cumulative_pv: 4.13 },
      ],
    },
    {
      label: 'Case 4: 100 / [80] / 0% -> -20.00',
      idempotencyKey: 'npv-case-4',
      revisionId: '10000000-0000-4000-8000-000000000004',
      input: {
        currency: 'USD',
        initial_outlay: 100,
        annual_cash_flows: [80],
        discount_rate_pct: 0,
      },
      expectedNpv: -20,
      expectedNpvExact: '-20.00000000000000000000',
      expectedFormattedPattern: /-.*20\.00/,
      expectedPvInflows: 80,
      expectedUndiscounted: 80,
      expectedNetUndiscounted: -20,
      expectedPi: 0.8,
      schedule: [
        { year: 0, cash_flow: -100, cash_flow_exact: '-100', discount_factor: 1, present_value: -100, present_value_exact: '-100', cumulative_pv: -100 },
        { year: 1, cash_flow: 80, cash_flow_exact: '80', discount_factor: 1, present_value: 80, present_value_exact: '80', cumulative_pv: -20 },
      ],
    },
  ]

  const fixtureByKey = new Map(referenceCases.map((c) => [c.idempotencyKey, c]))
  const capturedRpcArgs = []

  const mockClient = {
    auth: {
      getUser: async () => ({
        data: { user: { id: '11111111-1111-4111-8111-111111111111' } },
        error: null,
      }),
    },
    rpc: async (fnName, args) => {
      assert.equal(fnName, 'save_financial_scenario_revision')
      capturedRpcArgs.push(args)
      const c = fixtureByKey.get(args.p_idempotency_key)
      assert.ok(c, `Unexpected idempotency key ${args.p_idempotency_key}`)
      const rev = makeMockRevision({
        revision_id: c.revisionId,
        scenario_name: c.label,
        idempotency_key: c.idempotencyKey,
        npv: c.expectedNpv,
        inputs: {
          domain: 'financial_planning',
          method: 'simple_annual_npv',
          method_version: '1.0.0',
          ...c.input,
        },
        outputs: {
          ...makeMockRevision().outputs,
          horizon_years: c.input.annual_cash_flows.length,
          npv: c.expectedNpv,
          npv_exact: c.expectedNpvExact,
          pv_inflows_total: c.expectedPvInflows,
          total_undiscounted_cash_flows: c.expectedUndiscounted,
          net_undiscounted_total: c.expectedNetUndiscounted,
          profitability_index: c.expectedPi,
          schedule: c.schedule,
        },
      })
      return {
        data: [
          {
            scenario_id: rev.scenario_id,
            revision_id: rev.revision_id,
            revision_number: 1,
            owner_id: rev.owner_id,
            created_at: rev.created_at,
            inputs: rev.inputs,
            outputs: rev.outputs,
            replayed: false,
          },
        ],
        error: null,
      }
    },
  }

  const adapter = createFinancialPlanningAdapter(mockClient)

  for (const c of referenceCases) {
    // 1) Schema validates exact reference inputs without mutating them
    const parsedInput = simpleAnnualInputSchema.parse(c.input)
    assert.deepEqual(parsedInput, c.input, `${c.label}: input altered by schema`)

    // 2) Adapter transmits exact validated inputs and parses authoritative output schema
    const saved = await adapter.saveFinancialRevision({
      projectId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      scenarioId: null,
      name: c.label,
      description: c.label,
      method: 'simple_annual_npv',
      inputs: parsedInput,
      changeSummary: c.label,
      expectedRevisionNum: null,
      idempotencyKey: c.idempotencyKey,
    })

    assert.equal(saved.outputs.npv, c.expectedNpv, `${c.label}: NPV mismatch`)
    assert.equal(saved.outputs.npv_exact, c.expectedNpvExact, `${c.label}: exact NPV mismatch`)
    assert.equal(saved.outputs.horizon_years, c.input.annual_cash_flows.length)
    assert.equal(saved.outputs.schedule.length, c.input.annual_cash_flows.length + 1)

    // 3) Currency display formatting matches expected 2-decimal output
    const formatted = formatCurrencyAmount(saved.outputs.npv, saved.outputs.currency)
    assert.match(formatted, c.expectedFormattedPattern, `${c.label}: formatted "${formatted}"`)

    // 4) CSV and JSON reports preserve exact expected values and pass integrity validation
    const revRecord = makeMockRevision({
      revision_id: saved.revision_id,
      scenario_name: c.label,
      idempotency_key: c.idempotencyKey,
      created_at: saved.created_at,
      npv: saved.outputs.npv,
      inputs: saved.inputs,
      outputs: saved.outputs,
    })
    const doc = buildFinancialReportDocument(revRecord, [], [])
    const jsonText = serializeFinancialReportJson(doc)
    const csvText = serializeFinancialReportCsv(doc)
    const expectedMeta = {
      revisionId: revRecord.revision_id,
      currency: revRecord.currency,
      savedAtUtc: revRecord.created_at,
    }

    assert.deepEqual(validateFinancialReportContent('json', jsonText, expectedMeta), { ok: true })
    assert.deepEqual(validateFinancialReportContent('csv', csvText, expectedMeta), { ok: true })

    const parsedJson = JSON.parse(jsonText)
    assert.equal(parsedJson.results.npv, c.expectedNpv)
    assert.equal(parsedJson.results.npv_exact, c.expectedNpvExact)
    assert.equal(parsedJson.results.schedule.length, c.schedule.length)
    assert.deepEqual(parsedJson.inputs.annual_cash_flows, c.input.annual_cash_flows)
  }

  // Confirm all 4 exact RPC payloads were sent without altering input cash flows or discount rates
  assert.equal(capturedRpcArgs.length, 4)
  assert.deepEqual(capturedRpcArgs[0].p_inputs.annual_cash_flows, [110])
  assert.deepEqual(capturedRpcArgs[1].p_inputs.annual_cash_flows, [121])
  assert.deepEqual(capturedRpcArgs[2].p_inputs.annual_cash_flows, [60, 60])
  assert.deepEqual(capturedRpcArgs[3].p_inputs.annual_cash_flows, [80])
  assert.equal(capturedRpcArgs[3].p_inputs.discount_rate_pct, 0)
})

// =============================================================================
// 4. Negative and Zero Cash Flows & Zero Outlay (Null Profitability Index)
// =============================================================================
test('negative and zero cash flows validate cleanly and serialize null profitability index safely', async () => {
  const {
    simpleAnnualInputSchema,
    npvOutputSchema,
    buildFinancialReportDocument,
    serializeFinancialReportCsv,
    serializeFinancialReportJson,
    validateFinancialReportContent,
  } = await bundleTsModule('frontend/src/adapters/index.ts')

  const zeroOutlayInput = simpleAnnualInputSchema.parse({
    currency: 'USD',
    initial_outlay: 0,
    annual_cash_flows: [0],
    discount_rate_pct: 0,
  })
  assert.equal(zeroOutlayInput.initial_outlay, 0)

  const mixedNegativeInput = simpleAnnualInputSchema.parse({
    currency: 'EUR',
    initial_outlay: 100,
    annual_cash_flows: [-25, 0, 150],
    discount_rate_pct: 10,
  })
  assert.deepEqual(mixedNegativeInput.annual_cash_flows, [-25, 0, 150])

  const zeroRev = makeMockRevision({
    revision_id: '10000000-0000-4000-8000-000000000010',
    scenario_name: 'Zero outlay and zero cash flow',
    npv: 0,
    inputs: {
      domain: 'financial_planning',
      method: 'simple_annual_npv',
      method_version: '1.0.0',
      ...zeroOutlayInput,
    },
    outputs: npvOutputSchema.parse({
      ...makeMockRevision().outputs,
      npv: 0,
      npv_exact: '0',
      pv_inflows_total: 0,
      total_undiscounted_cash_flows: 0,
      net_undiscounted_total: 0,
      profitability_index: null,
      schedule: [
        { year: 0, cash_flow: 0, cash_flow_exact: '0', discount_factor: 1, present_value: 0, present_value_exact: '0', cumulative_pv: 0 },
        { year: 1, cash_flow: 0, cash_flow_exact: '0', discount_factor: 1, present_value: 0, present_value_exact: '0', cumulative_pv: 0 },
      ],
    }),
  })

  const doc = buildFinancialReportDocument(zeroRev, [], [])
  const csv = serializeFinancialReportCsv(doc)
  const json = serializeFinancialReportJson(doc)
  assert.match(csv, /Result,Profitability Index,N\/A,ratio/)
  assert.equal(JSON.parse(json).results.profitability_index, null)
  assert.deepEqual(
    validateFinancialReportContent('csv', csv, {
      revisionId: zeroRev.revision_id,
      currency: zeroRev.currency,
      savedAtUtc: zeroRev.created_at,
    }),
    { ok: true }
  )
})

// =============================================================================
// 5. SQL Migration Exact NUMERIC Arithmetic, Security & Legacy Formula Parity
// =============================================================================
test('exact simple annual arithmetic matches SQL NUMERIC contract, preserves RPC security, and matches legacy node-backend formula', () => {
  const migrationSql = read('supabase/migrations/20261223000005_financial_npv_rpc.sql')
  const nodeBackendApp = read('node-backend/src/app.js')
  const docs = read('docs/financial-methods.md')

  // Verify SQL uses exact PostgreSQL NUMERIC and never float/double precision
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION public\.calculate_npv_simple_annual/)
  assert.match(migrationSql, /v_discount_factor := v_discount_factor \* v_one_plus_r;/)
  assert.match(migrationSql, /IF v_npv_rounded = 0 THEN\s+v_npv_rounded := 0;/)
  assert.doesNotMatch(migrationSql, /\b(double precision|float4|float8|real)\b/i)

  // Security, immutability & concurrency guarantees
  assert.match(migrationSql, /REVOKE ALL ON FUNCTION public\.calculate_npv_simple_annual[\s\S]*FROM PUBLIC, anon;/)
  assert.match(migrationSql, /REVOKE ALL ON FUNCTION public\.calculate_npv_legacy_ramp[\s\S]*FROM PUBLIC, anon;/)
  assert.match(migrationSql, /REVOKE ALL ON FUNCTION public\.save_financial_scenario_revision[\s\S]*FROM PUBLIC, anon;/)
  assert.match(migrationSql, /REVOKE ALL ON FUNCTION public\.duplicate_financial_scenario[\s\S]*FROM PUBLIC, anon;/)
  assert.match(migrationSql, /REVOKE ALL ON FUNCTION public\.archive_financial_scenario[\s\S]*FROM PUBLIC, anon;/)
  assert.match(migrationSql, /REVOKE ALL ON TABLE public\.financial_revision_history_v FROM PUBLIC, anon;/)
  assert.match(migrationSql, /CREATE OR REPLACE VIEW public\.financial_revision_history_v[\s\S]*security_invoker = true/)
  assert.match(migrationSql, /AND s\.status = 'active'\s+FOR UPDATE;/)
  assert.match(migrationSql, /CONCURRENT_EDIT:/)
  assert.match(migrationSql, /ERRCODE = '40001'/)

  // Legacy formula parity check against node-backend/src/app.js
  assert.match(nodeBackendApp, /Math\.min\(1,\s*y\s*\/\s*4\)/)
  assert.match(nodeBackendApp, /\*\s*0\.45/)
  assert.match(migrationSql, /LEAST\(1\.0,\s*v_year::numeric\s*\/\s*4\.0\)/)
  assert.match(migrationSql, /\*\s*0\.45/)
  assert.match(migrationSql, /v_npv_exact\s*\*\s*0\.92/)

  // Reference exactness documented
  assert.match(docs, /simple_annual_npv/)
  assert.match(docs, /legacy_ramp_npv/)
  assert.match(docs, /100/)
  assert.match(docs, /110/)
})

// =============================================================================
// 6. Immutable Revision History, Duplication Lineage & Archive Write Rejection
// =============================================================================
test('immutable revision history preserves prior revisions, tracks duplicate lineage, and blocks edits after archive', async () => {
  const {
    createFinancialPlanningAdapter,
    buildFinancialReportDocument,
    AdapterError,
  } = await bundleTsModule('frontend/src/adapters/index.ts')

  const ownerId = '11111111-1111-4111-8111-111111111111'
  const projectId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  const scenarios = new Map()
  const revisions = []
  let seq = 0

  const mockClient = {
    auth: {
      getUser: async () => ({ data: { user: { id: ownerId } }, error: null }),
    },
    from: (table) => {
      assert.equal(table, 'financial_revision_history_v')
      let filterScenarioId = null
      const builder = {
        select: () => builder,
        eq: (col, val) => {
          if (col === 'scenario_id') filterScenarioId = val
          return builder
        },
        order: () => builder,
        range: async () => {
          const rows = revisions
            .filter((r) => (!filterScenarioId ? true : r.scenario_id === filterScenarioId))
            .slice()
            .reverse()
          return { data: rows, error: null, count: rows.length }
        },
      }
      return builder
    },
    rpc: async (fnName, args) => {
      if (fnName === 'save_financial_scenario_revision') {
        let scenarioId = args.p_scenario_id
        let nextRevNum = 1
        if (scenarioId) {
          const sc = scenarios.get(scenarioId)
          if (!sc || sc.status !== 'active') {
            return {
              data: null,
              error: { code: '42501', message: 'Scenario not found, archived, or owned by another user' },
            }
          }
          if (args.p_expected_revision_num != null && sc.current_revision_num !== args.p_expected_revision_num) {
            return {
              data: null,
              error: { code: '40001', message: 'CONCURRENT_EDIT: stale revision' },
            }
          }
          sc.current_revision_num += 1
          nextRevNum = sc.current_revision_num
        } else {
          seq += 1
          scenarioId = `20000000-0000-4000-8000-00000000000${seq}`
          scenarios.set(scenarioId, {
            id: scenarioId,
            name: args.p_name,
            status: 'active',
            current_revision_num: 1,
          })
        }

        const revId = `30000000-0000-4000-8000-00000000000${revisions.length + 1}`
        const isRev2 = nextRevNum === 2
        const revRecord = makeMockRevision({
          revision_id: revId,
          scenario_id: scenarioId,
          project_id: projectId,
          owner_id: ownerId,
          scenario_name: args.p_name,
          scenario_status: 'active',
          current_revision_num: nextRevNum,
          revision_number: nextRevNum,
          change_summary: args.p_change_summary,
          idempotency_key: args.p_idempotency_key,
          created_at: `2026-12-23T10:0${revisions.length}:00.000Z`,
          npv: isRev2 ? 10 : 0,
          inputs: {
            domain: 'financial_planning',
            method: 'simple_annual_npv',
            method_version: '1.0.0',
            ...args.p_inputs,
          },
          outputs: {
            ...makeMockRevision().outputs,
            npv: isRev2 ? 10 : 0,
            npv_exact: isRev2 ? '10' : '0',
          },
        })
        // Freeze revision snapshot to assert immutability
        revisions.push(Object.freeze(revRecord))
        return {
          data: [
            {
              scenario_id: revRecord.scenario_id,
              revision_id: revRecord.revision_id,
              revision_number: revRecord.revision_number,
              owner_id: revRecord.owner_id,
              created_at: revRecord.created_at,
              inputs: revRecord.inputs,
              outputs: revRecord.outputs,
              replayed: false,
            },
          ],
          error: null,
        }
      }

      if (fnName === 'duplicate_financial_scenario') {
        const src = revisions.find((r) => r.revision_id === args.p_source_revision_id)
        assert.ok(src, 'Source revision must exist')
        seq += 1
        const newScenarioId = `20000000-0000-4000-8000-00000000000${seq}`
        scenarios.set(newScenarioId, {
          id: newScenarioId,
          name: args.p_new_name,
          status: 'active',
          current_revision_num: 1,
        })
        const dupRev = makeMockRevision({
          revision_id: `30000000-0000-4000-8000-00000000000${revisions.length + 1}`,
          scenario_id: newScenarioId,
          project_id: projectId,
          owner_id: ownerId,
          scenario_name: args.p_new_name,
          revision_number: 1,
          current_revision_num: 1,
          npv: src.npv,
          inputs: {
            ...src.inputs,
            duplicated_from_scenario_id: src.scenario_id,
            duplicated_from_revision_num: src.revision_number,
          },
          outputs: src.outputs,
        })
        revisions.push(Object.freeze(dupRev))
        return {
          data: [
            {
              scenario_id: dupRev.scenario_id,
              revision_id: dupRev.revision_id,
              revision_number: 1,
              owner_id: dupRev.owner_id,
              created_at: dupRev.created_at,
              inputs: dupRev.inputs,
              outputs: dupRev.outputs,
              replayed: false,
            },
          ],
          error: null,
        }
      }

      if (fnName === 'archive_financial_scenario') {
        const sc = scenarios.get(args.p_scenario_id)
        if (!sc || sc.status !== 'active') return { data: false, error: null }
        sc.status = 'archived'
        return { data: true, error: null }
      }

      throw new Error(`Unexpected RPC ${fnName}`)
    },
  }

  const adapter = createFinancialPlanningAdapter(mockClient)

  // Commit Rev 1 (Case 1: 100 / [110] / 10% -> 0)
  const rev1 = await adapter.saveFinancialRevision({
    projectId,
    scenarioId: null,
    name: 'Phase II Valuation',
    description: 'Base case',
    method: 'simple_annual_npv',
    inputs: { currency: 'USD', initial_outlay: 100, annual_cash_flows: [110], discount_rate_pct: 10 },
    changeSummary: 'Initial base case',
    expectedRevisionNum: null,
    idempotencyKey: 'hist-rev-1',
  })
  assert.equal(rev1.revision_number, 1)
  assert.equal(rev1.outputs.npv, 0)

  // Commit Rev 2 (Case 2: 100 / [121] / 10% -> 10)
  const rev2 = await adapter.saveFinancialRevision({
    projectId,
    scenarioId: rev1.scenario_id,
    name: 'Phase II Valuation',
    description: 'Upside case',
    method: 'simple_annual_npv',
    inputs: { currency: 'USD', initial_outlay: 100, annual_cash_flows: [121], discount_rate_pct: 10 },
    changeSummary: 'Updated Year 1 inflow to 121',
    expectedRevisionNum: 1,
    idempotencyKey: 'hist-rev-2',
  })
  assert.equal(rev2.revision_number, 2)
  assert.equal(rev2.outputs.npv, 10)

  // List history: Rev 1 remains immutable alongside Rev 2
  const history = await adapter.listRevisions({ scenarioId: rev1.scenario_id, page: 1, pageSize: 10 })
  assert.equal(history.total, 2)
  const storedRev1 = history.items.find((item) => item.revision_number === 1)
  const storedRev2 = history.items.find((item) => item.revision_number === 2)
  assert.ok(storedRev1 && storedRev2)
  assert.equal(storedRev1.npv, 0)
  assert.deepEqual(storedRev1.inputs.annual_cash_flows, [110])
  assert.equal(storedRev2.npv, 10)
  assert.deepEqual(storedRev2.inputs.annual_cash_flows, [121])

  // Duplicate from Rev 1 carries explicit provenance lineage into report document
  const dup = await adapter.duplicateScenario({
    sourceScenarioId: rev1.scenario_id,
    newName: 'Phase II Valuation (Sensitivity Copy)',
    sourceRevisionId: rev1.revision_id,
    idempotencyKey: 'hist-dup-1',
  })
  assert.notEqual(dup.scenario_id, rev1.scenario_id)
  assert.equal(dup.revision_number, 1)
  assert.equal(dup.inputs.duplicated_from_scenario_id, rev1.scenario_id)
  assert.equal(dup.inputs.duplicated_from_revision_num, 1)

  const dupHistory = await adapter.listRevisions({ scenarioId: dup.scenario_id })
  const dupDoc = buildFinancialReportDocument(dupHistory.items[0], [], [])
  assert.equal(dupDoc.provenance.duplicated_from_scenario_id, rev1.scenario_id)
  assert.equal(dupDoc.provenance.duplicated_from_revision_num, 1)

  // Archive original scenario and confirm subsequent saves are rejected
  assert.equal(await adapter.archiveScenario(rev1.scenario_id), true)
  await assert.rejects(
    () =>
      adapter.saveFinancialRevision({
        projectId,
        scenarioId: rev1.scenario_id,
        name: 'Attempted edit after archive',
        description: '',
        method: 'simple_annual_npv',
        inputs: { currency: 'USD', initial_outlay: 100, annual_cash_flows: [130], discount_rate_pct: 10 },
        changeSummary: 'Should fail',
        expectedRevisionNum: 2,
        idempotencyKey: 'hist-rev-archived-fail',
      }),
    (err) => err instanceof AdapterError && err.kind === 'forbidden' && err.code === '42501'
  )
})

// =============================================================================
// 7. Empty Workspace, Offline Failure, Duplicate Submission / Idempotent Retry & 40001 Conflict
// =============================================================================
test('adapter handles empty accounts, offline save failure, idempotent retry without duplicates, and 40001 concurrent edit conflict', async () => {
  const { createFinancialPlanningAdapter, AdapterError } = await bundleTsModule('frontend/src/adapters/index.ts')

  const committedByKey = new Map()
  const projectsByKey = new Map()
  let insertCount = 0
  let projectInsertCount = 0
  let nextRpcError = null

  const mockClient = {
    auth: {
      getUser: async () => ({
        data: { user: { id: '11111111-1111-4111-8111-111111111111' } },
        error: null,
      }),
    },
    from: (table) => {
      let filterIdemKey = null
      const result =
        table === 'projects' || table === 'tags'
          ? { data: [], error: null }
          : { data: [], error: null, count: 0 }
      const builder = {
        select: () => builder,
        eq: (col, val) => {
          if (col === 'idempotency_key') filterIdemKey = val
          return builder
        },
        in: () => builder,
        or: () => builder,
        gte: () => builder,
        lte: () => builder,
        ilike: () => builder,
        order: () => builder,
        range: async () => result,
        maybeSingle: async () => {
          if (table === 'projects' && filterIdemKey && projectsByKey.has(filterIdemKey)) {
            return { data: projectsByKey.get(filterIdemKey), error: null }
          }
          return { data: null, error: null }
        },
        insert: (payload) => ({
          select: () => ({
            single: async () => {
              projectInsertCount += 1
              const row = {
                id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
                owner_id: payload.owner_id,
                name: payload.name,
                description: payload.description,
                status: 'active',
                created_at: '2026-12-23T10:00:00.000Z',
                updated_at: '2026-12-23T10:00:00.000Z',
              }
              projectsByKey.set(payload.idempotency_key, row)
              return { data: row, error: null }
            },
          }),
        }),
        then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
      }
      return builder
    },
    rpc: async (fnName, args) => {
      if (fnName !== 'save_financial_scenario_revision') {
        return { data: null, error: { message: `unexpected rpc ${fnName}` } }
      }
      if (nextRpcError) {
        const err = nextRpcError
        nextRpcError = null
        return { data: null, error: err }
      }
      const key = args.p_idempotency_key
      if (committedByKey.has(key)) {
        const existing = committedByKey.get(key)
        return { data: [{ ...existing, replayed: true }], error: null }
      }
      insertCount += 1
      const rev = makeMockRevision({ npv: 0, idempotency_key: key })
      const row = {
        scenario_id: rev.scenario_id,
        revision_id: rev.revision_id,
        revision_number: 1,
        owner_id: rev.owner_id,
        created_at: rev.created_at,
        inputs: rev.inputs,
        outputs: rev.outputs,
        replayed: false,
      }
      committedByKey.set(key, row)
      return { data: [row], error: null }
    },
  }

  const adapter = createFinancialPlanningAdapter(mockClient)

  // Empty account returns clean empty collections with total: 0
  const projects = await adapter.listProjects(false)
  const history = await adapter.listRevisions({ page: 1, pageSize: 10 })
  assert.deepEqual(projects, [])
  assert.equal(history.total, 0)
  assert.deepEqual(history.items, [])

  // Project creation idempotent retry prevents duplicate project rows
  const createdProj = await adapter.createProject({ name: 'Oncology Planning', idempotencyKey: 'prj-key-1' })
  const retriedProj = await adapter.createProject({ name: 'Oncology Planning', idempotencyKey: 'prj-key-1' })
  assert.equal(createdProj.id, retriedProj.id)
  assert.equal(projectInsertCount, 1)

  // Offline save fails with typed network error and commits nothing
  await withOfflineNavigator(async () => {
    await assert.rejects(
      () =>
        adapter.saveFinancialRevision({
          projectId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          scenarioId: null,
          name: 'Offline test',
          description: '',
          method: 'simple_annual_npv',
          inputs: { currency: 'USD', initial_outlay: 100, annual_cash_flows: [110], discount_rate_pct: 10 },
          changeSummary: '',
          expectedRevisionNum: null,
          idempotencyKey: 'npv-offline-retry-1',
        }),
      (err) => err instanceof AdapterError && err.kind === 'network' && err.code === 'OFFLINE'
    )
    assert.equal(insertCount, 0)
  })

  // Reconnect and save with the exact same idempotency key — commits once
  const first = await adapter.saveFinancialRevision({
    projectId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    scenarioId: null,
    name: 'Reference zero check',
    description: '',
    method: 'simple_annual_npv',
    inputs: { currency: 'USD', initial_outlay: 100, annual_cash_flows: [110], discount_rate_pct: 10 },
    changeSummary: 'Zero NPV test',
    expectedRevisionNum: null,
    idempotencyKey: 'npv-offline-retry-1',
  })
  assert.equal(first.outputs.npv, 0)
  assert.equal(first.replayed, false)
  assert.equal(insertCount, 1)

  // Duplicate submission / retry with the same key replays without creating a duplicate row
  const retry = await adapter.saveFinancialRevision({
    projectId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    scenarioId: null,
    name: 'Reference zero check',
    description: '',
    method: 'simple_annual_npv',
    inputs: { currency: 'USD', initial_outlay: 100, annual_cash_flows: [110], discount_rate_pct: 10 },
    changeSummary: 'Zero NPV test',
    expectedRevisionNum: null,
    idempotencyKey: 'npv-offline-retry-1',
  })
  assert.equal(retry.replayed, true)
  assert.equal(retry.revision_id, first.revision_id)
  assert.equal(insertCount, 1)

  // Concurrent edit (40001) maps to typed 409 CONCURRENT_EDIT
  nextRpcError = {
    code: '40001',
    message: 'CONCURRENT_EDIT: Scenario was modified in another session.',
  }
  await assert.rejects(
    () =>
      adapter.saveFinancialRevision({
        projectId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        scenarioId: first.scenario_id,
        name: 'Stale edit',
        description: '',
        method: 'simple_annual_npv',
        inputs: { currency: 'USD', initial_outlay: 100, annual_cash_flows: [115], discount_rate_pct: 10 },
        changeSummary: '',
        expectedRevisionNum: 1,
        idempotencyKey: 'npv-stale-edit-2',
      }),
    (err) => err instanceof AdapterError && err.code === 'CONCURRENT_EDIT' && err.status === 409
  )
})

// =============================================================================
// 8. Scenario Comparison Contract (4-Revision Cap, Mixed Currency & Method Warnings)
// =============================================================================
test('scenario comparison enforces 4-revision cap and warns on mixed currencies (no FX) and mixed methods', async () => {
  const { financialRevisionRowSchema, formatCurrencyAmount } = await bundleTsModule(
    'frontend/src/adapters/financialPlanning.ts'
  )
  const comparePanelSrc = read('frontend/src/components/financial/FinancialComparePanel.tsx')
  const financialTabSrc = read('frontend/src/pages/FinancialPlanningTab.tsx')

  const revs = [
    financialRevisionRowSchema.parse(
      makeMockRevision({
        revision_id: '40000000-0000-4000-8000-000000000001',
        scenario_name: 'USD Simple Base',
        currency: 'USD',
        method: 'simple_annual_npv',
        npv: 0,
      })
    ),
    financialRevisionRowSchema.parse(
      makeMockRevision({
        revision_id: '40000000-0000-4000-8000-000000000002',
        scenario_name: 'EUR Simple Upside',
        currency: 'EUR',
        method: 'simple_annual_npv',
        npv: 4.13,
        outputs: { ...makeMockRevision({ currency: 'EUR' }).outputs, currency: 'EUR', npv: 4.13, npv_exact: '4.132231' },
      })
    ),
    financialRevisionRowSchema.parse(
      makeMockRevision({
        revision_id: '40000000-0000-4000-8000-000000000003',
        scenario_name: 'USD Legacy Heuristic',
        currency: 'USD',
        method: 'legacy_ramp_npv',
        method_version: 'legacy-1.0.0',
        npv: 10,
        rnpv: 9.2,
        outputs: {
          ...makeMockRevision().outputs,
          method: 'legacy_ramp_npv',
          method_version: 'legacy-1.0.0',
          npv: 10,
          npv_exact: '10',
          rnpv: 9.2,
        },
      })
    ),
  ]

  // Distinct currencies and methods are preserved verbatim without silent FX conversion
  const currencies = new Set(revs.map((r) => r.currency))
  const methods = new Set(revs.map((r) => r.method))
  assert.equal(currencies.size, 2)
  assert.equal(methods.size, 2)
  assert.notEqual(
    formatCurrencyAmount(revs[0].outputs.npv, revs[0].outputs.currency),
    formatCurrencyAmount(revs[1].outputs.npv, revs[1].outputs.currency)
  )

  // Verify real UI comparison wiring enforces the 4-item limit and explicit warning banners
  assert.match(financialTabSrc, /if \(prev\.length >= 4\) return prev/)
  assert.match(comparePanelSrc, /selected revisions use different currencies — no FX conversion is applied/)
  assert.match(comparePanelSrc, /selected revisions use different calculation methods/)
  assert.match(comparePanelSrc, /\(\{revisions\.length\}\/4\)/)
})

// =============================================================================
// 9. Report Serialization Accuracy & CSV Formula Injection Protection
// =============================================================================
test('report serialization escapes all CSV formula injection prefixes (=, +, -, @, tab, CR) and validates JSON/CSV integrity', async () => {
  const {
    buildFinancialReportDocument,
    serializeFinancialReportCsv,
    serializeFinancialReportJson,
    validateFinancialReportContent,
  } = await bundleTsModule('frontend/src/adapters/index.ts')

  const rev = makeMockRevision({
    scenario_name: '=HYPERLINK("https://evil.example","Click")',
  })
  const notes = [
    {
      id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
      scenario_id: rev.scenario_id,
      body: '=SUM(A1:A10) potential formula injection',
      created_at: '2026-12-23T10:05:00.000Z',
      updated_at: '2026-12-23T10:05:00.000Z',
    },
    {
      id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',
      scenario_id: rev.scenario_id,
      body: '+1+1 leading plus payload',
      created_at: '2026-12-23T10:06:00.000Z',
      updated_at: '2026-12-23T10:06:00.000Z',
    },
    {
      id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd3',
      scenario_id: rev.scenario_id,
      body: '-2+3 leading minus payload',
      created_at: '2026-12-23T10:07:00.000Z',
      updated_at: '2026-12-23T10:07:00.000Z',
    },
    {
      id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
      scenario_id: rev.scenario_id,
      body: '@SUM(1+1) leading at payload',
      created_at: '2026-12-23T10:08:00.000Z',
      updated_at: '2026-12-23T10:08:00.000Z',
    },
    {
      id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd5',
      scenario_id: rev.scenario_id,
      body: '\t=1+1 leading tab payload',
      created_at: '2026-12-23T10:09:00.000Z',
      updated_at: '2026-12-23T10:09:00.000Z',
    },
    {
      id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd6',
      scenario_id: rev.scenario_id,
      body: '\r=1+1 leading CR payload',
      created_at: '2026-12-23T10:10:00.000Z',
      updated_at: '2026-12-23T10:10:00.000Z',
    },
  ]
  const tags = [{ id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', name: 'zero-check', color: null }]

  const doc = buildFinancialReportDocument(rev, notes, tags)
  const expected = { revisionId: rev.revision_id, currency: rev.currency, savedAtUtc: rev.created_at }

  // JSON report passes validation and round-trips exact structured fields
  const jsonContent = serializeFinancialReportJson(doc)
  assert.deepEqual(validateFinancialReportContent('json', jsonContent, expected), { ok: true })
  const parsed = JSON.parse(jsonContent)
  assert.equal(parsed.provenance.revision_id, rev.revision_id)
  assert.equal(parsed.provenance.currency, 'USD')
  assert.equal(parsed.notes.length, 6)
  assert.deepEqual(parsed.tags, ['zero-check'])
  assert.ok(parsed.limitations.length >= 4)

  // Tampered metadata, wrong currency, invalid JSON, or empty JSON are rejected
  assert.equal(
    validateFinancialReportContent('json', jsonContent.replace(rev.revision_id, '99999999-9999-4999-8999-999999999999'), expected).ok,
    false
  )
  assert.equal(validateFinancialReportContent('json', jsonContent, { ...expected, currency: 'EUR' }).ok, false)
  assert.equal(validateFinancialReportContent('json', '{}', expected).ok, false)
  assert.equal(validateFinancialReportContent('json', '{broken json', expected).ok, false)

  // CSV report passes validation and neutralizes all 6 formula prefixes
  const csvContent = serializeFinancialReportCsv(doc)
  assert.deepEqual(validateFinancialReportContent('csv', csvContent, expected), { ok: true })
  assert.match(csvContent, /'=HYPERLINK\(/)
  assert.match(csvContent, /'=SUM\(A1:A10\)/)
  assert.match(csvContent, /'\+1\+1 leading plus payload/)
  assert.match(csvContent, /'-2\+3 leading minus payload/)
  assert.match(csvContent, /'@SUM\(1\+1\) leading at payload/)
  assert.match(csvContent, /'\t=1\+1 leading tab payload/)
  assert.match(csvContent, /"'\r=1\+1 leading CR payload"/)
  assert.equal(validateFinancialReportContent('csv', 'corrupted,file,without,metadata', expected).ok, false)
})

// =============================================================================
// 10. Financial Planning storeAndDownloadReport: Verified Private Blob Download (CSV & JSON)
// =============================================================================
test('storeAndDownloadReport returns SHA-256 verified Blob for CSV and JSON without signed URL generation and rejects tampering, path traversal, and auth/storage errors', async () => {
  const {
    AdapterError,
    buildFinancialReportDocument,
    createFinancialPlanningAdapter,
    serializeFinancialReportCsv,
    serializeFinancialReportJson,
    sha256Hex,
  } = await bundleTsModule('frontend/src/adapters/index.ts')

  const rev = makeMockRevision()
  const doc = buildFinancialReportDocument(rev, [], [])
  const csvContent = serializeFinancialReportCsv(doc)
  const jsonContent = serializeFinancialReportJson(doc)
  const csvChecksum = await sha256Hex(csvContent)
  const jsonChecksum = await sha256Hex(jsonContent)

  let authMode = 'ok'
  let downloadMode = 'ok'
  let signedUrlCalls = 0
  const storedObjects = new Map()

  const storageClient = {
    auth: {
      getUser: async () => {
        if (authMode === 'unauthorized') {
          return { data: { user: null }, error: { message: 'JWT expired' } }
        }
        return { data: { user: { id: rev.owner_id } }, error: null }
      },
    },
    storage: {
      from: () => ({
        upload: async (objectPath, bytes) => {
          storedObjects.set(objectPath, bytes)
          return { data: { path: objectPath }, error: null }
        },
        download: async (objectPath) => {
          if (downloadMode === 'tampered') {
            return { data: new Blob([new TextEncoder().encode('tampered bytes')]), error: null }
          }
          if (downloadMode === 'empty') {
            return { data: new Blob([]), error: null }
          }
          if (downloadMode === 'not_found') {
            return { data: null, error: { statusCode: '404', message: 'Object not found' } }
          }
          if (downloadMode === 'forbidden') {
            return { data: null, error: { statusCode: '403', message: 'new row violates row-level security policy' } }
          }
          const raw = storedObjects.get(objectPath)
          return { data: new Blob([raw]), error: null }
        },
        createSignedUrl: async () => {
          signedUrlCalls += 1
          throw new Error('storeAndDownloadReport must not request unnecessary signed URLs')
        },
      }),
    },
    from: () => ({
      insert: () => ({
        select: () => ({
          single: async () => ({ data: { storage_path: 'ok' }, error: null }),
        }),
      }),
    }),
  }

  const adapter = createFinancialPlanningAdapter(storageClient)

  // Cross-owner path blocked before storage upload
  await assert.rejects(
    () =>
      adapter.storeAndDownloadReport({
        projectId: rev.project_id,
        scenarioId: rev.scenario_id,
        storagePath: `22222222-2222-4222-8222-222222222222/financial/rev-1.csv`,
        title: 'Cross owner attempt',
        reportType: 'financial_csv',
        mimeType: 'text/csv',
        content: csvContent,
        sha256Hex: csvChecksum,
        idempotencyKey: 'rpt-cross-owner',
      }),
    (err) => err instanceof AdapterError && err.code === 'INVALID_STORAGE_PATH'
  )

  // Path traversal blocked before storage upload
  await assert.rejects(
    () =>
      adapter.storeAndDownloadReport({
        projectId: rev.project_id,
        scenarioId: rev.scenario_id,
        storagePath: `${rev.owner_id}/../other/rev-1.csv`,
        title: 'Traversal attempt',
        reportType: 'financial_csv',
        mimeType: 'text/csv',
        content: csvContent,
        sha256Hex: csvChecksum,
        idempotencyKey: 'rpt-traversal',
      }),
    (err) => err instanceof AdapterError && err.code === 'INVALID_STORAGE_PATH'
  )

  // Valid CSV upload + verified authenticated download returns Blob directly (no signedUrl)
  const okCsv = await adapter.storeAndDownloadReport({
    projectId: rev.project_id,
    scenarioId: rev.scenario_id,
    storagePath: `${rev.owner_id}/financial/${rev.scenario_id}/rev-1.csv`,
    title: 'Reference CSV report',
    reportType: 'financial_csv',
    mimeType: 'text/csv',
    content: csvContent,
    sha256Hex: csvChecksum,
    idempotencyKey: 'rpt-valid-csv-1',
  })
  assert.equal(okCsv.blob instanceof Blob, true)
  assert.equal(okCsv.mimeType, 'text/csv')
  assert.equal(okCsv.sha256Hex, csvChecksum)
  assert.equal(okCsv.byteSize, Buffer.byteLength(csvContent, 'utf8'))
  assert.equal(await okCsv.blob.text(), csvContent)
  assert.equal('signedUrl' in okCsv, false)

  // Valid JSON upload + verified authenticated download returns JSON Blob directly (no signedUrl)
  const okJson = await adapter.storeAndDownloadReport({
    projectId: rev.project_id,
    scenarioId: rev.scenario_id,
    storagePath: `${rev.owner_id}/financial/${rev.scenario_id}/rev-1.json`,
    title: 'Reference JSON report',
    reportType: 'transparency_json',
    mimeType: 'application/json',
    content: jsonContent,
    sha256Hex: jsonChecksum,
    idempotencyKey: 'rpt-valid-json-1',
  })
  assert.equal(okJson.blob instanceof Blob, true)
  assert.equal(okJson.mimeType, 'application/json')
  assert.equal(okJson.sha256Hex, jsonChecksum)
  assert.deepEqual(JSON.parse(await okJson.blob.text()).provenance.revision_id, rev.revision_id)
  assert.equal('signedUrl' in okJson, false)
  assert.equal(signedUrlCalls, 0)

  // Tampered downloaded bytes trigger CHECKSUM_MISMATCH
  downloadMode = 'tampered'
  await assert.rejects(
    () =>
      adapter.storeAndDownloadReport({
        projectId: rev.project_id,
        scenarioId: rev.scenario_id,
        storagePath: `${rev.owner_id}/financial/${rev.scenario_id}/rev-2.csv`,
        title: 'Tampered report',
        reportType: 'financial_csv',
        mimeType: 'text/csv',
        content: csvContent,
        sha256Hex: csvChecksum,
        idempotencyKey: 'rpt-tampered-2',
      }),
    (err) => err instanceof AdapterError && err.code === 'CHECKSUM_MISMATCH'
  )

  // Empty downloaded blob triggers EMPTY_REPORT
  downloadMode = 'empty'
  await assert.rejects(
    () =>
      adapter.storeAndDownloadReport({
        projectId: rev.project_id,
        scenarioId: rev.scenario_id,
        storagePath: `${rev.owner_id}/financial/${rev.scenario_id}/rev-3.csv`,
        title: 'Empty download report',
        reportType: 'financial_csv',
        mimeType: 'text/csv',
        content: csvContent,
        sha256Hex: csvChecksum,
        idempotencyKey: 'rpt-empty-3',
      }),
    (err) => err instanceof AdapterError && err.code === 'EMPTY_REPORT'
  )

  // Missing object (404) triggers REPORT_NOT_FOUND
  downloadMode = 'not_found'
  await assert.rejects(
    () =>
      adapter.storeAndDownloadReport({
        projectId: rev.project_id,
        scenarioId: rev.scenario_id,
        storagePath: `${rev.owner_id}/financial/${rev.scenario_id}/rev-4.csv`,
        title: 'Missing download report',
        reportType: 'financial_csv',
        mimeType: 'text/csv',
        content: csvContent,
        sha256Hex: csvChecksum,
        idempotencyKey: 'rpt-missing-4',
      }),
    (err) => err instanceof AdapterError && err.code === 'REPORT_NOT_FOUND' && err.status === 404
  )

  // RLS forbidden (403) triggers FORBIDDEN
  downloadMode = 'forbidden'
  await assert.rejects(
    () =>
      adapter.storeAndDownloadReport({
        projectId: rev.project_id,
        scenarioId: rev.scenario_id,
        storagePath: `${rev.owner_id}/financial/${rev.scenario_id}/rev-5.csv`,
        title: 'Forbidden download report',
        reportType: 'financial_csv',
        mimeType: 'text/csv',
        content: csvContent,
        sha256Hex: csvChecksum,
        idempotencyKey: 'rpt-forbidden-5',
      }),
    (err) => err instanceof AdapterError && err.code === 'FORBIDDEN' && err.status === 403
  )

  // Unauthorized session rejected with UNAUTHORIZED (401)
  downloadMode = 'ok'
  authMode = 'unauthorized'
  await assert.rejects(
    () =>
      adapter.storeAndDownloadReport({
        projectId: rev.project_id,
        scenarioId: rev.scenario_id,
        storagePath: `${rev.owner_id}/financial/${rev.scenario_id}/rev-6.csv`,
        title: 'Unauthorized report',
        reportType: 'financial_csv',
        mimeType: 'text/csv',
        content: csvContent,
        sha256Hex: csvChecksum,
        idempotencyKey: 'rpt-unauth-6',
      }),
    (err) => err instanceof AdapterError && err.code === 'UNAUTHORIZED' && err.status === 401
  )

  assert.equal(signedUrlCalls, 0)
})

// =============================================================================
// 11. History & Reports planningWorkspace.downloadPrivateReport Regression Tests
// =============================================================================
test('planningWorkspace.downloadPrivateReport verifies SHA-256 Blobs, avoids signed URLs, and rejects cross-owner, traversal, missing, unauthorized, and offline errors', async () => {
  const {
    AdapterError,
    createPlanningWorkspaceAdapter,
    sha256Hex,
  } = await bundleTsModule('frontend/src/adapters/index.ts')

  const ownerId = '11111111-1111-4111-8111-111111111111'
  const jsonPayload = JSON.stringify({ provenance: { revision_id: 'rev-123' }, results: { npv: 4.13 } })
  const jsonSha = await sha256Hex(jsonPayload)
  const csvPayload = 'Section,Field,Value\nResult,NPV,4.13\n'
  const csvSha = await sha256Hex(csvPayload)

  let authMode = 'ok'
  let storageBehavior = 'ok'
  let signedUrlCalls = 0
  const objects = new Map([
    [`${ownerId}/financial/sc-1/rev-1.json`, jsonPayload],
    [`${ownerId}/financial/sc-1/rev-1.csv`, csvPayload],
  ])

  const workspace = createPlanningWorkspaceAdapter({
    auth: {
      getUser: async () => {
        if (authMode === 'unauthorized') {
          return { data: { user: null }, error: { message: 'Session missing' } }
        }
        return { data: { user: { id: ownerId } }, error: null }
      },
    },
    storage: {
      from: (bucket) => {
        assert.equal(bucket, 'reports')
        return {
          download: async (cleanPath) => {
            if (storageBehavior === 'corrupted') {
              return { data: new Blob(['corrupted payload']), error: null }
            }
            if (storageBehavior === 'missing') {
              return { data: null, error: { status: 404, message: 'Object not found' } }
            }
            if (storageBehavior === 'session_expired_401') {
              return { data: null, error: { status: 401, message: 'Session expired' } }
            }
            if (storageBehavior === 'forbidden_403') {
              return { data: null, error: { status: 403, message: 'Access denied' } }
            }
            if (storageBehavior === 'network') {
              return { data: null, error: new TypeError('Failed to fetch') }
            }
            const raw = objects.get(cleanPath)
            if (!raw) return { data: null, error: { status: 404, message: 'Object not found' } }
            return { data: new Blob([raw]), error: null }
          },
          createSignedUrl: async () => {
            signedUrlCalls += 1
            throw new Error('downloadPrivateReport must not generate signed URLs')
          },
        }
      },
    },
  })

  // Verified JSON private download
  const verifiedJson = await workspace.downloadPrivateReport({
    storagePath: `${ownerId}/financial/sc-1/rev-1.json`,
    expectedSha256: jsonSha,
    mimeType: 'application/json',
  })
  assert.equal(verifiedJson.mimeType, 'application/json')
  assert.equal(verifiedJson.sha256Hex, jsonSha)
  assert.deepEqual(JSON.parse(await verifiedJson.blob.text()), {
    provenance: { revision_id: 'rev-123' },
    results: { npv: 4.13 },
  })

  // Verified CSV private download
  const verifiedCsv = await workspace.downloadPrivateReport({
    storagePath: `${ownerId}/financial/sc-1/rev-1.csv`,
    expectedSha256: csvSha,
    mimeType: 'text/csv',
  })
  assert.equal(verifiedCsv.mimeType, 'text/csv')
  assert.equal(await verifiedCsv.blob.text(), csvPayload)
  assert.equal(signedUrlCalls, 0)

  // Cross-owner rejection
  await assert.rejects(
    () =>
      workspace.downloadPrivateReport({
        storagePath: `22222222-2222-4222-8222-222222222222/financial/sc-1/rev-1.json`,
        expectedSha256: jsonSha,
        mimeType: 'application/json',
      }),
    (err) => err instanceof AdapterError && err.code === 'INVALID_STORAGE_PATH'
  )

  // Path traversal rejection
  await assert.rejects(
    () =>
      workspace.downloadPrivateReport({
        storagePath: `${ownerId}/../other-user/secret.json`,
        expectedSha256: jsonSha,
        mimeType: 'application/json',
      }),
    (err) => err instanceof AdapterError && err.code === 'INVALID_STORAGE_PATH'
  )

  // Corrupted file rejection
  storageBehavior = 'corrupted'
  await assert.rejects(
    () =>
      workspace.downloadPrivateReport({
        storagePath: `${ownerId}/financial/sc-1/rev-1.json`,
        expectedSha256: jsonSha,
        mimeType: 'application/json',
      }),
    (err) => err instanceof AdapterError && err.code === 'CHECKSUM_MISMATCH'
  )

  // Missing file rejection (404)
  storageBehavior = 'missing'
  await assert.rejects(
    () =>
      workspace.downloadPrivateReport({
        storagePath: `${ownerId}/financial/sc-1/rev-1.json`,
        expectedSha256: jsonSha,
        mimeType: 'application/json',
      }),
    (err) => err instanceof AdapterError && err.code === 'REPORT_NOT_FOUND' && err.status === 404
  )

  // 401 Session expired maps to UNAUTHORIZED (not DOWNLOAD_LINK_EXPIRED)
  storageBehavior = 'session_expired_401'
  await assert.rejects(
    () =>
      workspace.downloadPrivateReport({
        storagePath: `${ownerId}/financial/sc-1/rev-1.json`,
        expectedSha256: jsonSha,
        mimeType: 'application/json',
      }),
    (err) => err instanceof AdapterError && err.code === 'UNAUTHORIZED' && err.status === 401
  )

  // 403 Access denied maps to FORBIDDEN
  storageBehavior = 'forbidden_403'
  await assert.rejects(
    () =>
      workspace.downloadPrivateReport({
        storagePath: `${ownerId}/financial/sc-1/rev-1.json`,
        expectedSha256: jsonSha,
        mimeType: 'application/json',
      }),
    (err) => err instanceof AdapterError && err.code === 'FORBIDDEN' && err.status === 403
  )

  // Network error maps to NETWORK_ERROR
  storageBehavior = 'network'
  await assert.rejects(
    () =>
      workspace.downloadPrivateReport({
        storagePath: `${ownerId}/financial/sc-1/rev-1.json`,
        expectedSha256: jsonSha,
        mimeType: 'application/json',
      }),
    (err) => err instanceof AdapterError && err.code === 'NETWORK_ERROR' && err.retryable === true
  )

  // Offline handling maps to OFFLINE
  storageBehavior = 'ok'
  await withOfflineNavigator(async () => {
    await assert.rejects(
      () =>
        workspace.downloadPrivateReport({
          storagePath: `${ownerId}/financial/sc-1/rev-1.json`,
          expectedSha256: jsonSha,
          mimeType: 'application/json',
        }),
      (err) => err instanceof AdapterError && err.code === 'OFFLINE' && err.kind === 'network'
    )
  })

  // Unauthenticated user rejected with UNAUTHORIZED
  authMode = 'unauthorized'
  await assert.rejects(
    () =>
      workspace.downloadPrivateReport({
        storagePath: `${ownerId}/financial/sc-1/rev-1.json`,
        expectedSha256: jsonSha,
        mimeType: 'application/json',
      }),
    (err) => err instanceof AdapterError && err.code === 'UNAUTHORIZED' && err.status === 401
  )

  assert.equal(signedUrlCalls, 0)
})

// =============================================================================
// 12. Filename Sanitization, Duplicate-Click Guard & Object URL Lifecycle Cleanup
// =============================================================================
test('privateReportDownload sanitizes filenames, blocks duplicate clicks with failure release, and cleans up Object URLs', async () => {
  const {
    AdapterError,
    sanitizeReportFilename,
    createDownloadGuard,
    triggerPrivateReportBlobDownload,
  } = await bundleTsModule('frontend/src/adapters/index.ts')

  // Safe filename sanitization
  assert.equal(
    sanitizeReportFilename('../../secret/../../Oncology Report: Q4*?.csv', 'text/csv'),
    'Oncology-Report-Q4.csv'
  )
  assert.equal(
    sanitizeReportFilename('phase-2-rev-1.csv', 'application/json'),
    'phase-2-rev-1.json'
  )
  assert.equal(
    sanitizeReportFilename('   \x00\x1f<>:"|?*   ', 'application/json'),
    'nexacliniq-report.json'
  )
  const longSafe = sanitizeReportFilename(`${'a'.repeat(150)}.json`, 'application/json')
  assert.ok(longSafe.endsWith('.json') && longSafe.length <= 101)

  // Duplicate-click protection + guaranteed release after failure
  const guard = createDownloadGuard()
  assert.equal(guard.isActive(), false)
  assert.equal(guard.acquire('rev-1:json'), true)
  assert.equal(guard.acquire('rev-1:json'), false) // duplicate click blocked synchronously
  assert.equal(guard.isActive('rev-1:json'), true)
  try {
    throw new Error('simulated failure')
  } catch {
    guard.release('rev-1:json')
  }
  assert.equal(guard.isActive(), false)
  assert.equal(guard.acquire('rev-1:json'), true) // unlocked cleanly for retry
  guard.release('rev-1:json')

  // Object URL creation, anchor trigger, DOM cleanup, and URL revocation
  const originalDocumentDesc = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const originalCreateObjectURL = URL.createObjectURL
  const originalRevokeObjectURL = URL.revokeObjectURL

  const createdUrls = []
  const revokedUrls = []
  const clickedAnchors = []
  let failClick = false

  const mockBody = {
    children: [],
    appendChild(node) {
      node.parentNode = mockBody
      this.children.push(node)
      return node
    },
    removeChild(node) {
      this.children = this.children.filter((c) => c !== node)
      node.parentNode = null
      return node
    },
  }

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      body: mockBody,
      createElement(tag) {
        assert.equal(tag, 'a')
        const el = {
          href: '',
          download: '',
          rel: '',
          style: {},
          parentNode: null,
          click() {
            if (failClick) {
              throw new Error('Blocked click https://proj.supabase.co/storage/v1/object/sign/reports/a.json?token=SECRET123')
            }
            clickedAnchors.push({ href: el.href, download: el.download, rel: el.rel })
          },
        }
        return el
      },
    },
  })

  URL.createObjectURL = (blob) => {
    const id = `blob:https://nexacliniq.local/${createdUrls.length + 1}`
    createdUrls.push({ id, size: blob.size, type: blob.type })
    return id
  }
  URL.revokeObjectURL = (url) => {
    revokedUrls.push(url)
  }

  try {
    // JSON Blob download uses blob: URL, sanitizes filename, removes anchor, and revokes URL
    const jsonBlob = new Blob([JSON.stringify({ npv: 4.13 })], { type: 'application/json' })
    const res = triggerPrivateReportBlobDownload({
      blob: jsonBlob,
      filename: '../My Report?.json',
      mimeType: 'application/json',
      revokeDelayMs: 0,
    })
    assert.equal(res.filename, 'My-Report.json')
    assert.equal(res.mimeType, 'application/json')
    assert.equal(res.byteSize, jsonBlob.size)
    assert.equal(clickedAnchors.length, 1)
    assert.match(clickedAnchors[0].href, /^blob:https:\/\/nexacliniq\.local\//)
    assert.equal(clickedAnchors[0].download, 'My-Report.json')
    assert.equal(mockBody.children.length, 0)
    assert.deepEqual(revokedUrls, [clickedAnchors[0].href])

    // Delayed revocation cleans up safely after delay
    const csvBlob = new Blob(['Section,Field,Value\nResult,NPV,0\n'], { type: 'text/csv' })
    triggerPrivateReportBlobDownload({
      blob: csvBlob,
      filename: 'zero-check.csv',
      mimeType: 'text/csv',
      revokeDelayMs: 15,
    })
    assert.equal(revokedUrls.length, 1)
    await new Promise((resolve) => setTimeout(resolve, 40))
    assert.equal(revokedUrls.length, 2)

    // Failure during click immediately revokes object URL, removes anchor, redacts error, and throws
    failClick = true
    assert.throws(
      () =>
        triggerPrivateReportBlobDownload({
          blob: jsonBlob,
          filename: 'fail-check.json',
          mimeType: 'application/json',
        }),
      (err) =>
        err instanceof AdapterError &&
        err.code === 'DOWNLOAD_TRIGGER_FAILED' &&
        !err.message.includes('SECRET123') &&
        !err.message.includes('/storage/v1/object/sign/')
    )
    assert.equal(mockBody.children.length, 0)
    assert.equal(revokedUrls.length, 3)

    // Empty blob rejected before creating any object URL
    const countBeforeEmpty = createdUrls.length
    assert.throws(
      () =>
        triggerPrivateReportBlobDownload({
          blob: new Blob([]),
          filename: 'empty.json',
          mimeType: 'application/json',
        }),
      (err) => err instanceof AdapterError && err.code === 'EMPTY_REPORT'
    )
    assert.equal(createdUrls.length, countBeforeEmpty)
  } finally {
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
    if (originalDocumentDesc) {
      Object.defineProperty(globalThis, 'document', originalDocumentDesc)
    } else {
      delete globalThis.document
    }
  }
})

// =============================================================================
// 13. Signed URL & Token Redaction + fetchPrivateReportBlobFromSignedUrl Error Handling
// =============================================================================
test('redactSignedUrls strips signed links and tokens, and fetchPrivateReportBlobFromSignedUrl handles expired links, auth, checksum, and network failures safely', async () => {
  const {
    AdapterError,
    redactSignedUrls,
    fetchPrivateReportBlobFromSignedUrl,
    sha256Hex,
  } = await bundleTsModule('frontend/src/adapters/index.ts')

  const secretSignedUrl =
    'https://demo.supabase.co/storage/v1/object/sign/reports/1111/rev-1.json?token=eyJhbGciOiJIUzI1NiJ9.SECRET_PAYLOAD'
  const redacted = redactSignedUrls(
    `Failed fetching ${secretSignedUrl} with apikey=sb_secret_123 and Authorization: Bearer tok_live_999`
  )
  assert.doesNotMatch(redacted, /SECRET_PAYLOAD|sb_secret_123|tok_live_999|\/storage\/v1\/object\/sign\//)
  assert.match(redacted, /\[redacted-private-storage-url\]/)

  const validBody = JSON.stringify({ npv: 10 })
  const validSha = await sha256Hex(validBody)

  // Valid signed URL fetch returns verified Blob using credentials: 'omit' and cache: 'no-store'
  let capturedInit = null
  const okRes = await fetchPrivateReportBlobFromSignedUrl(secretSignedUrl, {
    expectedSha256: validSha,
    mimeType: 'application/json',
    fetchImpl: async (_url, init) => {
      capturedInit = init
      return new Response(validBody, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    },
  })
  assert.equal(capturedInit.credentials, 'omit')
  assert.equal(capturedInit.cache, 'no-store')
  assert.equal(okRes.sha256Hex, validSha)
  assert.equal(await okRes.blob.text(), validBody)

  // Expired signed URL (400 with exp/expired body and 410 Gone) maps to DOWNLOAD_LINK_EXPIRED without leaking URL
  for (const expiredResp of [
    new Response('{"error":"Signature has expired"}', { status: 400 }),
    new Response('Link gone', { status: 410 }),
  ]) {
    await assert.rejects(
      () =>
        fetchPrivateReportBlobFromSignedUrl(secretSignedUrl, {
          expectedSha256: validSha,
          fetchImpl: async () => expiredResp,
        }),
      (err) =>
        err instanceof AdapterError &&
        err.code === 'DOWNLOAD_LINK_EXPIRED' &&
        err.retryable === true &&
        !err.message.includes('SECRET_PAYLOAD')
    )
  }

  // Unauthorized (401), Forbidden (403), Missing (404)
  await assert.rejects(
    () =>
      fetchPrivateReportBlobFromSignedUrl(secretSignedUrl, {
        fetchImpl: async () => new Response('Unauthorized', { status: 401 }),
      }),
    (err) => err instanceof AdapterError && err.code === 'UNAUTHORIZED' && err.status === 401
  )
  await assert.rejects(
    () =>
      fetchPrivateReportBlobFromSignedUrl(secretSignedUrl, {
        fetchImpl: async () => new Response('Forbidden', { status: 403 }),
      }),
    (err) => err instanceof AdapterError && err.code === 'FORBIDDEN' && err.status === 403
  )
  await assert.rejects(
    () =>
      fetchPrivateReportBlobFromSignedUrl(secretSignedUrl, {
        fetchImpl: async () => new Response('Not Found', { status: 404 }),
      }),
    (err) => err instanceof AdapterError && err.code === 'REPORT_NOT_FOUND' && err.status === 404
  )

  // Checksum mismatch on fetched bytes
  await assert.rejects(
    () =>
      fetchPrivateReportBlobFromSignedUrl(secretSignedUrl, {
        expectedSha256: validSha,
        fetchImpl: async () => new Response('{"npv":999}', { status: 200 }),
      }),
    (err) => err instanceof AdapterError && err.code === 'CHECKSUM_MISMATCH'
  )

  // Network error redacts signed URL completely
  await assert.rejects(
    () =>
      fetchPrivateReportBlobFromSignedUrl(secretSignedUrl, {
        fetchImpl: async () => {
          throw new TypeError(`Failed to fetch ${secretSignedUrl}`)
        },
      }),
    (err) =>
      err instanceof AdapterError &&
      err.code === 'NETWORK_ERROR' &&
      !err.message.includes('SECRET_PAYLOAD') &&
      !err.message.includes('/storage/v1/object/sign/')
  )

  // Offline rejects immediately without invoking fetch
  let fetchCalledOffline = false
  await withOfflineNavigator(async () => {
    await assert.rejects(
      () =>
        fetchPrivateReportBlobFromSignedUrl(secretSignedUrl, {
          fetchImpl: async () => {
            fetchCalledOffline = true
            return new Response(validBody, { status: 200 })
          },
        }),
      (err) => err instanceof AdapterError && err.code === 'OFFLINE'
    )
  })
  assert.equal(fetchCalledOffline, false)
})

// =============================================================================
// 14. FinancialPlanningTab & HistoryTab Wiring Integration
// =============================================================================
test('FinancialPlanningTab and HistoryTab use verified Blob downloads, guard duplicate clicks, preserve existing tabs, and never navigate to signed URLs', () => {
  const tabTsx = read('frontend/src/pages/FinancialPlanningTab.tsx')
  const historyTsx = read('frontend/src/pages/HistoryTab.tsx')
  const sidebar = read('frontend/src/components/Sidebar.tsx')
  const dashboard = read('frontend/src/AppDashboard.tsx')
  const types = read('frontend/src/types/index.ts')

  // Existing tab preservation
  assert.match(types, /'financial-planning'/)
  assert.match(sidebar, /key:\s*'financial-planning'/)
  assert.match(sidebar, /key:\s*'financial',\s*label:\s*'Budget(?:\s*\(Ref\))?'/)
  assert.match(sidebar, /key:\s*'financial-detail',\s*label:\s*'Financial detail(?:\s*\(Ref\))?'/)
  assert.match(dashboard, /case 'financial-planning':/)

  // FinancialPlanningTab safety, idempotency, and private Blob download integration
  assert.doesNotMatch(tabTsx, /window\.alert|window\.open/)
  assert.doesNotMatch(tabTsx, /FALLBACK_DATA|mockData/i)
  assert.doesNotMatch(tabTsx, /triggerSignedDownload/)
  assert.doesNotMatch(tabTsx, /\.href\s*=\s*.*signedUrl/i)
  assert.match(tabTsx, /inFlightRef/)
  assert.match(tabTsx, /openRequestSeqRef/)
  assert.match(tabTsx, /pendingIdempotencyKey/)
  assert.match(tabTsx, /CONCURRENT_EDIT/)
  assert.match(tabTsx, /validateFinancialReportContent/)
  assert.match(tabTsx, /downloadGuardRef/)
  assert.match(tabTsx, /sanitizeReportFilename/)
  assert.match(tabTsx, /triggerPrivateReportBlobDownload/)
  assert.match(tabTsx, /redactSignedUrls/)

  // Success message is set strictly AFTER triggerPrivateReportBlobDownload completes
  const triggerIdx = tabTsx.indexOf('triggerPrivateReportBlobDownload(')
  const successIdx = tabTsx.indexOf("kind: 'success'", triggerIdx)
  assert.ok(triggerIdx > 0 && successIdx > triggerIdx, 'FinancialPlanningTab must report success only after Blob download trigger')

  // HistoryTab private Blob download integration (no direct signed URL navigation)
  assert.doesNotMatch(historyTsx, /window\.alert|window\.open/)
  assert.doesNotMatch(historyTsx, /getReportSignedUrl/)
  assert.doesNotMatch(historyTsx, /\.href\s*=\s*.*signedUrl/i)
  assert.match(historyTsx, /downloadPrivateReport/)
  assert.match(historyTsx, /triggerPrivateReportBlobDownload/)
  assert.match(historyTsx, /downloadGuardRef/)
  assert.match(historyTsx, /sanitizeReportFilename/)
  assert.match(historyTsx, /redactSignedUrls/)
  assert.match(historyTsx, /disabled=\{downloadingId !== null\}/)

  const histTriggerIdx = historyTsx.indexOf('triggerPrivateReportBlobDownload(')
  const histSuccessIdx = historyTsx.indexOf('setDownloadSuccess(', histTriggerIdx)
  assert.ok(histTriggerIdx > 0 && histSuccessIdx > histTriggerIdx, 'HistoryTab must report success only after Blob download trigger')
})

// =============================================================================
// 15. Phase 6C: Revision Comparison Deltas, Missing Years, Zero Base & Mismatches
// =============================================================================
test('revisionCompare computes exact $110 vs $121 deltas, reverses signs on baseline swap, avoids missing-year-as-zero, avoids % from zero, and blocks mixed currency/method deltas', async () => {
  const {
    compareRevisionsAgainstBaseline,
    formatSignedCurrencyDelta,
    formatPercentagePointDelta,
  } = await bundleTsModule('frontend/src/lib/revisionCompare.ts')

  const rev110 = makeMockRevision({
    revision_id: '50000000-0000-4000-8000-000000000001',
    scenario_name: 'Base 110',
    revision_number: 1,
    npv: 0,
    inputs: {
      domain: 'financial_planning',
      method: 'simple_annual_npv',
      method_version: '1.0.0',
      currency: 'USD',
      initial_outlay: 100,
      annual_cash_flows: [110],
      discount_rate_pct: 10,
    },
    outputs: {
      ...makeMockRevision().outputs,
      npv: 0,
      npv_exact: '0',
      pv_inflows_total: 100,
      horizon_years: 1,
    },
  })

  const rev121 = makeMockRevision({
    revision_id: '50000000-0000-4000-8000-000000000002',
    scenario_name: 'Upside 121',
    revision_number: 2,
    npv: 10,
    inputs: {
      domain: 'financial_planning',
      method: 'simple_annual_npv',
      method_version: '1.0.0',
      currency: 'USD',
      initial_outlay: 100,
      annual_cash_flows: [121],
      discount_rate_pct: 10,
    },
    outputs: {
      ...makeMockRevision().outputs,
      npv: 10,
      npv_exact: '10',
      pv_inflows_total: 110,
      horizon_years: 1,
    },
  })

  // Baseline = $110 -> Upside = $121
  const fwd = compareRevisionsAgainstBaseline([rev110, rev121], rev110.revision_id)
  assert.equal(fwd.canComputeDeltas, true)
  assert.equal(fwd.baselineRevisionId, rev110.revision_id)
  const fwdTarget = fwd.items[1]
  assert.equal(fwdTarget.annualCashFlowDeltasByYear[1], 11)
  assert.equal(fwdTarget.npvDelta, 10)
  assert.equal(formatSignedCurrencyDelta(fwdTarget.annualCashFlowDeltasByYear[1], 'USD'), '+$11.00')
  assert.equal(formatSignedCurrencyDelta(fwdTarget.npvDelta, 'USD'), '+$10.00')
  assert.equal(fwdTarget.discountRatePpDelta, 0)
  assert.equal(formatPercentagePointDelta(0), '0.00 pp')
  // Zero NPV baseline must NEVER yield Infinity/NaN or percentage change from zero
  assert.equal(fwdTarget.npvPctChange, null)

  // Reverse baseline -> Baseline = $121 -> Target = $110
  const rev = compareRevisionsAgainstBaseline([rev110, rev121], rev121.revision_id)
  assert.equal(rev.baselineRevisionId, rev121.revision_id)
  const revTarget = rev.items[0]
  assert.equal(revTarget.annualCashFlowDeltasByYear[1], -11)
  assert.equal(revTarget.npvDelta, -10)
  assert.equal(formatSignedCurrencyDelta(revTarget.annualCashFlowDeltasByYear[1], 'USD'), '-$11.00')
  assert.equal(formatSignedCurrencyDelta(revTarget.npvDelta, 'USD'), '-$10.00')
  assert.equal(revTarget.npvPctChange, -100)

  // Discount rate delta reported in percentage points
  const revRate12 = makeMockRevision({
    revision_id: '50000000-0000-4000-8000-000000000003',
    scenario_name: 'Higher rate + 2 years',
    inputs: {
      domain: 'financial_planning',
      method: 'simple_annual_npv',
      method_version: '1.0.0',
      currency: 'USD',
      initial_outlay: 100,
      annual_cash_flows: [110, 50],
      discount_rate_pct: 12.5,
    },
    outputs: {
      ...makeMockRevision().outputs,
      horizon_years: 2,
      npv: 37.75,
    },
  })
  const multiYear = compareRevisionsAgainstBaseline([rev110, revRate12], rev110.revision_id)
  assert.equal(multiYear.maxHorizon, 2)
  // Year 2 on rev110 is MISSING (null), never coerced to 0
  assert.equal(multiYear.items[0].annualCashFlowsByYear[2], null)
  assert.equal(multiYear.items[1].annualCashFlowsByYear[2], 50)
  assert.equal(multiYear.items[1].annualCashFlowDeltasByYear[2], null)
  assert.equal(formatPercentagePointDelta(multiYear.items[1].discountRatePpDelta), '+2.50 pp')

  // Mismatched currency withholds combined deltas
  const eurRev = makeMockRevision({
    revision_id: '50000000-0000-4000-8000-000000000004',
    currency: 'EUR',
    inputs: { ...rev110.inputs, currency: 'EUR' },
    outputs: { ...rev110.outputs, currency: 'EUR', npv: 5 },
  })
  const mixedCur = compareRevisionsAgainstBaseline([rev110, eurRev])
  assert.equal(mixedCur.canComputeDeltas, false)
  assert.equal(mixedCur.mismatchReason, 'mixed_currency')
  assert.equal(mixedCur.items[1].npvDelta, null)
  assert.equal(mixedCur.items[1].annualCashFlowDeltasByYear[1], null)
  assert.equal(mixedCur.items[1].discountRatePpDelta, null)

  // Mismatched calculation method withholds combined deltas
  const legacyRev = makeMockRevision({
    revision_id: '50000000-0000-4000-8000-000000000005',
    method: 'legacy_ramp_npv',
    inputs: {
      domain: 'financial_planning',
      method: 'legacy_ramp_npv',
      currency: 'USD',
      capex: 100,
      peak_revenue: 200,
      success_probability: 0.5,
      discount_rate_pct: 10,
      years: 4,
    },
    outputs: { ...rev110.outputs, method: 'legacy_ramp_npv', horizon_years: 4, npv: 20 },
  })
  const mixedMethod = compareRevisionsAgainstBaseline([rev110, legacyRev])
  assert.equal(mixedMethod.canComputeDeltas, false)
  assert.equal(mixedMethod.mismatchReason, 'mixed_method')
  assert.equal(mixedMethod.items[1].npvDelta, null)

  // 0-decimal currency delta formatting (JPY)
  assert.equal(formatSignedCurrencyDelta(1234.6, 'JPY'), '+¥1,235')
  assert.equal(formatSignedCurrencyDelta(-500, 'JPY'), '-¥500')
})

// =============================================================================
// 16. Phase 6C: Risk & Milestone updateRisk/updateMilestone preserve project_id when omitted
// =============================================================================
test('updateRisk and updateMilestone preserve existing project_id when omitted, reassign on UUID, and unassign only on explicit null', async () => {
  const { createPlanningWorkspaceAdapter } = await bundleTsModule('frontend/src/adapters/index.ts')

  const ownerId = '11111111-1111-4111-8111-111111111111'
  const projA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const projB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const riskId = '11111111-7000-4000-8000-000000000001'
  const milestoneId = '22222222-8000-4000-8000-000000000001'

  const capturedPatches = []
  let riskRow = {
    id: riskId,
    owner_id: ownerId,
    project_id: projA,
    title: 'Original risk',
    category: 'Execution',
    severity: 'medium',
    probability: 3,
    impact: 3,
    score: 9,
    status: 'Open',
    description: '',
    mitigation: '',
    due_quarter: '2027 Q1',
    created_at: '2026-12-23T10:00:00.000Z',
    updated_at: '2026-12-23T10:00:00.000Z',
  }
  let milestoneRow = {
    id: milestoneId,
    owner_id: ownerId,
    project_id: projA,
    phase_name: 'Foundation',
    phase_years: 'Y1',
    phase_color: '#2563EB',
    budget_musd: 1.5,
    year: 1,
    quarter: 'Q1',
    title: 'Original milestone',
    description: '',
    kpi: '',
    status: 'Planned',
    created_at: '2026-12-23T10:00:00.000Z',
    updated_at: '2026-12-23T10:00:00.000Z',
  }

  const mockClient = {
    auth: {
      getUser: async () => ({ data: { user: { id: ownerId } }, error: null }),
    },
    from: (table) => ({
      update: (patch) => {
        capturedPatches.push({ table, patch })
        if (table === 'risk_register_items') {
          riskRow = { ...riskRow, ...patch }
        } else if (table === 'roadmap_milestones') {
          milestoneRow = { ...milestoneRow, ...patch }
        }
        return {
          eq: () => ({
            select: () => ({
              single: async () => ({
                data: table === 'risk_register_items' ? riskRow : milestoneRow,
                error: null,
              }),
            }),
          }),
        }
      },
    }),
  }

  const adapter = createPlanningWorkspaceAdapter(mockClient)

  // 1) Unrelated risk edit omitting project_id MUST NOT send project_id: null
  const editedRisk = await adapter.updateRisk(riskId, {
    title: 'Updated title only',
    category: 'Execution',
    severity: 'medium',
    probability: 3,
    impact: 3,
    status: 'Mitigating',
    description: '',
    mitigation: '',
    due_quarter: '2027 Q1',
  })
  assert.equal('project_id' in capturedPatches[0].patch, false)
  assert.equal(editedRisk.project_id, projA)

  // 2) Explicit reassignment updates project_id to projB
  const reassignedRisk = await adapter.updateRisk(riskId, {
    project_id: projB,
    title: 'Reassigned risk',
    category: 'Execution',
    severity: 'medium',
    probability: 3,
    impact: 3,
    status: 'Mitigating',
    description: '',
    mitigation: '',
    due_quarter: '2027 Q1',
  })
  assert.equal(capturedPatches[1].patch.project_id, projB)
  assert.equal(reassignedRisk.project_id, projB)

  // 3) Explicit null clears project_id
  const clearedRisk = await adapter.updateRisk(riskId, {
    project_id: null,
    title: 'Unassigned risk',
    category: 'Execution',
    severity: 'medium',
    probability: 3,
    impact: 3,
    status: 'Mitigating',
    description: '',
    mitigation: '',
    due_quarter: '2027 Q1',
  })
  assert.equal(capturedPatches[2].patch.project_id, null)
  assert.equal(clearedRisk.project_id, null)

  // 4) Unrelated milestone edit omitting project_id preserves projA
  const editedMilestone = await adapter.updateMilestone(milestoneId, {
    phase_name: 'Foundation',
    phase_years: 'Y1',
    phase_color: '#2563EB',
    budget_musd: 2.0,
    year: 1,
    quarter: 'Q2',
    title: 'Updated milestone only',
    description: '',
    kpi: '',
    status: 'In Progress',
  })
  assert.equal('project_id' in capturedPatches[3].patch, false)
  assert.equal(editedMilestone.project_id, projA)

  // 5) Explicit reassignment updates milestone project_id to projB
  const reassignedMilestone = await adapter.updateMilestone(milestoneId, {
    project_id: projB,
    phase_name: 'Foundation',
    phase_years: 'Y1',
    phase_color: '#2563EB',
    budget_musd: 2.0,
    year: 1,
    quarter: 'Q2',
    title: 'Reassigned milestone',
    description: '',
    kpi: '',
    status: 'In Progress',
  })
  assert.equal(capturedPatches[4].patch.project_id, projB)
  assert.equal(reassignedMilestone.project_id, projB)
})

// =============================================================================
// 17. Phase 6C: Active Scenarios View Pagination & Reports Pagination (No Fixed 100 Cap)
// =============================================================================
test('listActiveScenariosPage uses scenario_latest_revision_v with exact count & range, and listMyReportsPage paginates >100 reports deterministically', async () => {
  const { createFinancialPlanningAdapter, createPlanningWorkspaceAdapter } = await bundleTsModule(
    'frontend/src/adapters/index.ts'
  )

  const ownerId = '11111111-1111-4111-8111-111111111111'
  const projId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  const queriedTables = []
  const orderCalls = []

  const allReports = Array.from({ length: 105 }, (_, i) => ({
    id: `dddddddd-4000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    project_id: projId,
    scenario_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    title: `Report #${i + 1}`,
    report_type: 'financial_csv',
    storage_path: `${ownerId}/financial/sc/r-${i + 1}.csv`,
    mime_type: 'text/csv',
    byte_size: 128,
    sha256_checksum: 'a'.repeat(64),
    created_at: `2026-12-23T10:00:${String(i % 60).padStart(2, '0')}.000Z`,
  }))

  const scenarioViewRows = [
    {
      scenario_id: 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001',
      owner_id: ownerId,
      project_id: projId,
      name: 'Scenario A (50 revisions)',
      description: 'Recent active',
      status: 'active',
      current_revision_num: 50,
      created_at: '2026-12-20T00:00:00.000Z',
      updated_at: '2026-12-23T12:00:00.000Z',
      archived_at: null,
      latest_revision_id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000050',
      latest_inputs: { initial_outlay: 100, annual_cash_flows: [110], discount_rate_pct: 10, currency: 'USD' },
      latest_outputs: makeMockRevision().outputs,
      latest_change_summary: 'Rev 50',
      latest_revision_created_at: '2026-12-23T12:00:00.000Z',
    },
    {
      scenario_id: 'bbbbbbbb-bbbb-4bbb-8bbb-000000000002',
      owner_id: ownerId,
      project_id: projId,
      name: 'Scenario B (Older active)',
      description: 'Must not be hidden behind 50 revisions',
      status: 'active',
      current_revision_num: 1,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
      archived_at: null,
      latest_revision_id: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000051',
      latest_inputs: { initial_outlay: 100, annual_cash_flows: [121], discount_rate_pct: 10, currency: 'USD' },
      latest_outputs: { ...makeMockRevision().outputs, npv: 10, npv_exact: '10' },
      latest_change_summary: 'Initial',
      latest_revision_created_at: '2026-12-01T00:00:00.000Z',
    },
  ]

  const mockClient = {
    auth: {
      getUser: async () => ({ data: { user: { id: ownerId } }, error: null }),
    },
    from: (table) => {
      queriedTables.push(table)
      const builder = {
        select: () => builder,
        eq: () => builder,
        or: () => builder,
        order: (col, opts) => {
          orderCalls.push({ table, col, ascending: opts?.ascending })
          return builder
        },
        range: async (from, to) => {
          if (table === 'scenario_latest_revision_v') {
            return {
              data: scenarioViewRows.slice(from, to + 1),
              error: null,
              count: scenarioViewRows.length,
            }
          }
          if (table === 'report_metadata') {
            return {
              data: allReports.slice(from, to + 1),
              error: null,
              count: allReports.length,
            }
          }
          return { data: [], error: null, count: 0 }
        },
        then: (resolve, reject) => {
          if (table === 'projects') {
            return Promise.resolve({
              data: [{ id: projId, name: 'Core Oncology' }],
              error: null,
            }).then(resolve, reject)
          }
          return Promise.resolve({ data: [], error: null }).then(resolve, reject)
        },
      }
      return builder
    },
  }

  const finAdapter = createFinancialPlanningAdapter(mockClient)
  const scPage = await finAdapter.listActiveScenariosPage({ page: 1, pageSize: 20 })
  assert.ok(queriedTables.includes('scenario_latest_revision_v'))
  assert.equal(scPage.total, 2)
  assert.equal(scPage.items.length, 2)
  assert.equal(scPage.items[0].project_name, 'Core Oncology')
  assert.equal(scPage.items[1].name, 'Scenario B (Older active)')
  assert.equal(scPage.items[1].npv, 10)

  const wsAdapter = createPlanningWorkspaceAdapter(mockClient)
  const rptPage1 = await wsAdapter.listMyReportsPage({ page: 1, pageSize: 50 })
  const rptPage3 = await wsAdapter.listMyReportsPage({ page: 3, pageSize: 50 })
  assert.equal(rptPage1.total, 105)
  assert.equal(rptPage1.items.length, 50)
  assert.equal(rptPage3.total, 105)
  assert.equal(rptPage3.items.length, 5)
  assert.equal(rptPage3.items[4].title, 'Report #105')
  // Deterministic tiebreaker on id for reports pagination
  assert.ok(orderCalls.some((c) => c.table === 'report_metadata' && c.col === 'id'))
})

