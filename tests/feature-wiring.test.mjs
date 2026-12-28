import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const read = (relPath) => readFileSync(path.join(ROOT, relPath), 'utf8')

test('PredictTab is an honest availability page without active submit controls or mock ML calls', () => {
  const src = read('frontend/src/pages/PredictTab.tsx')
  assert.doesNotMatch(src, /type="submit"/)
  assert.doesNotMatch(src, /api\.predict\(/)
  assert.doesNotMatch(src, /api\.counterfactual\(/)
  assert.doesNotMatch(src, /Run Prediction/)
  assert.match(src, /model_metadata\.json/)
  assert.match(src, /n_train = 126/)
  assert.match(src, /n_test = 32/)
  assert.match(src, /Unverified/)
  assert.match(src, /model\.joblib/)
  assert.match(src, /ensemble\.joblib/)
})

test('AppDashboard removes unused Socket.IO live stats hook and stale telemetry pills', () => {
  const src = read('frontend/src/AppDashboard.tsx')
  assert.doesNotMatch(src, /useSocketLiveStats/)
  assert.doesNotMatch(src, /Predictions<\/span>/)
  assert.doesNotMatch(src, /Pass Rate<\/span>/)
})

test('AdminDashboard uses explicit-refresh Supabase RPCs with no setInterval polling', () => {
  const src = read('frontend/src/pages/AdminDashboard.tsx')
  assert.doesNotMatch(src, /setInterval/)
  assert.match(src, /getAdminOverview/)
  assert.match(src, /listAdminProfiles/)
  assert.match(src, /listAdminAuditEvents/)
  assert.match(src, /listAdminSubscriptions/)
  assert.match(src, /role !== 'admin'/)
})

test('Workspace planning and records tabs use Supabase adapters instead of Express mock endpoints', () => {
  const riskSrc = read('frontend/src/pages/RiskRegisterTab.tsx')
  assert.match(riskSrc, /createPlanningWorkspaceAdapter/)
  assert.doesNotMatch(riskSrc, /api\.riskRegisterData/)

  const roadmapSrc = read('frontend/src/pages/RoadmapTab.tsx')
  assert.match(roadmapSrc, /createPlanningWorkspaceAdapter/)
  assert.doesNotMatch(roadmapSrc, /api\.roadmapData/)

  const compareSrc = read('frontend/src/pages/CompareTab.tsx')
  assert.match(compareSrc, /createPlanningWorkspaceAdapter/)
  assert.match(compareSrc, /does not run an ML prediction/i)

  const summarySrc = read('frontend/src/pages/ExecutiveSummaryTab.tsx')
  assert.match(summarySrc, /getWorkspaceSummary/)
  assert.doesNotMatch(summarySrc, /api\.executiveSummaryData/)

  const historySrc = read('frontend/src/pages/HistoryTab.tsx')
  assert.match(historySrc, /listRevisions/)
  assert.match(historySrc, /listMyReportsPage/)
  assert.match(historySrc, /downloadPrivateReport/)
  assert.match(historySrc, /triggerPrivateReportBlobDownload/)
  assert.doesNotMatch(historySrc, /getReportSignedUrl/)
  assert.doesNotMatch(historySrc, /api\.history\(/)

  const scenariosSrc = read('frontend/src/pages/ScenariosTab.tsx')
  assert.match(scenariosSrc, /listActiveScenariosPage/)
  assert.doesNotMatch(scenariosSrc, /listRevisions\(/)
  assert.match(scenariosSrc, /archiveScenario/)
  assert.match(scenariosSrc, /setPendingOpenScenarioId/)
  assert.doesNotMatch(scenariosSrc, /api\.scenarios\(/)

  const financialTabSrc = read('frontend/src/pages/FinancialPlanningTab.tsx')
  assert.match(financialTabSrc, /archiveProject/)
  assert.match(financialTabSrc, /pendingOpenScenarioId/)
  assert.match(financialTabSrc, /triggerPrivateReportBlobDownload/)
  assert.doesNotMatch(financialTabSrc, /triggerSignedDownload/)
})

test('Private report downloads use verified Blobs and same-origin Object URLs across Financial Planning and History', () => {
  const utilitySrc = read('frontend/src/adapters/privateReportDownload.ts')
  const financialAdapterSrc = read('frontend/src/adapters/financialPlanning.ts')
  const workspaceAdapterSrc = read('frontend/src/adapters/planningWorkspace.ts')
  const financialTabSrc = read('frontend/src/pages/FinancialPlanningTab.tsx')
  const historyTabSrc = read('frontend/src/pages/HistoryTab.tsx')

  assert.match(utilitySrc, /URL\.createObjectURL/)
  assert.match(utilitySrc, /URL\.revokeObjectURL/)
  assert.match(utilitySrc, /export function redactSignedUrls/)
  assert.match(utilitySrc, /export function sanitizeReportFilename/)
  assert.match(utilitySrc, /export function createDownloadGuard/)
  assert.match(utilitySrc, /export async function verifyPrivateReportBlob/)
  assert.match(utilitySrc, /export function triggerPrivateReportBlobDownload/)

  // storeAndDownloadReport reuses verified Blob directly without calling createSignedUrl
  const storeStart = financialAdapterSrc.indexOf('async storeAndDownloadReport(')
  assert.ok(storeStart > 0)
  const storeBody = financialAdapterSrc.slice(storeStart)
  assert.match(storeBody, /verifyPrivateReportBlob/)
  assert.match(storeBody, /blob:\s*verified\.blob/)
  assert.doesNotMatch(storeBody, /createSignedUrl/)

  // planningWorkspace exposes owner-scoped downloadPrivateReport with SHA-256 verification
  assert.match(workspaceAdapterSrc, /async downloadPrivateReport\(/)
  assert.match(workspaceAdapterSrc, /verifyPrivateReportBlob/)

  // Neither tab binds a signed URL directly to an anchor href or logs signed URLs
  for (const [label, src] of [
    ['FinancialPlanningTab.tsx', financialTabSrc],
    ['HistoryTab.tsx', historyTabSrc],
  ]) {
    assert.match(src, /downloadGuardRef/, `${label} must guard duplicate downloads`)
    assert.match(src, /triggerPrivateReportBlobDownload/, `${label} must download via Blob Object URL`)
    assert.match(src, /redactSignedUrls/, `${label} must redact signed URLs in errors`)
    assert.doesNotMatch(src, /\.href\s*=\s*.*signedUrl/i, `${label} must never assign signedUrl to anchor href`)
  }
})

test('CSV export neutralizes formula injection prefixes', () => {
  const src = read('frontend/src/utils/export.ts')
  assert.match(src, /\^\[=\+\\-@\\t\\r\]/)
})

test('LandingPage preserves intro video, gates optional services on config, and distinguishes stored request from email acceptance', () => {
  const src = read('frontend/src/pages/LandingPage.tsx')
  assert.match(src, /\/videos\/intro-hero-landscape-v2\.mp4/)
  assert.match(src, /Boolean\(api\.config\.nodeApiBaseUrl\)/)
  assert.match(src, /if \(!hasOptionalService\)/)
  assert.match(src, /provider_accepted/)
  assert.match(src, /skipped_unconfigured/)
  assert.match(src, /requestType:\s*'newsletter'/)
  assert.doesNotMatch(src, /VITE_API_URL/)
  assert.doesNotMatch(src, /VITE_NODE_API_URL/)
})

test('Reference company templates explicitly separate example content from user analytics', () => {
  for (const relPath of [
    'frontend/src/pages/MarketSizingTab.tsx',
    'frontend/src/pages/FinancialDetailTab.tsx',
    'frontend/src/pages/CompetitiveTab.tsx',
    'frontend/src/pages/PipelineTab.tsx',
    'frontend/src/pages/StrategyTab.tsx',
    'frontend/src/pages/RegulatoryTab.tsx',
    'frontend/src/pages/PartnershipsTab.tsx',
    'frontend/src/pages/FinancialTab.tsx',
  ]) {
    const src = read(relPath)
    assert.match(src, /illustrative|example company/i, `${relPath} must clearly label reference content`)
  }
})

test('Product identity removes synthetic NexaCliniQ/NC-201 biotech claims and legacy PharmaNexus email branding', () => {
  const novacura = read('frontend/src/components/strategy/novacuraData.ts')
  const competitive = read('frontend/src/pages/CompetitiveTab.tsx')
  const emailSvc = read('node-backend/src/emailService.js')
  const html = read('frontend/index.html')
  const login = read('frontend/src/pages/LoginPage.tsx')
  const mockData = read('node-backend/src/mockData.js')

  assert.doesNotMatch(novacura, /NC-201/)
  assert.doesNotMatch(novacura, /name:\s*'NexaCliniQ'/)
  assert.doesNotMatch(competitive, /isNexaCliniQ/)
  assert.doesNotMatch(competitive, /NexaCliniQ is outlined in white/)
  assert.doesNotMatch(mockData, /name:\s*'NexaCliniQ'/)

  assert.doesNotMatch(emailSvc, /PharmaNexus/i)
  assert.match(emailSvc, /CONTACT_BRAND_NAME\s*\|\|\s*'NexaCliniQ'/)

  assert.match(html, /Pharmaceutical R&D Financial Planning/i)
  assert.doesNotMatch(html, /clinical intelligence/i)

  assert.match(login, /R&amp;D financial planning/i)
  assert.doesNotMatch(login, /Redefining how discoveries become cures/i)
  assert.doesNotMatch(login, /Clinical intelligence platform/i)
})

test('Workspace navigation defaults to Workspace Summary, enforces allowlisted tab URLs, and confirms destructive deletes', () => {
  const storeSrc = read('frontend/src/store/index.ts')
  const tabsSrc = read('frontend/src/lib/workspaceTabs.ts')
  const sidebarSrc = read('frontend/src/components/Sidebar.tsx')
  const appSrc = read('frontend/src/App.tsx')
  const dialogSrc = read('frontend/src/components/ConfirmDeleteDialog.tsx')
  const riskSrc = read('frontend/src/pages/RiskRegisterTab.tsx')
  const roadmapSrc = read('frontend/src/pages/RoadmapTab.tsx')
  const compareSrc = read('frontend/src/pages/CompareTab.tsx')

  // Default tab in store (initial & reset) and URL helper is executive-summary
  assert.match(storeSrc, /currentTab:\s*'executive-summary'/)
  assert.match(tabsSrc, /DEFAULT_WORKSPACE_TAB:\s*TabKey\s*=\s*'executive-summary'/)
  assert.match(tabsSrc, /return '\/app'/)
  assert.match(appSrc, /DashboardRedirect/)

  // Sidebar groups workspace items first, labels Compare compounds, collapses reference examples, omits admin links
  assert.match(sidebarSrc, /label:\s*'Compare compounds'/)
  assert.match(sidebarSrc, /aria-expanded=\{referencesOpen\}/)
  assert.match(sidebarSrc, /aria-controls="sidebar-reference-nav"/)
  assert.match(sidebarSrc, /aria-current=\{active \? 'page' : undefined\}/)
  assert.doesNotMatch(sidebarSrc, /Admin Console|\/admin/)

  // ConfirmDeleteDialog handles alertdialog, Escape, focus return, and busy double-submit guard
  assert.match(dialogSrc, /role="alertdialog"/)
  assert.match(dialogSrc, /event\.key === 'Escape'/)
  assert.match(dialogSrc, /previousFocusRef/)
  assert.match(dialogSrc, /if \(!busy\) onConfirm\(\)/)

  for (const [label, src] of [
    ['RiskRegisterTab.tsx', riskSrc],
    ['RoadmapTab.tsx', roadmapSrc],
    ['CompareTab.tsx', compareSrc],
  ]) {
    assert.match(src, /<ConfirmDeleteDialog/, `${label} must confirm destructive deletes`)
  }

  // CompareTab includes explicit A/B slider aria-labels, preset note, and numeric values table
  assert.match(compareSrc, /aria-label=\{labelText\}/)
  assert.match(compareSrc, /Compound A — \$\{featureLabels\[key\]\}/)
  assert.match(compareSrc, /Compound B — \$\{featureLabels\[key\]\}/)
  assert.match(compareSrc, /Starting preset values/)
  assert.match(compareSrc, /Numeric Values \(A vs B\)/)
})
