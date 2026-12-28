import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const APPROVED_PRODUCTION_ORIGIN = 'https://nexa-clini-q.vercel.app'
export const REQUIRED_WRITE_CONFIRMATION = 'RUN-WRITE-TESTS'
export const ALLOWED_MODES = Object.freeze(['auth', 'full'])
export const ALLOWED_LIVE_TEST_IDS = Object.freeze(['LIVE-01', 'LIVE-02', 'LIVE-03', 'LIVE-04'])
export const EXPECTED_LIVE_PROJECT = 'live-chromium'

const SAFE_DIAGNOSTIC_CATEGORIES = new Set([
  'none',
  'skipped',
  'timeout',
  'interrupted',
  'cleanup_failure',
  'origin_mismatch',
  'download_or_integrity_failure',
  'isolation_or_rls_failure',
  'role_or_access_failure',
  'auth_or_session_failure',
  'financial_rpc_failure',
  'assertion_or_runtime_failure',
])

/**
 * Validates workflow dispatch branch, mode, and confirmation phrase without ever echoing
 * the raw confirmation value (in case an operator accidentally enters sensitive text).
 */
export function validateWorkflowInputs({ ref, mode, confirmation = '' }) {
  if (ref !== 'refs/heads/main') {
    return {
      ok: false,
      failureCode: 'NON_MAIN_BRANCH',
      message: 'Production verification is strictly restricted to refs/heads/main.',
    }
  }

  if (typeof mode !== 'string' || !ALLOWED_MODES.includes(mode)) {
    return {
      ok: false,
      failureCode: 'INVALID_MODE',
      message: 'Input mode must be either "auth" or "full".',
    }
  }

  if (typeof confirmation !== 'string') {
    return {
      ok: false,
      failureCode: 'INVALID_CONFIRMATION_TYPE',
      message: 'Input confirmation must be a plain string.',
    }
  }

  if (mode === 'auth') {
    if (confirmation !== '') {
      return {
        ok: false,
        failureCode: 'UNEXPECTED_CONFIRMATION_IN_AUTH_MODE',
        message: 'Leave confirmation blank when running in auth mode.',
      }
    }
    return {
      ok: true,
      mode: 'auth',
      writesAuthorized: false,
    }
  }

  // mode === 'full'
  if (confirmation !== REQUIRED_WRITE_CONFIRMATION) {
    return {
      ok: false,
      failureCode: 'MISSING_OR_INVALID_WRITE_CONFIRMATION',
      message: `Full mode requires confirmation to match "${REQUIRED_WRITE_CONFIRMATION}" exactly.`,
    }
  }

  return {
    ok: true,
    mode: 'full',
    writesAuthorized: true,
  }
}

/**
 * Validates required researcher credential pairs without ever logging or returning values.
 */
export function validateCredentialSet({
  mode,
  primaryEmail = '',
  primaryPassword = '',
  secondEmail = '',
  secondPassword = '',
}) {
  if (typeof mode !== 'string' || !ALLOWED_MODES.includes(mode)) {
    return {
      ok: false,
      failureCode: 'INVALID_MODE',
      message: 'Credential validation requires mode "auth" or "full".',
    }
  }

  const pEmail = typeof primaryEmail === 'string' ? primaryEmail.trim() : ''
  const pPass = typeof primaryPassword === 'string' ? primaryPassword.trim() : ''

  if (!pEmail && !pPass) {
    return {
      ok: false,
      failureCode: 'MISSING_PRIMARY_CREDENTIALS',
      message: 'Both E2E_TEST_EMAIL and E2E_TEST_PASSWORD must be configured in production-qa.',
    }
  }

  if (!pEmail || !pPass) {
    return {
      ok: false,
      failureCode: 'INCOMPLETE_PRIMARY_CREDENTIAL_PAIR',
      message: 'Primary researcher credential pair is incomplete (email and password are both required).',
    }
  }

  if (!pEmail.includes('@') || pEmail.includes(' ')) {
    return {
      ok: false,
      failureCode: 'MALFORMED_PRIMARY_EMAIL',
      message: 'E2E_TEST_EMAIL must be a valid email address without spaces.',
    }
  }

  if (mode === 'auth') {
    return {
      ok: true,
      mode: 'auth',
      validatedPairs: 1,
    }
  }

  const sEmail = typeof secondEmail === 'string' ? secondEmail.trim() : ''
  const sPass = typeof secondPassword === 'string' ? secondPassword.trim() : ''

  if (!sEmail && !sPass) {
    return {
      ok: false,
      failureCode: 'MISSING_SECOND_CREDENTIALS',
      message:
        'Full mode requires both E2E_SECOND_USER_EMAIL and E2E_SECOND_USER_PASSWORD in production-qa.',
    }
  }

  if (!sEmail || !sPass) {
    return {
      ok: false,
      failureCode: 'INCOMPLETE_SECOND_CREDENTIAL_PAIR',
      message:
        'Secondary researcher credential pair is incomplete (email and password are both required in full mode).',
    }
  }

  if (!sEmail.includes('@') || sEmail.includes(' ')) {
    return {
      ok: false,
      failureCode: 'MALFORMED_SECOND_EMAIL',
      message: 'E2E_SECOND_USER_EMAIL must be a valid email address without spaces.',
    }
  }

  if (pEmail.toLowerCase() === sEmail.toLowerCase()) {
    return {
      ok: false,
      failureCode: 'IDENTICAL_RESEARCHER_EMAILS',
      message:
        'E2E_TEST_EMAIL and E2E_SECOND_USER_EMAIL must be two distinct researcher accounts.',
    }
  }

  return {
    ok: true,
    mode: 'full',
    validatedPairs: 2,
  }
}

