import { test, expect } from '@playwright/test'
import { ISOLATED_RESEARCHER, IsolatedSupabaseHarness } from '../fixtures/isolatedSupabaseHarness'
import { openSidebarTab, readDownloadPayload, signInViaLoginPage } from '../fixtures/testHelpers'

test.describe('MODE A (Isolated) — Financial Planning, Saved Scenarios & History/Reports', () => {
  test('TEST 09 — Financial Planning: four reference NPV cases (isolated fixture), currency formatting, invalid inputs, negative cash flows, revision creation, duplicate submit guard, comparison, and 40001 conflict handling', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    await harness.attachToPage(page)
    await signInViaLoginPage(page, ISOLATED_RESEARCHER)
    await openSidebarTab(page, 'Financial Planning')

    // Create a project first
    await page.getByLabel('Create new project').fill('Phase II Oncology Finance')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect(page.getByRole('status')).toContainText('Project "Phase II Oncology Finance" created')

    // 1. Invalid inputs rejected client-side before sending RPC
    const rpcCountBeforeInvalid = harness.state.metrics.financialSaveRpcRequests
    await page.getByLabel('Scenario name').fill('Invalid Input Check')
    await page.locator('#fp-outlay').fill('-50')
    await page.locator('#fp-rate').fill('10')
    await page.locator('#fp-cf-0').fill('110')
    await page.getByRole('button', { name: 'Calculate & save scenario' }).click()
    await expect(page.getByRole('alert')).toContainText(/Initial outlay must be 0 or greater/i)

    await page.locator('#fp-outlay').fill('100')
    await page.locator('#fp-rate').fill('-100')
    await page.getByRole('button', { name: 'Calculate & save scenario' }).click()
    await expect(page.getByRole('alert')).toContainText(/strictly greater than -100%/i)

    await page.locator('#fp-rate').fill('10')
    await page.locator('#fp-cf-0').fill('NaN')
    await page.getByRole('button', { name: 'Calculate & save scenario' }).click()
    await expect(page.getByRole('alert')).toContainText(/valid finite decimal number/i)
    expect(harness.state.metrics.financialSaveRpcRequests).toBe(rpcCountBeforeInvalid)

    // 2. Four NPV Reference Cases (MODE A frontend + isolated fixture verification;
    //    live PostgreSQL RPC execution is covered separately in MODE B)
    // Case 1: Initial 100, flows [110], rate 10% => $0.00
    await page.getByRole('button', { name: 'Start new scenario' }).click()
    await page.getByLabel('Scenario name').fill('NPV Case 1 Zero')
    await page.locator('#fp-outlay').fill('100')
    await page.locator('#fp-rate').fill('10')
    await page.locator('#fp-cf-0').fill('110')
    await page.getByRole('button', { name: 'Calculate & save scenario' }).click()
    await expect(page.getByRole('status')).toContainText(/Committed revision 1.*\$0\.00/)

    // Case 2: Initial 100, flows [121], rate 10% => $10.00
    await page.getByRole('button', { name: 'Start new scenario' }).click()
    await page.getByLabel('Scenario name').fill('NPV Case 2 Ten')
    await page.locator('#fp-outlay').fill('100')
    await page.locator('#fp-rate').fill('10')
    await page.locator('#fp-cf-0').fill('121')
    await page.getByRole('button', { name: 'Calculate & save scenario' }).click()
    await expect(page.getByRole('status')).toContainText(/Committed revision 1.*\$10\.00/)

    // Case 3: Initial 100, flows [60, 60], rate 10% => $4.13
    await page.getByRole('button', { name: 'Start new scenario' }).click()
    await page.getByLabel('Scenario name').fill('NPV Case 3 Two Year')
    await page.locator('#fp-outlay').fill('100')
    await page.locator('#fp-rate').fill('10')
    await page.locator('#fp-cf-0').fill('60')
    await page.getByRole('button', { name: '+ Add year' }).click()
    await page.locator('#fp-cf-1').fill('60')
    await page.getByRole('button', { name: 'Calculate & save scenario' }).click()
    await expect(page.getByRole('status')).toContainText(/Committed revision 1.*\$4\.13/)

    // Case 4: Initial 100, flows [80], rate 0% => -$20.00
    await page.getByRole('button', { name: 'Start new scenario' }).click()
    await page.getByLabel('Scenario name').fill('NPV Case 4 Negative')
    await page.locator('#fp-outlay').fill('100')
    await page.locator('#fp-rate').fill('0')
    await page.locator('#fp-cf-0').fill('80')
    await page.getByRole('button', { name: 'Calculate & save scenario' }).click()
    await expect(page.getByRole('status')).toContainText(/Committed revision 1.*-\$20\.00/)

    // 3. Currency formatting (JPY uses 0 decimals) & negative cash flow period
    await page.getByRole('button', { name: 'Start new scenario' }).click()
    await page.getByLabel('Scenario name').fill('JPY Negative Year 1 Flow')
    await page.locator('#fp-currency').selectOption('JPY')
    await page.locator('#fp-outlay').fill('1000')
    await page.locator('#fp-rate').fill('10')
    await page.locator('#fp-cf-0').fill('-200')
    await page.getByRole('button', { name: '+ Add year' }).click()
    await page.locator('#fp-cf-1').fill('1600')

    // Duplicate submission protection: delay save, click submit, then attempt rapid second click while in-flight -> only 1 RPC sent
    harness.state.faults.delayNextFinancialSaveMs = 350
    const rpcCountBeforeDoubleClick = harness.state.metrics.financialSaveRpcRequests
    const submitBtn = page.locator('button[type="submit"][aria-busy]')
    await expect(submitBtn).toHaveText('Calculate & save scenario')
    await submitBtn.click()
    await expect(submitBtn).toBeDisabled()
    await submitBtn.click({ force: true })
    await expect(page.getByRole('status')).toContainText(/Committed revision 1.*JPY/)
    expect(harness.state.metrics.financialSaveRpcRequests).toBe(rpcCountBeforeDoubleClick + 1)

    // 4. Scenario editing creates immutable revision 2
    await page.locator('#fp-cf-1').fill('1800')
    await page.getByLabel('Revision change summary (optional)').fill('Updated Year 2 cash flow to 1800')
    await page.getByRole('button', { name: 'Calculate & save new revision' }).click()
    await expect(page.getByRole('status')).toContainText(/Committed revision 2.*JPY/)

    // 5. Concurrent edit (40001) shows conflict alert and Reload latest revision recovery action
    harness.state.faults.forceConcurrentEditOnce = true
    await page.locator('#fp-cf-1').fill('1900')
    await page.getByRole('button', { name: 'Calculate & save new revision' }).click()
    await expect(page.getByRole('alert')).toContainText(/CONCURRENT_EDIT/i)
    await expect(page.getByRole('button', { name: 'Reload latest revision' })).toBeVisible()
    await page.getByRole('button', { name: 'Reload latest revision' }).click()
    await expect(page.getByRole('status')).toContainText('Reloaded latest committed revision 2.')

    // 6. Scenario comparison across mixed currencies (USD vs JPY) shows explicit no-FX warning
    await page.getByLabel('Compare NPV Case 2 Ten revision 1').check()
    await page.getByLabel('Compare JPY Negative Year 1 Flow revision 2').check()
    await expect(page.getByRole('heading', { name: /Scenario & Revision Comparison \(2\/4\)/ })).toBeVisible()
    await expect(page.getByText(/selected revisions use different currencies — no FX conversion is applied/i)).toBeVisible()
  })

  test('TEST 10 — Saved Scenarios: lists scenarios, opens into Financial Planning, creates new revision, archives, and persists across reload', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    const proj = harness.seedProject(ISOLATED_RESEARCHER.id, 'Rare Disease Program')
    const baseRev = harness.seedFinancialRevision({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(proj.id),
      projectName: 'Rare Disease Program',
      scenarioName: 'Orphan Asset Base',
      initialOutlay: 100,
      cashFlows: [110],
      discountRatePct: 10,
    })
    const targetRev = harness.seedFinancialRevision({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(proj.id),
      projectName: 'Rare Disease Program',
      scenarioName: 'Orphan Asset Archive Target',
      initialOutlay: 100,
      cashFlows: [121],
      discountRatePct: 10,
    })
    harness.state.notes.push(
      {
        id: '11111111-8000-4000-8000-000000000001',
        owner_id: ISOLATED_RESEARCHER.id,
        scenario_id: baseRev.scenario_id,
        body: 'Note belonging strictly to Orphan Asset Base',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      {
        id: '11111111-8000-4000-8000-000000000002',
        owner_id: ISOLATED_RESEARCHER.id,
        scenario_id: targetRev.scenario_id,
        body: 'Note belonging strictly to Archive Target',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
    )

    await harness.attachToPage(page)

    // Hold ONLY Orphan Asset Base's first notes request open until the newer
    // scenario selection is active, proving the loading banner clears and late
    // notes never overwrite the newer selection.
    const isBaseNotes = (url: string) =>
      url.includes('/rest/v1/notes') && url.includes(String(baseRev.scenario_id))
    let releaseNotes!: () => void
    const notesGate = new Promise<void>((resolve) => {
      releaseNotes = resolve
    })
    let heldBaseNotesOnce = false
    await page.route('**/rest/v1/notes**', async (route) => {
      if (!heldBaseNotesOnce && isBaseNotes(route.request().url())) {
        heldBaseNotesOnce = true
        await notesGate
      }
      await route.fallback()
    })

    await signInViaLoginPage(page, ISOLATED_RESEARCHER)
    await openSidebarTab(page, 'Saved Scenarios')

    await expect(page.getByText('Orphan Asset Base')).toBeVisible()
    await expect(page.getByText('Orphan Asset Archive Target')).toBeVisible()

    // Open Orphan Asset Base into Financial Planning (slow notes response in flight),
    // then immediately switch to Orphan Asset Archive Target in the revision table.
    const notesStarted = page.waitForRequest((request) => isBaseNotes(request.url()))
    const baseCard = page.locator('article').filter({ hasText: 'Orphan Asset Base' })
    let firstNotesRequest: Awaited<typeof notesStarted>
    try {
      await baseCard.getByRole('button', { name: 'Open', exact: true }).click()
      firstNotesRequest = await notesStarted
      await expect(page.getByRole('heading', { name: 'Financial Planning', exact: true, level: 2 })).toBeVisible()
      await expect(page.getByLabel('Scenario name')).toHaveValue('Orphan Asset Base')

      const targetRow = page.locator('tbody tr', { hasText: 'Orphan Asset Archive Target' }).first()
      await expect(targetRow).toBeVisible()
      await targetRow.getByRole('button', { name: 'Open', exact: true }).click()
      await expect(page.getByLabel('Scenario name')).toHaveValue('Orphan Asset Archive Target')
      await expect(page.getByText('Note belonging strictly to Archive Target')).toBeVisible()
      await expect(page.getByText('Opening selected scenario…', { exact: true })).toHaveCount(0)
    } finally {
      releaseNotes()
    }
    const firstResponse = await firstNotesRequest.response()
    expect(firstResponse?.ok()).toBe(true)
    await firstResponse?.finished()
    await expect(page.getByLabel('Scenario name')).toHaveValue('Orphan Asset Archive Target')
    await expect(page.getByText('Note belonging strictly to Archive Target')).toBeVisible()
    await expect(page.getByText('Note belonging strictly to Orphan Asset Base')).toHaveCount(0)

    // Now reopen Orphan Asset Base cleanly and create Revision 2
    const baseRow = page.locator('tbody tr', { hasText: 'Orphan Asset Base' }).first()
    await baseRow.getByRole('button', { name: 'Open', exact: true }).click()
    await expect(page.getByLabel('Scenario name')).toHaveValue('Orphan Asset Base')
    await expect(page.getByText('Note belonging strictly to Orphan Asset Base')).toBeVisible()
    await page.locator('#fp-cf-0').fill('121')
    await page.getByRole('button', { name: 'Calculate & save new revision' }).click()
    await expect(page.getByRole('status')).toContainText(/Committed revision 2.*\$10\.00/)

    // Return to Saved Scenarios: verify v2 is shown, archive second scenario
    await openSidebarTab(page, 'Saved Scenarios')
    const updatedBaseCard = page.locator('article').filter({ hasText: 'Orphan Asset Base' })
    await expect(updatedBaseCard).toContainText('v2')
    await expect(updatedBaseCard).toContainText('$10.00')

    const archiveCard = page.locator('article').filter({ hasText: 'Orphan Asset Archive Target' })
    await archiveCard.getByRole('button', { name: 'Archive', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('Archived "Orphan Asset Archive Target"')
    await expect(page.locator('article').filter({ hasText: 'Orphan Asset Archive Target' })).toHaveCount(0)

    // Reload and verify state persisted across session
    await page.reload()
    await page.waitForURL(/\/app(?:$|[?#])/)
    await openSidebarTab(page, 'Saved Scenarios')
    await expect(page.locator('article').filter({ hasText: 'Orphan Asset Base' })).toContainText('v2')
    await expect(page.locator('article').filter({ hasText: 'Orphan Asset Archive Target' })).toHaveCount(0)
  })

  test('TEST 11 — History and Reports: immutable previous revisions, report metadata, private report download, and missing file error handling', async ({
    page,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    const proj = harness.seedProject(ISOLATED_RESEARCHER.id, 'Immuno-Oncology History')
    const rev1 = harness.seedFinancialRevision({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(proj.id),
      projectName: 'Immuno-Oncology History',
      scenarioName: 'Immutable History Asset',
      initialOutlay: 100,
      cashFlows: [110],
      discountRatePct: 10,
      revisionNumber: 1,
    })
    harness.seedFinancialRevision({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(proj.id),
      projectName: 'Immuno-Oncology History',
      scenarioId: String(rev1.scenario_id),
      scenarioName: 'Immutable History Asset',
      initialOutlay: 100,
      cashFlows: [121],
      discountRatePct: 10,
      revisionNumber: 2,
    })

    const validReport = harness.seedPrivateReport({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(proj.id),
      scenarioId: String(rev1.scenario_id),
      title: 'Immutable History Asset (Rev 1 CSV)',
      reportType: 'financial_csv',
      mimeType: 'text/csv',
      filename: 'immutable-rev-1.csv',
      content: 'Section,Field,Value\nResult,NPV,0\n',
    })
    harness.seedPrivateReport({
      ownerId: ISOLATED_RESEARCHER.id,
      projectId: String(proj.id),
      scenarioId: String(rev1.scenario_id),
      title: 'Missing Storage File Report',
      reportType: 'transparency_json',
      mimeType: 'application/json',
      filename: 'missing-rev-2.json',
      content: '{"ok":true}',
      omitStorageObject: true,
    })

    await harness.attachToPage(page)
    await signInViaLoginPage(page, ISOLATED_RESEARCHER)
    await openSidebarTab(page, 'History & Reports')

    // Both v1 ($0.00) and v2 ($10.00) appear as immutable rows
    await expect(page.getByRole('heading', { name: 'Revision & Report History' })).toBeVisible()
    const revTable = page.locator('table').first()
    await expect(revTable).toContainText('v1')
    await expect(revTable).toContainText('$0.00')
    await expect(revTable).toContainText('v2')
    await expect(revTable).toContainText('$10.00')

    // Report metadata row displays SHA-256 prefix and report type
    const shaPrefix = String(validReport.sha256_checksum).slice(0, 12)
    const validRow = page.locator('tr').filter({ hasText: 'Immutable History Asset (Rev 1 CSV)' })
    await expect(validRow).toContainText('financial_csv')
    await expect(validRow).toContainText(shaPrefix)

    // Downloading valid private report triggers verified download without signed URL request
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      validRow.getByRole('button', { name: 'Download' }).click(),
    ])
    const payload = await readDownloadPayload(download)
    expect(payload.suggestedFilename).toBe('immutable-rev-1.csv')
    expect(payload.content).toContain('Result,NPV,0')
    expect(harness.state.metrics.signedUrlRequests).toBe(0)

    // Missing report shows explicit 404 alert and triggers no download
    const missingRow = page.locator('tr').filter({ hasText: 'Missing Storage File Report' })
    await missingRow.getByRole('button', { name: 'Download' }).click()
    await expect(page.getByRole('alert')).toContainText(/could not be found in storage/i)
  })
})
