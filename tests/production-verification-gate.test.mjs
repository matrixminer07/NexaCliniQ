import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import {
  APPROVED_PRODUCTION_ORIGIN,
  REQUIRED_WRITE_CONFIRMATION,
  formatSafeResultLine,
  validateCredentialSet,
  validateLiveTestGate,
  validateWorkflowInputs,
  verifyLiveTestEvidence,
} from './e2e/live/productionVerificationGate.mjs'

const require = createRequire(import.meta.url)
const SafeLiveReporter = require('./e2e/live/safeLiveReporter.cjs')

function makePassingEvidence(testId = 'LIVE-01', overrides = {}) {
  return {
    schemaVersion: 1,
    runStatus: 'passed',
    tests: [
      {
        testId,
        projectName: 'live-chromium',
        expectedStatus: 'passed',
        attempts: [
          {
            retry: 0,
            status: 'passed',
            durationMs: 1420,
            diagnosticCategory: 'none',
          },
        ],
        ...overrides,
      },
    ],
  }
}

test('validateWorkflowInputs enforces main branch, auth/full modes, and exact RUN-WRITE-TESTS phrase without echoing input', () => {
  // Valid auth mode (blank confirmation)
  assert.deepEqual(
    validateWorkflowInputs({ ref: 'refs/heads/main', mode: 'auth', confirmation: '' }),
    { ok: true, mode: 'auth', writesAuthorized: false }
  )

  // Auth mode rejects non-blank confirmation
  const authWithConfirm = validateWorkflowInputs({
    ref: 'refs/heads/main',
    mode: 'auth',
    confirmation: 'RUN-WRITE-TESTS',
  })
  assert.equal(authWithConfirm.ok, false)
  assert.equal(authWithConfirm.failureCode, 'UNEXPECTED_CONFIRMATION_IN_AUTH_MODE')

  // Full mode rejects blank or wrong confirmation without echoing secret-like values
  const sensitiveMistake = 'super-secret-accident-123'
  const fullMissing = validateWorkflowInputs({
    ref: 'refs/heads/main',
    mode: 'full',
    confirmation: '',
  })
  assert.equal(fullMissing.ok, false)
  assert.equal(fullMissing.failureCode, 'MISSING_OR_INVALID_WRITE_CONFIRMATION')

  const fullWrong = validateWorkflowInputs({
    ref: 'refs/heads/main',
    mode: 'full',
    confirmation: sensitiveMistake,
  })
  assert.equal(fullWrong.ok, false)
  assert.equal(fullWrong.failureCode, 'MISSING_OR_INVALID_WRITE_CONFIRMATION')
  assert.equal(fullWrong.message.includes(sensitiveMistake), false)

  // Full mode accepts exact confirmation phrase
  assert.deepEqual(
    validateWorkflowInputs({
      ref: 'refs/heads/main',
      mode: 'full',
      confirmation: REQUIRED_WRITE_CONFIRMATION,
    }),
    { ok: true, mode: 'full', writesAuthorized: true }
  )

  // Non-main branch rejected
  const nonMain = validateWorkflowInputs({
    ref: 'refs/heads/feature-branch',
    mode: 'auth',
    confirmation: '',
  })
  assert.equal(nonMain.ok, false)
  assert.equal(nonMain.failureCode, 'NON_MAIN_BRANCH')

  // Invalid mode rejected
  const badMode = validateWorkflowInputs({
    ref: 'refs/heads/main',
    mode: 'custom',
    confirmation: '',
  })
  assert.equal(badMode.ok, false)
  assert.equal(badMode.failureCode, 'INVALID_MODE')
})

