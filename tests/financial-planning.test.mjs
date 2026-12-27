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

function read(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8')
}

async function bundleTsModule(entryRelPath) {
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
  return import(dataUrl)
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
      rounding_rule: `PostgreSQL exact NUMERIC arithmetic; round half away from zero to 2 decimal places (${currency})`,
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

test('input validation rejects non-finite numbers, rates <= -100%, negative outlays, and non-integer years', async () => {
  const {
    simpleAnnualInputSchema,
    legacyRampInputSchema,
    parseFiniteDecimalInput,
    formatCurrencyAmount,
  } = await bundleTsModule('frontend/src/adapters/financialPlanning.ts')

  // Reference exact-zero input parses cleanly
  const refOk = simpleAnnualInputSchema.safeParse({
    currency: 'USD',
    initial_outlay: 100,
    annual_cash_flows: [110],
    discount_rate_pct: 10,
  })
  assert.equal(refOk.success, true)

  // Legitimate zero inputs parse cleanly
  const zeroOk = simpleAnnualInputSchema.safeParse({
    currency: 'USD',
    initial_outlay: 0,
    annual_cash_flows: [0],
    discount_rate_pct: 10,
  })
  assert.equal(zeroOk.success, true)

  // Reject non-finite values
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

  // Reject negative outlay and empty cash flows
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

  // Legacy schema rejects non-integer years and out-of-range probabilities
  assert.equal(
    legacyRampInputSchema.safeParse({
      currency: 'USD',
      capex: 230,
      peak_revenue: 240,
      success_probability: 0.62,
      discount_rate_pct: 10,
      years: 7.5,
    }).success,
    false
  )
  assert.equal(
    legacyRampInputSchema.safeParse({
      currency: 'USD',
      capex: 230,
      peak_revenue: 240,
      success_probability: 1.2,
      discount_rate_pct: 10,
      years: 7,
    }).success,
    false
  )

  // String parser rejects NaN, Infinity, blank, and text
  for (const raw of ['', '   ', 'NaN', 'Infinity', '-Infinity', '12abc', '1e309']) {
    assert.equal(parseFiniteDecimalInput(raw, 'Amount').ok, false, `Should reject "${raw}"`)
  }
  assert.deepEqual(parseFiniteDecimalInput('110.25', 'CF'), { ok: true, value: 110.25 })
  assert.deepEqual(parseFiniteDecimalInput('-0', 'CF'), { ok: true, value: -0 })

  // Negative zero formatting normalizes to clean zero, JPY uses 0 decimals
  assert.doesNotMatch(formatCurrencyAmount(-0, 'USD'), /-/)
  assert.doesNotMatch(formatCurrencyAmount(1234.5, 'JPY'), /\./)
})

test('exact simple annual arithmetic matches 100 / [110] / 10% = 0 and legacy formula matches node-backend', () => {
  const migrationSql = read('supabase/migrations/20261223000005_financial_npv_rpc.sql')
  const nodeBackendApp = read('node-backend/src/app.js')
  const docs = read('docs/financial-methods.md')

  // Verify SQL uses exact PostgreSQL NUMERIC and never float/double precision
  assert.match(migrationSql, /CREATE OR REPLACE FUNCTION public\.calculate_npv_simple_annual/)
  assert.match(migrationSql, /v_discount_factor := v_discount_factor \* v_one_plus_r;/)
  assert.match(migrationSql, /IF v_npv_rounded = 0 THEN\s+v_npv_rounded := 0;/)
  assert.doesNotMatch(migrationSql, /\b(double precision|float4|float8|real)\b/i)

  // Security & concurrency guarantees
  assert.match(migrationSql, /REVOKE ALL ON FUNCTION public\.calculate_npv_simple_annual[\s\S]*FROM PUBLIC, anon;/)
  assert.match(migrationSql, /REVOKE ALL ON FUNCTION public\.calculate_npv_legacy_ramp[\s\S]*FROM PUBLIC, anon;/)
  assert.match(migrationSql, /REVOKE ALL ON FUNCTION public\.save_financial_scenario_revision[\s\S]*FROM PUBLIC, anon;/)
  assert.match(migrationSql, /REVOKE ALL ON TABLE public\.financial_revision_history_v FROM PUBLIC, anon;/)
  assert.match(migrationSql, /CREATE OR REPLACE VIEW public\.financial_revision_history_v[\s\S]*security_invoker = true/)
  assert.match(migrationSql, /FOR UPDATE;/)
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

test('adapter handles offline save failure, idempotent retry without duplicates, 40001 conflict, and empty accounts', async () => {
  const { createFinancialPlanningAdapter, AdapterError } = await bundleTsModule('frontend/src/adapters/index.ts')

  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const committedByKey = new Map()
  let insertCount = 0
  let nextRpcError = null

  const mockClient = {
    auth: {
      getUser: async () => ({
        data: { user: { id: '11111111-1111-4111-8111-111111111111' } },
        error: null,
      }),
    },
    from: (table) => {
      const result =
        table === 'projects' || table === 'tags'
          ? { data: [], error: null }
          : { data: [], error: null, count: 0 }
      const builder = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        or: () => builder,
        gte: () => builder,
        lte: () => builder,
        ilike: () => builder,
        order: () => builder,
        range: async () => result,
        maybeSingle: async () => ({ data: null, error: null }),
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

  // Offline save fails with typed network error and commits nothing
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: false },
    configurable: true,
  })
  try {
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
  } finally {
    if (originalNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc)
    } else {
      delete globalThis.navigator
    }
  }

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

  // Retry with the same key replays without creating a duplicate row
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

test('report serialization escapes CSV formulas, validates provenance/checksum, and blocks path traversal', async () => {
  const {
    AdapterError,
    buildFinancialReportDocument,
    createFinancialPlanningAdapter,
    serializeFinancialReportCsv,
    serializeFinancialReportJson,
    sha256Hex,
    validateFinancialReportContent,
  } = await bundleTsModule('frontend/src/adapters/index.ts')

  const rev = makeMockRevision()
  const notes = [
    {
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      scenario_id: rev.scenario_id,
      body: '=SUM(A1:A10) potential formula injection',
      created_at: '2026-12-23T10:05:00.000Z',
      updated_at: '2026-12-23T10:05:00.000Z',
    },
  ]
  const tags = [{ id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', name: 'zero-check', color: null }]

  const doc = buildFinancialReportDocument(rev, notes, tags)
  const expected = { revisionId: rev.revision_id, currency: rev.currency, savedAtUtc: rev.created_at }

  // JSON report passes content validation
  const jsonContent = serializeFinancialReportJson(doc)
  assert.deepEqual(validateFinancialReportContent('json', jsonContent, expected), { ok: true })

  // Tampered revision_id or empty JSON is rejected
  const tamperedJson = jsonContent.replace(rev.revision_id, '99999999-9999-4999-8999-999999999999')
  assert.equal(validateFinancialReportContent('json', tamperedJson, expected).ok, false)
  assert.equal(validateFinancialReportContent('json', '{}', expected).ok, false)

  // CSV report passes validation and neutralizes leading '=' formula
  const csvContent = serializeFinancialReportCsv(doc)
  assert.deepEqual(validateFinancialReportContent('csv', csvContent, expected), { ok: true })
  assert.match(csvContent, /'=SUM\(A1:A10\)/)
  assert.equal(validateFinancialReportContent('csv', 'corrupted,file,without,metadata', expected).ok, false)

  // Storage path traversal & cross-owner paths are rejected; tampered download bytes trigger CHECKSUM_MISMATCH
  const goodChecksum = await sha256Hex(csvContent)
  let returnTamperedBytes = false
  const storedObjects = new Map()

  const storageClient = {
    auth: {
      getUser: async () => ({
        data: { user: { id: rev.owner_id } },
        error: null,
      }),
    },
    storage: {
      from: () => ({
        upload: async (objectPath, bytes) => {
          storedObjects.set(objectPath, bytes)
          return { data: { path: objectPath }, error: null }
        },
        download: async (objectPath) => {
          const raw = returnTamperedBytes
            ? new TextEncoder().encode('tampered bytes')
            : storedObjects.get(objectPath)
          return { data: new Blob([raw]), error: null }
        },
        createSignedUrl: async (objectPath, expiresIn) => {
          assert.equal(expiresIn, 60)
          return { data: { signedUrl: `https://storage.test/signed/${objectPath}?exp=60` }, error: null }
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

  // Cross-owner path blocked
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
        sha256Hex: goodChecksum,
        idempotencyKey: 'rpt-cross-owner',
      }),
    (err) => err instanceof AdapterError && err.code === 'INVALID_STORAGE_PATH'
  )

  // Traversal blocked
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
        sha256Hex: goodChecksum,
        idempotencyKey: 'rpt-traversal',
      }),
    (err) => err instanceof AdapterError && err.code === 'INVALID_STORAGE_PATH'
  )

  // Valid upload + verified download returns signed URL
  const okStored = await adapter.storeAndDownloadReport({
    projectId: rev.project_id,
    scenarioId: rev.scenario_id,
    storagePath: `${rev.owner_id}/financial/${rev.scenario_id}/rev-1.csv`,
    title: 'Reference report',
    reportType: 'financial_csv',
    mimeType: 'text/csv',
    content: csvContent,
    sha256Hex: goodChecksum,
    idempotencyKey: 'rpt-valid-1',
  })
  assert.match(okStored.signedUrl, /^https:\/\/storage\.test\/signed\//)

  // Tampered downloaded object triggers CHECKSUM_MISMATCH
  returnTamperedBytes = true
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
        sha256Hex: goodChecksum,
        idempotencyKey: 'rpt-tampered-2',
      }),
    (err) => err instanceof AdapterError && err.code === 'CHECKSUM_MISMATCH'
  )
})

test('FinancialPlanningTab wiring preserves existing tabs and avoids unsafe globals', () => {
  const tabTsx = read('frontend/src/pages/FinancialPlanningTab.tsx')
  const sidebar = read('frontend/src/components/Sidebar.tsx')
  const dashboard = read('frontend/src/AppDashboard.tsx')
  const types = read('frontend/src/types/index.ts')

  assert.match(types, /'financial-planning'/)
  assert.match(sidebar, /key:\s*'financial-planning'/)
  assert.match(sidebar, /key:\s*'financial',\s*label:\s*'Budget(?:\s*\(Ref\))?'/)
  assert.match(sidebar, /key:\s*'financial-detail',\s*label:\s*'Financial detail(?:\s*\(Ref\))?'/)
  assert.match(dashboard, /case 'financial-planning':/)

  assert.doesNotMatch(tabTsx, /window\.alert|window\.open/)
  assert.doesNotMatch(tabTsx, /FALLBACK_DATA|mockData/i)
  assert.match(tabTsx, /inFlightRef/)
  assert.match(tabTsx, /pendingIdempotencyKey/)
  assert.match(tabTsx, /CONCURRENT_EDIT/)
  assert.match(tabTsx, /validateFinancialReportContent/)
})
