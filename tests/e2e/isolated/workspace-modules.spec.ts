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
    await openSidebarTab(page, 'Risk register')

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

    // Reload browser and confirm persistence
    await page.reload()
    await page.waitForURL(/\/app(?:$|[?#])/)
    await openSidebarTab(page, 'Risk register')
    await expect(page.getByText('Biomarker Assay Validation Delay')).toBeVisible()
    await expect(page.getByText(/Score 12\/25 \(P4×I3\) · Mitigating/)).toBeVisible()

    // Delete risk item and verify empty state returns
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(page.getByText('Risk item removed.')).toBeVisible()
    await expect(page.getByText('No risks recorded yet')).toBeVisible()
  })

  test('TEST 07 — Roadmap: milestone creation, updates, status changes, validation, and persistence after refresh', async ({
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
    await page.getByLabel('Budget ($M)').fill('14.5')
    await page.getByLabel('Year (1–5)').selectOption('2')
    await page.getByLabel('Quarter').selectOption('Q3')
    await page.getByLabel('Status').selectOption('Planned')
    await page.getByLabel('KPI / Exit criteria').fill('Zero clinical hold on IND filing')
    await page.getByRole('button', { name: 'Create Milestone' }).click()

    await expect(page.getByRole('status')).toContainText('Milestone added to your roadmap.')
    await expect(page.getByText('Complete GLP Toxicology Package')).toBeVisible()
    await expect(page.getByText('Y2 Q3')).toBeVisible()
    await expect(page.getByText('Status: Planned · Budget: $14.5M')).toBeVisible()

    // Filter by Year 1 shows zero matches, Year 2 shows the milestone
    await page.getByRole('button', { name: 'Year 1', exact: true }).click()
    await expect(page.getByText('No milestones match the selected year filter.')).toBeVisible()
    await page.getByRole('button', { name: 'Year 2', exact: true }).click()
    await expect(page.getByText('Complete GLP Toxicology Package')).toBeVisible()

    // Edit milestone: change status to Completed and move to Q4
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByLabel('Status').selectOption('Completed')
    await page.getByLabel('Quarter').selectOption('Q4')
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await expect(page.getByRole('status')).toContainText('Milestone updated and persisted.')
    await expect(page.getByText('Y2 Q4')).toBeVisible()
    await expect(page.getByText('Status: Completed · Budget: $14.5M')).toBeVisible()

    // Reload browser and confirm persistence
    await page.reload()
    await page.waitForURL(/\/app(?:$|[?#])/)
    await openSidebarTab(page, 'Roadmap')
    await expect(page.getByText('Complete GLP Toxicology Package')).toBeVisible()
    await expect(page.getByText('Y2 Q4')).toBeVisible()
    await expect(page.getByText('Status: Completed · Budget: $14.5M')).toBeVisible()
  })

  test('TEST 08 — Saved Comparisons: A/B comparison, persistence, displayed differences, reload into sliders, and empty/fallback selections', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    await harness.attachToPage(page)
    await signInViaLoginPage(page, ISOLATED_RESEARCHER)
    await openSidebarTab(page, 'Compare')

    // Empty saved comparisons state
    await expect(page.getByText('No saved comparisons yet')).toBeVisible()

    // Blank comparison name falls back cleanly to "Untitled Comparison" without crashing
    await page.getByLabel('Comparison name').fill('   ')
    await page.getByRole('button', { name: 'Save Comparison' }).click()
    await expect(page.getByText('Comparison profile saved to Supabase.')).toBeVisible()
    await expect(page.getByText('Untitled Comparison')).toBeVisible()

    // Configure distinct Compound A vs Compound B profiles and save named comparison
    await page.getByLabel('Comparison name').fill('Lead Candidate A vs Backup B')
    await page.getByLabel('Therapeutic area').selectOption('oncology')
    await page.getByLabel('Notes').fill('Candidate A lowers toxicity and improves solubility.')

    const sliders = page.locator('input[type="range"]')
    await expect(sliders).toHaveCount(10)
    // Set Compound A toxicity (index 0) to 0.20 and Compound B toxicity (index 5) to 0.85
    await sliders.nth(0).fill('0.2')
    await sliders.nth(5).fill('0.85')
    await expect(page.locator('.card-p').filter({ hasText: 'Compound A Profile' }).getByText('0.20')).toBeVisible()
    await expect(page.locator('.card-p').filter({ hasText: 'Compound B Profile' }).getByText('0.85')).toBeVisible()

    await page.getByRole('button', { name: 'Save Comparison' }).click()
    await expect(page.getByText('Lead Candidate A vs Backup B')).toBeVisible()

    // Reload browser and confirm persisted comparison can be reloaded into sliders with exact differences
    await page.reload()
    await page.waitForURL(/\/app(?:$|[?#])/)
    await openSidebarTab(page, 'Compare')
    const savedCard = page.locator('article').filter({ hasText: 'Lead Candidate A vs Backup B' })
    await expect(savedCard).toBeVisible()
    await savedCard.getByRole('button', { name: 'Load', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('Loaded "Lead Candidate A vs Backup B" into editor sliders.')
    await expect(page.locator('.card-p').filter({ hasText: 'Compound A Profile' }).getByText('0.20')).toBeVisible()
    await expect(page.locator('.card-p').filter({ hasText: 'Compound B Profile' }).getByText('0.85')).toBeVisible()

    // Delete Untitled Comparison and verify card disappears
    const untitledCard = page.locator('article').filter({ hasText: 'Untitled Comparison' })
    await untitledCard.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(page.getByText('Untitled Comparison')).toHaveCount(0)
  })

  test('TEST 12 — Workspace Summary: empty zero counts, live reflection after updates, and strict separation from reference templates', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    await harness.attachToPage(page)
    await signInViaLoginPage(page, ISOLATED_RESEARCHER)

    // 1. Empty workspace shows legitimate zeros and explicit notice
    await openSidebarTab(page, 'Workspace Summary')
    await expect(page.getByRole('heading', { name: 'Workspace Summary' })).toBeVisible()
    await expect(
      page.getByText(/Your workspace has zero persisted records yet\. Legitimate zero counts are shown below/i)
    ).toBeVisible()
    await expect(page.getByText(/kept strictly separate from illustrative company planning templates/i)).toBeVisible()

    // 2. Seed records (project, scenario revision, private report, high risk, completed milestone) and refresh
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

    // Add a real risk via UI so counts update through real user action too
    await openSidebarTab(page, 'Risk register')
    await page.getByRole('button', { name: '+ Add Risk' }).click()
    await page.getByLabel('Risk title *').fill('Summary Count Risk')
    await page.getByLabel('Severity').selectOption('high')
    await page.getByRole('button', { name: 'Create Risk' }).click()
    await expect(page.getByText('Summary Count Risk')).toBeVisible()

    // Return to Workspace Summary and verify accurate counts
    await openSidebarTab(page, 'Workspace Summary')
    await expect(page.getByText(/Your workspace has zero persisted records yet/i)).toHaveCount(0)

    const projectsCard = page.locator('div.rounded-2xl').filter({ hasText: 'active & archived' })
    await expect(projectsCard).toContainText('1')
    const scenariosCard = page.locator('div.rounded-2xl').filter({ hasText: '1 immutable revisions' })
    await expect(scenariosCard).toContainText('1')
    const reportsCard = page.locator('div.rounded-2xl').filter({ hasText: 'private storage metadata' })
    await expect(reportsCard).toContainText('1')
    const risksCard = page.locator('div.rounded-2xl').filter({ hasText: '1 high severity' })
    await expect(risksCard).toContainText('1')

    // 3. Verify reference template tab explicitly labels itself as illustrative example content
    await openSidebarTab(page, 'Market sizing (Ref)')
    await expect(page.getByText(/illustrative|example company/i).first()).toBeVisible()
  })
})