/**
 * Validates step-level execution guards before running any individual live test.
 */
export function validateLiveTestGate({
  testId,
  mode,
  baseUrl,
  allowLiveWrites,
  live01Passed = false,
}) {
  if (!ALLOWED_LIVE_TEST_IDS.includes(testId)) {
    return {
      ok: false,
      failureCode: 'INVALID_TEST_ID',
      message: 'Selected test ID is not on the LIVE-01..LIVE-04 allowlist.',
    }
  }

  if (!ALLOWED_MODES.includes(mode)) {
    return {
      ok: false,
      failureCode: 'INVALID_MODE',
      message: 'Execution mode must be "auth" or "full".',
    }
  }

  if (baseUrl !== APPROVED_PRODUCTION_ORIGIN) {
    return {
      ok: false,
      failureCode: 'UNAPPROVED_BASE_URL',
      message: `E2E_BASE_URL must match the hardcoded approved origin (${APPROVED_PRODUCTION_ORIGIN}).`,
    }
  }

  if (testId === 'LIVE-01') {
    if (allowLiveWrites !== 'false') {
      return {
        ok: false,
        failureCode: 'WRITES_MUST_BE_DISABLED_FOR_LIVE_01',
        message: 'LIVE-01 must always execute with E2E_ALLOW_LIVE_WRITES=false.',
      }
    }
    return { ok: true }
  }

  // LIVE-02, LIVE-03, LIVE-04
  if (mode !== 'full') {
    return {
      ok: false,
      failureCode: 'WRITE_TEST_BLOCKED_IN_AUTH_MODE',
      message: `${testId} cannot execute in auth mode.`,
    }
  }

  if (allowLiveWrites !== 'true') {
    return {
      ok: false,
      failureCode: 'WRITE_OPT_IN_NOT_ENABLED',
      message: `${testId} requires E2E_ALLOW_LIVE_WRITES=true on a confirmed full run.`,
    }
  }

  if (!live01Passed) {
    return {
      ok: false,
      failureCode: 'PRIOR_LIVE_01_PASS_REQUIRED',
      message: `${testId} requires a fresh LIVE-01 pass in the same workflow run.`,
    }
  }

  return { ok: true }
}

/**
 * Strict machine-readable validator for SafeLiveReporter output.
 * Requires:
 *  - valid schemaVersion === 1 object
 *  - childExitCode === 0 (if supplied)
 *  - runStatus === 'passed'
 *  - exactly 1 matching test in live-chromium with testId === expectedTestId
 *  - expectedStatus === 'passed'
 *  - exactly 1 completed attempt with retry === 0 and actual status === 'passed'
 */
