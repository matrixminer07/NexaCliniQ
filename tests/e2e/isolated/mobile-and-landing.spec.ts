import { expect, test } from '@playwright/test'
import {
  ISOLATED_RESEARCHER,
  IsolatedSupabaseHarness,
} from '../fixtures/isolatedSupabaseHarness'
import {
  assertNoPageHorizontalOverflow,
  openSidebarTab,
  readDownloadPayload,
  signInViaLoginPage,
} from '../fixtures/testHelpers'

/**
 * MODE A — Isolated Local Browser Tests (Playwright network interception; does NOT claim live Supabase verification).
 * Covers:
 *   TEST 15 — Mobile & Responsive Layout across 375×812, 390×844, 768×1024, 1440×900
 *   TEST 16 — Cinematic Landing Page & intro-hero-landscape-v2.mp4 + reduced-motion behavior
 */

function seedResponsiveWorkspace(harness: IsolatedSupabaseHarness) {
  const project = harness.seedProject(ISOLATED_RESEARCHER.id, 'Mobile Responsive Portfolio')
  const rev = harness.seedFinancialRevision({
    ownerId: ISOLATED_RESEARCHER.id,
    projectId: String(project.id),
    projectName: String(project.name),
    scenarioName: 'Responsive NPV Scenario',
    currency: 'USD',
    initialOutlay: 100,
    cashFlows: [60, 60],
    discountRatePct: 10,
  })
  harness.seedPrivateReport({
    ownerId: ISOLATED_RESEARCHER.id,
    projectId: String(project.id),
    scenarioId: String(rev.scenario_id),
    title: 'Responsive Transparency JSON',
    reportType: 'transparency_json',
    mimeType: 'application/json',
    filename: 'responsive-report.json',
    content: JSON.stringify({ report_schema_version: '1.0.0', outputs: { npv: 4.13 } }),
  })
  harness.state.risks.push({
    id: '11111111-7000-4000-8000-000000000001',
    owner_id: ISOLATED_RESEARCHER.id,
    project_id: project.id,
    title: 'Phase III Enrollment Velocity Risk',
    category: 'Clinical',
    severity: 'high',
    probability: 4,
    impact: 5,
    score: 20,
    status: 'Open',
    description: 'Site activation velocity may slip across regional clinical centers.',
    mitigation: 'Expand screening across regional clinical sites',
    due_quarter: '2027 Q2',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  })
}

const REQUIRED_VIEWPORTS = [
  { name: '375x812', width: 375, height: 812, isMobileDrawer: true, runOnMobileProject: false },
  { name: '390x844', width: 390, height: 844, isMobileDrawer: true, runOnMobileProject: true },
  { name: '768x1024', width: 768, height: 1024, isMobileDrawer: false, runOnMobileProject: false },
  { name: '1440x900', width: 1440, height: 900, isMobileDrawer: false, runOnMobileProject: false },
] as const

