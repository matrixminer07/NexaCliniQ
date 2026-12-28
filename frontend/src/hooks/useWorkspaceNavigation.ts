import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { buildWorkspaceTabUrl, DEFAULT_WORKSPACE_TAB, resolveWorkspaceTab } from '@/lib/workspaceTabs'
import type { TabKey } from '@/types'

/**
 * Navigates between allowlisted workspace tabs using /app?tab=... URL state
 * as the single source of truth so refresh, Back, and Forward stay in sync
 * without pushing duplicate history entries.
 */
export function useWorkspaceNavigation() {
  const navigate = useNavigate()
  const location = useLocation()
  const activeTab = resolveWorkspaceTab(new URLSearchParams(location.search))

  const goToTab = useCallback(
    (tab: TabKey, options?: { replace?: boolean }) => {
      const targetUrl = buildWorkspaceTabUrl(tab ?? DEFAULT_WORKSPACE_TAB)
      const currentUrl = `${location.pathname}${location.search}`
      if (currentUrl === targetUrl) {
        return
      }
      navigate(targetUrl, { replace: options?.replace ?? false })
    },
    [location.pathname, location.search, navigate]
  )

  return { activeTab, goToTab }
}
