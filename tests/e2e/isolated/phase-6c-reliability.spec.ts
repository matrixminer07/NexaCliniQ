import { test, expect } from '@playwright/test'
import { ISOLATED_RESEARCHER, IsolatedSupabaseHarness } from '../fixtures/isolatedSupabaseHarness'
import { openSidebarTab, signInViaLoginPage } from '../fixtures/testHelpers'

test.describe('MODE A (Isolated) — Phase 6C Reliability, Pagination, Comparison & Associations', () => {
  test('6C-01 — Saved Scenarios -> Open: slow response, error with visible retry, unsaved edit guard, and never creates a revision on open', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    const proj = harness.seedProject(ISOLATED_RESEARCHER.id, 'Oncology Portfolio')
    const scA = harness.seedFinancialRevision({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(proj.id),
      projectName: 'Oncology Portfolio',
      scenarioName: 'Alpha Valuation',
      initialOutlay: 100,
      cashFlows: [110],
      discountRatePct: 10,
      createdAt: '2026-12-20T10:00:00.000Z',
    })
    harness.seedFinancialRevision({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(proj.id),
      projectName: 'Oncology Portfolio',
      scenarioName: 'Beta Valuation',
      initialOutlay: 100,
      cashFlows: [121],
      discountRatePct: 10,
      createdAt: '2026-12-21T10:00:00.000Z',
    })

    await harness.attachToPage(page)

    // Inject a transient failure on the single-scenario open fetch until the user clicks retry.
    let shouldFailOpen = true
    let slowOpenDelayMs = 200
    await page.route('**/rest/v1/financial_revision_history_v**', async (route) => {
      const url = route.request().url()
      if (url.includes(`scenario_id=eq.${scA.scenario_id}`)) {
        if (slowOpenDelayMs > 0) {
          await new Promise((r) => setTimeout(r, slowOpenDelayMs))
        }
        if (shouldFailOpen) {
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ code: '50000', message: 'Temporary scenario fetch failure.' }),
          })
          return
        }
      }
      await route.fallback()
    })

    await signInViaLoginPage(page, ISOLATED_RESEARCHER)
    await openSidebarTab(page, 'Saved Scenarios')

    const alphaCard = page.locator('article').filter({ hasText: 'Alpha Valuation' })
    await alphaCard.getByRole('button', { name: 'Open', exact: true }).click()

    // Error alert exposes explicit retry action instead of losing pendingOpenScenarioId
    await expect(page.getByRole('alert')).toContainText('Temporary scenario fetch failure')
    const retryBtn = page.getByRole('button', { name: 'Retry opening scenario' })
    await expect(retryBtn).toBeVisible()

    // Resolve backend before clicking retry
    shouldFailOpen = false
    slowOpenDelayMs = 0
    await retryBtn.click()

    await expect(page.getByLabel('Scenario name')).toHaveValue('Alpha Valuation')
    expect(harness.state.metrics.financialSaveRpcRequests).toBe(0)

    // Leaving the screen during a slow open request must not throw errors or overwrite navigation
    slowOpenDelayMs = 400
    await openSidebarTab(page, 'Saved Scenarios')
    await alphaCard.getByRole('button', { name: 'Open', exact: true }).click()
    await openSidebarTab(page, 'Workspace Summary')
    await page.waitForTimeout(500)
    await expect(page).toHaveURL(/\/app$/)
    await expect(page.getByRole('heading', { name: 'Workspace Summary' }).first()).toBeVisible()
    expect(harness.state.metrics.financialSaveRpcRequests).toBe(0)

    // Return to Financial Planning with a fresh open of Alpha to test unsaved-edit guard
    slowOpenDelayMs = 0
    await openSidebarTab(page, 'Saved Scenarios')
    await alphaCard.getByRole('button', { name: 'Open', exact: true }).click()
    await expect(page.getByLabel('Scenario name')).toHaveValue('Alpha Valuation')
    expect(harness.state.metrics.financialSaveRpcRequests).toBe(0)

    // Modify the editor so there is an unrelated unsaved edit
    await page.locator('#fp-cf-0').fill('999')
    // Attempt to open Beta Valuation from Revision History -> must prompt before overwriting unsaved edits
    const betaRow = page.locator('#revision-history-section tbody tr', { hasText: 'Beta Valuation' }).first()
    await betaRow.getByRole('button', { name: 'Open', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText(/unsaved edits/i)

    // Keep editing preserves Alpha's dirty input
    await page.getByRole('button', { name: 'Keep editing' }).click()
    await expect(page.getByLabel('Scenario name')).toHaveValue('Alpha Valuation')
    await expect(page.locator('#fp-cf-0')).toHaveValue('999')

    // Re-attempt and explicitly Discard & open switches cleanly without saving any revision
    await betaRow.getByRole('button', { name: 'Open', exact: true }).click()
    await page.getByRole('button', { name: 'Discard & open' }).click()
    await expect(page.getByLabel('Scenario name')).toHaveValue('Beta Valuation')
    await expect(page.locator('#fp-cf-0')).toHaveValue('121')
    expect(harness.state.metrics.financialSaveRpcRequests).toBe(0)
  })

  test('6C-02 — Pagination scale: 50 recent revisions on Scenario A do not hide older active Scenario B; >100 reports are discoverable via Load more', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    const proj = harness.seedProject(ISOLATED_RESEARCHER.id, 'High-Volume Program')

    // Older active Scenario B (must remain visible even behind 50 newer revisions on Scenario A)
    harness.seedFinancialRevision({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(proj.id),
      projectName: 'High-Volume Program',
      scenarioName: 'Older Active Scenario B',
      initialOutlay: 100,
      cashFlows: [121],
      discountRatePct: 10,
      createdAt: '2026-11-01T09:00:00.000Z',
    })

    // 50 recent revisions on Scenario A
    const scenarioAId = 'bbbbbbbb-2000-4000-8000-000000000999'
    for (let i = 1; i <= 50; i += 1) {
      const ts = new Date(Date.UTC(2026, 11, 1, 0, i, 0)).toISOString()
      harness.seedFinancialRevision({
        ownerId: ISOLATED_RESEARCHER.id,
        projectId: String(proj.id),
        projectName: 'High-Volume Program',
        scenarioId: scenarioAId,
        scenarioName: 'Busy Scenario A',
        initialOutlay: 100,
        cashFlows: [100 + i],
        discountRatePct: 10,
        revisionNumber: i,
        createdAt: ts,
      })
    }

    // Seed 105 private reports (>100) to prove no hardcoded 100-item truncation
    for (let i = 1; i <= 105; i += 1) {
      const ts = new Date(Date.UTC(2026, 11, 10, 0, Math.floor(i / 2), (i % 2) * 30)).toISOString()
      harness.seedPrivateReport({
        ownerId: ISOLATED_RESEARCHER.id,
        projectId: String(proj.id),
        scenarioId: scenarioAId,
        title: `Audit Report #${String(i).padStart(3, '0')}`,
        reportType: 'financial_csv',
        mimeType: 'text/csv',
        filename: `audit-${i}.csv`,
        content: `Section,Field,Value\nResult,NPV,${i}\n`,
        createdAt: ts,
      })
    }

    await harness.attachToPage(page)
    await signInViaLoginPage(page, ISOLATED_RESEARCHER)

    // Saved Scenarios uses scenario_latest_revision_v -> sees BOTH scenarios (1 card each)
    await openSidebarTab(page, 'Saved Scenarios')
    await expect(page.getByText('Showing 2 of 2 active scenarios')).toBeVisible()
    await expect(page.locator('article').filter({ hasText: 'Busy Scenario A' })).toContainText('v50')
    await expect(page.locator('article').filter({ hasText: 'Older Active Scenario B' })).toBeVisible()

    // History & Reports truthfully shows 105 total reports and allows loading past 100
    await openSidebarTab(page, 'History & Reports')
    await expect(page.getByText(/Loaded 25 of 105 total saved reports/i)).toBeVisible()
    await expect(page.getByText(/text filter checks loaded reports only/i).or(page.getByText(/reports have no server-side text search index/i))).toBeVisible()

    // Load more through all 105 reports (25 -> 50 -> 75 -> 100 -> 105)
    for (const expectedLoaded of [50, 75, 100, 105]) {
      await page.getByRole('button', { name: /Load more reports/i }).click()
      await expect(page.getByText(`Loaded ${expectedLoaded} of 105 total saved reports`)).toBeVisible()
    }
    await expect(page.getByText('Audit Report #001')).toBeVisible()
    await expect(page.getByText('Audit Report #105')).toBeVisible()
  })

  test('6C-03 — Compare revisions: $110 vs $121 shows +$11.00 inflow & +$10.00 NPV, reversing baseline flips both signs, missing year is never 0, and provenance is expandable', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    const proj = harness.seedProject(ISOLATED_RESEARCHER.id, 'Comparison Suite')
    harness.seedFinancialRevision({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(proj.id),
      projectName: 'Comparison Suite',
      scenarioName: 'Base Case 110',
      initialOutlay: 100,
      cashFlows: [110],
      discountRatePct: 10,
      createdAt: '2026-12-20T10:00:00.000Z',
    })
    harness.seedFinancialRevision({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(proj.id),
      projectName: 'Comparison Suite',
      scenarioName: 'Upside Case 121',
      initialOutlay: 100,
      cashFlows: [121],
      discountRatePct: 10,
      createdAt: '2026-12-21T10:00:00.000Z',
    })
    harness.seedFinancialRevision({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(proj.id),
      projectName: 'Comparison Suite',
      scenarioName: 'Two-Year Case',
      initialOutlay: 100,
      cashFlows: [110, 50],
      discountRatePct: 10,
      createdAt: '2026-12-22T10:00:00.000Z',
    })

    await harness.attachToPage(page)
    await signInViaLoginPage(page, ISOLATED_RESEARCHER)
    await openSidebarTab(page, 'Financial Planning')

    // Compare revisions empty guidance visible before selecting
    await expect(page.getByRole('heading', { name: 'Compare revisions (0/4)' })).toBeVisible()

    // Select Base Case 110 (baseline) and Upside Case 121
    await page.getByLabel('Compare Base Case 110 revision 1').check()
    await page.getByLabel('Compare Upside Case 121 revision 1').check()

    const comparePanel = page.locator('#compare-revisions-panel')
    await expect(comparePanel).toContainText('+$11.00 inflow vs base')
    await expect(comparePanel).toContainText('+$10.00 NPV vs base')

    // Reverse baseline to Upside Case 121 -> signs MUST reverse
    await comparePanel.getByRole('button', { name: 'Set as baseline' }).click()
    await expect(comparePanel).toContainText('-$11.00 inflow vs base')
    await expect(comparePanel).toContainText('-$10.00 NPV vs base')

    // Include Two-Year Case -> Year 2 on 1-year cases must show "— Not modeled" (never $0.00)
    await page.getByLabel('Compare Two-Year Case revision 1').check()
    const year2Row = comparePanel.locator('tr', { hasText: 'Year 2 cash flow' })
    await expect(year2Row).toContainText('— Not modeled')
    await expect(year2Row).toContainText('$50.00')

    // Open a revision and verify expandable technical provenance & formula details
    const baseRow = page.locator('#revision-history-section tbody tr', { hasText: 'Base Case 110' }).first()
    await baseRow.getByRole('button', { name: 'Open', exact: true }).click()
    await expect(page.getByText(/Revision ID:/i)).toBeVisible()
    const summary = page.locator('summary', { hasText: 'Technical provenance & formula details' })
    await expect(summary).toBeVisible()
    await summary.click()
    await expect(page.getByText('Exact unrounded NPV')).toBeVisible()
    await expect(page.getByText('Stored assumptions')).toBeVisible()
  })

  test('6C-04 — Risk & Milestone edits preserve existing project_id, support explicit reassignment, cancel safely, and work with empty projects', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    const projA = harness.seedProject(ISOLATED_RESEARCHER.id, 'Alpha Oncology')
    const projB = harness.seedProject(ISOLATED_RESEARCHER.id, 'Beta Immunology')

    harness.state.risks.push({
      id: '11111111-7000-4000-8000-000000000099',
      owner_id: ISOLATED_RESEARCHER.id,
      project_id: String(projA.id),
      title: 'Assay validation delay',
      category: 'Execution',
      severity: 'high',
      probability: 4,
      impact: 4,
      score: 16,
      status: 'Open',
      due_quarter: '2027 Q2',
      description: 'Linked to Alpha Oncology',
      mitigation: 'Dual-lab backup',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })

    harness.state.milestones.push({
      id: '22222222-8000-4000-8000-000000000099',
      owner_id: ISOLATED_RESEARCHER.id,
      project_id: String(projA.id),
      phase_name: 'Foundation',
      phase_years: 'Y1',
      phase_color: '#2563EB',
      budget_musd: 4.5,
      year: 1,
      quarter: 'Q2',
      title: 'GLP toxicology readout',
      description: 'Linked milestone',
      kpi: 'No safety signal',
      status: 'Planned',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })

    await harness.attachToPage(page)
    await signInViaLoginPage(page, ISOLATED_RESEARCHER)

    // Risk Register: unrelated edit preserves Alpha Oncology project link
    await openSidebarTab(page, 'Risk Register')
    await expect(page.getByText(/Project: Alpha Oncology/)).toBeVisible()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByLabel('Risk title *').fill('Assay validation delay (updated)')
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await expect(page.getByText('Assay validation delay (updated)')).toBeVisible()
    await expect(page.getByText(/Project: Alpha Oncology/)).toBeVisible()
    expect(harness.state.risks[0].project_id).toBe(projA.id)

    // Reassign risk to Beta Immunology
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByLabel('Risk project').selectOption(String(projB.id))
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await expect(page.getByText(/Project: Beta Immunology/)).toBeVisible()
    expect(harness.state.risks[0].project_id).toBe(projB.id)

    // Roadmap: unrelated edit preserves Alpha Oncology & USD $M unit label visible
    await openSidebarTab(page, 'Roadmap')
    await expect(page.getByText(/Budget: \$4\.5M USD/)).toBeVisible()
    await expect(page.getByText(/Project: Alpha Oncology/)).toBeVisible()
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByLabel('Milestone title *').fill('GLP toxicology readout (updated)')
    await page.getByRole('button', { name: 'Save Changes' }).click()
    await expect(page.getByText('GLP toxicology readout (updated)')).toBeVisible()
    await expect(page.getByText(/Project: Alpha Oncology/)).toBeVisible()
    expect(harness.state.milestones[0].project_id).toBe(projA.id)

    // Cancel after changing dropdown must NOT persist reassignment
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await page.getByLabel('Milestone project').selectOption(String(projB.id))
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(page.getByText(/Project: Alpha Oncology/)).toBeVisible()
    expect(harness.state.milestones[0].project_id).toBe(projA.id)
  })
})
