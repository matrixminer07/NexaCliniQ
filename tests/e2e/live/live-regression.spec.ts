import { expect, test, type Page } from '@playwright/test'
import { openSidebarTab } from '../fixtures/testHelpers'
import {
  ADMIN_ROUTES,
  PROTECTED_ROUTES,
  REFERENCE_NPV_CASES,
  assertApprovedOrigin,
  assertDedicatedProjectSelected,
  assertNoProtectedContent,
  assertSignedOutLoginUi,
  assertSignedOutProtectedRouteRedirect,
  assertWorkspaceLoaded,
  createAndSelectDedicatedProject,
  createLiveRunScope,
  createTrackedMilestone,
  createTrackedRisk,
  editTrackedMilestone,
  editTrackedRisk,
  historyReportRowLocator,
  loadRiskRegisterWithVerifiedListResponse,
  milestoneRowLocator,
  riskCardLocator,
  runScopedCleanup,
  saveSimpleNpvScenario,
  scenarioArticleLocator,
  verifyPrivateReportDownload,
  verifyScopedCleanupAfterReload,
  verifySignedInResearcherRole,
  waitForFinancialPlanningLoaded,
  waitForHistoryLoaded,
  waitForRiskRegisterLoaded,
  waitForRoadmapLoaded,
  waitForSavedScenariosLoaded,
} from '../fixtures/liveTestHelpers'

/**
 * MODE B — Opt-In Live Integration Testing (Real Supabase Authentication & PostgreSQL Backend).
 *
 * SECURITY & SAFETY RULES:
 * - Never hardcode credentials, API keys, passwords, tokens, or signed URLs.
 * - Never log passwords, access tokens, refresh tokens, signed URLs, or report contents.
 * - Skips cleanly whenever required environment variables are not configured.
 * - Mutating tests require explicit opt-in via externally supplied E2E_ALLOW_LIVE_WRITES=true.
 * - Every write test verifies the signed-in account holds strictly the `researcher` role
 *   and remains on the exact approved origin before creating any record.
 * - Every temporary record is tagged with a unique per-run identifier ([E2E-<12-hex>]).
 * - Financial Planning tests ALWAYS create and select a dedicated run-scoped project
 *   and NEVER attach scenarios to pre-existing user projects.
 * - Cleanup runs inside try/finally, verifies exact captured IDs and count === 1 before
 *   deleting or archiving, verifies absence after full reload, and preserves immutable
 *   database history (scenario_revisions, report_metadata, audit_events).
 *
 * Supported environment variables:
 *   E2E_BASE_URL
 *   E2E_TEST_EMAIL
 *   E2E_TEST_PASSWORD
 *   E2E_SECOND_USER_EMAIL
 *   E2E_SECOND_USER_PASSWORD
 *   E2E_ALLOW_LIVE_WRITES
 */

const LIVE_BASE_URL = (process.env.E2E_BASE_URL || '').trim().replace(/\/+$/, '')
const TEST_EMAIL = (process.env.E2E_TEST_EMAIL || '').trim()
const TEST_PASSWORD = (process.env.E2E_TEST_PASSWORD || '').trim()
const SECOND_EMAIL = (process.env.E2E_SECOND_USER_EMAIL || '').trim()
const SECOND_PASSWORD = (process.env.E2E_SECOND_USER_PASSWORD || '').trim()
const ALLOW_WRITES = process.env.E2E_ALLOW_LIVE_WRITES === 'true'

const HAS_PRIMARY_CREDS = Boolean(LIVE_BASE_URL && TEST_EMAIL && TEST_PASSWORD)
const HAS_SECOND_CREDS = Boolean(LIVE_BASE_URL && SECOND_EMAIL && SECOND_PASSWORD)

function getApprovedOrigin(): string {
  if (!LIVE_BASE_URL) {
    throw new Error('E2E_BASE_URL must be explicitly set for MODE B live verification.')
  }
  return new URL(LIVE_BASE_URL).origin
}