export function verifyLiveTestEvidence({
  rawEvidence,
  expectedTestId,
  expectedProject = EXPECTED_LIVE_PROJECT,
  childExitCode = 0,
}) {
  if (!ALLOWED_LIVE_TEST_IDS.includes(expectedTestId)) {
    return {
      ok: false,
      testId: 'UNEXPECTED_TEST_ID',
      projectName: expectedProject,
      expectedStatus: 'unknown',
      actualStatus: 'unknown',
      attemptsCount: 0,
      durationMs: 0,
      diagnosticCategory: 'assertion_or_runtime_failure',
      failureCode: 'INVALID_EXPECTED_TEST_ID',
    }
  }

  let parsed = rawEvidence
  if (typeof rawEvidence === 'string') {
    try {
      parsed = JSON.parse(rawEvidence)
    } catch {
      return {
        ok: false,
        testId: expectedTestId,
        projectName: expectedProject,
        expectedStatus: 'unknown',
        actualStatus: 'unknown',
        attemptsCount: 0,
        durationMs: 0,
        diagnosticCategory: 'assertion_or_runtime_failure',
        failureCode: 'MALFORMED_EVIDENCE_JSON',
      }
    }
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    parsed.schemaVersion !== 1 ||
    !Array.isArray(parsed.tests)
  ) {
    return {
      ok: false,
      testId: expectedTestId,
      projectName: expectedProject,
      expectedStatus: 'unknown',
      actualStatus: 'unknown',
      attemptsCount: 0,
      durationMs: 0,
      diagnosticCategory: 'assertion_or_runtime_failure',
      failureCode: 'MALFORMED_EVIDENCE_SCHEMA',
    }
  }

  if (parsed.tests.length === 0) {
    return {
      ok: false,
      testId: expectedTestId,
      projectName: expectedProject,
      expectedStatus: 'unknown',
      actualStatus: 'missing',
      attemptsCount: 0,
      durationMs: 0,
      diagnosticCategory: 'assertion_or_runtime_failure',
      failureCode: 'ZERO_MATCHING_TESTS',
    }
  }

  if (parsed.tests.length > 1) {
    return {
      ok: false,
      testId: expectedTestId,
      projectName: expectedProject,
      expectedStatus: 'unknown',
      actualStatus: 'multiple',
      attemptsCount: parsed.tests.length,
      durationMs: 0,
      diagnosticCategory: 'assertion_or_runtime_failure',
      failureCode: 'MULTIPLE_MATCHING_TESTS',
    }
  }

  const testEntry = parsed.tests[0]
  if (!testEntry || typeof testEntry !== 'object' || Array.isArray(testEntry)) {
    return {
      ok: false,
      testId: expectedTestId,
      projectName: expectedProject,
      expectedStatus: 'unknown',
      actualStatus: 'unknown',
      attemptsCount: 0,
      durationMs: 0,
      diagnosticCategory: 'assertion_or_runtime_failure',
      failureCode: 'MALFORMED_TEST_ENTRY',
    }
  }

  const attempts = Array.isArray(testEntry.attempts) ? testEntry.attempts : []
  const lastAttempt = attempts.length > 0 ? attempts[attempts.length - 1] : null
  const actualStatus =
    lastAttempt && typeof lastAttempt.status === 'string' ? lastAttempt.status : 'missing'
  const durationMs =
    lastAttempt &&
    typeof lastAttempt.durationMs === 'number' &&
    Number.isFinite(lastAttempt.durationMs) &&
    lastAttempt.durationMs >= 0
      ? Math.round(lastAttempt.durationMs)
      : 0
  const diagnosticCategory =
    lastAttempt &&
    typeof lastAttempt.diagnosticCategory === 'string' &&
    SAFE_DIAGNOSTIC_CATEGORIES.has(lastAttempt.diagnosticCategory)
      ? lastAttempt.diagnosticCategory
      : 'assertion_or_runtime_failure'

  const baseResult = {
    testId: ALLOWED_LIVE_TEST_IDS.includes(testEntry.testId)
      ? testEntry.testId
      : 'UNEXPECTED_TEST_ID',
    projectName:
      typeof testEntry.projectName === 'string' ? testEntry.projectName : 'unknown-project',
    expectedStatus:
      typeof testEntry.expectedStatus === 'string' ? testEntry.expectedStatus : 'unknown',
    actualStatus,
    attemptsCount: attempts.length,
    durationMs,
    diagnosticCategory,
  }

  if (testEntry.testId !== expectedTestId) {
    return { ...baseResult, ok: false, failureCode: 'UNEXPECTED_TEST_ID' }
  }

  if (testEntry.projectName !== expectedProject) {
    return { ...baseResult, ok: false, failureCode: 'WRONG_PROJECT' }
  }

  if (testEntry.expectedStatus !== 'passed') {
    return { ...baseResult, ok: false, failureCode: 'UNEXPECTED_EXPECTED_STATUS' }
  }

  if (attempts.length === 0) {
    return { ...baseResult, ok: false, failureCode: 'NO_COMPLETED_ATTEMPT' }
  }

  if (attempts.length > 1) {
    return { ...baseResult, ok: false, failureCode: 'RETRY_DETECTED' }
  }

  const attempt = attempts[0]
  if (!attempt || typeof attempt !== 'object' || attempt.retry !== 0) {
    return { ...baseResult, ok: false, failureCode: 'RETRY_DETECTED' }
  }

  if (attempt.status === 'skipped') {
    return { ...baseResult, ok: false, failureCode: 'TEST_SKIPPED' }
  }
  if (attempt.status === 'timedOut') {
    return { ...baseResult, ok: false, failureCode: 'TEST_TIMED_OUT' }
  }
  if (attempt.status === 'interrupted') {
    return { ...baseResult, ok: false, failureCode: 'TEST_INTERRUPTED' }
  }
  if (attempt.status !== 'passed') {
    return { ...baseResult, ok: false, failureCode: 'TEST_FAILED' }
  }

  if (parsed.runStatus === 'interrupted') {
    return { ...baseResult, ok: false, failureCode: 'RUN_INTERRUPTED' }
  }
  if (parsed.runStatus === 'timedout') {
    return { ...baseResult, ok: false, failureCode: 'RUN_TIMED_OUT' }
  }
  if (parsed.runStatus !== 'passed') {
    return { ...baseResult, ok: false, failureCode: 'RUN_STATUS_NOT_PASSED' }
  }

  if (childExitCode !== 0) {
    return { ...baseResult, ok: false, failureCode: 'NON_ZERO_RUNNER_EXIT' }
  }

  return {
    ...baseResult,
    ok: true,
    failureCode: null,
  }
}