test.describe('MODE A (Isolated) — Mobile Responsiveness & Landing Experience (TEST 15–16)', () => {
  for (const vp of REQUIRED_VIEWPORTS) {
    test(`TEST 15 (${vp.name}): login, sidebar, Financial Planning, History & Reports, and Risk Register render without unintended horizontal overflow`, async ({
      page,
      context,
    }, testInfo) => {
      if (testInfo.project.name === 'chromium-mobile' && !vp.runOnMobileProject) {
        test.skip(true, 'Non-390x844 responsive breakpoints are verified under chromium-desktop.')
      }
      await page.setViewportSize({ width: vp.width, height: vp.height })

      const harness = new IsolatedSupabaseHarness()
      seedResponsiveWorkspace(harness)
      await harness.attachToContext(context)

      // 1. Login form usability & overflow check
      await page.goto('/login')
      await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
      await assertNoPageHorizontalOverflow(page)

      await signInViaLoginPage(page, ISOLATED_RESEARCHER)
      await assertNoPageHorizontalOverflow(page)

      // 2. Sidebar usability (mobile toggle button on < lg, fixed visible sidebar on desktop)
      const toggleBtn = page.getByRole('button', { name: 'Toggle sidebar' })
      if (vp.isMobileDrawer) {
        await expect(toggleBtn).toBeVisible()
        await toggleBtn.click()
        await expect(page.locator('aside').getByRole('button', { name: 'Financial Planning', exact: true })).toBeVisible()
      } else {
        await expect(page.locator('aside')).toBeVisible()
      }

      // 3. Financial Planning form usability & no horizontal page overflow
      await openSidebarTab(page, 'Financial Planning')
      await expect(page.getByText('Responsive NPV Scenario').first()).toBeVisible()
      await expect(page.locator('#fp-outlay')).toBeVisible()
      await expect(page.getByRole('button', { name: /Calculate & save/i }).first()).toBeVisible()
      await assertNoPageHorizontalOverflow(page)

      // 4. History & Reports download controls accessible & clickable
      await openSidebarTab(page, 'History & Reports')
      await expect(page.getByRole('heading', { name: 'History & Reports' })).toBeVisible()
      await assertNoPageHorizontalOverflow(page)

      const reportDownloadBtn = page
        .locator('tbody tr', { hasText: 'Responsive Transparency JSON' })
        .getByRole('button', { name: 'Download' })
      await reportDownloadBtn.scrollIntoViewIfNeeded()
      await expect(reportDownloadBtn).toBeVisible()
      const [download] = await Promise.all([page.waitForEvent('download'), reportDownloadBtn.click()])
      const payload = await readDownloadPayload(download)
      expect(JSON.parse(payload.content).outputs.npv).toBe(4.13)

      // 5. Risk Register form & risk card accessible without clipping or overflow
      await openSidebarTab(page, 'Risk register')
      await expect(page.getByRole('heading', { name: 'Risk Register' }).first()).toBeVisible()
      await expect(page.getByText('Phase III Enrollment Velocity Risk')).toBeVisible()
      await assertNoPageHorizontalOverflow(page)
    })
  }

  test('TEST 16: Cinematic landing page loads intro-hero-landscape-v2.mp4, stays interactive on desktop & mobile, navigates to #services and /login, and respects reduced-motion', async ({
    page,
    context,
    request,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    await harness.attachToContext(context)

    // 1. Desktop landing page verification
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/')

    await expect(page.getByRole('heading', { name: /AI is Redefining/i })).toBeVisible()
    await expect(page.getByText('Drug Discovery').first()).toBeVisible()
    await assertNoPageHorizontalOverflow(page)

    // Verify cinematic video element references intro-hero-landscape-v2.mp4
    const videoEl = page.locator('video').first()
    await expect(videoEl).toBeAttached()
    const videoSource = page.locator('video source[src="/videos/intro-hero-landscape-v2.mp4"]')
    await expect(videoSource).toHaveCount(1)

    // Verify static video asset is actually served by the frontend dev server
    const videoResponse = await request.get('/videos/intro-hero-landscape-v2.mp4')
    expect([200, 206]).toContain(videoResponse.status())

    // Verify no unintended blocking overlay prevents interacting with primary hero CTAs
    const exploreLink = page.getByRole('link', { name: /Explore Strategy/i })
    await expect(exploreLink).toBeVisible()
    await expect(exploreLink).toHaveAttribute('href', '#services')
    await exploreLink.click()
    await expect(page.locator('#services')).toBeVisible()

    // Verify Login navigation works without obstruction
    const loginLink = page.getByRole('link', { name: 'Login', exact: true })
    await expect(loginLink).toBeVisible()
    await loginLink.click()
    await page.waitForURL(/\/login(?:$|[?#])/)
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()

    // 2. Mobile landing page usability (390x844)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await expect(page.getByRole('heading', { name: /AI is Redefining/i })).toBeVisible()
    await assertNoPageHorizontalOverflow(page)
    await expect(page.getByRole('link', { name: 'Login', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: /Explore Strategy/i })).toBeVisible()

    // 3. Reduced-motion behavior: pauses background video and removes bounce animation
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await expect(page.getByRole('heading', { name: /AI is Redefining/i })).toBeVisible()
    await expect
      .poll(async () => page.locator('video').first().evaluate((v: HTMLVideoElement) => v.paused))
      .toBe(true)
    await expect(page.locator('.animate-bounce')).toHaveCount(0)
  })
})
