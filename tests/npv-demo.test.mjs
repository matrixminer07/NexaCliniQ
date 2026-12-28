import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const ROOT = process.cwd()
const frontendRequire = createRequire(pathToFileURL(path.join(ROOT, 'frontend/package.json')))

async function loadNpvDemo() {
  const esbuild = frontendRequire('esbuild')
  const result = await esbuild.build({
    entryPoints: [path.join(ROOT, 'frontend/src/utils/npvDemo.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    tsconfig: path.join(ROOT, 'frontend/tsconfig.json'),
    absWorkingDir: path.join(ROOT, 'frontend'),
  })
  const code = result.outputFiles[0].text
  return import(`data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`)
}

test('one-year NPV demo matches exact reference outputs, arithmetic expressions, signed deltas, and explanations', async () => {
  const demo = await loadNpvDemo()

  const cases = [
    {
      input: '0',
      inflow: '$0.00',
      npv: '\u2212$100.00',
      delta: '\u2212$100.00',
      arithmetic: '$0.00 \u00F7 1.10 \u2212 $100.00 = \u2212$100.00',
      outcome: 'negative',
      rounded: false,
      explanationPart: 'falling $100.00 short',
    },
    {
      input: '99',
      inflow: '$99.00',
      npv: '\u2212$10.00',
      delta: '\u2212$10.00',
      arithmetic: '$99.00 \u00F7 1.10 \u2212 $100.00 = \u2212$10.00',
      outcome: 'negative',
      rounded: false,
      explanationPart: 'falling $10.00 short',
    },
    {
      input: '110',
      inflow: '$110.00',
      npv: '$0.00',
      delta: '$0.00',
      arithmetic: '$110.00 \u00F7 1.10 \u2212 $100.00 = $0.00',
      outcome: 'breakeven',
      rounded: false,
      explanationPart: 'breaking even',
    },
    {
      input: '121',
      inflow: '$121.00',
      npv: '$10.00',
      delta: '+$10.00',
      arithmetic: '$121.00 \u00F7 1.10 \u2212 $100.00 = $10.00',
      outcome: 'positive',
      rounded: false,
      explanationPart: 'exceeding the $100.00 outlay by $10.00',
    },
    {
      input: '121.01',
      inflow: '$121.01',
      npv: '$10.01',
      delta: '+$10.01',
      arithmetic: '$121.01 \u00F7 1.10 \u2212 $100.00 = $10.01',
      outcome: 'positive',
      rounded: true,
      explanationPart: 'exceeding the $100.00 outlay by $10.01',
    },
    {
      input: '132',
      inflow: '$132.00',
      npv: '$20.00',
      delta: '+$20.00',
      arithmetic: '$132.00 \u00F7 1.10 \u2212 $100.00 = $20.00',
      outcome: 'positive',
      rounded: false,
      explanationPart: 'exceeding the $100.00 outlay by $20.00',
    },
    {
      input: '250.00',
      inflow: '$250.00',
      npv: '$127.27',
      delta: '+$127.27',
      arithmetic: '$250.00 \u00F7 1.10 \u2212 $100.00 = $127.27',
      outcome: 'positive',
      rounded: true,
      explanationPart: 'exceeding the $100.00 outlay by $127.27',
    },
  ]

  for (const c of cases) {
    const res = demo.evaluateDemoInflowInput(c.input)
    assert.equal(res.ok, true, `Expected input "${c.input}" to succeed`)
    assert.equal(res.value.formattedInflow, c.inflow)
    assert.equal(res.value.formattedNpv, c.npv)
    assert.equal(res.value.formattedSignedDelta, c.delta)
    assert.equal(res.value.arithmeticExpression, c.arithmetic)
    assert.equal(res.value.outcome, c.outcome)
    assert.equal(res.value.inflowExactRounded, c.rounded)
    assert.match(res.value.explanation, new RegExp(c.explanationPart.replace(/\$/g, '\\$')))
    // Never use percentage change from zero baseline, negative zero, or NaN
    assert.equal(res.value.formattedSignedDelta.includes('%'), false)
    assert.equal(res.value.formattedNpv.includes('\u2212$0.00'), false)
    assert.equal(res.value.formattedNpv.includes('NaN'), false)
  }

  // Accepts leading decimal point and whitespace cleanly
  const leadingDot = demo.evaluateDemoInflowInput('  .50  ')
  assert.equal(leadingDot.ok, true)
  assert.equal(leadingDot.value.formattedInflow, '$0.50')
  assert.equal(leadingDot.value.formattedNpv, '\u2212$99.55')

  // Baseline stays fixed at $100 outlay, 10%, $110 inflow -> $0.00 NPV
  assert.equal(demo.DEMO_BASELINE_RESULT.formattedOutlay, '$100.00')
  assert.equal(demo.DEMO_BASELINE_RESULT.formattedInflow, '$110.00')
  assert.equal(demo.DEMO_BASELINE_RESULT.formattedNpv, '$0.00')
  assert.equal(demo.formatCentsUsd(0n, { explicitPlus: true }), '$0.00')
})

test('one-year NPV demo rejects blank, malformed, excess-precision, and out-of-range inputs', async () => {
  const demo = await loadNpvDemo()

  const invalidCases = [
    ['', 'blank'],
    ['   ', 'blank'],
    ['abc', 'invalid_format'],
    ['NaN', 'invalid_format'],
    ['Infinity', 'invalid_format'],
    ['1e2', 'invalid_format'],
    ['121.', 'invalid_format'],
    ['.', 'invalid_format'],
    ['$121', 'invalid_format'],
    ['121.005', 'excess_precision'],
    ['121.000', 'excess_precision'],
    ['-1', 'out_of_range'],
    ['-0.01', 'out_of_range'],
    ['250.01', 'out_of_range'],
    ['500', 'out_of_range'],
  ]

  for (const [raw, expectedCode] of invalidCases) {
    const res = demo.evaluateDemoInflowInput(raw)
    assert.equal(res.ok, false, `Expected "${raw}" to fail validation`)
    assert.equal(res.code, expectedCode, `Expected "${raw}" to fail with ${expectedCode}, got ${res.code}`)
    assert.ok(res.error.length > 0)
  }

  assert.throws(() => demo.calculateOneYearNpvDemo(-1n), RangeError)
  assert.throws(() => demo.calculateOneYearNpvDemo(25001n), RangeError)
})

test('homepage NPV demo stays strictly in-memory with zero storage, network, or account dependencies', () => {
  const helperSrc = readFileSync(path.join(ROOT, 'frontend/src/utils/npvDemo.ts'), 'utf8')
  const componentSrc = readFileSync(
    path.join(ROOT, 'frontend/src/components/landing/NpvInteractiveExample.tsx'),
    'utf8'
  )

  for (const forbidden of [
    /\bfetch\s*\(/,
    /\baxios\b/,
    /localStorage/,
    /sessionStorage/,
    /indexedDB/,
    /document\.cookie/,
    /supabase/i,
    /@\/services\/api/,
    /@\/adapters\//,
    /useAuth/,
  ]) {
    assert.doesNotMatch(helperSrc, forbidden, `npvDemo.ts must not reference ${forbidden}`)
    assert.doesNotMatch(
      componentSrc,
      forbidden,
      `NpvInteractiveExample.tsx must not reference ${forbidden}`
    )
  }

  assert.match(componentSrc, /Illustrative example\. Changes stay on this page\./)
  assert.match(componentSrc, /to="\/login"/)
  assert.match(componentSrc, /https:\/\/github\.com\/matrixminer07\/NexaCliniQ/)
  assert.match(componentSrc, /View source/)
  assert.match(componentSrc, /Reset example/)
})
