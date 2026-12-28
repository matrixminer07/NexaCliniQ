import type { TabKey } from '@/types'

export const DEFAULT_WORKSPACE_TAB: TabKey = 'executive-summary'

export const ALLOWED_WORKSPACE_TABS: readonly TabKey[] = [
  'executive-summary',
  'financial-planning',
  'scenarios',
  'risk-register',
  'roadmap',
  'history',
  'compare',
  'predict',
  'market-sizing',
  'regulatory',
  'partnerships',
  'strategy',
  'financial',
  'financial-detail',
  'pipeline',
  'competition',
] as const

const ALLOWED_TAB_SET = new Set<string>(ALLOWED_WORKSPACE_TABS)

export const REFERENCE_WORKSPACE_TABS: readonly TabKey[] = [
  'market-sizing',
  'regulatory',
  'partnerships',
  'strategy',
  'financial',
  'financial-detail',
  'pipeline',
  'competition',
] as const

const REFERENCE_TAB_SET = new Set<string>(REFERENCE_WORKSPACE_TABS)

export function parseWorkspaceTabParam(raw: string | null | undefined): TabKey | null {
  if (typeof raw !== 'string') return null
  if (!ALLOWED_TAB_SET.has(raw)) return null
  return raw as TabKey
}

export function resolveWorkspaceTab(searchParams: Pick<URLSearchParams, 'get'>): TabKey {
  return parseWorkspaceTabParam(searchParams.get('tab')) ?? DEFAULT_WORKSPACE_TAB
}

export function isReferenceTab(tab: TabKey): boolean {
  return REFERENCE_TAB_SET.has(tab)
}

export function buildWorkspaceTabUrl(tab: TabKey): string {
  if (!ALLOWED_TAB_SET.has(tab) || tab === DEFAULT_WORKSPACE_TAB) {
    return '/app'
  }
  return `/app?tab=${encodeURIComponent(tab)}`
}
