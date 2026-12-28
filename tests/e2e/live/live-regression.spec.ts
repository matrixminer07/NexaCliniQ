import crypto from 'node:crypto'
import { expect, test } from '@playwright/test'
import { openSidebarTab, readDownloadPayload } from '../fixtures/testHelpers'

/**
 * MODE B — Opt-In Live Integration Testing (Real Supabase Authentication & Backend).
 *
 * SECURITY & SAFETY RULES:
 * - Never hardcode credentials, API keys, passwords, tokens, or signed URLs.
 * - Never log passwords, access tokens, refresh tokens, or signed URLs.
 * - Skips cleanly whenever required environment variables are not configured.
 * - Mutating tests require explicit opt-in via E2E_ALLOW_LIVE_WRITES=true and clean up
 *   ONLY records created by the current run (tagged with a unique run ID).
 *
 * Supported environment variables:
 *   E2E_BASE_URL
 *   E2E_TEST_EMAIL
 *   E2E_TEST_PASSWORD
 *   E2E_SECOND_USER_EMAIL
 *   E2E_SECOND_USER_PASSWORD
 *   E2E_ALLOW_LIVE_WRITES
 */

const LIVE_BASE_URL = (process.env.E2E_BASE_URL || '').trim()
const TEST_EMAIL = (process.env.E2E_TEST_EMAIL || '').trim()
const TEST_PASSWORD = (process.env.E2E_TEST_PASSWORD || '').trim()
const SECOND_EMAIL = (process.env.E2E_SECOND_USER_EMAIL || '').trim()
const SECOND_PASSWORD = (process.env.E2E_SECOND_USER_PASSWORD || '').trim()
const ALLOW_WRITES = process.env.E2E_ALLOW_LIVE_WRITES === 'true'

const HAS_PRIMARY_CREDS = Boolean(LIVE_BASE_URL && TEST_EMAIL && TEST_PASSWORD)
const HAS_SECOND_CREDS = Boolean(LIVE_BASE_URL && SECOND_EMAIL && SECOND_PASSWORD)