/**
 * Formats a safe, allowlisted single-line console record with zero sensitive details.
 */
export function formatSafeResultLine(result) {
  const statusLabel = result.ok ? 'PASSED' : 'FAILED'
  const parts = [
    `[production-verification]`,
    `test=${result.testId}`,
    `project=${result.projectName}`,
    `result=${statusLabel}`,
    `expected=${result.expectedStatus}`,
    `actual=${result.actualStatus}`,
    `attempts=${result.attemptsCount}`,
    `duration_ms=${result.durationMs}`,
    `diagnostic=${result.diagnosticCategory}`,
  ]
  if (result.failureCode) {
    parts.push(`code=${result.failureCode}`)
  }
  return parts.join(' ')
}

function appendGithubOutput(key, value) {
  const outputPath = (process.env.GITHUB_OUTPUT || '').trim()
  if (!outputPath) return
  fs.appendFileSync(outputPath, `${key}=${String(value)}\n`, 'utf8')
}

async function resolveChromiumExecutablePath(chromium) {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  }
  const managedPath = chromium.executablePath()
  if (managedPath && fs.existsSync(managedPath)) {
    return undefined
  }
  const containerShell = '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell'
  if (fs.existsSync(containerShell)) {
    return containerShell
  }
  return undefined
}

async function runPublicSmokeCheck() {
  const baseUrl = (process.env.E2E_BASE_URL || APPROVED_PRODUCTION_ORIGIN)
    .trim()
    .replace(/\/+$/, '')

  if (baseUrl !== APPROVED_PRODUCTION_ORIGIN) {
    console.error(
      `[production-verification] public-smoke FAILED code=UNAPPROVED_BASE_URL expected=${APPROVED_PRODUCTION_ORIGIN}`
    )
    process.exit(1)
  }

  const { chromium, expect } = await import('@playwright/test')
  const executablePath = await resolveChromiumExecutablePath(chromium)
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  })

  try {
    const context = await browser.newContext({
      baseURL: APPROVED_PRODUCTION_ORIGIN,
      storageState: undefined,
      viewport: { width: 1440, height: 900 },
    })
    const page = await context.newPage()

    // 1. Landing hero on approved origin
    const homeResp = await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 25_000 })
    const homeOrigin = new URL(page.url()).origin
    if (!homeResp || homeResp.status() >= 400 || homeOrigin !== APPROVED_PRODUCTION_ORIGIN) {
      throw new Error('HOME_ORIGIN_OR_STATUS_CHECK_FAILED')
    }
    const ready = { timeout: 15_000 }
    try {
      await expect(
        page.getByRole('heading', { level: 1, name: /Plan your next\s+R&D investment/i })
      ).toBeVisible(ready)
      await expect(
        page.locator('video source[src="/videos/intro-hero-landscape-v2.mp4"]')
      ).toHaveCount(1, ready)
    } catch {
      throw new Error('HERO_CONTENT_CHECK_FAILED')
    }

    // 2. Public /login form on approved origin
    const loginResp = await page.goto('/login', { waitUntil: 'domcontentloaded', timeout: 25_000 })
    const loginUrl = new URL(page.url())
    if (
      !loginResp ||
      loginResp.status() >= 400 ||
      loginUrl.origin !== APPROVED_PRODUCTION_ORIGIN ||
      loginUrl.pathname !== '/login'
    ) {
      throw new Error('LOGIN_ORIGIN_OR_STATUS_CHECK_FAILED')
    }

    try {
      await expect(page.getByRole('heading', { name: 'Welcome back', exact: true })).toBeVisible(ready)
      await expect(page.getByLabel('Work email')).toBeVisible(ready)
      await expect(page.getByLabel('Password', { exact: true })).toBeVisible(ready)
      await expect(
        page.getByRole('button', { name: 'Sign in to NexaCliniQ', exact: true })
      ).toBeVisible(ready)
    } catch {
      throw new Error('LOGIN_FORM_CHECK_FAILED')
    }

    const finalLoginUrl = new URL(page.url())
    if (finalLoginUrl.origin !== APPROVED_PRODUCTION_ORIGIN || finalLoginUrl.pathname !== '/login') {
      throw new Error('LOGIN_ORIGIN_OR_STATUS_CHECK_FAILED')
    }

    await context.close()
    console.log(
      `[production-verification] public-smoke PASSED origin=${APPROVED_PRODUCTION_ORIGIN} hero=ok login_form=ok`
    )
    appendGithubOutput('passed', 'true')
  } catch (err) {
    const safeCode =
      err instanceof Error && /^[A-Z0-9_]+$/.test(err.message)
        ? err.message
        : 'PUBLIC_SMOKE_FAILED'
    console.error(`[production-verification] public-smoke FAILED code=${safeCode}`)
    appendGithubOutput('passed', 'false')
    process.exit(1)
  } finally {
    await browser.close()
  }
}

