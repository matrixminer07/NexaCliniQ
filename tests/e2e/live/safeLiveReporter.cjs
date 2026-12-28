'use strict'

const fs = require('node:fs')
const path = require('node:path')

const ALLOWLISTED_TEST_ID_RE = /^(LIVE-0[1-4]):/

const ALLOWED_STATUSES = new Set([
  'passed',
  'failed',
  'timedOut',
  'skipped',
  'interrupted',
])

const ALLOWED_PROJECTS = new Set(['live-chromium', 'chromium-desktop', 'chromium-mobile'])

/**
 * Maps a raw Playwright test result into a fixed, non-sensitive diagnostic category.
 * Never returns raw error messages, stack traces, URLs, emails, tokens, or response bodies.
 */
function classifyDiagnosticCategory(result) {
  const status = result && typeof result.status === 'string' ? result.status : 'unknown'
  if (status === 'passed') return 'none'
  if (status === 'skipped') return 'skipped'
  if (status === 'timedOut') return 'timeout'
  if (status === 'interrupted') return 'interrupted'

  const rawText = [
    result && result.error && typeof result.error.message === 'string' ? result.error.message : '',
    ...(Array.isArray(result && result.errors)
      ? result.errors.map((e) => (e && typeof e.message === 'string' ? e.message : ''))
      : []),
  ]
    .join(' ')
    .toLowerCase()

  if (!rawText) return 'assertion_or_runtime_failure'
  if (rawText.includes('cleanup')) return 'cleanup_failure'
  if (rawText.includes('origin')) return 'origin_mismatch'
  if (rawText.includes('sha-256') || rawText.includes('checksum') || rawText.includes('download')) {
    return 'download_or_integrity_failure'
  }
  if (rawText.includes('rls') || rawText.includes('isolation') || rawText.includes('positive control')) {
    return 'isolation_or_rls_failure'
  }
  if (rawText.includes('researcher') || rawText.includes('restricted area') || rawText.includes('role')) {
    return 'role_or_access_failure'
  }
  if (rawText.includes('login') || rawText.includes('session') || rawText.includes('sign in')) {
    return 'auth_or_session_failure'
  }
  if (rawText.includes('npv') || rawText.includes('rpc') || rawText.includes('revision')) {
    return 'financial_rpc_failure'
  }
  if (rawText.includes('timeout') || rawText.includes('timed out')) {
    return 'timeout'
  }
  return 'assertion_or_runtime_failure'
}

function extractAllowlistedTestId(title) {
  if (typeof title !== 'string') return 'UNEXPECTED_TEST_ID'
  const match = ALLOWLISTED_TEST_ID_RE.exec(title.trim())
  return match ? match[1] : 'UNEXPECTED_TEST_ID'
}

function extractProjectName(test) {
  try {
    let suite = test && test.parent
    while (suite) {
      if (typeof suite.project === 'function') {
        const proj = suite.project()
        if (proj && typeof proj.name === 'string') {
          return ALLOWED_PROJECTS.has(proj.name) ? proj.name : 'unexpected-project'
        }
      }
      suite = suite.parent
    }
  } catch {
    // Ignore introspection errors.
  }
  return 'unknown-project'
}

/**
 * Minimal redacted Playwright reporter for live production verification.
 *
 * Writes ONLY allowlisted fields (test ID, project, expected/actual status, attempt counts,
 * duration, and fixed diagnostic categories) to a private runner-local file specified by
 * LIVE_EVIDENCE_FILE. Never outputs credentials, cookies, tokens, signed URLs, account IDs,
 * download contents, raw responses, or raw exception messages.
 */
class SafeLiveReporter {
  constructor() {
    this.recordsByKey = new Map()
  }

  onTestEnd(test, result) {
    const testId = extractAllowlistedTestId(test && test.title)
    const projectName = extractProjectName(test)
    const expectedStatus =
      test && typeof test.expectedStatus === 'string' && ALLOWED_STATUSES.has(test.expectedStatus)
        ? test.expectedStatus
        : 'unknown'

    const key = (test && typeof test.id === 'string' && test.id) || `${projectName}::${testId}`
    let entry = this.recordsByKey.get(key)
    if (!entry) {
      entry = {
        testId,
        projectName,
        expectedStatus,
        attempts: [],
      }
      this.recordsByKey.set(key, entry)
    }

    const actualStatus =
      result && typeof result.status === 'string' && ALLOWED_STATUSES.has(result.status)
        ? result.status
        : 'unknown'
    const retry = result && Number.isInteger(result.retry) && result.retry >= 0 ? result.retry : -1
    const durationMs =
      result && typeof result.duration === 'number' && Number.isFinite(result.duration) && result.duration >= 0
        ? Math.round(result.duration)
        : 0

    entry.attempts.push({
      retry,
      status: actualStatus,
      durationMs,
      diagnosticCategory: classifyDiagnosticCategory(result),
    })
  }

  onEnd(result) {
    const runStatus =
      result && typeof result.status === 'string' && ALLOWED_STATUSES.has(result.status)
        ? result.status
        : 'unknown'

    const payload = {
      schemaVersion: 1,
      runStatus,
      tests: Array.from(this.recordsByKey.values()),
    }

    const evidenceFile = (process.env.LIVE_EVIDENCE_FILE || '').trim()
    if (evidenceFile) {
      fs.mkdirSync(path.dirname(evidenceFile), { recursive: true, mode: 0o700 })
      fs.writeFileSync(evidenceFile, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 })
    }
  }
}

module.exports = SafeLiveReporter
module.exports.classifyDiagnosticCategory = classifyDiagnosticCategory
module.exports.extractAllowlistedTestId = extractAllowlistedTestId
