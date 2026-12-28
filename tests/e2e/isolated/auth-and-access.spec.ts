import { test, expect } from '@playwright/test'
import {
  ISOLATED_RESEARCHER,
  ISOLATED_SECOND_RESEARCHER,
  IsolatedSupabaseHarness,
} from '../fixtures/isolatedSupabaseHarness'
import { openSidebarTab, signInViaLoginPage } from '../fixtures/testHelpers'

test.describe('MODE A (Isolated) — Authentication, Sessions, Protected Routes & Access Control', () => {
  test('TEST 01 — Email authentication: renders login, handles invalid credentials, shows loading state, and navigates to dashboard', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    harness.state.faults.loginDelayMs = 200
    await harness.attachToPage(page)

    await page.goto('/login')
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
    await expect(page.getByLabel('Work email')).toBeVisible()
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible()

    // Empty submission triggers client-side field validation alerts
    await page.getByRole('button', { name: 'Sign in to NexaCliniQ' }).click()
    await expect(page.getByText('Work email is required.')).toBeVisible()
    await expect(page.getByText('Password is required.')).toBeVisible()

    // Invalid credentials show explicit error and keep user on /login
    await page.getByLabel('Work email').fill(ISOLATED_RESEARCHER.email)
    await page.getByLabel('Password', { exact: true }).fill('WrongPassword!999')
    await page.getByRole('button', { name: 'Sign in to NexaCliniQ' }).click()
    await expect(page.getByRole('button', { name: /Signing in\.\.\./ })).toBeVisible()
    await expect(page.getByRole('alert')).toContainText('Invalid email or password.')
    expect(page.url()).toContain('/login')

    // Valid credentials authenticate and navigate to /app dashboard
    await page.getByLabel('Password', { exact: true }).fill(ISOLATED_RESEARCHER.password)
    await page.getByRole('button', { name: 'Sign in to NexaCliniQ' }).click()
    await page.waitForURL(/\/app(?:$|[?#])/)
    await expect(page.getByText('NexaCliniQ Workspace')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Logout' })).toBeVisible()
  })

  test('TEST 02 — Cross-session persistence: refresh, reopened tab restoration, saved records, expired session handling, and context isolation', async ({
    browser,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    const proj = harness.seedProject(ISOLATED_RESEARCHER.id, 'Persisted Oncology Program')
    harness.seedFinancialRevision({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(proj.id),
      projectName: 'Persisted Oncology Program',
      scenarioName: 'Cross-Session Zero Check',
      initialOutlay: 100,
      cashFlows: [110],
      discountRatePct: 10,
    })

    // Context 1: sign in as primary researcher
    const ctx1 = await browser.newContext()
    await harness.attachToContext(ctx1)
    const page1 = await ctx1.newPage()
    await signInViaLoginPage(page1, ISOLATED_RESEARCHER)

    // Verify saved record appears, then reload page and verify session + data persist
    await openSidebarTab(page1, 'Saved Scenarios')
    await expect(page1.getByText('Cross-Session Zero Check')).toBeVisible()
    await page1.reload()
    await page1.waitForURL(/\/app(?:$|[?#])/)
    await openSidebarTab(page1, 'Saved Scenarios')
    await expect(page1.getByText('Cross-Session Zero Check')).toBeVisible()

    // Reopen /app in a fresh tab inside the same browser context — session restores automatically
    const reopenedPage = await ctx1.newPage()
    await reopenedPage.goto('/app')
    await reopenedPage.waitForURL(/\/app(?:$|[?#])/)
    await openSidebarTab(reopenedPage, 'Saved Scenarios')
    await expect(reopenedPage.getByText('Cross-Session Zero Check')).toBeVisible()

    // Independent browser context 2 has no session leakage and cannot see Context 1 records
    const ctx2 = await browser.newContext()
    await harness.attachToContext(ctx2)
    const page2 = await ctx2.newPage()
    await page2.goto('/app')
    await page2.waitForURL(/\/login/)
    // Sign in as second researcher in Context 2 and verify isolation
    await signInViaLoginPage(page2, ISOLATED_SECOND_RESEARCHER)
    await openSidebarTab(page2, 'Saved Scenarios')
    await expect(page2.getByText('No active scenarios yet')).toBeVisible()
    await expect(page2.getByText('Cross-Session Zero Check')).toHaveCount(0)

    // Expire all sessions server-side and reload Context 1 — must redirect back to /login
    harness.expireAllSessions()
    await page1.reload()
    await page1.waitForURL(/\/login/)
    await expect(page1.getByRole('heading', { name: 'Welcome back' })).toBeVisible()

    await ctx1.close()
    await ctx2.close()
  })

  test('TEST 03 — Logout clears protected state, blocks reload restoration, and keeps browser back navigation protected', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    const proj = harness.seedProject(ISOLATED_RESEARCHER.id, 'Confidential Trial')
    harness.seedFinancialRevision({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(proj.id),
      projectName: 'Confidential Trial',
      scenarioName: 'Private Logout Verification Scenario',
      initialOutlay: 100,
      cashFlows: [121],
      discountRatePct: 10,
    })
    await harness.attachToPage(page)

    await signInViaLoginPage(page, ISOLATED_RESEARCHER)
    await openSidebarTab(page, 'Saved Scenarios')
    await expect(page.getByText('Private Logout Verification Scenario')).toBeVisible()

    // Click Logout
    await page.getByRole('button', { name: 'Logout' }).click()
    await page.waitForURL(/\/login/)
    await expect(page.getByText('Private Logout Verification Scenario')).toHaveCount(0)

    // Refresh on /login stays logged out
    await page.reload()
    await expect(page).toHaveURL(/\/login/)

    // Attempting to navigate directly back to /app or using history back remains protected
    await page.goto('/app')
    await page.waitForURL(/\/login/)
    await page.goBack().catch(() => {})
    await expect(page).not.toHaveURL(/\/app(?:$|[?#])/)
    await expect(page.getByText('Private Logout Verification Scenario')).toHaveCount(0)
  })

  test('TEST 04 — Protected routes deny unauthenticated access across all protected application paths', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    await harness.attachToPage(page)

    const protectedPaths = [
      '/app',
      '/profile',
      '/dashboard',
      '/admin-site',
      '/admin',
      '/admin/analytics',
      '/admin/controls',
    ]

    for (const targetPath of protectedPaths) {
      await page.goto(targetPath)
      await page.waitForURL(/\/login/)
      await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
      await expect(page.getByText('NexaCliniQ Workspace', { exact: true })).toHaveCount(0)
      await expect(page.locator('aside')).toHaveCount(0)
    }
  })

  test('TEST 05 — Researcher access restrictions hide admin controls and deny direct admin routes safely', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    await harness.attachToPage(page)

    await signInViaLoginPage(page, ISOLATED_RESEARCHER)

    // Admin Console button must never be shown to researcher accounts
    await expect(page.getByRole('button', { name: 'Admin Console' })).toHaveCount(0)

    // Direct navigation to admin routes renders fail-closed Restricted area denial with no admin data
    for (const adminPath of ['/admin-site', '/admin', '/admin/analytics', '/admin/controls']) {
      await page.goto(adminPath)
      await expect(page.getByRole('heading', { name: 'Restricted area' })).toBeVisible()
      await expect(page.getByText('Current role: researcher')).toBeVisible()
      await expect(page.getByText(/Audit Events/i)).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Return to workspace' })).toBeVisible()
    }

    // Returning to workspace works cleanly
    await page.getByRole('link', { name: 'Return to workspace' }).click()
    await page.waitForURL(/\/app(?:$|[?#])/)
    await expect(page.getByText('NexaCliniQ Workspace')).toBeVisible()
  })
})