function runSingleLiveTest(testId) {
  const mode = (process.env.VERIFICATION_MODE || '').trim()
  const baseUrl = (process.env.E2E_BASE_URL || '').trim().replace(/\/+$/, '')
  const allowLiveWrites = (process.env.E2E_ALLOW_LIVE_WRITES || '').trim()
  const live01Passed = process.env.LIVE_01_PASSED === 'true'

  const gateCheck = validateLiveTestGate({
    testId,
    mode,
    baseUrl,
    allowLiveWrites,
    live01Passed,
  })

  if (!gateCheck.ok) {
    console.error(
      `[production-verification] test=${testId} result=FAILED code=${gateCheck.failureCode}`
    )
    appendGithubOutput('passed', 'false')
    appendGithubOutput('status', gateCheck.failureCode)
    process.exit(1)
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexacliniq-live-'))
  fs.chmodSync(tmpDir, 0o700)
  const evidenceFile = path.join(tmpDir, 'evidence.json')

  let childExitCode = 1
  let rawEvidence = null
  try {
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'
    const child = spawnSync(
      npmCmd,
      [
        'run',
        'test:e2e:live',
        '--',
        '--grep',
        `${testId}:`,
        '--workers=1',
        '--retries=0',
        '--reporter=./tests/e2e/live/safeLiveReporter.cjs',
      ],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          PLAYWRIGHT_MODE: 'live',
          LIVE_EVIDENCE_FILE: evidenceFile,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
      }
    )

    if (child.signal) {
      childExitCode = 130
    } else if (typeof child.status === 'number') {
      childExitCode = child.status
    } else {
      childExitCode = 1
    }

    if (fs.existsSync(evidenceFile)) {
      rawEvidence = fs.readFileSync(evidenceFile, 'utf8')
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }

  if (rawEvidence === null) {
    const missingResult = {
      ok: false,
      testId,
      projectName: EXPECTED_LIVE_PROJECT,
      expectedStatus: 'unknown',
      actualStatus: 'missing',
      attemptsCount: 0,
      durationMs: 0,
      diagnosticCategory:
        childExitCode === 130 ? 'interrupted' : 'assertion_or_runtime_failure',
      failureCode:
        childExitCode === 130 ? 'RUN_INTERRUPTED' : 'MISSING_EVIDENCE_FILE',
    }
    console.error(formatSafeResultLine(missingResult))
    appendGithubOutput('passed', 'false')
    appendGithubOutput('status', missingResult.failureCode)
    appendGithubOutput('duration_ms', '0')
    appendGithubOutput('diagnostic', missingResult.diagnosticCategory)
    process.exit(1)
  }

  const verified = verifyLiveTestEvidence({
    rawEvidence,
    expectedTestId: testId,
    expectedProject: EXPECTED_LIVE_PROJECT,
    childExitCode,
  })

  if (verified.ok) {
    console.log(formatSafeResultLine(verified))
  } else {
    console.error(formatSafeResultLine(verified))
  }

  appendGithubOutput('passed', verified.ok ? 'true' : 'false')
  appendGithubOutput('status', verified.ok ? 'PASSED' : verified.failureCode || 'FAILED')
  appendGithubOutput('duration_ms', String(verified.durationMs))
  appendGithubOutput('diagnostic', verified.diagnosticCategory)

  if (!verified.ok) {
    process.exit(1)
  }
}

function runCli(argv) {
  const [command, ...rest] = argv

  if (command === 'validate-inputs') {
    const res = validateWorkflowInputs({
      ref: process.env.GITHUB_REF || '',
      mode: process.env.VERIFICATION_MODE || '',
      confirmation: process.env.VERIFICATION_CONFIRMATION ?? '',
    })
    if (!res.ok) {
      console.error(`[production-verification] validate-inputs FAILED code=${res.failureCode}: ${res.message}`)
      process.exit(1)
    }
    console.log(
      `[production-verification] validate-inputs PASSED mode=${res.mode} writes_authorized=${res.writesAuthorized}`
    )
    return
  }

  if (command === 'validate-credentials') {
    const modeFlagIdx = rest.indexOf('--mode')
    const mode =
      modeFlagIdx >= 0 && rest[modeFlagIdx + 1]
        ? rest[modeFlagIdx + 1]
        : (process.env.VERIFICATION_MODE || '').trim()

    const res = validateCredentialSet({
      mode,
      primaryEmail: process.env.E2E_TEST_EMAIL || '',
      primaryPassword: process.env.E2E_TEST_PASSWORD || '',
      secondEmail: process.env.E2E_SECOND_USER_EMAIL || '',
      secondPassword: process.env.E2E_SECOND_USER_PASSWORD || '',
    })
    if (!res.ok) {
      console.error(
        `[production-verification] validate-credentials FAILED code=${res.failureCode}: ${res.message}`
      )
      process.exit(1)
    }
    console.log(
      `[production-verification] validate-credentials PASSED mode=${res.mode} pairs=${res.validatedPairs}`
    )
    return
  }

  if (command === 'public-smoke') {
    runPublicSmokeCheck().catch(() => {
      console.error('[production-verification] public-smoke FAILED code=PUBLIC_SMOKE_UNHANDLED')
      process.exit(1)
    })
    return
  }

  if (command === 'run-live') {
    const idIdx = rest.indexOf('--test-id')
    const testId = idIdx >= 0 ? rest[idIdx + 1] : ''
    runSingleLiveTest(testId)
    return
  }

  console.error(
    '[production-verification] Unsupported command. Use: validate-inputs | validate-credentials | public-smoke | run-live --test-id <LIVE-01..LIVE-04>'
  )
  process.exit(1)
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectExecution) {
  runCli(process.argv.slice(2))
}