test('validateCredentialSet enforces non-blank pairs, distinct normalized researcher emails, and never echoes secrets', () => {
  const missingPrimary = validateCredentialSet({ mode: 'auth' })
  assert.equal(missingPrimary.ok, false)
  assert.equal(missingPrimary.failureCode, 'MISSING_PRIMARY_CREDENTIALS')

  const incompletePrimary = validateCredentialSet({
    mode: 'auth',
    primaryEmail: 'qa1@example.com',
    primaryPassword: '   ',
  })
  assert.equal(incompletePrimary.ok, false)
  assert.equal(incompletePrimary.failureCode, 'INCOMPLETE_PRIMARY_CREDENTIAL_PAIR')

  // Auth mode succeeds with only primary credentials
  assert.deepEqual(
    validateCredentialSet({
      mode: 'auth',
      primaryEmail: 'qa1@example.com',
      primaryPassword: 'synthetic-pass-1',
    }),
    { ok: true, mode: 'auth', validatedPairs: 1 }
  )

  // Full mode rejects missing or incomplete secondary pair
  const missingSecond = validateCredentialSet({
    mode: 'full',
    primaryEmail: 'qa1@example.com',
    primaryPassword: 'synthetic-pass-1',
  })
  assert.equal(missingSecond.ok, false)
  assert.equal(missingSecond.failureCode, 'MISSING_SECOND_CREDENTIALS')

  const incompleteSecond = validateCredentialSet({
    mode: 'full',
    primaryEmail: 'qa1@example.com',
    primaryPassword: 'synthetic-pass-1',
    secondEmail: 'qa2@example.com',
    secondPassword: '',
  })
  assert.equal(incompleteSecond.ok, false)
  assert.equal(incompleteSecond.failureCode, 'INCOMPLETE_SECOND_CREDENTIAL_PAIR')

  // Full mode rejects identical normalized emails
  const duplicateEmails = validateCredentialSet({
    mode: 'full',
    primaryEmail: 'Researcher1@Example.com ',
    primaryPassword: 'synthetic-pass-1',
    secondEmail: ' researcher1@example.com',
    secondPassword: 'synthetic-pass-2',
  })
  assert.equal(duplicateEmails.ok, false)
  assert.equal(duplicateEmails.failureCode, 'IDENTICAL_RESEARCHER_EMAILS')
  assert.equal(JSON.stringify(duplicateEmails).includes('Researcher1'), false)
  assert.equal(JSON.stringify(duplicateEmails).includes('synthetic-pass'), false)

  // Full mode accepts two distinct valid pairs
  const validFull = validateCredentialSet({
    mode: 'full',
    primaryEmail: 'qa1@example.com',
    primaryPassword: 'synthetic-pass-1',
    secondEmail: 'qa2@example.com',
    secondPassword: 'synthetic-pass-2',
  })
  assert.deepEqual(validFull, { ok: true, mode: 'full', validatedPairs: 2 })
})

test('validateLiveTestGate blocks writes in auth mode, requires LIVE-01 pass before writes, and enforces approved origin', () => {
  // Auth path cannot enable writes on LIVE-01
  const live01WithWrites = validateLiveTestGate({
    testId: 'LIVE-01',
    mode: 'auth',
    baseUrl: APPROVED_PRODUCTION_ORIGIN,
    allowLiveWrites: 'true',
  })
  assert.equal(live01WithWrites.ok, false)
  assert.equal(live01WithWrites.failureCode, 'WRITES_MUST_BE_DISABLED_FOR_LIVE_01')

  // LIVE-02 blocked in auth mode even if writes flag attempted
  const live02InAuth = validateLiveTestGate({
    testId: 'LIVE-02',
    mode: 'auth',
    baseUrl: APPROVED_PRODUCTION_ORIGIN,
    allowLiveWrites: 'true',
    live01Passed: true,
  })
  assert.equal(live02InAuth.ok, false)
  assert.equal(live02InAuth.failureCode, 'WRITE_TEST_BLOCKED_IN_AUTH_MODE')

  // LIVE-02 blocked in full mode if LIVE-01 has not passed in same run
  const live02WithoutLive01 = validateLiveTestGate({
    testId: 'LIVE-02',
    mode: 'full',
    baseUrl: APPROVED_PRODUCTION_ORIGIN,
    allowLiveWrites: 'true',
    live01Passed: false,
  })
  assert.equal(live02WithoutLive01.ok, false)
  assert.equal(live02WithoutLive01.failureCode, 'PRIOR_LIVE_01_PASS_REQUIRED')

  // Unapproved origin rejected
  const badOrigin = validateLiveTestGate({
    testId: 'LIVE-01',
    mode: 'auth',
    baseUrl: 'https://preview.example.com',
    allowLiveWrites: 'false',
  })
  assert.equal(badOrigin.ok, false)
  assert.equal(badOrigin.failureCode, 'UNAPPROVED_BASE_URL')

  // Valid LIVE-01 and LIVE-04 gates pass
  assert.equal(
    validateLiveTestGate({
      testId: 'LIVE-01',
      mode: 'full',
      baseUrl: APPROVED_PRODUCTION_ORIGIN,
      allowLiveWrites: 'false',
    }).ok,
    true
  )
  assert.equal(
    validateLiveTestGate({
      testId: 'LIVE-04',
      mode: 'full',
      baseUrl: APPROVED_PRODUCTION_ORIGIN,
      allowLiveWrites: 'true',
      live01Passed: true,
    }).ok,
    true
  )
})

