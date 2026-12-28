import { expect, test } from '@playwright/test'
import { IsolatedSupabaseHarness } from '../fixtures/isolatedSupabaseHarness'
import { assertNoPageHorizontalOverflow } from '../fixtures/testHelpers'

const CONFIGURED_PORT = Number(process.env.PLAYWRIGHT_PORT || 4173) + 1
const CONFIGURED_BASE_URL = `http://127.0.0.1:${CONFIGURED_PORT}`

/**
 * MODE A — Isolated Local Browser Tests (Playwright network interception; does NOT claim live services).
 * Covers:
 *   TEST 19 — LandingPage behavior when optional VITE_NODE_API_URL IS configured:
 *     (a) Healthy feed rendering + newsletter validation + stored/provider_accepted/skipped status distinction
 *     (b) Failing optional service renders a single concise non-technical notice without raw env names or duplicate errors
 */

test.describe('MODE A (Isolated) — Configured Optional Landing Service (TEST 19)', () => {
  test('TEST 19: Configured optional service renders reference feed and newsletter cleanly, and degrades without raw errors or duplicates on failure', async ({
    page,
    context,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    await harness.attachToContext(context)

    let simulateFailure = false
    let nextContactDelivery: 'skipped_unconfigured' | 'provider_accepted' = 'skipped_unconfigured'

    const corsHeaders = {
      'access-control-allow-origin': CONFIGURED_BASE_URL,
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type, authorization, x-request-id, accept',
    }

    await context.route('https://e2e-node-api.local/api/**', async (route) => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: corsHeaders })
        return
      }

      const url = route.request().url()

      if (simulateFailure) {
        await route.fulfill({
          status: 503,
          headers: corsHeaders,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'Internal backend fault: VITE_NODE_API_URL upstream unavailable',
          }),
        })
        return
      }

      if (url.endsWith('/strategies')) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: 'application/json',
          body: JSON.stringify({
            options: [
              {
                id: 'opt-hybrid',
                name: 'Hybrid Approach',
                summary: 'Illustrative combined workflow reference.',
                timeline: '5–6 years',
                focus: 'Phased R&D budget review',
              },
            ],
          }),
        })
        return
      }

      if (url.endsWith('/analysis')) {
        await route.fulfill({
          status: 200,
          headers: corsHeaders,
          contentType: 'application/json',
          body: JSON.stringify({
            betterOption: 'Hybrid Approach',
            rationale: 'Illustrative balance between upfront cost and revision traceability.',
            riskNote: 'Reference example only.',
          }),
        })
        return
      }

      if (url.endsWith('/contact')) {
        const accepted = nextContactDelivery === 'provider_accepted'
        await route.fulfill({
          status: 201,
          headers: corsHeaders,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            requestStored: true,
            providerAccepted: accepted,
            emailDelivery: nextContactDelivery,
            emailStatus: accepted ? 'sent' : 'skipped',
            message: 'Stored',
          }),
        })
        return
      }

      await route.fulfill({ status: 404, headers: corsHeaders, body: '{}' })
    })

    // Part A — Healthy configured service
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(`${CONFIGURED_BASE_URL}/`)

    await expect(page.locator('#reference-feed')).toBeVisible()
    await expect(page.locator('#reference-feed')).toContainText('Hybrid Approach')
    await expect(page.locator('#newsletter')).toBeVisible()
    await expect(page.locator('header a[href="#newsletter"]')).toBeVisible()
    await assertNoPageHorizontalOverflow(page)

    // Invalid email validation
    const emailInput = page.locator('#landing-newsletter-email')
    const subscribeBtn = page.locator('#newsletter').getByRole('button', { name: 'Subscribe' })
    await emailInput.fill('not-an-email')
    await subscribeBtn.click()
    await expect(page.locator('#newsletter [role="status"]')).toContainText('Enter a valid email address.')

    // Stored request with skipped confirmation email (unconfigured email provider)
    nextContactDelivery = 'skipped_unconfigured'
    await emailInput.fill('planner@example.com')
    await subscribeBtn.click()
    await expect(page.locator('#newsletter [role="status"]')).toContainText(
      'Request stored. Confirmation email was skipped because no email provider is configured.'
    )

    // Stored request accepted by email provider
    nextContactDelivery = 'provider_accepted'
    await emailInput.fill('planner2@example.com')
    await subscribeBtn.click()
    await expect(page.locator('#newsletter [role="status"]')).toContainText(
      'Request stored and accepted by the email provider for confirmation delivery.'
    )

    // Part B — Failing configured service (must show single concise non-technical notice, never raw error or env vars)
    simulateFailure = true
    await page.reload()

    const feedStatus = page.locator('#reference-feed [role="status"]')
    await expect(feedStatus).toHaveCount(1)
    await expect(feedStatus).toContainText('Optional reference content is temporarily unavailable.')

    // Submit newsletter during failure -> concise non-technical message, no raw server error
    await page.locator('#landing-newsletter-email').fill('failcheck@example.com')
    await page.locator('#newsletter').getByRole('button', { name: 'Subscribe' }).click()
    await expect(page.locator('#newsletter [role="status"]')).toContainText(
      'Unable to submit right now. Please try again later.'
    )

    const bodyText = await page.locator('body').innerText()
    expect(bodyText).not.toContain('VITE_API_URL')
    expect(bodyText).not.toContain('VITE_NODE_API_URL')
    expect(bodyText).not.toContain('Internal backend fault')
  })
})