async function liveSignIn(page: Page, email: string, password: string): Promise<void> {
  const approvedOrigin = getApprovedOrigin()
  await page.goto('/login', { waitUntil: 'domcontentloaded' })
  await assertSignedOutLoginUi(page, { expectedOrigin: approvedOrigin })
  assertApprovedOrigin(page, approvedOrigin, 'Pre-credential origin check')

  await page.getByLabel('Work email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in to NexaCliniQ', exact: true }).click()
  await assertWorkspaceLoaded(page, approvedOrigin)
}

test.describe('MODE B (Opt-In Live) — Real Supabase End-to-End Verification', () => {
  test.beforeEach(() => {
    test.skip(
      !HAS_PRIMARY_CREDS,
      'Skipped MODE B live test: set E2E_BASE_URL, E2E_TEST_EMAIL, and E2E_TEST_PASSWORD to enable.'
    )
  })

  test('LIVE-01: real auth, protected route redirects, reload & reopened-tab session restoration, researcher admin denial, and logout protection', async ({
    page,
    context,
    browser,
  }) => {
    const approvedOrigin = getApprovedOrigin()

    // 1. Unauthenticated protected route redirects across all 7 deployed protected paths
    for (const routePath of PROTECTED_ROUTES) {
      await assertSignedOutProtectedRouteRedirect(page, routePath, approvedOrigin)
    }

    // 2. Real Supabase email/password sign-in (single attempt on verified approved origin)
    await liveSignIn(page, TEST_EMAIL, TEST_PASSWORD)

    // 3. Session restoration after full browser reload
    await page.reload({ waitUntil: 'domcontentloaded' })
    await assertWorkspaceLoaded(page, approvedOrigin)

    // 4. Same-session restoration in a second tab within the same browser context (/app and /profile)
    const reopenedTab = await context.newPage()
    try {
      await reopenedTab.goto('/app', { waitUntil: 'domcontentloaded' })
      await assertWorkspaceLoaded(reopenedTab, approvedOrigin)

      await reopenedTab.goto('/profile', { waitUntil: 'domcontentloaded' })
      await expect(reopenedTab).toHaveURL(/\/profile(?:$|[?#])/, { timeout: 15_000 })
      assertApprovedOrigin(reopenedTab, approvedOrigin, 'Profile tab')
      await expect(reopenedTab.getByRole('heading', { name: 'Profile settings', exact: true })).toBeVisible({
        timeout: 15_000,
      })
      await expect(reopenedTab.getByText(TEST_EMAIL, { exact: true })).toBeVisible({ timeout: 15_000 })

      const roleBox = reopenedTab.getByText('Workspace role (read-only)', { exact: true }).locator('..')
      const roleValue = roleBox.locator('p').nth(1)
      await expect(roleValue).toBeVisible({ timeout: 15_000 })
      await expect(roleValue).not.toHaveText(/Verifying\.\.\.|Unassigned/i, { timeout: 15_000 })
      await expect(roleValue).toHaveText(/^researcher$/i)
    } finally {
      await reopenedTab.close()
    }

    // 5. A separate fresh browser context must still require login
    const freshContext = await browser.newContext({ baseURL: LIVE_BASE_URL })
    try {
      const freshPage = await freshContext.newPage()
      await assertSignedOutProtectedRouteRedirect(freshPage, '/app', approvedOrigin)
    } finally {
      await freshContext.close()
    }

    // 6. Authenticated /dashboard resolves to /app
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' })
    await assertWorkspaceLoaded(page, approvedOrigin)
    expect(new URL(page.url()).pathname).toBe('/app')

    // 7. Researcher access restrictions: Admin Console hidden, all 4 admin paths denied with researcher role, Return to workspace works
    await expect(page.getByRole('button', { name: /Admin Console/i })).toHaveCount(0)
    for (const adminPath of ADMIN_ROUTES) {
      await page.goto(adminPath, { waitUntil: 'domcontentloaded' })
      assertApprovedOrigin(page, approvedOrigin, `Admin route ${adminPath}`)
      await expect(page.getByText('Checking workspace permissions...', { exact: true })).toHaveCount(0, {
        timeout: 15_000,
      })
      await expect(page.getByRole('heading', { name: 'Restricted area', exact: true })).toBeVisible({
        timeout: 15_000,
      })
      await expect(page.getByText('Current role: researcher', { exact: true })).toBeVisible({
        timeout: 15_000,
      })
      await expect(page.getByText(/Audit Events/i)).toHaveCount(0)
      await expect(page.getByRole('heading', { name: /Admin/i })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Return to workspace', exact: true })).toBeVisible()
    }

    await page.getByRole('link', { name: 'Return to workspace', exact: true }).click()
    await assertWorkspaceLoaded(page, approvedOrigin)

    // 8. Logout through UI, refresh, press Back, and revisit /app and /profile
    await page.getByRole('button', { name: 'Logout', exact: true }).click()
    await assertSignedOutLoginUi(page, { expectedOrigin: approvedOrigin })

    await page.reload({ waitUntil: 'domcontentloaded' })
    await assertSignedOutLoginUi(page, { expectedOrigin: approvedOrigin })

    await page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {})
    await expect(page).not.toHaveURL(
      /\/(?:app|profile|dashboard|admin(?:-site|\/analytics|\/controls)?)(?:$|[?#])/,
      { timeout: 15_000 }
    )
    await assertNoProtectedContent(page)

    for (const postLogoutPath of ['/app', '/profile'] as const) {
      await assertSignedOutProtectedRouteRedirect(page, postLogoutPath, approvedOrigin)
    }
  })

  test('LIVE-02: opt-in saved workspace persistence (Risk Register & Roadmap create, edit, reload persistence, and identity-verified cleanup)', async ({
    page,
  }) => {
    test.skip(
      !ALLOW_WRITES,
      'Skipped live write test: set E2E_ALLOW_LIVE_WRITES=true to enable mutating live verification.'
    )

    const approvedOrigin = getApprovedOrigin()
    const scope = createLiveRunScope('E2E-WS')
    const riskTitle = scope.tagged('Supply Stability Check')
    const milestoneTitle = scope.tagged('Protocol Milestone')

    await liveSignIn(page, TEST_EMAIL, TEST_PASSWORD)
    await verifySignedInResearcherRole(page, TEST_EMAIL, approvedOrigin)

    let primaryError: unknown = null
    try {
      // Capture baseline counts so we can verify no pre-existing records are touched
      await openSidebarTab(page, 'Risk Register')
      await waitForRiskRegisterLoaded(page)
      const baselineRiskCount = await page.locator('div.rounded-r-xl').count()

      // 1. Risk Register create, field assertions, reload persistence, edit, and post-edit reload persistence
      const createdRisk = await createTrackedRisk(
        page,
        riskTitle,
        'Initial live E2E mitigation plan',
        scope,
        { severity: 'high', probability: '4', impact: '5', dueQuarter: '2027 Q2' }
      )
      const riskCardBeforeReload = riskCardLocator(page, riskTitle)
      await expect(riskCardBeforeReload).toHaveCount(1)
      await expect(riskCardBeforeReload).toContainText(/Score 20\/25 \(P4×I5\)/)
      await expect(page.locator('div.rounded-r-xl')).toHaveCount(baselineRiskCount + 1)

      await page.reload({ waitUntil: 'domcontentloaded' })
      await assertWorkspaceLoaded(page, approvedOrigin)
      await openSidebarTab(page, 'Risk Register')
      await waitForRiskRegisterLoaded(page)
      await expect(riskCardLocator(page, riskTitle)).toHaveCount(1)
      await expect(riskCardLocator(page, riskTitle)).toContainText(/Score 20\/25 \(P4×I5\)/)

      await editTrackedRisk(page, {
        title: riskTitle,
        expectedId: createdRisk.id,
        status: 'Mitigating',
        impact: '3',
        mitigation: 'Updated live E2E mitigation plan',
      })
      await expect(riskCardLocator(page, riskTitle)).toContainText(/Score 12\/25 \(P4×I3\) · Mitigating/)

      await page.reload({ waitUntil: 'domcontentloaded' })
      await assertWorkspaceLoaded(page, approvedOrigin)
      await openSidebarTab(page, 'Risk Register')
      await waitForRiskRegisterLoaded(page)
      await expect(riskCardLocator(page, riskTitle)).toHaveCount(1)
      await expect(riskCardLocator(page, riskTitle)).toContainText(/Score 12\/25 \(P4×I3\) · Mitigating/)
      await expect(page.locator('div.rounded-r-xl')).toHaveCount(baselineRiskCount + 1)

      // 2. Roadmap milestone create, field assertions, reload persistence, edit, and post-edit reload persistence
      await openSidebarTab(page, 'Roadmap')
      await waitForRoadmapLoaded(page)
      const baselineMilestoneCount = await page.locator('div.border-b').filter({ has: page.getByRole('button', { name: 'Delete', exact: true }) }).count()

      const createdMilestone = await createTrackedMilestone(page, 'E2E Verification', milestoneTitle, scope, {
        year: '2',
        quarter: 'Q3',
        budgetMusd: '14.5',
        status: 'Planned',
      })
      const milestoneRowBeforeReload = milestoneRowLocator(page, milestoneTitle)
      await expect(milestoneRowBeforeReload).toHaveCount(1)
      await expect(milestoneRowBeforeReload).toContainText('Y2 Q3')
      await expect(milestoneRowBeforeReload).toContainText('Status: Planned · Budget: $14.5M USD')

      await page.reload({ waitUntil: 'domcontentloaded' })
      await assertWorkspaceLoaded(page, approvedOrigin)
      await openSidebarTab(page, 'Roadmap')
      await waitForRoadmapLoaded(page)
      await expect(milestoneRowLocator(page, milestoneTitle)).toHaveCount(1)
      await expect(milestoneRowLocator(page, milestoneTitle)).toContainText('Y2 Q3')
      await expect(milestoneRowLocator(page, milestoneTitle)).toContainText('Status: Planned · Budget: $14.5M USD')

      await editTrackedMilestone(page, {
        title: milestoneTitle,
        expectedId: createdMilestone.id,
        quarter: 'Q4',
        status: 'Completed',
      })
      await expect(milestoneRowLocator(page, milestoneTitle)).toContainText('Y2 Q4')
      await expect(milestoneRowLocator(page, milestoneTitle)).toContainText('Status: Completed · Budget: $14.5M USD')

      await page.reload({ waitUntil: 'domcontentloaded' })
      await assertWorkspaceLoaded(page, approvedOrigin)
      await openSidebarTab(page, 'Roadmap')
      await waitForRoadmapLoaded(page)
      await expect(milestoneRowLocator(page, milestoneTitle)).toHaveCount(1)
      await expect(milestoneRowLocator(page, milestoneTitle)).toContainText('Y2 Q4')
      await expect(milestoneRowLocator(page, milestoneTitle)).toContainText('Status: Completed · Budget: $14.5M USD')
      await expect(
        page.locator('div.border-b').filter({ has: page.getByRole('button', { name: 'Delete', exact: true }) })
      ).toHaveCount(baselineMilestoneCount + 1)
    } catch (err) {
      primaryError = err
      throw err
    } finally {
      const cleanupErrors = await runScopedCleanup(page, scope)
      if (!primaryError) {
        if (cleanupErrors.length > 0) {
          throw new Error(`LIVE-02 cleanup failed:\n${cleanupErrors.join('\n')}`)
        }
        await verifyScopedCleanupAfterReload(page, scope)
      }
    }
  })

  test('LIVE-03: two-user isolation confirms distinct researcher accounts, HTTP 200 list responses, bidirectional positive controls, and zero cross-user leakage', async ({
    browser,
  }) => {
    test.skip(
      !HAS_SECOND_CREDS || !ALLOW_WRITES,
      'Skipped two-user live isolation test: set E2E_SECOND_USER_EMAIL, E2E_SECOND_USER_PASSWORD, and E2E_ALLOW_LIVE_WRITES=true.'
    )

    if (TEST_EMAIL.toLowerCase() === SECOND_EMAIL.toLowerCase()) {
      throw new Error(
        'LIVE-03 requires two distinct researcher accounts (E2E_TEST_EMAIL and E2E_SECOND_USER_EMAIL must differ).'
      )
    }

    const approvedOrigin = getApprovedOrigin()
    const scope1 = createLiveRunScope('E2E-ISO-U1')
    const scope2 = createLiveRunScope('E2E-ISO-U2')
    const user1RiskTitle = scope1.tagged('User1 Private Risk')
    const user2ControlRiskTitle = scope2.tagged('User2 Positive Control Risk')

    const ctx1 = await browser.newContext({ baseURL: LIVE_BASE_URL, storageState: undefined })
    const ctx2 = await browser.newContext({ baseURL: LIVE_BASE_URL, storageState: undefined })
    const page1 = await ctx1.newPage()
    const page2 = await ctx2.newPage()

    let primaryError: unknown = null
    try {
      // 1. Sign in both independent researcher accounts and verify distinct identities + researcher role before any write
      await liveSignIn(page1, TEST_EMAIL, TEST_PASSWORD)
      const identity1 = await verifySignedInResearcherRole(page1, TEST_EMAIL, approvedOrigin)

      await liveSignIn(page2, SECOND_EMAIL, SECOND_PASSWORD)
      const identity2 = await verifySignedInResearcherRole(page2, SECOND_EMAIL, approvedOrigin)

      if (identity1.userId && identity2.userId) {
        expect(
          identity1.userId,
          'LIVE-03 requires two distinct Supabase user IDs'
        ).not.toBe(identity2.userId)
      }

      // 2. Each account creates its own uniquely tagged risk as a positive control
      const user1Risk = await createTrackedRisk(
        page1,
        user1RiskTitle,
        'User 1 private isolation probe — must never appear for User 2',
        scope1
      )
      const user2Risk = await createTrackedRisk(
        page2,
        user2ControlRiskTitle,
        'User 2 positive control proving authenticated data retrieval succeeded',
        scope2
      )

      // 3. Verify pre-reload authenticated list responses & UI isolation in BOTH directions
      const u2Initial = await loadRiskRegisterWithVerifiedListResponse(page2)
      expect(u2Initial.rowIds).toContain(user2Risk.id)
      expect(u2Initial.rowIds).not.toContain(user1Risk.id)
      await expect(riskCardLocator(page2, user2ControlRiskTitle)).toHaveCount(1)
      await expect(riskCardLocator(page2, user1RiskTitle)).toHaveCount(0)

      const u1Initial = await loadRiskRegisterWithVerifiedListResponse(page1)
      expect(u1Initial.rowIds).toContain(user1Risk.id)
      expect(u1Initial.rowIds).not.toContain(user2Risk.id)
      await expect(riskCardLocator(page1, user1RiskTitle)).toHaveCount(1)
      await expect(riskCardLocator(page1, user2ControlRiskTitle)).toHaveCount(0)

      // 4. Repeat after full reload in BOTH directions (confirming own positive controls before cleanup)
      const u2AfterReload = await loadRiskRegisterWithVerifiedListResponse(page2, {
        reloadPageFirst: true,
      })
      expect(u2AfterReload.rowIds).toContain(user2Risk.id)
      expect(u2AfterReload.rowIds).not.toContain(user1Risk.id)
      await expect(
        riskCardLocator(page2, user2ControlRiskTitle),
        'Positive control failed: User 2 could not see its own persisted risk after reload.'
      ).toHaveCount(1)
      await expect(
        riskCardLocator(page2, user1RiskTitle),
        'RLS isolation violation: User 2 observed User 1 private risk record.'
      ).toHaveCount(0)

      const u1AfterReload = await loadRiskRegisterWithVerifiedListResponse(page1, {
        reloadPageFirst: true,
      })
      expect(u1AfterReload.rowIds).toContain(user1Risk.id)
      expect(u1AfterReload.rowIds).not.toContain(user2Risk.id)
      await expect(
        riskCardLocator(page1, user1RiskTitle),
        'Positive control failed: User 1 could not see its own persisted risk after reload.'
      ).toHaveCount(1)
      await expect(
        riskCardLocator(page1, user2ControlRiskTitle),
        'RLS isolation violation: User 1 observed User 2 private risk record.'
      ).toHaveCount(0)
    } catch (err) {
      primaryError = err
      throw err
    } finally {
      const cleanupErrors1 = await runScopedCleanup(page1, scope1)
      const cleanupErrors2 = await runScopedCleanup(page2, scope2)
      let reloadVerifyError: unknown = null
      if (!primaryError && cleanupErrors1.length === 0 && cleanupErrors2.length === 0) {
        try {
          await verifyScopedCleanupAfterReload(page1, scope1)
          await verifyScopedCleanupAfterReload(page2, scope2)
        } catch (err) {
          reloadVerifyError = err
        }
      }
      await ctx1.close()
      await ctx2.close()
      const allCleanupErrors = [...cleanupErrors1, ...cleanupErrors2]
      if (!primaryError && allCleanupErrors.length > 0) {
        throw new Error(`LIVE-03 cleanup failed:\n${allCleanupErrors.join('\n')}`)
      }
      if (!primaryError && reloadVerifyError) {
        throw reloadVerifyError
      }
    }
  })

  test('LIVE-04: opt-in live financial verification — dedicated test project, all 4 PostgreSQL NPV reference cases, Case 1 v1/v2 history, and dual-screen CSV/JSON SHA-256 parity', async ({
    page,
    context,
  }) => {
    test.skip(
      !ALLOW_WRITES,
      'Skipped live financial write test: set E2E_ALLOW_LIVE_WRITES=true to enable mutating live verification.'
    )

    const approvedOrigin = getApprovedOrigin()
    const scope = createLiveRunScope('E2E-FIN')
    const dedicatedProjectName = scope.tagged('Financial Verification Project')
    const safeCsvProbeNote = '=SUM(1,2) safe csv probe'

    await liveSignIn(page, TEST_EMAIL, TEST_PASSWORD)
    await verifySignedInResearcherRole(page, TEST_EMAIL, approvedOrigin)

    let primaryError: unknown = null
    try {
      // 1. Open Financial Planning and create + select a dedicated run-scoped test project
      await openSidebarTab(page, 'Financial Planning')
      const project = await createAndSelectDedicatedProject(page, dedicatedProjectName, scope)

      // 2. Execute all 4 mandatory Simple Annual NPV (USD) cases against live Supabase PostgreSQL RPC
      const savedByCase = new Map<string, Awaited<ReturnType<typeof saveSimpleNpvScenario>>>()
      for (const refCase of REFERENCE_NPV_CASES) {
        const scenarioName = scope.tagged(refCase.label)
        const saved = await saveSimpleNpvScenario(page, {
          project,
          scenarioName,
          initialOutlay: refCase.initialOutlay,
          cashFlows: refCase.cashFlows,
          discountRatePct: refCase.discountRatePct,
          expectedNpv: refCase.expectedNpv,
          expectedFormatted: refCase.expectedFormatted,
          expectedRevisionNumber: 1,
          startNew: true,
          scope,
        })
        savedByCase.set(refCase.id, saved)
      }

      const case1V1 = savedByCase.get('case1')!
      const case2V1 = savedByCase.get('case2')!
      expect(case1V1.scenarioId).not.toBe(case2V1.scenarioId)

      // 3. Reopen Case 1 from Saved Scenarios, verify inputs hydrate, change inflow 110 -> 121, and save immutable v2 ($10.00)
      await openSidebarTab(page, 'Saved Scenarios')
      await waitForSavedScenariosLoaded(page)
      const case1Card = scenarioArticleLocator(page, case1V1.scenarioName)
      await expect(case1Card).toHaveCount(1)
      await case1Card.getByRole('button', { name: 'Open', exact: true }).click()

      await waitForFinancialPlanningLoaded(page)
      await expect(page.getByLabel('Scenario name')).toHaveValue(case1V1.scenarioName, { timeout: 15_000 })
      await expect(page.locator('#fp-outlay')).toHaveValue('100')
      await expect(page.locator('#fp-rate')).toHaveValue('10')
      await expect(page.locator('#fp-cf-0')).toHaveValue('110')
      await assertDedicatedProjectSelected(page, project)

      const case1V2 = await saveSimpleNpvScenario(page, {
        project,
        scenarioName: case1V1.scenarioName,
        initialOutlay: '100',
        cashFlows: ['121'],
        discountRatePct: '10',
        expectedNpv: 10,
        expectedFormatted: '$10.00',
        expectedRevisionNumber: 2,
        expectedScenarioId: case1V1.scenarioId,
        startNew: false,
        changeSummary: 'Live E2E revision 2 verification (110 -> 121)',
        scope,
      })
      expect(case1V2.revisionId).not.toBe(case1V1.revisionId)
      expect(case1V2.scenarioId).toBe(case1V1.scenarioId)
      expect(case1V2.scenarioId).not.toBe(case2V1.scenarioId)

      // 4. Reload browser and verify Case 1 retains immutable v1 ($0.00) and v2 ($10.00) in History & Reports
      await page.reload({ waitUntil: 'domcontentloaded' })
      await assertWorkspaceLoaded(page, approvedOrigin)
      await openSidebarTab(page, 'History & Reports')
      await waitForHistoryLoaded(page)
      await page.getByPlaceholder('Filter by scenario, project, or report').fill(scope.tag)

      const case1V1Row = page
        .locator('tbody tr')
        .filter({ has: page.getByText(case1V1.scenarioName, { exact: true }) })
        .filter({ has: page.getByText('v1', { exact: true }) })
      const case1V2Row = page
        .locator('tbody tr')
        .filter({ has: page.getByText(case1V1.scenarioName, { exact: true }) })
        .filter({ has: page.getByText('v2', { exact: true }) })
      await expect(case1V1Row).toHaveCount(1)
      await expect(case1V1Row).toContainText('$0.00')
      await expect(case1V2Row).toHaveCount(1)
      await expect(case1V2Row).toContainText('$10.00')

      // 5. Reopen Case 1 (v2) in Financial Planning, attach harmless formula-prefix note, and export JSON + CSV
      await openSidebarTab(page, 'Saved Scenarios')
      await waitForSavedScenariosLoaded(page)
      const case1V2Card = scenarioArticleLocator(page, case1V1.scenarioName)
      await expect(case1V2Card).toHaveCount(1)
      await case1V2Card.getByRole('button', { name: 'Open', exact: true }).click()

      await waitForFinancialPlanningLoaded(page)
      const financialPlanningUrl = page.url()
      expect(new URL(financialPlanningUrl).pathname).toBe('/app')
      expect(new URL(financialPlanningUrl).searchParams.get('tab')).toBe('financial-planning')
      await expect(page.getByLabel('Scenario name')).toHaveValue(case1V1.scenarioName, { timeout: 15_000 })
      await expect(page.locator('#fp-cf-0')).toHaveValue('121')
      await assertDedicatedProjectSelected(page, project)

      const noteInput = page.getByPlaceholder('Record rationale or assumption note')
      await expect(noteInput).toBeVisible()
      await noteInput.fill(safeCsvProbeNote)
      await page.getByRole('button', { name: 'Save note', exact: true }).click()
      await expect(page.getByText(safeCsvProbeNote, { exact: true })).toBeVisible({ timeout: 15_000 })

      const fpJson = await verifyPrivateReportDownload({
        page,
        context,
        trigger: () => page.getByRole('button', { name: 'Export JSON report', exact: true }).click(),
        format: 'json',
        expectedScenarioName: case1V1.scenarioName,
        expectedScenarioId: case1V1.scenarioId,
        expectedProjectName: project.name,
        expectedProjectId: project.id,
        expectedRevisionId: case1V2.revisionId,
        expectedRevisionNumber: 2,
        expectedNpv: 10,
        expectedCurrency: 'USD',
        expectedFormulaNoteRaw: safeCsvProbeNote,
        expectedDashboardUrl: financialPlanningUrl,
      })

      const fpCsv = await verifyPrivateReportDownload({
        page,
        context,
        trigger: () => page.getByRole('button', { name: 'Export CSV report', exact: true }).click(),
        format: 'csv',
        expectedScenarioName: case1V1.scenarioName,
        expectedScenarioId: case1V1.scenarioId,
        expectedProjectName: project.name,
        expectedProjectId: project.id,
        expectedRevisionId: case1V2.revisionId,
        expectedRevisionNumber: 2,
        expectedNpv: 10,
        expectedCurrency: 'USD',
        expectedFormulaNoteRaw: safeCsvProbeNote,
        expectedDashboardUrl: financialPlanningUrl,
      })

      // 6. Download the exact same v2 CSV and JSON files from History & Reports and verify full SHA-256 byte parity
      await openSidebarTab(page, 'History & Reports')
      await waitForHistoryLoaded(page)
      const historyUrl = page.url()
      expect(new URL(historyUrl).pathname).toBe('/app')
      expect(new URL(historyUrl).searchParams.get('tab')).toBe('history')
      await page.getByPlaceholder('Filter by scenario, project, or report').fill(scope.tag)

      const expectedReportTitle = `${case1V1.scenarioName} (Rev 2)`
      const jsonReportRow = historyReportRowLocator(page, expectedReportTitle, 'transparency_json')
      const csvReportRow = historyReportRowLocator(page, expectedReportTitle, 'financial_csv')
      await expect(jsonReportRow).toHaveCount(1)
      await expect(csvReportRow).toHaveCount(1)

      const historyJson = await verifyPrivateReportDownload({
        page,
        context,
        trigger: () => jsonReportRow.getByRole('button', { name: 'Download', exact: true }).click(),
        format: 'json',
        expectedScenarioName: case1V1.scenarioName,
        expectedScenarioId: case1V1.scenarioId,
        expectedProjectName: project.name,
        expectedProjectId: project.id,
        expectedRevisionId: case1V2.revisionId,
        expectedRevisionNumber: 2,
        expectedNpv: 10,
        expectedCurrency: 'USD',
        expectedFormulaNoteRaw: safeCsvProbeNote,
        expectedDashboardUrl: historyUrl,
      })

      const historyCsv = await verifyPrivateReportDownload({
        page,
        context,
        trigger: () => csvReportRow.getByRole('button', { name: 'Download', exact: true }).click(),
        format: 'csv',
        expectedScenarioName: case1V1.scenarioName,
        expectedScenarioId: case1V1.scenarioId,
        expectedProjectName: project.name,
        expectedProjectId: project.id,
        expectedRevisionId: case1V2.revisionId,
        expectedRevisionNumber: 2,
        expectedNpv: 10,
        expectedCurrency: 'USD',
        expectedFormulaNoteRaw: safeCsvProbeNote,
        expectedDashboardUrl: historyUrl,
      })

      // Full 64-char SHA-256 and byte-length equality between Financial Planning export and History download
      expect(historyJson.byteLength).toBe(fpJson.byteLength)
      expect(historyJson.sha256Hex).toBe(fpJson.sha256Hex)
      expect(historyJson.content).toBe(fpJson.content)

      expect(historyCsv.byteLength).toBe(fpCsv.byteLength)
      expect(historyCsv.sha256Hex).toBe(fpCsv.sha256Hex)
      expect(historyCsv.content).toBe(fpCsv.content)
    } catch (err) {
      primaryError = err
      throw err
    } finally {
      const cleanupErrors = await runScopedCleanup(page, scope)
      if (!primaryError) {
        if (cleanupErrors.length > 0) {
          throw new Error(`LIVE-04 cleanup failed:\n${cleanupErrors.join('\n')}`)
        }
        await verifyScopedCleanupAfterReload(page, scope)
      }
    }
  })
})
