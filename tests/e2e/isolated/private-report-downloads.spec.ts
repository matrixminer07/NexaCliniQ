import { expect, test, type Download } from '@playwright/test'
import {
  ISOLATED_RESEARCHER,
  IsolatedSupabaseHarness,
} from '../fixtures/isolatedSupabaseHarness'
import { openSidebarTab, readDownloadPayload, signInViaLoginPage } from '../fixtures/testHelpers'

/**
 * MODE A — Isolated Local Browser Tests (Playwright network interception; does NOT claim live Supabase verification).
 * Covers:
 *   TEST 13 — CSV Downloads (Financial Planning & History & Reports, formula neutralization, duplicate-click guard)
 *   TEST 14 — JSON Downloads (Critical Task 1 regression: dashboard stays open, no navigation, integrity & auth faults)
 */

function seedRevisionAndReports(harness: IsolatedSupabaseHarness) {
  const project = harness.seedProject(ISOLATED_RESEARCHER.id, 'Oncology Portfolio Alpha')
  const revision = harness.seedFinancialRevision({
    ownerId: ISOLATED_RESEARCHER.id,
    projectId: String(project.id),
    projectName: String(project.name),
    scenarioName: 'Phase II Biologic NPV Case 3',
    currency: 'USD',
    initialOutlay: 100,
    cashFlows: [60, 60],
    discountRatePct: 10,
    changeSummary: 'Baseline Case 3 verification',
  })

  const csvContent = [
    'Section,Field,Value,Unit_Or_Note',
    'Summary,Scenario,Phase II Biologic NPV Case 3,',
    'Summary,NPV,4.13,USD',
    'Notes,Analyst_Note,"\'=SUM(A1:A10)",Neutralized',
    '',
    'Year,Cash_Flow,Discount_Factor,Present_Value,Cumulative_PV',
    '0,-100,1,-100,-100',
    '1,60,1.1,54.55,-45.45',
    '2,60,1.21,49.59,4.13',
  ].join('\n')

  const jsonPayload = {
    provenance: {
      report_schema_version: '1.0.0',
      project_name: 'Oncology Portfolio Alpha',
      scenario_name: 'Phase II Biologic NPV Case 3',
      revision_number: 1,
      method: 'simple_annual_npv',
    },
    inputs: {
      currency: 'USD',
      initial_outlay: 100,
      annual_cash_flows: [60, 60],
      discount_rate_pct: 10,
    },
    results: {
      npv: 4.13,
      npv_exact: '4.1322314050',
    },
  }

  harness.seedPrivateReport({
    ownerId: ISOLATED_RESEARCHER.id,
    projectId: String(project.id),
    scenarioId: String(revision.scenario_id),
    title: 'Phase II Biologic NPV Case 3 (rev 1) — CSV',
    reportType: 'financial_csv',
    mimeType: 'text/csv',
    filename: 'phase-ii-biologic-rev1.csv',
    content: csvContent,
  })

  harness.seedPrivateReport({
    ownerId: ISOLATED_RESEARCHER.id,
    projectId: String(project.id),
    scenarioId: String(revision.scenario_id),
    title: 'Phase II Biologic NPV Case 3 (rev 1) — Transparency JSON',
    reportType: 'transparency_json',
    mimeType: 'application/json',
    filename: 'phase-ii-biologic-rev1.json',
    content: JSON.stringify(jsonPayload, null, 2),
  })

  return { project, revision }
}

