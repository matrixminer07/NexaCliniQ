import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import { expect, type Download, type Page } from '@playwright/test'
import { ISOLATED_RESEARCHER, type IsolatedAccount } from './isolatedSupabaseHarness'

/**
 * Signs in via the actual LoginPage UI using semantic locators.
 */
export async function signInViaLoginPage(
  page: Page,
  account: Pick<IsolatedAccount, 'email' | 'password'> = ISOLATED_RESEARCHER
): Promise<void> {
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  await page.getByLabel('Work email').fill(account.email)
  await page.getByLabel('Password', { exact: true }).fill(account.password)
  await page.getByRole('button', { name: 'Sign in to NexaCliniQ' }).click()
  await page.waitForURL(/\/app(?:$|[?#])/, { timeout: 15_000 })
  await expect(page.getByText('NexaCliniQ Workspace')).toBeVisible()
}

/**
 * Navigates to a sidebar tab on both desktop and mobile viewports.
 */
export async function openSidebarTab(page: Page, label: string): Promise<void> {
  const toggleBtn = page.getByRole('button', { name: 'Toggle sidebar' })
  if (await toggleBtn.isVisible()) {
    const aside = page.locator('aside')
    const isHiddenOffscreen = await aside.evaluate((el) => el.className.includes('-translate-x-full'))
    if (isHiddenOffscreen) {
      await toggleBtn.click()
    }
  }
  const aside = page.locator('aside')
  if (label.endsWith('(Ref)')) {
    const refDisclosure = aside.getByRole('button', { name: 'Reference examples', exact: true })
    if (await refDisclosure.isVisible()) {
      const expanded = await refDisclosure.getAttribute('aria-expanded')
      if (expanded !== 'true') {
        await refDisclosure.click()
      }
    }
  }
  await aside.getByRole('button', { name: label, exact: true }).click()
}

/**
 * Reads the downloaded file contents produced by a real Playwright Download event,
 * computes its full SHA-256 hex digest, and removes the temporary local download file.
 */
export async function readDownloadPayload(download: Download): Promise<{
  suggestedFilename: string
  content: string
  byteLength: number
  sha256Hex: string
}> {
  try {
    const filePath = await download.path()
    if (!filePath) {
      throw new Error('Playwright download.path() returned null — download failed or was cancelled.')
    }
    const buf = await fs.readFile(filePath)
    const sha256Hex = crypto.createHash('sha256').update(buf).digest('hex')
    return {
      suggestedFilename: download.suggestedFilename(),
      content: buf.toString('utf8'),
      byteLength: buf.byteLength,
      sha256Hex,
    }
  } finally {
    await download.delete().catch(() => {})
  }
}

/**
 * Asserts the page does not exhibit unintended horizontal overflow beyond a 1px sub-pixel tolerance.
 */
export async function assertNoPageHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    innerWidth: window.innerWidth,
  }))
  expect(
    metrics.scrollWidth,
    `Horizontal overflow detected: scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth}`
  ).toBeLessThanOrEqual(metrics.innerWidth + 1)
}