test('verifyLiveTestEvidence accepts exact single passing live-chromium attempt and rejects zero, skip, fail, retry, unexpected ID, timeout, and malformed inputs', () => {
  // 1. Valid pass
  const passed = verifyLiveTestEvidence({
    rawEvidence: JSON.stringify(makePassingEvidence('LIVE-01')),
    expectedTestId: 'LIVE-01',
    childExitCode: 0,
  })
  assert.equal(passed.ok, true)
  assert.equal(passed.testId, 'LIVE-01')
  assert.equal(passed.attemptsCount, 1)
  assert.match(formatSafeResultLine(passed), /test=LIVE-01.*result=PASSED.*attempts=1/)

  // 2. Zero matching tests
  const zero = verifyLiveTestEvidence({
    rawEvidence: { schemaVersion: 1, runStatus: 'passed', tests: [] },
    expectedTestId: 'LIVE-01',
    childExitCode: 0,
  })
  assert.equal(zero.ok, false)
  assert.equal(zero.failureCode, 'ZERO_MATCHING_TESTS')

  // 3. Multiple matching tests
  const multiple = verifyLiveTestEvidence({
    rawEvidence: {
      schemaVersion: 1,
      runStatus: 'passed',
      tests: [makePassingEvidence('LIVE-01').tests[0], makePassingEvidence('LIVE-02').tests[0]],
    },
    expectedTestId: 'LIVE-01',
    childExitCode: 0,
  })
  assert.equal(multiple.ok, false)
  assert.equal(multiple.failureCode, 'MULTIPLE_MATCHING_TESTS')

  // 4. Skipped test (even with childExitCode === 0)
  const skipped = verifyLiveTestEvidence({
    rawEvidence: makePassingEvidence('LIVE-02', {
      attempts: [{ retry: 0, status: 'skipped', durationMs: 0, diagnosticCategory: 'skipped' }],
    }),
    expectedTestId: 'LIVE-02',
    childExitCode: 0,
  })
  assert.equal(skipped.ok, false)
  assert.equal(skipped.failureCode, 'TEST_SKIPPED')

  // 5. Failed test
  const failed = verifyLiveTestEvidence({
    rawEvidence: {
      schemaVersion: 1,
      runStatus: 'failed',
      tests: [
        makePassingEvidence('LIVE-03', {
          attempts: [
            { retry: 0, status: 'failed', durationMs: 900, diagnosticCategory: 'isolation_or_rls_failure' },
          ],
        }).tests[0],
      ],
    },
    expectedTestId: 'LIVE-03',
    childExitCode: 1,
  })
  assert.equal(failed.ok, false)
  assert.equal(failed.failureCode, 'TEST_FAILED')

  // 6. Expected failure (test.fail()) rejected
  const expectedFail = verifyLiveTestEvidence({
    rawEvidence: makePassingEvidence('LIVE-01', { expectedStatus: 'failed' }),
    expectedTestId: 'LIVE-01',
    childExitCode: 0,
  })
  assert.equal(expectedFail.ok, false)
  assert.equal(expectedFail.failureCode, 'UNEXPECTED_EXPECTED_STATUS')

  // 7. Unexpected test ID
  const wrongId = verifyLiveTestEvidence({
    rawEvidence: makePassingEvidence('LIVE-02'),
    expectedTestId: 'LIVE-01',
    childExitCode: 0,
  })
  assert.equal(wrongId.ok, false)
  assert.equal(wrongId.failureCode, 'UNEXPECTED_TEST_ID')

  // 8. Wrong project
  const wrongProject = verifyLiveTestEvidence({
    rawEvidence: makePassingEvidence('LIVE-01', { projectName: 'chromium-desktop' }),
    expectedTestId: 'LIVE-01',
    childExitCode: 0,
  })
  assert.equal(wrongProject.ok, false)
  assert.equal(wrongProject.failureCode, 'WRONG_PROJECT')

  // 9. Retry detected (2 attempts or retry > 0)
  const retriedTwoAttempts = verifyLiveTestEvidence({
    rawEvidence: makePassingEvidence('LIVE-04', {
      attempts: [
        { retry: 0, status: 'failed', durationMs: 800, diagnosticCategory: 'timeout' },
        { retry: 1, status: 'passed', durationMs: 1200, diagnosticCategory: 'none' },
      ],
    }),
    expectedTestId: 'LIVE-04',
    childExitCode: 0,
  })
  assert.equal(retriedTwoAttempts.ok, false)
  assert.equal(retriedTwoAttempts.failureCode, 'RETRY_DETECTED')

  const retriedNonZeroIndex = verifyLiveTestEvidence({
    rawEvidence: makePassingEvidence('LIVE-04', {
      attempts: [{ retry: 1, status: 'passed', durationMs: 1200, diagnosticCategory: 'none' }],
    }),
    expectedTestId: 'LIVE-04',
    childExitCode: 0,
  })
  assert.equal(retriedNonZeroIndex.ok, false)
  assert.equal(retriedNonZeroIndex.failureCode, 'RETRY_DETECTED')

  // 10. Timeout & interruption
  const timedOut = verifyLiveTestEvidence({
    rawEvidence: makePassingEvidence('LIVE-04', {
      attempts: [{ retry: 0, status: 'timedOut', durationMs: 120000, diagnosticCategory: 'timeout' }],
    }),
    expectedTestId: 'LIVE-04',
    childExitCode: 1,
  })
  assert.equal(timedOut.ok, false)
  assert.equal(timedOut.failureCode, 'TEST_TIMED_OUT')

  // 11. Malformed JSON & malformed schema
  const badJson = verifyLiveTestEvidence({
    rawEvidence: '{not valid json',
    expectedTestId: 'LIVE-01',
    childExitCode: 0,
  })
  assert.equal(badJson.ok, false)
  assert.equal(badJson.failureCode, 'MALFORMED_EVIDENCE_JSON')

  const badSchema = verifyLiveTestEvidence({
    rawEvidence: { schemaVersion: 99, tests: 'nope' },
    expectedTestId: 'LIVE-01',
    childExitCode: 0,
  })
  assert.equal(badSchema.ok, false)
  assert.equal(badSchema.failureCode, 'MALFORMED_EVIDENCE_SCHEMA')

  // 12. Non-zero runner exit code fails even if JSON says passed
  const badExit = verifyLiveTestEvidence({
    rawEvidence: makePassingEvidence('LIVE-01'),
    expectedTestId: 'LIVE-01',
    childExitCode: 1,
  })
  assert.equal(badExit.ok, false)
  assert.equal(badExit.failureCode, 'NON_ZERO_RUNNER_EXIT')
})