async function liveSignIn(page: import('@playwright/test').Page, email: string, password: string) {
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  await page.getByLabel('Work email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in to NexaCliniQ' }).click()
  await page.waitForURL(/\/app(?:$|[?#])/, { timeout: 20_000 })
  await expect(page.getByText('NexaCliniQ Workspace')).toBeVisible()
}

test.describe('MODE B (Opt-In Live) — Real Supabase End-to-End Verification', () => {
  test.beforeEach(() => {
    test.skip(
      !HAS_PRIMARY_CREDS,
      'Skipped MODE B live test: set E2E_BASE_URL, E2E_TEST_EMAIL, and E2E_TEST_PASSWORD to enable.'
    )
  })

  test('LIVE-01: real email sign-in, cross-session reload persistence, researcher admin denial, and logout route protection', async ({
    page,
  }) => {
    // 1. Real Supabase email/password sign-in
    await liveSignIn(page, TEST_EMAIL, TEST_PASSWORD)

    // 2. Cross-session reload persistence
    await page.reload()
    await page.waitForURL(/\/app(?:$|[?#])/, { timeout: 15_000 })
    await expect(page.getByText('NexaCliniQ Workspace')).toBeVisible()

    // 3. Researcher admin route denial
    await page.goto('/admin-site')
    await expect(page.getByRole('heading', { name: 'Restricted area' })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/Audit Events/i)).toHaveCount(0)

    // 4. Logout & protected route redirection
    await page.goto('/app')
    await expect(page.getByText('NexaCliniQ Workspace', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Logout', exact: true }).click()
    await page.waitForURL(/\/login(?:$|[?#])/, { timeout: 15_000 })

    await page.goto('/app')
    await page.waitForURL(/\/login(?:$|[?#])/, { timeout: 15_000 })
  })

  test('LIVE-02: opt-in write verification — Risk, Roadmap, Financial Planning NPV Case 3, and private JSON/CSV Blob downloads with isolated run cleanup', async ({
    page,
    context,
  }) => {
    test.skip(
      !ALLOW_WRITES,
      'Skipped live write test: set E2E_ALLOW_LIVE_WRITES=true to enable mutating live verification.'
    )

    const runId = crypto.randomBytes(4).toString('hex')
    const tag = `[E2E-${runId}]`

    await liveSignIn(page, TEST_EMAIL, TEST_PASSWORD)
    const dashboardUrl = page.url()

    // 1. Risk Register create, persist across reload, and delete ONLY this run's record
    const riskTitle = `${tag} Supply Stability Check`
    await openSidebarTab(page, 'Risk register')
    await expect(page.getByRole('heading', { name: 'Risk Register' }).first()).toBeVisible()
    await page.getByRole('button', { name: '+ Add Risk' }).click()
    await page.getByLabel('Risk title *').fill(riskTitle)
    await page.getByLabel('Mitigation plan').fill('Temporary automated live E2E verification risk')
    await page.getByRole('button', { name: 'Create Risk' }).click()
    await expect(page.getByText(riskTitle)).toBeVisible({ timeout: 15_000 })

    await page.reload()
    await openSidebarTab(page, 'Risk register')
    await expect(page.getByText(riskTitle)).toBeVisible({ timeout: 15_000 })

    const riskCard = page
      .locator('div', { hasText: riskTitle })
      .filter({ has: page.getByRole('button', { name: 'Delete', exact: true }) })
      .first()
    await riskCard.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(page.getByText(riskTitle)).toHaveCount(0, { timeout: 15_000 })

    // 2. Roadmap milestone create and delete ONLY this run's record
    const milestoneTitle = `${tag} Protocol Milestone`
    await openSidebarTab(page, 'Roadmap')
    await page.getByRole('button', { name: '+ Add Milestone' }).click()
    await page.getByLabel('Phase name *').fill('E2E Verification')
    await page.getByLabel('Milestone title *').fill(milestoneTitle)
    await page.getByRole('button', { name: 'Create Milestone' }).click()
    await expect(page.getByText(milestoneTitle)).toBeVisible({ timeout: 15_000 })

    const milestoneCard = page
      .locator('div', { hasText: milestoneTitle })
      .filter({ has: page.getByRole('button', { name: 'Delete', exact: true }) })
      .first()
    await milestoneCard.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(page.getByText(milestoneTitle)).toHaveCount(0, { timeout: 15_000 })

    // 3. Financial Planning Case 3 NPV (100, [60, 60], 10% = 4.13) + private JSON & CSV Blob downloads
    const scenarioName = `${tag} NPV Case 3`
    await openSidebarTab(page, 'Financial Planning')
    await page.getByRole('button', { name: 'Start new scenario' }).click()
    await page.getByLabel('Scenario name').fill(scenarioName)
    await page.locator('#fp-outlay').fill('100')
    await page.locator('#fp-rate').fill('10')
    await page.locator('#fp-cf-0').fill('60')
    await page.getByRole('button', { name: '+ Add year' }).click()
    await page.locator('#fp-cf-1').fill('60')
    await page.getByRole('button', { name: 'Calculate & save scenario' }).click()

    await expect(page.getByRole('status')).toContainText(/\$4\.13/, { timeout: 20_000 })

    // Export JSON report and verify dashboard remains open (Task 1 regression in live env)
    const [jsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export JSON report' }).click(),
    ])
    const jsonPayload = await readDownloadPayload(jsonDownload)
    expect(jsonPayload.suggestedFilename).toMatch(/\.json$/i)
    const parsed = JSON.parse(jsonPayload.content) as { results?: { npv?: number }; outputs?: { npv?: number } }
    expect(parsed.results?.npv ?? parsed.outputs?.npv).toBe(4.13)
    expect(page.url()).toBe(dashboardUrl)
    expect(context.pages().length).toBe(1)

    // Export CSV report and verify content
    const [csvDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export CSV report' }).click(),
    ])
    const csvPayload = await readDownloadPayload(csvDownload)
    expect(csvPayload.suggestedFilename).toMatch(/\.csv$/i)
    expect(csvPayload.content).toContain('4.13')
    expect(page.url()).toBe(dashboardUrl)

    // Clean up ONLY the scenario created by this test run by archiving it
    await page.getByRole('button', { name: 'Archive', exact: true }).last().click()
    await expect(page.getByRole('status')).toContainText(/Archived/i, { timeout: 15_000 })
  })

  test('LIVE-03: two-user isolation confirms second authenticated account cannot see first user private records', async ({
    browser,
  }) => {
    test.skip(
      !HAS_SECOND_CREDS || !ALLOW_WRITES,
      'Skipped two-user live isolation test: set E2E_SECOND_USER_EMAIL, E2E_SECOND_USER_PASSWORD, and E2E_ALLOW_LIVE_WRITES=true.'
    )

    const runId = crypto.randomBytes(4).toString('hex')
    const privateRiskTitle = `[E2E-ISO-${runId}] Owner Only Risk`

    const ctx1 = await browser.newContext({ baseURL: LIVE_BASE_URL })
    const ctx2 = await browser.newContext({ baseURL: LIVE_BASE_URL })
    const page1 = await ctx1.newPage()
    const page2 = await ctx2.newPage()

    try {
      await liveSignIn(page1, TEST_EMAIL, TEST_PASSWORD)
      await openSidebarTab(page1, 'Risk register')
      await page1.getByRole('button', { name: '+ Add Risk' }).click()
      await page1.getByLabel('Risk title *').fill(privateRiskTitle)
      await page1.getByRole('button', { name: 'Create Risk' }).click()
      await expect(page1.getByText(privateRiskTitle)).toBeVisible({ timeout: 15_000 })

      // Second user signs into an isolated browser context and must NEVER see User 1's risk
      await liveSignIn(page2, SECOND_EMAIL, SECOND_PASSWORD)
      await openSidebarTab(page2, 'Risk register')
      await expect(page2.getByRole('heading', { name: 'Risk Register' }).first()).toBeVisible()
      await expect(page2.getByText(privateRiskTitle)).toHaveCount(0)

      // Clean up User 1's temporary record
      const riskCard = page1
        .locator('div', { hasText: privateRiskTitle })
        .filter({ has: page1.getByRole('button', { name: 'Delete', exact: true }) })
        .first()
      await riskCard.getByRole('button', { name: 'Delete', exact: true }).click()
      await expect(page1.getByText(privateRiskTitle)).toHaveCount(0, { timeout: 15_000 })
    } finally {
      await ctx1.close()
      await ctx2.close()
    }
  })
})
