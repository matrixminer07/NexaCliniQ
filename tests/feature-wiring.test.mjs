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
  assert.match(historySrc, /listMyReports/)
  assert.match(historySrc, /downloadPrivateReport/)
  assert.match(historySrc, /triggerPrivateReportBlobDownload/)
  assert.doesNotMatch(historySrc, /getReportSignedUrl/)
  assert.doesNotMatch(historySrc, /api\.history\(/)

  const scenariosSrc = read('frontend/src/pages/ScenariosTab.tsx')
  assert.match(scenariosSrc, /listRevisions/)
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

test('LandingPage preserves intro video and distinguishes stored request from email acceptance', () => {
  const src = read('frontend/src/pages/LandingPage.tsx')
  assert.match(src, /\/videos\/intro-hero-landscape-v2\.mp4/)
  assert.match(src, /provider_accepted/)
  assert.match(src, /skipped_unconfigured/)
  assert.match(src, /requestType:\s*'newsletter'/)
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
  ]) {
    const src = read(relPath)
    assert.match(src, /illustrative|example company/i, `${relPath} must clearly label reference content`)
  }
})