test.describe('MODE A (Isolated) — Private Report Downloads (TEST 13–14)', () => {
  test('TEST 13: CSV downloads from Financial Planning and History & Reports verify content, formula safety, dashboard stability, and duplicate-click prevention', async ({
    page,
    context,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    seedRevisionAndReports(harness)
    await harness.attachToContext(context)

    await signInViaLoginPage(page, ISOLATED_RESEARCHER)

    // 1. Financial Planning CSV export with formula payload in analyst note
    await openSidebarTab(page, 'Financial Planning')
    await expect(page).toHaveURL(/\/app\?tab=financial-planning$/)
    const financialPlanningUrl = page.url()
    const revRowCsv = page.locator('tbody tr', { hasText: 'Phase II Biologic NPV Case 3' }).first()
    await expect(revRowCsv).toBeVisible()
    await revRowCsv.getByRole('button', { name: 'Open', exact: true }).click()

    // Add a note containing a spreadsheet formula payload so exported CSV tests formula injection protection
    const noteInput = page.getByPlaceholder('Record rationale or assumption note')
    await expect(noteInput).toBeVisible()
    await noteInput.fill('=SUM(A1:A10)')
    await page.getByRole('button', { name: 'Save note' }).click()
    await expect(page.getByText('=SUM(A1:A10)')).toBeVisible()

    const fpDownloads: Download[] = []
    page.on('download', (d) => fpDownloads.push(d))

    const [fpCsvDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export CSV report' }).click(),
    ])

    const fpPayload = await readDownloadPayload(fpCsvDownload)
    expect(fpPayload.suggestedFilename).toMatch(/\.csv$/i)
    expect(fpPayload.byteLength).toBeGreaterThan(100)
    expect(fpPayload.content).toContain('Section,Field,Value,Unit_Or_Note')
    expect(fpPayload.content).toContain(
      'Year,Cash_Flow,Cash_Flow_Exact,Discount_Factor,Present_Value,Present_Value_Exact,Cumulative_PV'
    )
    expect(fpPayload.content).toContain('4.13')
    // Formula neutralization: must be prefixed with single quote and never appear unescaped as a raw leading formula cell
    expect(fpPayload.content).toContain("'=SUM(A1:A10)")
    expect(fpPayload.content).not.toMatch(/(^|,)"?=SUM\(A1:A10\)/m)

    // Dashboard stays open, URL unchanged, no unexpected new tab, no signed URL requests
    expect(page.url()).toBe(financialPlanningUrl)
    expect(context.pages().length).toBe(1)
    await expect(page.getByText('NexaCliniQ Workspace')).toBeVisible()
    await expect(page.getByRole('status')).toContainText(/CSV report/i)
    expect(harness.state.metrics.signedUrlRequests).toBe(0)
    expect(fpDownloads.length).toBe(1)

    // 2. History & Reports CSV download + duplicate-click prevention
    await openSidebarTab(page, 'History & Reports')
    await expect(page).toHaveURL(/\/app\?tab=history$/)
    const historyUrl = page.url()
    await expect(page.getByRole('heading', { name: 'History & Reports' })).toBeVisible()

    const csvRow = page.locator('tbody tr', { hasText: 'Phase II Biologic NPV Case 3 (rev 1) — CSV' }).first()
    await expect(csvRow).toBeVisible()

    // Inject network delay to test rapid duplicate click protection
    const storageCallsBefore = harness.state.metrics.storageDownloadRequests
    harness.state.faults.delayNextStorageDownloadMs = 350

    const historyDownloads: Download[] = []
    const onHistoryDownload = (d: Download) => historyDownloads.push(d)
    page.on('download', onHistoryDownload)

    const downloadBtn = csvRow.getByRole('button', { name: 'Download' })
    const downloadPromise = page.waitForEvent('download')
    await downloadBtn.click()
    // Immediately attempt a second click while in-flight; button should be disabled/in-flight
    await downloadBtn.click({ force: true })

    const historyCsvDownload = await downloadPromise
    // Wait briefly to confirm no stray duplicate download fires
    await page.waitForTimeout(250)
    page.off('download', onHistoryDownload)

    expect(historyDownloads.length).toBe(1)
    expect(harness.state.metrics.storageDownloadRequests - storageCallsBefore).toBe(1)

    const historyPayload = await readDownloadPayload(historyCsvDownload)
    expect(historyPayload.suggestedFilename).toMatch(/\.csv$/i)
    expect(historyPayload.content).toContain('Section,Field,Value,Unit_Or_Note')
    expect(historyPayload.content).toContain('4.13')
    expect(historyPayload.content).toContain("'=SUM(A1:A10)")

    expect(page.url()).toBe(historyUrl)
    expect(context.pages().length).toBe(1)
    await expect(page.getByRole('heading', { name: 'History & Reports' })).toBeVisible()
    await expect(page.getByRole('status')).toContainText(/Verified download.*saved/i)
    expect(harness.state.metrics.signedUrlRequests).toBe(0)
  })

  test('TEST 14: JSON downloads from Financial Planning and History & Reports stay inside dashboard, verify valid JSON, and handle checksum/auth errors cleanly', async ({
    page,
    context,
  }) => {
    const harness = new IsolatedSupabaseHarness()
    seedRevisionAndReports(harness)
    await harness.attachToContext(context)

    await signInViaLoginPage(page, ISOLATED_RESEARCHER)

    // 1. Financial Planning JSON export (Critical Task 1 regression)
    await openSidebarTab(page, 'Financial Planning')
    await expect(page).toHaveURL(/\/app\?tab=financial-planning$/)
    const financialPlanningUrl = page.url()
    const revRowJson = page.locator('tbody tr', { hasText: 'Phase II Biologic NPV Case 3' }).first()
    await expect(revRowJson).toBeVisible()
    await revRowJson.getByRole('button', { name: 'Open', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Export JSON report' })).toBeVisible()

    const [fpJsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export JSON report' }).click(),
    ])

    const fpJsonPayload = await readDownloadPayload(fpJsonDownload)
    expect(fpJsonPayload.suggestedFilename).toMatch(/\.json$/i)
    const parsedFpJson = JSON.parse(fpJsonPayload.content) as {
      provenance: Record<string, unknown>
      results: Record<string, unknown>
    }
    expect(parsedFpJson.provenance.report_schema_version).toBe('1.0.0')
    expect(parsedFpJson.results.npv).toBe(4.13)
    expect(parsedFpJson.provenance.scenario_name).toBe('Phase II Biologic NPV Case 3')

    // Critical Task 1 assertions: NEVER navigate away, NEVER open raw JSON in tab, NEVER spawn extra tabs
    expect(page.url()).toBe(financialPlanningUrl)
    expect(context.pages().length).toBe(1)
    await expect(page.getByText('NexaCliniQ Workspace', { exact: true })).toBeVisible()
    await expect(page.locator('aside')).toBeVisible()
    const bodyTextAfterFp = await page.locator('body').innerText()
    expect(bodyTextAfterFp).not.toContain('"report_schema_version"')
    expect(harness.state.metrics.signedUrlRequests).toBe(0)

    // 2. History & Reports JSON download
    await openSidebarTab(page, 'History & Reports')
    await expect(page).toHaveURL(/\/app\?tab=history$/)
    const historyUrl = page.url()
    await expect(page.getByRole('heading', { name: 'History & Reports' })).toBeVisible()

    const jsonRow = page
      .locator('tbody tr', { hasText: 'Phase II Biologic NPV Case 3 (rev 1) — Transparency JSON' })
      .first()
    await expect(jsonRow).toBeVisible()

    const [historyJsonDownload] = await Promise.all([
      page.waitForEvent('download'),
      jsonRow.getByRole('button', { name: 'Download' }).click(),
    ])

    const historyJsonPayload = await readDownloadPayload(historyJsonDownload)
    expect(historyJsonPayload.suggestedFilename).toMatch(/\.json$/i)
    const parsedHistoryJson = JSON.parse(historyJsonPayload.content) as {
      provenance: Record<string, unknown>
      results: Record<string, unknown>
    }
    expect(parsedHistoryJson.provenance.report_schema_version).toBe('1.0.0')
    expect(parsedHistoryJson.results.npv).toBe(4.13)

    expect(page.url()).toBe(historyUrl)
    expect(context.pages().length).toBe(1)
    await expect(page.getByRole('heading', { name: 'History & Reports' })).toBeVisible()
    expect(await page.locator('body').innerText()).not.toContain('"report_schema_version"')
    expect(harness.state.metrics.signedUrlRequests).toBe(0)

    // 3. Corrupted bytes (SHA-256 mismatch) must block browser download and display visible error
    let unexpectedDownloadCount = 0
    const countUnexpected = () => {
      unexpectedDownloadCount += 1
    }
    page.on('download', countUnexpected)

    harness.state.faults.corruptNextStorageDownload = true
    await jsonRow.getByRole('button', { name: 'Download' }).click()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('alert')).toContainText(/integrity|checksum/i)
    expect(unexpectedDownloadCount).toBe(0)
    expect(page.url()).toBe(historyUrl)

    // 4. Unauthorized storage response must block browser download and display visible error
    harness.state.faults.unauthorizedNextStorageDownload = true
    await jsonRow.getByRole('button', { name: 'Download' }).click()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('alert')).toContainText(/session|sign in|unauthorized|permission|expired|access/i)
    expect(unexpectedDownloadCount).toBe(0)
    expect(page.url()).toBe(historyUrl)

    page.off('download', countUnexpected)

    // 5. Recovery retry after failed attempts succeeds cleanly (download guard released)
    const [retryDownload] = await Promise.all([
      page.waitForEvent('download'),
      jsonRow.getByRole('button', { name: 'Download' }).click(),
    ])
    const retryPayload = await readDownloadPayload(retryDownload)
    expect(JSON.parse(retryPayload.content).results.npv).toBe(4.13)
    expect(page.url()).toBe(historyUrl)
    expect(context.pages().length).toBe(1)
    expect(harness.state.metrics.signedUrlRequests).toBe(0)
  })
})
