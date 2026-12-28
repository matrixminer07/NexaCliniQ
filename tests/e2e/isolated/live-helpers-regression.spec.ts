import { expect, test } from '@playwright/test'
import {
  ISOLATED_RESEARCHER,
  ISOLATED_SECOND_RESEARCHER,
  IsolatedSupabaseHarness,
} from '../fixtures/isolatedSupabaseHarness'
import { openSidebarTab, signInViaLoginPage } from '../fixtures/testHelpers'
import {
  REFERENCE_NPV_CASES,
  assertDedicatedProjectSelected,
  cleanupDedicatedProject,
  cleanupTrackedRisk,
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
  waitForSavedScenariosLoaded,
} from '../fixtures/liveTestHelpers'

test.describe('MODE A (Isolated) — Regression Coverage for Phase 2B/2D Live-Test Helpers (TEST 17–18)', () => {
  test('TEST 17 — Live helpers verify researcher role, isolate run-scoped CRUD/edits + 4 NPV cases + Case 1 v1/v2 full SHA-256 report parity, and preserve pre-existing user records during cleanup', async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000)
    const harness = new IsolatedSupabaseHarness()

    // Seed pre-existing user records that MUST NEVER be touched, attached to, deleted, or archived
    const existingProject = harness.seedProject(ISOLATED_RESEARCHER.id, 'Pre-Existing User Project')
    const existingScenario = harness.seedFinancialRevision({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(existingProject.id),
      projectName: 'Pre-Existing User Project',
      scenarioName: 'Pre-Existing Production Scenario',
      initialOutlay: 100,
      cashFlows: [110],
      discountRatePct: 10,
    })
    const existingRiskId = '90000000-0000-4000-8000-000000000001'
    harness.state.risks.push({
      id: existingRiskId,
      owner_id: ISOLATED_RESEARCHER.id,
      project_id: null,
      title: 'Pre-Existing User Risk',
      category: 'Execution',
      severity: 'high',
      probability: 4,
      impact: 4,
      score: 16,
      status: 'Open',
      due_quarter: '2027 Q2',
      description: 'Must remain untouched',
      mitigation: 'Keep intact',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    const existingMilestoneId = '90000000-0000-4000-8000-000000000002'
    harness.state.milestones.push({
      id: existingMilestoneId,
      owner_id: ISOLATED_RESEARCHER.id,
      project_id: null,
      phase_name: 'Core Program',
      phase_years: 'Y1',
      phase_color: '#2563EB',
      budget_musd: 5,
      year: 1,
      quarter: 'Q2',
      title: 'Pre-Existing User Milestone',
      description: 'Must remain untouched',
      kpi: 'Keep intact',
      status: 'Planned',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })

    await harness.attachToPage(page)
    await signInViaLoginPage(page, ISOLATED_RESEARCHER)
    await verifySignedInResearcherRole(page, ISOLATED_RESEARCHER.email)

    const scope = createLiveRunScope('E2E-REG')
    const dedicatedProjectName = scope.tagged('Dedicated Live Project')
    const runRiskTitle = scope.tagged('Temporary Risk')
    const runMilestoneTitle = scope.tagged('Temporary Milestone')
    const safeCsvProbeNote = '=SUM(1,2) safe csv probe'

    try {
      // 1. Risk & Roadmap create + edit with pre-existing items already present
      const createdRisk = await createTrackedRisk(page, runRiskTitle, 'Initial mitigation', scope, {
        severity: 'high',
        probability: '4',
        impact: '5',
      })
      await editTrackedRisk(page, {
        title: runRiskTitle,
        expectedId: createdRisk.id,
        status: 'Mitigating',
        impact: '3',
        mitigation: 'Updated mitigation',
      })
      await expect(riskCardLocator(page, runRiskTitle)).toContainText(/Score 12\/25 \(P4×I3\) · Mitigating/)

      const createdMilestone = await createTrackedMilestone(page, 'E2E Phase', runMilestoneTitle, scope, {
        year: '2',
        quarter: 'Q3',
        budgetMusd: '14.5',
        status: 'Planned',
      })
      await editTrackedMilestone(page, {
        title: runMilestoneTitle,
        expectedId: createdMilestone.id,
        quarter: 'Q4',
        status: 'Completed',
      })
      await expect(milestoneRowLocator(page, runMilestoneTitle)).toContainText('Y2 Q4')
      await expect(milestoneRowLocator(page, runMilestoneTitle)).toContainText('Status: Completed · Budget: $14.5M USD')

      expect(scope.recordIds.risks.get(runRiskTitle)).toBe(createdRisk.id)
      expect(scope.recordIds.milestones.get(runMilestoneTitle)).toBe(createdMilestone.id)

      // 2. Dedicated project creation prevents attaching scenarios to Pre-Existing User Project
      await openSidebarTab(page, 'Financial Planning')
      const project = await createAndSelectDedicatedProject(page, dedicatedProjectName, scope)
      expect(project.id).not.toBe(String(existingProject.id))

      // 3. All 4 NPV reference cases inside dedicated project with real RPC receipt verification
      const savedByCase = new Map<string, Awaited<ReturnType<typeof saveSimpleNpvScenario>>>()
      for (const refCase of REFERENCE_NPV_CASES) {
        const saved = await saveSimpleNpvScenario(page, {
          project,
          scenarioName: scope.tagged(refCase.label),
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

      const runScenarios = harness.state.scenarios.filter((s) => String(s.name).startsWith(scope.tag))
      expect(runScenarios).toHaveLength(4)
      for (const sc of runScenarios) {
        expect(sc.project_id).toBe(project.id)
        expect(sc.project_id).not.toBe(existingProject.id)
      }

      // 4. Reopen Case 1 from Saved Scenarios, commit v2 ($10.00), add formula-prefix note, and export v2 JSON & CSV
      const case1V1 = savedByCase.get('case1')!
      const case2V1 = savedByCase.get('case2')!
      expect(case1V1.scenarioId).not.toBe(case2V1.scenarioId)

      await openSidebarTab(page, 'Saved Scenarios')
      await waitForSavedScenariosLoaded(page)
      await scenarioArticleLocator(page, case1V1.scenarioName).getByRole('button', { name: 'Open', exact: true }).click()
      await waitForFinancialPlanningLoaded(page)
      await expect(page.getByLabel('Scenario name')).toHaveValue(case1V1.scenarioName)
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
        changeSummary: 'Rev 2 check',
        scope,
      })
      expect(case1V2.revisionId).not.toBe(case1V1.revisionId)

      const noteInput = page.getByPlaceholder('Record rationale or assumption note')
      await noteInput.fill(safeCsvProbeNote)
      await page.getByRole('button', { name: 'Save note', exact: true }).click()
      await expect(page.getByText(safeCsvProbeNote, { exact: true })).toBeVisible()

      const financialPlanningUrl = page.url()
      expect(new URL(financialPlanningUrl).pathname).toBe('/app')
      expect(new URL(financialPlanningUrl).searchParams.get('tab')).toBe('financial-planning')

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

      // 5. Reload and verify History & Reports keeps Case 1 v1 ($0.00) & v2 ($10.00) and downloads identical SHA-256 bytes
      await page.reload({ waitUntil: 'domcontentloaded' })
      await openSidebarTab(page, 'History & Reports')
      await waitForHistoryLoaded(page)
      const historyUrl = page.url()
      expect(new URL(historyUrl).pathname).toBe('/app')
      expect(new URL(historyUrl).searchParams.get('tab')).toBe('history')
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

      const reportTitle = `${case1V1.scenarioName} (Rev 2)`
      const jsonRow = historyReportRowLocator(page, reportTitle, 'transparency_json')
      const csvRow = historyReportRowLocator(page, reportTitle, 'financial_csv')
      await expect(jsonRow).toHaveCount(1)
      await expect(csvRow).toHaveCount(1)

      const historyJson = await verifyPrivateReportDownload({
        page,
        context,
        trigger: () => jsonRow.getByRole('button', { name: 'Download', exact: true }).click(),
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
        trigger: () => csvRow.getByRole('button', { name: 'Download', exact: true }).click(),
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

      expect(historyJson.sha256Hex).toBe(fpJson.sha256Hex)
      expect(historyJson.byteLength).toBe(fpJson.byteLength)
      expect(historyCsv.sha256Hex).toBe(fpCsv.sha256Hex)
      expect(historyCsv.byteLength).toBe(fpCsv.byteLength)
    } finally {
      const cleanupErrors = await runScopedCleanup(page, scope)
      expect(cleanupErrors).toEqual([])
      await verifyScopedCleanupAfterReload(page, scope)
    }

    // Confirm run-scoped temporary records were removed/archived while EVERY pre-existing record remains intact
    expect(harness.state.risks.map((r) => r.id)).toEqual([existingRiskId])
    expect(harness.state.risks[0]?.status).toBe('Open')
    expect(harness.state.milestones.map((m) => m.id)).toEqual([existingMilestoneId])
    expect(harness.state.milestones[0]?.status).toBe('Planned')

    const preExistingProjAfter = harness.state.projects.find((p) => p.id === existingProject.id)
    expect(preExistingProjAfter?.status).toBe('active')
    const preExistingScenAfter = harness.state.scenarios.find((s) => s.id === existingScenario.scenario_id)
    expect(preExistingScenAfter?.status).toBe('active')

    const dedicatedProjAfter = harness.state.projects.find((p) => p.id === scope.project?.id)
    expect(dedicatedProjAfter?.status).toBe('archived')
    for (const sc of harness.state.scenarios.filter((s) => String(s.name).startsWith(scope.tag))) {
      expect(sc.status).toBe('archived')
    }
    // Immutable revisions remain preserved in history
    const preservedRunRevs = harness.state.revisions.filter((r) =>
      String(r.scenario_name).startsWith(scope.tag)
    )
    expect(preservedRunRevs.length).toBe(5)

    // Verify empty-account dedicated project creation & cleanup on a clean second account
    const emptyCtx = await context.browser()!.newContext({ baseURL: page.url().replace(/\/app.*/, '') })
    const emptyPage = await emptyCtx.newPage()
    const emptyScope = createLiveRunScope('E2E-EMPTY')
    try {
      await harness.attachToPage(emptyPage)
      await signInViaLoginPage(emptyPage, ISOLATED_SECOND_RESEARCHER)
      await verifySignedInResearcherRole(emptyPage, ISOLATED_SECOND_RESEARCHER.email)
      await openSidebarTab(emptyPage, 'Financial Planning')
      const emptyProj = await createAndSelectDedicatedProject(
        emptyPage,
        emptyScope.tagged('Empty Account Project'),
        emptyScope
      )
      await expect(emptyPage.locator('#fp-project')).toHaveValue(emptyProj.id)
      const archiveResult = await cleanupDedicatedProject(emptyPage, emptyProj)
      expect(archiveResult).toBe('archived')
    } finally {
      await emptyCtx.close()
    }
  })

  test('TEST 18 — Live two-user isolation helpers verify HTTP 200 list responses + positive self-visibility control, reject 500 outages, and refuse ambiguous cleanup', async ({
    browser,
    baseURL,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    const ctx1 = await browser.newContext({ baseURL })
    const ctx2 = await browser.newContext({ baseURL })
    const page1 = await ctx1.newPage()
    const page2 = await ctx2.newPage()

    const scope1 = createLiveRunScope('E2E-ISO-U1')
    const scope2 = createLiveRunScope('E2E-ISO-U2')
    const u1RiskTitle = scope1.tagged('User1 Private Risk')
    const u2RiskTitle = scope2.tagged('User2 Positive Control')

    try {
      await harness.attachToPage(page1)
      await harness.attachToPage(page2)

      await signInViaLoginPage(page1, ISOLATED_RESEARCHER)
      await verifySignedInResearcherRole(page1, ISOLATED_RESEARCHER.email)
      const u1Risk = await createTrackedRisk(page1, u1RiskTitle, 'User 1 private record', scope1)

      await signInViaLoginPage(page2, ISOLATED_SECOND_RESEARCHER)
      await verifySignedInResearcherRole(page2, ISOLATED_SECOND_RESEARCHER.email)
      const u2Risk = await createTrackedRisk(page2, u2RiskTitle, 'User 2 positive control', scope2)

      // Positive control succeeds when authenticated list API & UI load cleanly
      const u2Reloaded = await loadRiskRegisterWithVerifiedListResponse(page2, { reloadPageFirst: true })
      expect(u2Reloaded.rowIds).toContain(u2Risk.id)
      expect(u2Reloaded.rowIds).not.toContain(u1Risk.id)
      await expect(riskCardLocator(page2, u2RiskTitle)).toHaveCount(1)
      await expect(riskCardLocator(page2, u1RiskTitle)).toHaveCount(0)

      // Failure detection: if User 2's risk list endpoint returns 500, loadRiskRegisterWithVerifiedListResponse MUST throw
      // (never misinterpreting an error banner as "User 1's risk is absent")
      await page2.route('**/rest/v1/risk_register_items*', async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ message: 'Simulated database outage' }),
          })
          return
        }
        await route.fallback()
      })
      await expect(
        loadRiskRegisterWithVerifiedListResponse(page2, { reloadPageFirst: true })
      ).rejects.toThrow(/failed with HTTP 500/i)
      await page2.unroute('**/rest/v1/risk_register_items*')

      // Ambiguous cleanup refusal: duplicate titles must abort cleanup rather than blindly deleting .first()
      harness.state.risks.push({
        id: '90000000-0000-4000-8000-000000000099',
        owner_id: ISOLATED_RESEARCHER.id,
        project_id: null,
        title: u1RiskTitle,
        category: 'Execution',
        severity: 'low',
        probability: 1,
        impact: 1,
        score: 1,
        status: 'Open',
        due_quarter: '',
        description: 'Intentional duplicate title for cleanup guard verification',
        mitigation: '',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      await page1.reload({ waitUntil: 'domcontentloaded' })
      await expect(cleanupTrackedRisk(page1, u1RiskTitle, u1Risk.id)).rejects.toThrow(
        /Refusing ambiguous delete/i
      )

      // Remove synthetic duplicate directly so normal cleanup completes cleanly
      harness.state.risks = harness.state.risks.filter(
        (r) => r.id !== '90000000-0000-4000-8000-000000000099'
      )

      // Verify cleanup removes User 1 and User 2 tracked records cleanly and stays absent after reload
      await page1.reload({ waitUntil: 'domcontentloaded' })
      await page2.reload({ waitUntil: 'domcontentloaded' })
      expect(await runScopedCleanup(page1, scope1)).toEqual([])
      expect(await runScopedCleanup(page2, scope2)).toEqual([])
      await verifyScopedCleanupAfterReload(page1, scope1)
      await verifyScopedCleanupAfterReload(page2, scope2)
      await expect(milestoneRowLocator(page1, 'non-existent')).toHaveCount(0)
    } finally {
      await ctx1.close()
      await ctx2.close()
    }
  })
})