test('SafeLiveReporter strips raw error messages, emails, passwords, tokens, and signed URLs from written evidence', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexacliniq-reporter-test-'))
  const evidencePath = path.join(tmpDir, 'evidence.json')
  const prevEnv = process.env.LIVE_EVIDENCE_FILE
  process.env.LIVE_EVIDENCE_FILE = evidencePath

  try {
    const reporter = new SafeLiveReporter()
    const fakeSecretEmail = 'private-researcher@example.org'
    const fakeToken = 'eyJhbGciOiJIUzI1NiJ9.supersecretpayload.signature'
    const fakeSignedUrl = 'https://proj.supabase.co/storage/v1/object/sign/reports/user/file.json?token=xyz123'

    reporter.onTestEnd(
      {
        id: 't-1',
        title: 'LIVE-04: opt-in live financial verification',
        expectedStatus: 'passed',
        parent: { project: () => ({ name: 'live-chromium' }) },
      },
      {
        status: 'failed',
        retry: 0,
        duration: 4512.7,
        error: {
          message: `Download SHA-256 mismatch for ${fakeSecretEmail} token=${fakeToken} url=${fakeSignedUrl}`,
        },
      }
    )
    reporter.onEnd({ status: 'failed' })

    const rawWritten = fs.readFileSync(evidencePath, 'utf8')
    assert.equal(rawWritten.includes(fakeSecretEmail), false)
    assert.equal(rawWritten.includes(fakeToken), false)
    assert.equal(rawWritten.includes(fakeSignedUrl), false)
    assert.equal(rawWritten.includes('xyz123'), false)

    const parsed = JSON.parse(rawWritten)
    assert.equal(parsed.schemaVersion, 1)
    assert.equal(parsed.runStatus, 'failed')
    assert.equal(parsed.tests.length, 1)
    assert.equal(parsed.tests[0].testId, 'LIVE-04')
    assert.equal(parsed.tests[0].projectName, 'live-chromium')
    assert.equal(parsed.tests[0].attempts[0].diagnosticCategory, 'download_or_integrity_failure')
  } finally {
    if (prevEnv === undefined) {
      delete process.env.LIVE_EVIDENCE_FILE
    } else {
      process.env.LIVE_EVIDENCE_FILE = prevEnv
    }
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('.github/workflows/production-verification.yml enforces manual main-only dispatch, secret scoping, and zero unsafe bypasses', () => {
  const workflowPath = path.resolve('.github/workflows/production-verification.yml')
  const yaml = fs.readFileSync(workflowPath, 'utf8')

  assert.match(yaml, /^name:\s*NexaCliniQ Production Verification\s*$/m)
  assert.match(yaml, /workflow_dispatch:/)
  assert.equal(/^\s*(push|pull_request|schedule|deployment):/m.test(yaml), false)
  assert.match(yaml, /contents:\s*read/)
  assert.equal(/(write-all|id-token:\s*write|packages:\s*write|contents:\s*write)/i.test(yaml), false)
  assert.match(yaml, /cancel-in-progress:\s*false/)
  assert.match(yaml, /environment:\s*production-qa/)
  assert.match(yaml, /if:\s*github\.ref == 'refs\/heads\/main'/)
  assert.match(yaml, /ref:\s*\$\{\{\s*github\.sha\s*\}\}/)
  assert.match(yaml, /persist-credentials:\s*false/)
  assert.match(yaml, /E2E_BASE_URL:\s*"https:\/\/nexa-clini-q\.vercel\.app"/)

  // Never use unsafe bypasses, artifact uploads, or forbidden privileged secrets
  assert.equal(yaml.includes('--pass-with-no-tests'), false)
  assert.equal(yaml.includes('continue-on-error'), false)
  assert.equal(yaml.includes('upload-artifact'), false)
  assert.equal(yaml.includes('GITHUB_ENV'), false)
  assert.equal(yaml.includes('SUPABASE_SERVICE_ROLE_KEY'), false)
  assert.equal(yaml.includes('SUPABASE_DB_PASSWORD'), false)
  assert.equal(yaml.includes('SUPABASE_ACCESS_TOKEN'), false)
  assert.equal(/VITE_[A-Z0-9_]*\s*:\s*\$\{\{\s*secrets\./.test(yaml), false)

  // Never interpolate ${{ inputs.* }} directly inside shell run: blocks
  const runBlocks = yaml.split(/^\s*run:\s*\|/m).slice(1)
  assert.ok(runBlocks.length >= 6)
  for (const block of runBlocks) {
    const body = block.split(/^\s*-\s+name:/m)[0]
    assert.equal(body.includes('${{ inputs.'), false, 'Must not interpolate inputs.* directly in shell run block')
    assert.equal(body.includes('${{ secrets.'), false, 'Must not interpolate secrets.* directly in shell run block')
  }

  // Sequential gating: LIVE-02 -> LIVE-03 -> LIVE-04 all require prior steps' outputs.passed == 'true'
  assert.match(yaml, /steps\.live_01\.outputs\.passed == 'true'/)
  assert.match(yaml, /steps\.live_02\.outputs\.passed == 'true'/)
  assert.match(yaml, /steps\.live_03\.outputs\.passed == 'true'/)
  assert.match(yaml, /inputs\.confirmation == 'RUN-WRITE-TESTS'/)
})
