import crypto from 'node:crypto'
import { expect, type BrowserContext, type Download, type Locator, type Page, type Response } from '@playwright/test'
import { openSidebarTab, readDownloadPayload } from './testHelpers'

export interface ReferenceNpvCase {
  id: 'case1' | 'case2' | 'case3' | 'case4'
  label: string
  initialOutlay: string
  cashFlows: string[]
  discountRatePct: string
  expectedNpv: number
  expectedFormatted: string
}

export const REFERENCE_NPV_CASES: readonly ReferenceNpvCase[] = [
  {
    id: 'case1',
    label: 'NPV Case 1 Zero',
    initialOutlay: '100',
    cashFlows: ['110'],
    discountRatePct: '10',
    expectedNpv: 0,
    expectedFormatted: '$0.00',
  },
  {
    id: 'case2',
    label: 'NPV Case 2 Ten',
    initialOutlay: '100',
    cashFlows: ['121'],
    discountRatePct: '10',
    expectedNpv: 10,
    expectedFormatted: '$10.00',
  },
  {
    id: 'case3',
    label: 'NPV Case 3 Two Year',
    initialOutlay: '100',
    cashFlows: ['60', '60'],
    discountRatePct: '10',
    expectedNpv: 4.13,
    expectedFormatted: '$4.13',
  },
  {
    id: 'case4',
    label: 'NPV Case 4 Negative',
    initialOutlay: '100',
    cashFlows: ['80'],
    discountRatePct: '0',
    expectedNpv: -20,
    expectedFormatted: '-$20.00',
  },
] as const

export const PROTECTED_ROUTES = [
  '/app',
  '/dashboard',
  '/profile',
  '/admin',
  '/admin-site',
  '/admin/analytics',
  '/admin/controls',
] as const

export const ADMIN_ROUTES = ['/admin', '/admin-site', '/admin/analytics', '/admin/controls'] as const

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function assertApprovedOrigin(page: Page, approvedOrigin: string, contextLabel: string): void {
  const currentUrl = new URL(page.url())
  expect(
    currentUrl.origin,
    `${contextLabel}: browser navigated away from approved origin (${approvedOrigin})`
  ).toBe(approvedOrigin)
}

/**
 * Verifies zero protected workspace, profile, or admin content is rendered in the DOM.
 */
export async function assertNoProtectedContent(page: Page): Promise<void> {
  await expect(page.getByText('NexaCliniQ Workspace', { exact: true })).toHaveCount(0)
  await expect(page.locator('aside')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Logout', exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Profile settings', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Admin Console/i })).toHaveCount(0)
  await expect(page.getByText(/Audit Events/i)).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Restricted area', exact: true })).toHaveCount(0)
}

/**
 * Waits for the final signed-out /login UI with a visible email/password sign-in form,
 * zero loading screens, zero protected workspace/admin content, and optional exact origin & decoded `next` param.
 */
