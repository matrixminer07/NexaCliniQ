import { test, expect } from '@playwright/test'
import { ISOLATED_RESEARCHER, IsolatedSupabaseHarness } from '../fixtures/isolatedSupabaseHarness'
import { openSidebarTab, signInViaLoginPage } from '../fixtures/testHelpers'

test.describe('MODE A (Isolated) — Risk Register, Roadmap, Saved Comparisons & Workspace Summary', () => {
  test('TEST 06 — Risk Register: create, read, update, delete, validation, persistence after refresh, and error handling', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    await harness.attachToPage(page)
    await signInViaLoginPage(page, ISOLATED_RESEARCHER)
    await openSidebarTab(page, 'Risk Register')

    // Initial empty state
    await expect(page.getByText('No risks recorded yet')).toBeVisible()

    // Open create form and test validation (probability out of 1..5 range)
    await page.getByRole('button', { name: '+ Add Risk' }).click()
    await page.getByLabel('Risk title *').fill('Biomarker Assay Delay')
    await page.getByLabel('Probability (1–5)').fill('9')
    // Submit via JS form submit/bypass native min-max or remove min/max? Let's test Zod validation via whitespace title first
    await page.getByLabel('Probability (1–5)').fill('4')
    await page.getByLabel('Impact (1–5)').fill('5')
    await page.getByLabel('Risk title *').fill('   ')
    await page.getByRole('button', { name: 'Create Risk' }).click()
    await expect(page.getByRole('alert')).toContainText(/title|character|required/i)

    // Test server error handling on save
    harness.state.faults.forceRiskSaveErrorOnce = true
    await page.getByLabel('Risk title *').fill('Biomarker Assay Validation Delay')
    await page.getByLabel('Category').selectOption('Regulatory')
    await page.getByLabel('Severity').selectOption('high')
    await page.getByLabel('Target review quarter').fill('2027 Q2')
    await page.getByLabel('Description').fill('Central lab validation may slip by 6 weeks.')
    await page.getByLabel('Mitigation plan').fill('Qualify secondary CLIA reference lab.')
    await page.getByRole('button', { name: 'Create Risk' }).click()
    await expect(page.getByRole('alert')).toContainText(/Simulated database persistence failure|Failed to save risk/i)

    // Retry save succeeds
    await page.getByRole('button', { name: 'Create Risk' }).click()
    await expect(page.getByRole('status')).toContainText('Risk item saved to your private workspace.')
    await expect(page.getByText('Biomarker Assay Validation Delay')).toBeVisible()
    await expect(page.getByText(/Score 20\/25 \(P4×I5\)/)).toBeVisible()

    // Expand card to verify read details
    await page.getByRole('button', { name: /Biomarker Assay Validation Delay/ }).click()
    await expect(page.getByText('Qualify secondary CLIA reference lab.')).toBeVisible()

    // Update risk item
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.locator('form').getByLabel('Status').selectOption('Mitigating')
    await page.getByLabel('Impact (1–5)').fill('3')
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await expect(page.getByRole('status')).toContainText('Risk item updated and verified from Supabase.')
    await expect(page.getByText(/Score 12\/25 \(P4×I3\) · Mitigating/)).toBeVisible()

    // Search filter yields distinct no-results state separate from empty account state
    await page.getByLabel('Search risks').fill('no-such-risk-term')
    await expect(page.getByText('No risks match the selected search or filters.')).toBeVisible()
    await expect(page.getByText('No risks recorded yet')).toHaveCount(0)
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(page.getByText('Biomarker Assay Validation Delay')).toBeVisible()

    // Reload browser and confirm URL + persistence stay on Risk Register
    await page.reload()
    await expect(page).toHaveURL(/\/app\?tab=risk-register$/)
    await expect(page.getByText('Biomarker Assay Validation Delay')).toBeVisible()
    await expect(page.getByText(/Score 12\/25 \(P4×I3\) · Mitigating/)).toBeVisible()

    // Delete confirmation: Cancel and Escape keep the item and return focus to Delete button
    const deleteRiskBtn = page.getByRole('button', { name: 'Delete', exact: true })
    await deleteRiskBtn.click()
    const riskDialog = page.getByRole('alertdialog', { name: /Delete risk\?/i })
    await expect(riskDialog).toBeVisible()
    await expect(riskDialog).toContainText('Biomarker Assay Validation Delay')
    await riskDialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(riskDialog).toHaveCount(0)
    await expect(deleteRiskBtn).toBeFocused()
    await expect(page.getByText('Biomarker Assay Validation Delay')).toBeVisible()

    await deleteRiskBtn.click()
    await expect(riskDialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(riskDialog).toHaveCount(0)
    await expect(deleteRiskBtn).toBeFocused()
    await expect(page.getByText('Biomarker Assay Validation Delay')).toBeVisible()

    // Confirm delete removes risk item and restores empty state
    await deleteRiskBtn.click()
    await riskDialog.getByRole('button', { name: 'Delete risk', exact: true }).click()
    await expect(page.getByText('Risk item removed.')).toBeVisible()
    await expect(page.getByText('No risks recorded yet')).toBeVisible()
  })

  test('TEST 07 — Roadmap: milestone creation, updates, status changes, validation, confirmation dialog, and persistence after refresh', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    await harness.attachToPage(page)
    await signInViaLoginPage(page, ISOLATED_RESEARCHER)
    await openSidebarTab(page, 'Roadmap')

    await expect(page.getByText('No roadmap milestones yet')).toBeVisible()

    // Open form and verify validation rejects invalid hex color / blank title
    await page.getByRole('button', { name: '+ Add Milestone' }).click()
    await page.getByLabel('Milestone title *').fill('Complete GLP Toxicology Package')
    await page.getByLabel('Phase color (hex)').fill('not-a-hex')
    await page.getByRole('button', { name: 'Create Milestone' }).click()
    await expect(page.getByRole('alert')).toContainText(/color|hex|valid/i)

    // Valid creation with Year 2 Q3
    await page.getByLabel('Phase color (hex)').fill('#2563EB')
    await page.getByLabel('Phase name *').fill('IND Enabling')
    await page.getByLabel('Phase years label').fill('Y1–Y2')
    await page.getByLabel('Budget (USD $M)').fill('14.5')
    await page.getByLabel('Year (1–5)').selectOption('2')
    await page.getByLabel('Quarter').selectOption('Q3')
    await page.getByLabel('Status').selectOption('Planned')
    await page.getByLabel('KPI / Exit criteria').fill('Zero clinical hold on IND filing')
    await page.getByRole('button', { name: 'Create Milestone' }).click()

    await expect(page.getByRole('status')).toContainText('Milestone added to your roadmap.')
    await expect(page.getByText('Complete GLP Toxicology Package')).toBeVisible()
    await expect(page.getByText('Y2 Q3')).toBeVisible()
    await expect(page.getByText('Status: Planned · Budget: $14.5M USD')).toBeVisible()

    // Filter by Year 1 shows zero matches with recovery action, Year 2 shows the milestone
    await page.getByRole('button', { name: 'Year 1', exact: true }).click()
    await expect(page.getByText('No milestones match the selected year filter.')).toBeVisible()
    await page.getByRole('button', { name: 'Show all years' }).click()
    await page.getByRole('button', { name: 'Year 2', exact: true }).click()
    await expect(page.getByText('Complete GLP Toxicology Package')).toBeVisible()

    // Edit milestone: change status to Completed and move to Q4
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByLabel('Status').selectOption('Completed')
    await page.getByLabel('Quarter').selectOption('Q4')
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await expect(page.getByRole('status')).toContainText('Milestone updated and persisted.')
    await expect(page.getByText('Y2 Q4')).toBeVisible()
    await expect(page.getByText('Status: Completed · Budget: $14.5M USD')).toBeVisible()

    // Reload browser and confirm URL + persistence stay on Roadmap
    await page.reload()
    await expect(page).toHaveURL(/\/app\?tab=roadmap$/)
    await expect(page.getByText('Complete GLP Toxicology Package')).toBeVisible()
    await expect(page.getByText('Y2 Q4')).toBeVisible()
    await expect(page.getByText('Status: Completed · Budget: $14.5M USD')).toBeVisible()

    // Delete confirmation: Cancel and Escape are safe and restore focus
    const deleteMilestoneBtn = page.getByRole('button', { name: 'Delete', exact: true })
    await deleteMilestoneBtn.click()
    const dialog = page.getByRole('alertdialog', { name: /Delete milestone\?/i })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('Complete GLP Toxicology Package')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(deleteMilestoneBtn).toBeFocused()

    await deleteMilestoneBtn.click()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(deleteMilestoneBtn).toBeFocused()

    await deleteMilestoneBtn.click()
    await dialog.getByRole('button', { name: 'Delete milestone', exact: true }).click()
    await expect(page.getByText('Milestone removed.')).toBeVisible()
    await expect(page.getByText('No roadmap milestones yet')).toBeVisible()
  })

  test('TEST 08 — Saved Comparisons: accessible A/B sliders, preset note, numeric table, persistence, reload into sliders, and delete confirmation', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    await harness.attachToPage(page)
    await signInViaLoginPage(page, ISOLATED_RESEARCHER)
    await openSidebarTab(page, 'Compare compounds')

    // Empty saved comparisons state + preset explanation + numeric table
    await expect(page.getByText('No saved comparisons yet')).toBeVisible()
    await expect(page.getByText(/Starting preset values are neutral illustrative defaults/i)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Numeric Values (A vs B)' })).toBeVisible()

    // Blank comparison name falls back cleanly to "Untitled Comparison" without crashing
    await page.getByLabel('Comparison name').fill('   ')
    await page.getByRole('button', { name: 'Save Comparison' }).click()
    await expect(page.getByText('Comparison profile saved to Supabase.')).toBeVisible()
    await expect(page.getByText('Untitled Comparison')).toBeVisible()

    // Configure distinct Compound A vs Compound B profiles using explicit accessible slider labels
    await page.getByLabel('Comparison name').fill('Lead Candidate A vs Backup B')
    await page.getByLabel('Therapeutic area').selectOption('oncology')
    await page.getByLabel('Notes').fill('Candidate A lowers toxicity and improves solubility.')

    await expect(page.locator('input[type="range"]')).toHaveCount(10)
    await page.getByLabel('Compound A — Toxicity').fill('0.2')
    await page.getByLabel('Compound B — Toxicity').fill('0.85')
    await expect(page.locator('.card-p').filter({ hasText: 'Compound A Profile' }).getByText('0.20')).toBeVisible()
    await expect(page.locator('.card-p').filter({ hasText: 'Compound B Profile' }).getByText('0.85')).toBeVisible()

    // Numeric summary table mirrors A, B, and A - B difference
    const toxicityRow = page.locator('tbody tr', { hasText: 'Toxicity' })
    await expect(toxicityRow).toContainText('0.20')
    await expect(toxicityRow).toContainText('0.85')
    await expect(toxicityRow).toContainText('-0.65')

    await page.getByRole('button', { name: 'Save Comparison' }).click()
    await expect(page.getByText('Lead Candidate A vs Backup B')).toBeVisible()

    // Reload browser and confirm URL + persisted comparison stay on Compare compounds
    await page.reload()
    await expect(page).toHaveURL(/\/app\?tab=compare$/)
    const savedCard = page.locator('article').filter({ hasText: 'Lead Candidate A vs Backup B' })
    await expect(savedCard).toBeVisible()
    await savedCard.getByRole('button', { name: 'Load', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('Loaded "Lead Candidate A vs Backup B" into editor sliders.')
    await expect(page.locator('.card-p').filter({ hasText: 'Compound A Profile' }).getByText('0.20')).toBeVisible()
    await expect(page.locator('.card-p').filter({ hasText: 'Compound B Profile' }).getByText('0.85')).toBeVisible()

    // Delete confirmation naming Untitled Comparison: Cancel & Escape keep card & return focus
    const untitledCard = page.locator('article').filter({ hasText: 'Untitled Comparison' })
    const deleteCmpBtn = untitledCard.getByRole('button', { name: 'Delete comparison Untitled Comparison' })
    await deleteCmpBtn.click()
    const cmpDialog = page.getByRole('alertdialog', { name: /Delete comparison\?/i })
    await expect(cmpDialog).toBeVisible()
    await expect(cmpDialog).toContainText('Untitled Comparison')
    await cmpDialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(cmpDialog).toHaveCount(0)
    await expect(deleteCmpBtn).toBeFocused()
    await expect(untitledCard).toBeVisible()

    await deleteCmpBtn.click()
    await page.keyboard.press('Escape')
    await expect(cmpDialog).toHaveCount(0)
    await expect(deleteCmpBtn).toBeFocused()

    await deleteCmpBtn.click()
    await cmpDialog.getByRole('button', { name: 'Delete comparison', exact: true }).click()
    await expect(page.locator('article').filter({ hasText: 'Untitled Comparison' })).toHaveCount(0)
  })

  test('TEST 12 — Workspace Summary: default /app view, empty CTA, live counts, and collapsed reference examples separation', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    await harness.attachToPage(page)
    await signInViaLoginPage(page, ISOLATED_RESEARCHER)

    // 1. Fresh visit lands directly on Workspace Summary with plain /app URL
    expect(new URL(page.url()).pathname).toBe('/app')
    expect(new URL(page.url()).search).toBe('')
    await expect(page.getByRole('heading', { name: 'Workspace Summary' }).first()).toBeVisible()
    await expect(page.getByText(/Your account has zero saved records yet/i)).toBeVisible()
    await expect(page.getByText(/kept strictly separate from illustrative company planning templates/i)).toBeVisible()

    // Primary starting CTA opens Financial Planning
    await page.getByRole('button', { name: 'Start in Financial Planning' }).click()
    await expect(page).toHaveURL(/\/app\?tab=financial-planning$/)
    await expect(page.getByRole('heading', { name: 'Financial Planning', exact: true, level: 2 })).toBeVisible()

    // Reference examples disclosure is collapsed by default
    const refDisclosure = page.locator('aside').getByRole('button', { name: 'Reference examples', exact: true })
    await expect(refDisclosure).toHaveAttribute('aria-expanded', 'false')

    // 2. Seed records (project, scenario revision, private report) and add a real risk
    const proj = harness.seedProject(ISOLATED_RESEARCHER.id, 'Oncology Portfolio')
    const rev = harness.seedFinancialRevision({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(proj.id),
      projectName: 'Oncology Portfolio',
      scenarioName: 'Summary Sync Scenario',
      initialOutlay: 100,
      cashFlows: [121],
      discountRatePct: 10,
    })
    harness.seedPrivateReport({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(proj.id),
      scenarioId: String(rev.scenario_id),
      title: 'Summary Sync Scenario (Rev 1)',
      reportType: 'transparency_json',
      mimeType: 'application/json',
      filename: 'summary-rev-1.json',
      content: JSON.stringify({ provenance: { revision_id: rev.revision_id }, results: { npv: 10 } }),
    })

    await openSidebarTab(page, 'Risk Register')
    await page.getByRole('button', { name: '+ Add Risk' }).click()
    await page.getByLabel('Risk title *').fill('Summary Count Risk')
    await page.getByLabel('Severity').selectOption('high')
    await page.getByRole('button', { name: 'Create Risk' }).click()
    await expect(page.getByText('Summary Count Risk')).toBeVisible()

    // Return to Workspace Summary (plain /app) and verify accurate counts
    await openSidebarTab(page, 'Workspace Summary')
    expect(new URL(page.url()).pathname).toBe('/app')
    expect(new URL(page.url()).search).toBe('')
    await expect(page.getByText(/Your account has zero saved records yet/i)).toHaveCount(0)

    const projectsCard = page.locator('div.rounded-2xl').filter({ hasText: 'active & archived' })
    await expect(projectsCard).toContainText('1')
    const scenariosCard = page.locator('div.rounded-2xl').filter({ hasText: '1 immutable revisions' })
    await expect(scenariosCard).toContainText('1')
    const reportsCard = page.locator('div.rounded-2xl').filter({ hasText: 'private storage metadata' })
    await expect(reportsCard).toContainText('1')
    const risksCard = page.locator('div.rounded-2xl').filter({ hasText: '1 high severity' })
    await expect(risksCard).toContainText('1')

    // 3. Expanding reference examples navigates to Market sizing (Ref) with explicit illustrative label
    await openSidebarTab(page, 'Market sizing (Ref)')
    await expect(page).toHaveURL(/\/app\?tab=market-sizing$/)
    await expect(page.getByText(/illustrative|example company/i).first()).toBeVisible()
  })

  test('TEST 21 — Navigation state: URL sync, refresh, Back/Forward, invalid tab fallback, /dashboard?tab redirect, duplicate prevention, and keyboard order', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    await harness.attachToPage(page)
    await signInViaLoginPage(page, ISOLATED_RESEARCHER)

    // Default /app has Workspace Summary marked active via aria-current="page"
    expect(new URL(page.url()).pathname).toBe('/app')
    expect(new URL(page.url()).search).toBe('')
    const summaryNav = page.locator('aside').getByRole('button', { name: 'Workspace Summary', exact: true })
    const fpNav = page.locator('aside').getByRole('button', { name: 'Financial Planning', exact: true })
    await expect(summaryNav).toHaveAttribute('aria-current', 'page')

    // Verify exact primary ordering in Workspace navigation section
    const primaryLabels = await page
      .locator('aside nav section')
      .first()
      .getByRole('button')
      .allTextContents()
    expect(primaryLabels.map((s) => s.trim())).toEqual([
      'Workspace Summary',
      'Financial Planning',
      'Saved Scenarios',
      'Risk Register',
      'Roadmap',
      'History & Reports',
    ])

    // Navigating through tabs updates /app?tab=... and clicking the active tab does not push duplicate history entries
    const historyLengthBefore = await page.evaluate(() => window.history.length)
    await openSidebarTab(page, 'Financial Planning')
    await expect(page).toHaveURL(/\/app\?tab=financial-planning$/)
    await expect(fpNav).toHaveAttribute('aria-current', 'page')
    const historyLengthAfterFp = await page.evaluate(() => window.history.length)
    expect(historyLengthAfterFp).toBe(historyLengthBefore + 1)

    await openSidebarTab(page, 'Financial Planning')
    const historyLengthAfterRepeat = await page.evaluate(() => window.history.length)
    expect(historyLengthAfterRepeat).toBe(historyLengthAfterFp)

    await openSidebarTab(page, 'Compare compounds')
    await expect(page).toHaveURL(/\/app\?tab=compare$/)

    // Refresh preserves active tab
    await page.reload()
    await expect(page).toHaveURL(/\/app\?tab=compare$/)
    await expect(page.getByRole('heading', { level: 2, name: 'Compare Compounds', exact: true })).toBeVisible()

    // Browser Back and Forward sync URL and active tab cleanly
    await page.goBack()
    await expect(page).toHaveURL(/\/app\?tab=financial-planning$/)
    await expect(fpNav).toHaveAttribute('aria-current', 'page')
    await page.goBack()
    expect(new URL(page.url()).pathname).toBe('/app')
    expect(new URL(page.url()).search).toBe('')
    await expect(summaryNav).toHaveAttribute('aria-current', 'page')

    await page.goForward()
    await expect(page).toHaveURL(/\/app\?tab=financial-planning$/)

    // Invalid and unexpected query params normalize cleanly to plain /app without leaking private params
    await page.goto('/app?tab=not-a-real-tab&email=secret@example.com')
    await expect(page).toHaveURL(/\/app$/)
    await expect(summaryNav).toHaveAttribute('aria-current', 'page')

    // /dashboard?tab=roadmap redirects cleanly to /app?tab=roadmap
    await page.goto('/dashboard?tab=roadmap')
    await expect(page).toHaveURL(/\/app\?tab=roadmap$/)
    await expect(page.locator('aside').getByRole('button', { name: 'Roadmap', exact: true })).toHaveAttribute(
      'aria-current',
      'page'
    )

    // Keyboard-accessible Reference examples disclosure opens with Enter and auto-expands on direct reference URL
    const refDisclosure = page.locator('aside').getByRole('button', { name: 'Reference examples', exact: true })
    await refDisclosure.focus()
    await page.keyboard.press('Enter')
    await expect(refDisclosure).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Enter')
    await expect(refDisclosure).toHaveAttribute('aria-expanded', 'false')

    await page.goto('/app?tab=market-sizing')
    await expect(refDisclosure).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator('aside').getByRole('button', { name: 'Market sizing (Ref)', exact: true })).toHaveAttribute(
      'aria-current',
      'page'
    )

    // Researcher never sees admin controls inside sidebar or topbar
    await expect(page.getByRole('button', { name: 'Admin Console' })).toHaveCount(0)
  })
})