export async function assertSignedOutLoginUi(
  page: Page,
  options?: { expectedOrigin?: string; expectedNext?: string; timeout?: number }
): Promise<void> {
  const timeout = options?.timeout ?? 20_000
  await expect(page).toHaveURL(/\/login(?:$|[?#])/, { timeout })
  await expect(page.getByText('Verifying your session...', { exact: true })).toHaveCount(0, { timeout })
  await expect(page.getByText('Checking session...', { exact: true })).toHaveCount(0, { timeout })
  await expect(page.getByRole('heading', { name: 'Welcome back', exact: true })).toBeVisible({ timeout })
  await expect(page.getByLabel('Work email')).toBeVisible({ timeout })
  await expect(page.getByLabel('Password', { exact: true })).toBeVisible({ timeout })
  await expect(page.getByRole('button', { name: 'Sign in to NexaCliniQ', exact: true })).toBeVisible({
    timeout,
  })
  await expect(page.getByText('Authentication unavailable', { exact: true })).toHaveCount(0)
  await assertNoProtectedContent(page)

  const parsed = new URL(page.url())
  expect(parsed.pathname).toBe('/login')
  if (options?.expectedOrigin) {
    expect(parsed.origin).toBe(options.expectedOrigin)
  }
  if (options?.expectedNext !== undefined) {
    expect(
      parsed.searchParams.get('next'),
      `Expected decoded next query parameter "${options.expectedNext}" on /login`
    ).toBe(options.expectedNext)
  }
}

/**
 * Navigates to a protected route while signed out and asserts full final redirect to /login
 * with visible sign-in form, zero protected content, and the exact decoded `next` parameter.
 */
export async function assertSignedOutProtectedRouteRedirect(
  page: Page,
  routePath: string,
  expectedOrigin?: string
): Promise<void> {
  const response = await page.goto(routePath, { waitUntil: 'domcontentloaded' })
  if (response) {
    expect(response.status(), `Route ${routePath} returned unexpected error HTTP status`).toBeLessThan(400)
  }
  await assertSignedOutLoginUi(page, {
    expectedOrigin,
    expectedNext: routePath,
  })
}

/**
 * Waits for the authenticated /app workspace UI after session checks finish loading.
 */
export async function assertWorkspaceLoaded(page: Page, expectedOrigin?: string): Promise<void> {
  await expect(page).toHaveURL(/\/app(?:$|[?#])/, { timeout: 25_000 })
  await expect(page.getByText('Verifying your session...', { exact: true })).toHaveCount(0, {
    timeout: 20_000,
  })
  await expect(page.getByText('Checking session...', { exact: true })).toHaveCount(0, {
    timeout: 20_000,
  })
  await expect(page.getByText('NexaCliniQ Workspace', { exact: true })).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('aside')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Logout', exact: true })).toBeVisible({ timeout: 15_000 })
  if (expectedOrigin) {
    assertApprovedOrigin(page, expectedOrigin, 'Authenticated workspace')
  }
}

/**
 * Verifies the currently signed-in account matches the expected email, has strictly the `researcher` role
 * (never admin/viewer/unassigned), stays on the approved origin, and returns cleanly to /app.
 */
export async function verifySignedInResearcherRole(
  page: Page,
  expectedEmail: string,
  expectedOrigin?: string
): Promise<{ role: 'researcher'; userId?: string }> {
  let capturedUserId: string | undefined
  const onResponse = async (res: Response) => {
    if (res.url().includes('/auth/v1/user') && res.ok()) {
      try {
        const body = (await res.json()) as { id?: string; email?: string }
        if (body && typeof body.id === 'string' && UUID_REGEX.test(body.id)) {
          capturedUserId = body.id
        }
      } catch {
        // Safe to ignore non-JSON responses.
      }
    }
  }

  page.on('response', onResponse)
  try {
    await page.goto('/profile', { waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(/\/profile(?:$|[?#])/, { timeout: 15_000 })
    if (expectedOrigin) {
      assertApprovedOrigin(page, expectedOrigin, 'Pre-write researcher role check')
    }
    await expect(page.getByRole('heading', { name: 'Profile settings', exact: true })).toBeVisible({
      timeout: 15_000,
    })
    await expect(
      page.getByText(expectedEmail, { exact: true }),
      'Signed-in account email on /profile did not match expected dedicated test account'
    ).toBeVisible({ timeout: 15_000 })

    const roleBox = page.getByText('Workspace role (read-only)', { exact: true }).locator('..')
    const roleValue = roleBox.locator('p').nth(1)
    await expect(roleValue).toBeVisible({ timeout: 15_000 })
    await expect(roleValue).not.toHaveText(/Verifying\.\.\.|Unassigned/i, { timeout: 15_000 })
    await expect(
      roleValue,
      'Refusing live writes: dedicated test account does not hold the researcher role'
    ).toHaveText(/^researcher$/i)

    await page.getByRole('link', { name: 'Back to workspace', exact: true }).click()
    await assertWorkspaceLoaded(page, expectedOrigin)
    await expect(
      page.getByRole('button', { name: /Admin Console/i }),
      'Refusing live writes: Admin Console control is visible for test account'
    ).toHaveCount(0)
  } finally {
    page.off('response', onResponse)
  }

  return { role: 'researcher', userId: capturedUserId }
}

export interface DedicatedProjectRef {
  id: string
  name: string
}

export interface SavedScenarioRef {
  scenarioId: string
  scenarioName: string
  revisionId: string
  revisionNumber: number
  serverNpv: number
  serverCurrency: string
  expectedNpv: number
  expectedFormatted: string
}

export interface LiveRunScope {
  readonly runId: string
  readonly tag: string
  project: DedicatedProjectRef | null
  readonly scenarioNames: string[]
  readonly riskTitles: string[]
  readonly milestoneTitles: string[]
  readonly recordIds: {
    risks: Map<string, string>
    milestones: Map<string, string>
    scenarios: Map<string, string>
    revisions: Map<string, string>
  }
  tagged(label: string): string
  trackProject(project: DedicatedProjectRef): void
  trackScenario(scenarioName: string, scenarioId?: string, revisionId?: string): void
  trackRisk(title: string, id?: string): void
  trackMilestone(title: string, id?: string): void
}

export function createLiveRunScope(prefix = 'E2E'): LiveRunScope {
  const runId = crypto.randomBytes(6).toString('hex')
  const tag = `[${prefix}-${runId}]`
  const scenarioNames: string[] = []
  const riskTitles: string[] = []
  const milestoneTitles: string[] = []
  const risks = new Map<string, string>()
  const milestones = new Map<string, string>()
  const scenarios = new Map<string, string>()
  const revisions = new Map<string, string>()

  return {
    runId,
    tag,
    project: null,
    scenarioNames,
    riskTitles,
    milestoneTitles,
    recordIds: { risks, milestones, scenarios, revisions },
    tagged(label: string) {
      return `${tag} ${label}`
    },
    trackProject(project: DedicatedProjectRef) {
      this.project = project
    },
    trackScenario(scenarioName: string, scenarioId?: string, revisionId?: string) {
      if (!scenarioNames.includes(scenarioName)) {
        scenarioNames.push(scenarioName)
      }
      if (scenarioId) {
        scenarios.set(scenarioName, scenarioId)
      }
      if (revisionId) {
        revisions.set(scenarioName, revisionId)
      }
    },
    trackRisk(title: string, id?: string) {
      if (!riskTitles.includes(title)) {
        riskTitles.push(title)
      }
      if (id) {
        risks.set(title, id)
      }
    },
    trackMilestone(title: string, id?: string) {
      if (!milestoneTitles.includes(title)) {
        milestoneTitles.push(title)
      }
      if (id) {
        milestones.set(title, id)
      }
    },
  }
}

/**
 * Asserts the workspace remains authenticated and no data-loading error/unauthorized alert is visible.
 * Prevents interpreting an error or expired-session screen as an empty or isolated data view.
 */
export async function assertAuthenticatedViewHealthy(page: Page, viewLabel: string): Promise<void> {
  await expect(page, `${viewLabel}: session unexpectedly redirected away from /app`).toHaveURL(
    /\/app(?:$|[?#])/
  )
  await expect(page.getByText('NexaCliniQ Workspace', { exact: true })).toBeVisible()

  const alertLocator = page.getByRole('alert')
  const alertCount = await alertLocator.count()
  if (alertCount > 0) {
    const alertTexts = (await alertLocator.allInnerTexts())
      .map((t) => t.trim())
      .filter(Boolean)
    const fatalAlert = alertTexts.find((text) =>
      /unable to load|service unavailable|configuration required|failed to load|session has expired|not authorized|unauthorized|offline|failed to save|failed to update|failed to delete/i.test(
        text
      )
    )
    if (fatalAlert) {
      throw new Error(`${viewLabel}: data retrieval failed with alert: "${fatalAlert}"`)
    }
  }
}

export async function waitForRiskRegisterLoaded(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Risk Register', exact: true, level: 2 })).toBeVisible()
  const refreshBtn = page.getByRole('button', { name: 'Refresh risk register' })
  await expect(refreshBtn).toBeVisible()
  await expect(refreshBtn).toBeEnabled({ timeout: 20_000 })
  await assertAuthenticatedViewHealthy(page, 'Risk Register')
}

export async function waitForRoadmapLoaded(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: /Strategy Milestone Roadmap/i, level: 4 })).toBeVisible()
  const refreshBtn = page.getByRole('button', { name: 'Refresh roadmap' })
  await expect(refreshBtn).toBeVisible()
  await expect(refreshBtn).toBeEnabled({ timeout: 20_000 })
  await assertAuthenticatedViewHealthy(page, 'Roadmap')
}

export async function waitForFinancialPlanningLoaded(page: Page): Promise<void> {
  await expect(
    page.getByRole('heading', { name: 'Financial Planning', exact: true, level: 2 })
  ).toBeVisible()
  const refreshBtn = page.getByRole('button', { name: 'Refresh', exact: true })
  await expect(refreshBtn).toBeVisible()
  await expect(refreshBtn).toBeEnabled({ timeout: 20_000 })
  await assertAuthenticatedViewHealthy(page, 'Financial Planning')
}

export async function waitForSavedScenariosLoaded(page: Page): Promise<void> {
  await expect(
    page.getByRole('heading', { name: 'Saved Financial Scenarios', exact: true, level: 2 })
  ).toBeVisible()
  const refreshBtn = page.getByRole('button', { name: 'Refresh scenarios' })
  await expect(refreshBtn).toBeVisible()
  await expect(refreshBtn).toBeEnabled({ timeout: 20_000 })
  await assertAuthenticatedViewHealthy(page, 'Saved Scenarios')
}

export async function waitForHistoryLoaded(page: Page): Promise<void> {
  await expect(
    page.getByRole('heading', { name: 'Revision & Report History', exact: true, level: 2 })
  ).toBeVisible()
  const refreshBtn = page.getByRole('button', { name: 'Refresh history' })
  await expect(refreshBtn).toBeVisible()
  await expect(refreshBtn).toBeEnabled({ timeout: 20_000 })
  await assertAuthenticatedViewHealthy(page, 'History & Reports')
}

/**
 * Opens/refreshes Risk Register and waits for BOTH a successful HTTP 200 GET /rest/v1/risk_register_items
 * response and a healthy, settled UI with unfiltered views.
 */
export async function loadRiskRegisterWithVerifiedListResponse(
  page: Page,
  options?: { reloadPageFirst?: boolean }
): Promise<{ status: number; rowIds: string[]; titles: string[] }> {
  if (options?.reloadPageFirst) {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await assertWorkspaceLoaded(page)
  }

  const listResponsePromise = page.waitForResponse(
    (res) =>
      res.request().method() === 'GET' &&
      res.url().includes('/rest/v1/risk_register_items'),
    { timeout: 20_000 }
  )

  const heading = page.getByRole('heading', { name: 'Risk Register', exact: true, level: 2 })
  if (await heading.isVisible()) {
    await page.getByRole('button', { name: 'Refresh risk register' }).click()
  } else {
    await openSidebarTab(page, 'Risk Register')
  }

  const response = await listResponsePromise
  if (!response.ok()) {
    throw new Error(
      `Risk register list request failed with HTTP ${response.status()} — refusing to treat error state as isolation.`
    )
  }

  await waitForRiskRegisterLoaded(page)

  // Ensure no severity/status filter is hiding records (default state is "All severities").
  const allSeverityBtn = page.getByRole('button', { name: 'All severities', exact: true })
  if ((await allSeverityBtn.count()) > 0) {
    await allSeverityBtn.first().click()
  }
  const statusFilterSelect = page.getByLabel('Filter by status')
  if ((await statusFilterSelect.count()) > 0) {
    await statusFilterSelect.selectOption('all')
  }

  const rows = (await response.json()) as Array<{ id?: string; title?: string }>
  expect(Array.isArray(rows), 'Risk register list payload must be a JSON array').toBe(true)

  return {
    status: response.status(),
    rowIds: rows.map((r) => String(r.id ?? '')).filter(Boolean),
    titles: rows.map((r) => String(r.title ?? '')).filter(Boolean),
  }
}

/**
 * Exact card locators that match ONLY leaf entity containers — never ancestor list wrappers.
 */
export function riskCardLocator(page: Page, riskTitle: string): Locator {
  return page
    .locator('div.rounded-r-xl')
    .filter({ has: page.getByText(riskTitle, { exact: true }) })
}

export function milestoneRowLocator(page: Page, milestoneTitle: string): Locator {
  return page
    .locator('div.border-b')
    .filter({ has: page.getByText(milestoneTitle, { exact: true }) })
}

export function scenarioArticleLocator(page: Page, scenarioName: string): Locator {
  return page
    .locator('article')
    .filter({ has: page.getByText(scenarioName, { exact: true }) })
}

export function historyReportRowLocator(
  page: Page,
  reportTitle: string,
  reportType: 'financial_csv' | 'transparency_json'
): Locator {
  return page
    .locator('tbody tr')
    .filter({ has: page.getByText(reportTitle, { exact: true }) })
    .filter({ has: page.getByText(reportType, { exact: true }) })
}

/**
 * Creates a uniquely named, run-scoped project and verifies it is actively selected in #fp-project.
 * Supports both empty accounts ("No active projects yet") and accounts with existing user projects.
 */
export async function createAndSelectDedicatedProject(
  page: Page,
  projectName: string,
  scope?: LiveRunScope
): Promise<DedicatedProjectRef> {
  await waitForFinancialPlanningLoaded(page)

  const newProjectInput = page.locator('#fp-new-project')
  const createBtn = page.getByRole('button', { name: 'Create project', exact: true })
  await newProjectInput.fill(projectName)
  await expect(createBtn).toBeEnabled()
  await createBtn.click()

  await expect(
    page.getByRole('status').filter({ hasText: `Project "${projectName}" created` }).first()
  ).toBeVisible({ timeout: 20_000 })

  const projectSelect = page.locator('#fp-project')
  await expect(projectSelect).toBeEnabled()

  const selectedInfo = await projectSelect.evaluate((el) => {
    const select = el as HTMLSelectElement
    const selectedOption = select.options[select.selectedIndex]
    return {
      id: select.value,
      name: selectedOption ? selectedOption.text.trim() : '',
    }
  })

  expect(selectedInfo.id, 'Dedicated project ID must be a valid UUID').toMatch(UUID_REGEX)
  expect(
    selectedInfo.name,
    'Financial Planning must select the dedicated run-scoped test project'
  ).toBe(projectName)

  const ref: DedicatedProjectRef = { id: selectedInfo.id, name: selectedInfo.name }
  scope?.trackProject(ref)
  return ref
}

/**
 * Refuses to proceed unless the exact dedicated run-scoped project is selected in #fp-project.
 * Prevents attaching any test scenario to a pre-existing user project.
 */
export async function assertDedicatedProjectSelected(
  page: Page,
  project: DedicatedProjectRef
): Promise<void> {
  const projectSelect = page.locator('#fp-project')
  const selected = await projectSelect.evaluate((el) => {
    const select = el as HTMLSelectElement
    const opt = select.options[select.selectedIndex]
    return { id: select.value, name: opt ? opt.text.trim() : '' }
  })

  if (selected.id !== project.id || selected.name !== project.name) {
    throw new Error(
      `Refusing to save scenario: expected dedicated project "${project.name}" (${project.id}), ` +
        `but #fp-project currently has "${selected.name}" (${selected.id}).`
    )
  }
}

export async function createTrackedRisk(
  page: Page,
  title: string,
  mitigation: string,
  scope?: LiveRunScope,
  options?: { probability?: string; impact?: string; severity?: 'high' | 'medium' | 'low'; dueQuarter?: string }
): Promise<{ title: string; id: string }> {
  await openSidebarTab(page, 'Risk Register')
  await waitForRiskRegisterLoaded(page)

  let capturedId: string | undefined
  const onResponse = async (res: Response) => {
    if (res.request().method() === 'POST' && res.url().includes('/rest/v1/risk_register_items') && res.ok()) {
      try {
        const body = (await res.json()) as Array<{ id?: string; title?: string }> | { id?: string; title?: string }
        const row = Array.isArray(body) ? body.find((r) => r.title === title) ?? body[0] : body
        if (row && typeof row.id === 'string' && UUID_REGEX.test(row.id)) {
          capturedId = row.id
        }
      } catch {
        // Non-JSON or empty representation response is safe to ignore.
      }
    }
  }

  page.on('response', onResponse)
  try {
    await page.getByRole('button', { name: '+ Add Risk', exact: true }).click()
    await page.getByLabel('Risk title *').fill(title)
    if (options?.severity) {
      await page.getByLabel('Severity').selectOption(options.severity)
    }
    if (options?.probability) {
      await page.getByLabel('Probability (1–5)').fill(options.probability)
    }
    if (options?.impact) {
      await page.getByLabel('Impact (1–5)').fill(options.impact)
    }
    if (options?.dueQuarter) {
      await page.getByLabel('Target review quarter').fill(options.dueQuarter)
    }
    await page.getByLabel('Mitigation plan').fill(mitigation)
    await page.getByRole('button', { name: 'Create Risk', exact: true }).click()
    await expect(riskCardLocator(page, title)).toHaveCount(1, { timeout: 20_000 })
    await waitForRiskRegisterLoaded(page)
  } finally {
    page.off('response', onResponse)
  }

  expect(capturedId, `Expected created risk "${title}" to return a persisted UUID`).toMatch(UUID_REGEX)
  scope?.trackRisk(title, capturedId)
  return { title, id: capturedId! }
}

export async function editTrackedRisk(
  page: Page,
  params: {
    title: string
    expectedId: string
    status: 'Open' | 'Mitigating' | 'Monitored' | 'Closed'
    impact: string
    mitigation: string
  }
): Promise<void> {
  await openSidebarTab(page, 'Risk Register')
  await waitForRiskRegisterLoaded(page)

  const cards = riskCardLocator(page, params.title)
  await expect(cards, `Expected exactly 1 risk card matching "${params.title}" before editing`).toHaveCount(1)

  const patchPromise = page.waitForResponse(
    (res) =>
      res.request().method() === 'PATCH' &&
      res.url().includes('/rest/v1/risk_register_items') &&
      res.url().includes(params.expectedId),
    { timeout: 20_000 }
  )

  await cards.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.locator('form').getByLabel('Status').selectOption(params.status)
  await page.getByLabel('Impact (1–5)').fill(params.impact)
  await page.getByLabel('Mitigation plan').fill(params.mitigation)
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click()

  const patchRes = await patchPromise
  expect(patchRes.ok(), `Expected PATCH risk ${params.expectedId} to succeed`).toBe(true)
  await expect(page.getByRole('status').filter({ hasText: /Risk item updated/i }).first()).toBeVisible({
    timeout: 15_000,
  })
  await waitForRiskRegisterLoaded(page)
}

export async function createTrackedMilestone(
  page: Page,
  phaseName: string,
  title: string,
  scope?: LiveRunScope,
  options?: { year?: string; quarter?: 'Q1' | 'Q2' | 'Q3' | 'Q4'; budgetMusd?: string; status?: 'Planned' | 'In Progress' | 'Completed' | 'Delayed' }
): Promise<{ title: string; id: string }> {
  await openSidebarTab(page, 'Roadmap')
  await waitForRoadmapLoaded(page)

  let capturedId: string | undefined
  const onResponse = async (res: Response) => {
    if (res.request().method() === 'POST' && res.url().includes('/rest/v1/roadmap_milestones') && res.ok()) {
      try {
        const body = (await res.json()) as Array<{ id?: string; title?: string }> | { id?: string; title?: string }
        const row = Array.isArray(body) ? body.find((r) => r.title === title) ?? body[0] : body
        if (row && typeof row.id === 'string' && UUID_REGEX.test(row.id)) {
          capturedId = row.id
        }
      } catch {
        // Safe to ignore non-JSON responses.
      }
    }
  }

  page.on('response', onResponse)
  try {
    await page.getByRole('button', { name: '+ Add Milestone', exact: true }).click()
    await page.getByLabel('Phase name *').fill(phaseName)
    await page.getByLabel('Milestone title *').fill(title)
    if (options?.budgetMusd !== undefined) {
      await page.getByLabel('Budget (USD $M)').fill(options.budgetMusd)
    }
    if (options?.year !== undefined) {
      await page.getByLabel('Year (1–5)').selectOption(options.year)
    }
    if (options?.quarter !== undefined) {
      await page.getByLabel('Quarter').selectOption(options.quarter)
    }
    if (options?.status !== undefined) {
      await page.getByLabel('Status').selectOption(options.status)
    }
    await page.getByRole('button', { name: 'Create Milestone', exact: true }).click()
    await expect(milestoneRowLocator(page, title)).toHaveCount(1, { timeout: 20_000 })
    await waitForRoadmapLoaded(page)
  } finally {
    page.off('response', onResponse)
  }

  expect(capturedId, `Expected created milestone "${title}" to return a persisted UUID`).toMatch(UUID_REGEX)
  scope?.trackMilestone(title, capturedId)
  return { title, id: capturedId! }
}

export async function editTrackedMilestone(
  page: Page,
  params: {
    title: string
    expectedId: string
    quarter: 'Q1' | 'Q2' | 'Q3' | 'Q4'
    status: 'Planned' | 'In Progress' | 'Completed' | 'Delayed'
  }
): Promise<void> {
  await openSidebarTab(page, 'Roadmap')
  await waitForRoadmapLoaded(page)

  const rows = milestoneRowLocator(page, params.title)
  await expect(rows, `Expected exactly 1 milestone row matching "${params.title}" before editing`).toHaveCount(1)

  const patchPromise = page.waitForResponse(
    (res) =>
      res.request().method() === 'PATCH' &&
      res.url().includes('/rest/v1/roadmap_milestones') &&
      res.url().includes(params.expectedId),
    { timeout: 20_000 }
  )

  await rows.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByLabel('Quarter').selectOption(params.quarter)
  await page.getByLabel('Status').selectOption(params.status)
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click()

  const patchRes = await patchPromise
  expect(patchRes.ok(), `Expected PATCH milestone ${params.expectedId} to succeed`).toBe(true)
  await expect(page.getByRole('status').filter({ hasText: /Milestone updated/i }).first()).toBeVisible({
    timeout: 15_000,
  })
  await waitForRoadmapLoaded(page)
}

async function setSimpleCashFlowInputs(page: Page, cashFlows: string[]): Promise<void> {
  // Remove excess cash-flow inputs when editing from a longer horizon down to a shorter one.
  while ((await page.locator('input[id^="fp-cf-"]').count()) > cashFlows.length) {
    const count = await page.locator('input[id^="fp-cf-"]').count()
    await page.getByRole('button', { name: `Remove Year ${count}`, exact: true }).click()
  }
  while ((await page.locator('input[id^="fp-cf-"]').count()) < cashFlows.length) {
    await page.getByRole('button', { name: '+ Add year', exact: true }).click()
  }
  for (let i = 0; i < cashFlows.length; i += 1) {
    await page.locator(`#fp-cf-${i}`).fill(cashFlows[i])
  }
}

export async function extractSelectedRevisionId(page: Page, expectedScenarioName: string): Promise<string> {
  const detailsCard = page
    .locator('div.rounded-2xl')
    .filter({ has: page.getByRole('heading', { name: expectedScenarioName, exact: true }) })
    .filter({ hasText: /Revision ID:/ })

  await expect(detailsCard).toHaveCount(1, { timeout: 15_000 })
  const text = await detailsCard.innerText()
  const match = /Revision ID:\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(text)
  if (!match) {
    throw new Error(`Could not extract Revision ID UUID for scenario "${expectedScenarioName}".`)
  }
  return match[1]
}

export async function saveSimpleNpvScenario(
  page: Page,
  params: {
    project: DedicatedProjectRef
    scenarioName: string
    initialOutlay: string
    cashFlows: string[]
    discountRatePct: string
    expectedNpv: number
    expectedFormatted: string
    expectedRevisionNumber?: number
    expectedScenarioId?: string
    startNew?: boolean
    changeSummary?: string
    scope?: LiveRunScope
  }
): Promise<SavedScenarioRef> {
  const expectedRev = params.expectedRevisionNumber ?? 1
  const startNew = params.startNew ?? true

  await assertDedicatedProjectSelected(page, params.project)
  if (startNew) {
    await page.getByRole('button', { name: 'Start new scenario', exact: true }).click()
    await assertDedicatedProjectSelected(page, params.project)
    await page.getByLabel('Scenario name').fill(params.scenarioName)
  }

  await page.locator('#fp-currency').selectOption('USD')
  await page.locator('#fp-outlay').fill(params.initialOutlay)
  await page.locator('#fp-rate').fill(params.discountRatePct)
  await setSimpleCashFlowInputs(page, params.cashFlows)
  if (params.changeSummary) {
    await page.getByLabel('Revision change summary (optional)').fill(params.changeSummary)
  }

  const rpcResponsePromise = page.waitForResponse(
    (res) =>
      res.request().method() === 'POST' &&
      res.url().includes('/rest/v1/rpc/save_financial_scenario_revision'),
    { timeout: 25_000 }
  )

  const submitLabel = startNew ? 'Calculate & save scenario' : 'Calculate & save new revision'
  await page.getByRole('button', { name: submitLabel, exact: true }).click()

  const rpcResponse = await rpcResponsePromise
  expect(
    rpcResponse.ok(),
    `Supabase RPC save_financial_scenario_revision failed with HTTP ${rpcResponse.status()}`
  ).toBe(true)

  const rpcBody = (await rpcResponse.json()) as
    | Array<{
        scenario_id?: string
        revision_id?: string
        revision_number?: number
        outputs?: { npv?: number; currency?: string }
      }>
    | {
        scenario_id?: string
        revision_id?: string
        revision_number?: number
        outputs?: { npv?: number; currency?: string }
      }
  const rpcRow = Array.isArray(rpcBody) ? rpcBody[0] : rpcBody
  expect(rpcRow?.scenario_id, 'RPC receipt must include scenario_id UUID').toMatch(UUID_REGEX)
  expect(rpcRow?.revision_id, 'RPC receipt must include revision_id UUID').toMatch(UUID_REGEX)
  expect(rpcRow?.revision_number, 'RPC receipt revision_number mismatch').toBe(expectedRev)
  expect(rpcRow?.outputs?.currency, 'RPC receipt currency mismatch').toBe('USD')
  expect(rpcRow?.outputs?.npv, 'RPC server NPV result mismatch').toBe(params.expectedNpv)
  if (params.expectedScenarioId) {
    expect(rpcRow?.scenario_id, 'Revision 2 must belong to the reopened scenario_id').toBe(
      params.expectedScenarioId
    )
  }

  const escapedFormatted = params.expectedFormatted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const statusRegex = new RegExp(`Committed revision ${expectedRev}.*${escapedFormatted}`)
  await expect(page.getByRole('status').filter({ hasText: statusRegex }).first()).toBeVisible({
    timeout: 25_000,
  })

  const displayedRevisionId = await extractSelectedRevisionId(page, params.scenarioName)
  expect(displayedRevisionId, 'Displayed Revision ID must match committed RPC revision_id').toBe(
    rpcRow!.revision_id
  )
  params.scope?.trackScenario(params.scenarioName, rpcRow!.scenario_id!, rpcRow!.revision_id!)

  return {
    scenarioId: rpcRow!.scenario_id!,
    scenarioName: params.scenarioName,
    revisionId: rpcRow!.revision_id!,
    revisionNumber: expectedRev,
    serverNpv: rpcRow!.outputs!.npv!,
    serverCurrency: rpcRow!.outputs!.currency!,
    expectedNpv: params.expectedNpv,
    expectedFormatted: params.expectedFormatted,
  }
}

export async function verifyPrivateReportDownload(params: {
  page: Page
  context: BrowserContext
  trigger: () => Promise<void>
  format: 'json' | 'csv'
  expectedScenarioName: string
  expectedScenarioId?: string
  expectedProjectName: string
  expectedProjectId?: string
  expectedRevisionId: string
  expectedRevisionNumber: number
  expectedNpv: number
  expectedCurrency?: string
  expectedFormulaNoteRaw?: string
  expectedDashboardUrl: string
  expectedPageCount?: number
}): Promise<{ suggestedFilename: string; byteLength: number; sha256Hex: string; content: string }> {
  const { page, context, format } = params
  const expectedPages = params.expectedPageCount ?? 1
  const expectedCurrency = params.expectedCurrency ?? 'USD'

  const observedDownloads: Download[] = []
  const onDownload = (d: Download) => observedDownloads.push(d)
  page.on('download', onDownload)

  let payload: Awaited<ReturnType<typeof readDownloadPayload>>
  try {
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 25_000 }),
      params.trigger(),
    ])
    payload = await readDownloadPayload(download)
  } finally {
    page.off('download', onDownload)
  }

  expect(observedDownloads.length, 'Expected exactly 1 browser download event per export/download action').toBe(
    1
  )
  expect(payload.byteLength).toBeGreaterThan(20)
  expect(payload.sha256Hex).toMatch(/^[0-9a-f]{64}$/)
  expect(payload.suggestedFilename).toMatch(format === 'json' ? /\.json$/i : /\.csv$/i)
  expect(page.url()).toBe(params.expectedDashboardUrl)
  expect(context.pages().length).toBe(expectedPages)
  await expect(page.locator('aside')).toBeVisible()

  // Confirm the browser never navigated to a raw JSON document
  const bodyPreview = ((await page.locator('body').textContent()) ?? '').trim().slice(0, 40)
  expect(bodyPreview.startsWith('{'), 'Dashboard must never navigate to raw JSON text').toBe(false)

  // Verify SHA-256 verification status banner appears (note: full 64-char byte digest is verified separately via payload.sha256Hex)
  await expect(page.getByRole('status').filter({ hasText: /SHA-256/i }).first()).toBeVisible({
    timeout: 15_000,
  })

  if (format === 'json') {
    const parsed = JSON.parse(payload.content) as {
      provenance?: {
        report_schema_version?: string
        project_id?: string
        project_name?: string
        scenario_id?: string
        scenario_name?: string
        revision_id?: string
        revision_number?: number
        currency?: string
      }
      results?: { npv?: number }
      notes?: Array<{ body?: string }>
      limitations?: string[]
    }
    expect(parsed.provenance?.report_schema_version).toBe('1.0.0')
    expect(parsed.provenance?.revision_id).toBe(params.expectedRevisionId)
    expect(parsed.provenance?.revision_number).toBe(params.expectedRevisionNumber)
    expect(parsed.provenance?.scenario_name).toBe(params.expectedScenarioName)
    expect(parsed.provenance?.project_name).toBe(params.expectedProjectName)
    expect(parsed.provenance?.currency).toBe(expectedCurrency)
    if (params.expectedScenarioId) {
      expect(parsed.provenance?.scenario_id).toBe(params.expectedScenarioId)
    }
    if (params.expectedProjectId) {
      expect(parsed.provenance?.project_id).toBe(params.expectedProjectId)
    }
    expect(parsed.results?.npv).toBe(params.expectedNpv)
    expect(Array.isArray(parsed.limitations) && parsed.limitations.length > 0).toBe(true)
    if (params.expectedFormulaNoteRaw) {
      expect(parsed.notes?.some((n) => n.body === params.expectedFormulaNoteRaw)).toBe(true)
    }
  } else {
    expect(payload.content).toContain('Section,Field,Value,Unit_Or_Note')
    expect(payload.content).toContain(params.expectedRevisionId)
    expect(payload.content).toContain(params.expectedScenarioName)
    expect(payload.content).toContain(params.expectedProjectName)
    if (params.expectedScenarioId) {
      expect(payload.content).toContain(params.expectedScenarioId)
    }
    if (params.expectedProjectId) {
      expect(payload.content).toContain(params.expectedProjectId)
    }
    expect(payload.content).toContain(`Provenance,Revision,${params.expectedRevisionNumber},${params.expectedRevisionId}`)
    const expectedCsvNpv = params.expectedNpv < 0 ? `'${params.expectedNpv}` : String(params.expectedNpv)
    expect(payload.content).toContain(`Result,NPV,${expectedCsvNpv},${expectedCurrency}`)
    expect(payload.content).toContain('Cumulative_PV')
    expect(payload.content).toContain('Limitation')
    if (params.expectedFormulaNoteRaw) {
      // Formula-prefix text MUST be neutralized with a leading apostrophe in CSV cells
      expect(payload.content).toContain(`'${params.expectedFormulaNoteRaw}`)
      expect(payload.content).not.toContain(`,${params.expectedFormulaNoteRaw}`)
    }
  }

  return {
    suggestedFilename: payload.suggestedFilename,
    byteLength: payload.byteLength,
    sha256Hex: payload.sha256Hex,
    content: payload.content,
  }
}

/**
 * Strictly scoped cleanup helpers. Every helper requires an exact unique match (count === 1)
 * and verifies captured identity before invoking Delete or Archive, refusing ambiguous matches.
 */
export async function cleanupTrackedRisk(
  page: Page,
  title: string,
  expectedId?: string
): Promise<'deleted' | 'already_absent'> {
  await openSidebarTab(page, 'Risk Register')
  await waitForRiskRegisterLoaded(page)

  const cards = riskCardLocator(page, title)
  const count = await cards.count()
  if (count === 0) return 'already_absent'
  if (count > 1) {
    throw new Error(
      `Cleanup safety abort: expected 1 risk card matching "${title}", found ${count}. Refusing ambiguous delete.`
    )
  }

  await cards.getByRole('button', { name: 'Delete', exact: true }).click()
  const dialog = page.getByRole('alertdialog', { name: /Delete risk\?/i })
  await expect(dialog).toBeVisible({ timeout: 10_000 })
  await expect(dialog).toContainText(title)

  const deletePromise = page.waitForResponse(
    (res) => res.request().method() === 'DELETE' && res.url().includes('/rest/v1/risk_register_items'),
    { timeout: 20_000 }
  )
  await dialog.getByRole('button', { name: 'Delete risk', exact: true }).click()
  const deleteRes = await deletePromise
  expect(deleteRes.ok(), `DELETE risk "${title}" failed with HTTP ${deleteRes.status()}`).toBe(true)
  if (expectedId) {
    expect(
      deleteRes.url(),
      `Cleanup identity mismatch: DELETE URL did not target captured risk ID ${expectedId}`
    ).toContain(expectedId)
  }
  await expect(cards).toHaveCount(0, { timeout: 20_000 })
  return 'deleted'
}

export async function cleanupTrackedMilestone(
  page: Page,
  title: string,
  expectedId?: string
): Promise<'deleted' | 'already_absent'> {
  await openSidebarTab(page, 'Roadmap')
  await waitForRoadmapLoaded(page)

  const rows = milestoneRowLocator(page, title)
  const count = await rows.count()
  if (count === 0) return 'already_absent'
  if (count > 1) {
    throw new Error(
      `Cleanup safety abort: expected 1 milestone row matching "${title}", found ${count}. Refusing ambiguous delete.`
    )
  }

  await rows.getByRole('button', { name: 'Delete', exact: true }).click()
  const dialog = page.getByRole('alertdialog', { name: /Delete milestone\?/i })
  await expect(dialog).toBeVisible({ timeout: 10_000 })
  await expect(dialog).toContainText(title)

  const deletePromise = page.waitForResponse(
    (res) => res.request().method() === 'DELETE' && res.url().includes('/rest/v1/roadmap_milestones'),
    { timeout: 20_000 }
  )
  await dialog.getByRole('button', { name: 'Delete milestone', exact: true }).click()
  const deleteRes = await deletePromise
  expect(deleteRes.ok(), `DELETE milestone "${title}" failed with HTTP ${deleteRes.status()}`).toBe(true)
  if (expectedId) {
    expect(
      deleteRes.url(),
      `Cleanup identity mismatch: DELETE URL did not target captured milestone ID ${expectedId}`
    ).toContain(expectedId)
  }
  await expect(rows).toHaveCount(0, { timeout: 20_000 })
  return 'deleted'
}

export async function cleanupTrackedScenario(
  page: Page,
  scenarioName: string,
  expectedScenarioId?: string
): Promise<'archived' | 'already_absent'> {
  await openSidebarTab(page, 'Saved Scenarios')
  await waitForSavedScenariosLoaded(page)

  const articles = scenarioArticleLocator(page, scenarioName)
  const count = await articles.count()
  if (count === 0) return 'already_absent'
  if (count > 1) {
    throw new Error(
      `Cleanup safety abort: expected 1 scenario card matching "${scenarioName}", found ${count}. Refusing ambiguous archive.`
    )
  }

  const archivePromise = page.waitForResponse(
    (res) =>
      res.request().method() === 'POST' &&
      res.url().includes('/rest/v1/rpc/archive_financial_scenario'),
    { timeout: 20_000 }
  )
  await articles.getByRole('button', { name: 'Archive', exact: true }).click()
  const archiveRes = await archivePromise
  expect(archiveRes.ok(), `archive_financial_scenario failed for "${scenarioName}"`).toBe(true)
  if (expectedScenarioId) {
    const reqBody = archiveRes.request().postData() ?? ''
    expect(
      reqBody,
      `Cleanup identity mismatch: archive_financial_scenario payload did not target captured scenario ID ${expectedScenarioId}`
    ).toContain(expectedScenarioId)
  }
  await expect(
    page.getByRole('status').filter({ hasText: `Archived "${scenarioName}"` }).first()
  ).toBeVisible({ timeout: 20_000 })
  await expect(articles).toHaveCount(0, { timeout: 20_000 })
  return 'archived'
}

export async function cleanupDedicatedProject(
  page: Page,
  project: DedicatedProjectRef
): Promise<'archived' | 'already_absent'> {
  await openSidebarTab(page, 'Financial Planning')
  await waitForFinancialPlanningLoaded(page)

  const projectSelect = page.locator('#fp-project')
  const matchingOption = projectSelect.locator(`option[value="${project.id}"]`)
  const optionCount = await matchingOption.count()
  if (optionCount === 0) return 'already_absent'
  if (optionCount > 1) {
    throw new Error(
      `Cleanup safety abort: expected 1 option for project ID ${project.id}, found ${optionCount}.`
    )
  }

  const optionLabel = (await matchingOption.textContent())?.trim() ?? ''
  if (optionLabel !== project.name) {
    throw new Error(
      `Cleanup safety abort: option value ${project.id} has label "${optionLabel}", expected "${project.name}".`
    )
  }

  await projectSelect.selectOption(project.id)
  await assertDedicatedProjectSelected(page, project)

  const archivePromise = page.waitForResponse(
    (res) =>
      res.request().method() === 'POST' && res.url().includes('/rest/v1/rpc/archive_project'),
    { timeout: 20_000 }
  )

  // Scope strictly to the project select bar wrapper (sibling of #fp-project) — never broad page Archive buttons.
  const projectBar = projectSelect.locator('..')
  await projectBar.getByRole('button', { name: 'Archive', exact: true }).click()
  await projectBar.getByRole('button', { name: 'Confirm', exact: true }).click()

  const archiveRes = await archivePromise
  expect(archiveRes.ok(), `archive_project failed for "${project.name}"`).toBe(true)
  expect(
    archiveRes.request().postData() ?? '',
    `Cleanup identity mismatch: archive_project payload did not target captured project ID ${project.id}`
  ).toContain(project.id)

  await expect(
    page.getByRole('status').filter({ hasText: `Project "${project.name}" archived` }).first()
  ).toBeVisible({ timeout: 20_000 })
  await expect(projectSelect.locator(`option[value="${project.id}"]`)).toHaveCount(0, {
    timeout: 15_000,
  })
  return 'archived'
}

/**
 * Executes strict, run-scoped cleanup inside a finally block.
 * Preserves immutable audit/revision records by archiving run-scoped scenarios & test project,
 * while hard-deleting run-scoped risks and roadmap milestones.
 */
export async function runScopedCleanup(page: Page, scope: LiveRunScope): Promise<string[]> {
  const errors: string[] = []
  if (page.isClosed()) {
    return ['Skipped cleanup: page was already closed.']
  }

  if (!/\/app(?:$|[?#])/.test(page.url())) {
    try {
      await page.goto('/app', { waitUntil: 'domcontentloaded' })
    } catch (err) {
      errors.push(`Failed navigating to /app for cleanup: ${err instanceof Error ? err.message : String(err)}`)
      return errors
    }
  }

  for (const riskTitle of scope.riskTitles) {
    try {
      await cleanupTrackedRisk(page, riskTitle, scope.recordIds.risks.get(riskTitle))
    } catch (err) {
      errors.push(`Risk cleanup (${riskTitle}): ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  for (const milestoneTitle of scope.milestoneTitles) {
    try {
      await cleanupTrackedMilestone(page, milestoneTitle, scope.recordIds.milestones.get(milestoneTitle))
    } catch (err) {
      errors.push(`Milestone cleanup (${milestoneTitle}): ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  for (const scenarioName of scope.scenarioNames) {
    try {
      await cleanupTrackedScenario(page, scenarioName, scope.recordIds.scenarios.get(scenarioName))
    } catch (err) {
      errors.push(`Scenario cleanup (${scenarioName}): ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  if (scope.project) {
    try {
      await cleanupDedicatedProject(page, scope.project)
    } catch (err) {
      errors.push(
        `Project cleanup (${scope.project.name}): ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  return errors
}

/**
 * Verifies post-cleanup absence of all run-scoped active records after a full browser reload.
 */
export async function verifyScopedCleanupAfterReload(page: Page, scope: LiveRunScope): Promise<void> {
  await page.reload({ waitUntil: 'domcontentloaded' })
  await assertWorkspaceLoaded(page)

  if (scope.riskTitles.length > 0) {
    await openSidebarTab(page, 'Risk Register')
    await waitForRiskRegisterLoaded(page)
    for (const riskTitle of scope.riskTitles) {
      await expect(riskCardLocator(page, riskTitle)).toHaveCount(0)
    }
  }

  if (scope.milestoneTitles.length > 0) {
    await openSidebarTab(page, 'Roadmap')
    await waitForRoadmapLoaded(page)
    for (const milestoneTitle of scope.milestoneTitles) {
      await expect(milestoneRowLocator(page, milestoneTitle)).toHaveCount(0)
    }
  }

  if (scope.scenarioNames.length > 0) {
    await openSidebarTab(page, 'Saved Scenarios')
    await waitForSavedScenariosLoaded(page)
    for (const scenarioName of scope.scenarioNames) {
      await expect(scenarioArticleLocator(page, scenarioName)).toHaveCount(0)
    }
  }

  if (scope.project) {
    await openSidebarTab(page, 'Financial Planning')
    await waitForFinancialPlanningLoaded(page)
    await expect(page.locator('#fp-project').locator(`option[value="${scope.project.id}"]`)).toHaveCount(0)
  }
}
