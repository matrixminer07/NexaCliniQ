import { Component, Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { ConfigProvider } from 'antd'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAppStore } from '@/store'
import { Sidebar } from '@/components/Sidebar'
import { TabShell } from '@/components/TabShell'
import { PageErrorBoundary } from '@/components/PageErrorBoundary'
import { useAuth } from '@/contexts/AuthContext'
import { DEFAULT_WORKSPACE_TAB, parseWorkspaceTabParam } from '@/lib/workspaceTabs'
import type { TabKey } from '@/types'

const MarketSizingTab = lazy(() => import('@/pages/MarketSizingTab').then((m) => ({ default: m.MarketSizingTab })))
const RiskRegisterTab = lazy(() => import('@/pages/RiskRegisterTab').then((m) => ({ default: m.RiskRegisterTab })))

const PredictTab = lazy(() => import('@/pages/PredictTab').then((m) => ({ default: m.PredictTab })))
const CompareTab = lazy(() => import('@/pages/CompareTab').then((m) => ({ default: m.CompareTab })))
const StrategyTab = lazy(() => import('@/pages/StrategyTab').then((m) => ({ default: m.StrategyTab })))
const FinancialDetailTab = lazy(() => import('@/pages/FinancialDetailTab').then((m) => ({ default: m.FinancialDetailTab })))
const ExecutiveSummaryTab = lazy(() => import('@/pages/ExecutiveSummaryTab').then((m) => ({ default: m.ExecutiveSummaryTab })))
const CompetitiveTab = lazy(() => import('@/pages/CompetitiveTab').then((m) => ({ default: m.CompetitiveTab })))
const RegulatoryTab = lazy(() => import('@/pages/RegulatoryTab').then((m) => ({ default: m.RegulatoryTab })))
const PartnershipsTab = lazy(() => import('@/pages/PartnershipsTab').then((m) => ({ default: m.PartnershipsTab })))
const RoadmapTab = lazy(() => import('@/pages/RoadmapTab').then((m) => ({ default: m.RoadmapTab })))
const PipelineTab = lazy(() => import('@/pages/PipelineTab').then((m) => ({ default: m.PipelineTab })))
const HistoryTab = lazy(() => import('@/pages/HistoryTab').then((m) => ({ default: m.HistoryTab })))
const ScenariosTab = lazy(() => import('@/pages/ScenariosTab').then((m) => ({ default: m.ScenariosTab })))
const FinancialTab = lazy(() => import('@/pages/FinancialTab').then((m) => ({ default: m.FinancialTab })))
const FinancialPlanningTab = lazy(() => import('@/pages/FinancialPlanningTab').then((m) => ({ default: m.FinancialPlanningTab })))

const tabTitles: Record<TabKey, string> = {
  predict: 'Predict (Pending)',
  compare: 'Compare compounds',
  strategy: 'Strategy (Reference)',
  'market-sizing': 'Market Sizing (Reference)',
  'risk-register': 'Risk Register',
  'financial-detail': 'Financial Detail (Reference)',
  'executive-summary': 'Workspace Summary',
  competition: 'Competition (Reference)',
  regulatory: 'Regulatory (Reference)',
  partnerships: 'Partnerships (Reference)',
  roadmap: 'Roadmap',
  pipeline: 'Pipeline (Reference)',
  history: 'History & Reports',
  scenarios: 'Saved Scenarios',
  financial: 'Budget (Reference)',
  'financial-planning': 'Financial Planning',
}

class TabErrorBoundary extends Component<
  {
    resetKey: string
    onError: (error: unknown) => void
    children: React.ReactNode
  },
  {
    hasError: boolean
  }
> {
  state = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error: unknown) {
    this.props.onError(error)
  }

  componentDidUpdate(prevProps: Readonly<{ resetKey: string }>) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false })
    }
  }

  render() {
    if (this.state.hasError) {
      return null
    }
    return this.props.children
  }
}

function getInitials(name: string | null | undefined): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'U'
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
}

function getErrorInfo(error: unknown): { message: string; is401: boolean } {
  const fallback = { message: 'An unexpected error occurred while rendering this module.', is401: false }
  if (!error || typeof error !== 'object') return fallback
  const maybeError = error as { message?: string; response?: { status?: number }; status?: number }
  const status = maybeError.response?.status ?? maybeError.status
  return {
    message: maybeError.message || fallback.message,
    is401: status === 401,
  }
}

export function AppDashboard() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const setCurrentTab = useAppStore((s) => s.setCurrentTab)
  const sidebarOpen = useAppStore((s) => s.sidebarOpen)
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen)
  const menuButtonRef = useRef<HTMLButtonElement | null>(null)
  const { user, role, logout } = useAuth()
  const isAdmin = role === 'admin'
  const [tabError, setTabError] = useState<string | null>(null)
  const [tabError401, setTabError401] = useState(false)
  const [retryTick, setRetryTick] = useState(0)

  const rawTabParam = searchParams.get('tab')
  const parsedTab = parseWorkspaceTabParam(rawTabParam)
  const tab: TabKey = parsedTab ?? DEFAULT_WORKSPACE_TAB
  const searchKey = searchParams.toString()

  useEffect(() => {
    const keys = [...searchParams.keys()]
    const hasUnexpectedKeys = keys.some((key) => key !== 'tab')
    const hasInvalidOrDefaultTab =
      rawTabParam !== null && (parsedTab === null || parsedTab === DEFAULT_WORKSPACE_TAB)
    const hasDuplicateTab = searchParams.getAll('tab').length > 1

    if (hasUnexpectedKeys || hasInvalidOrDefaultTab || hasDuplicateTab) {
      if (parsedTab && parsedTab !== DEFAULT_WORKSPACE_TAB) {
        setSearchParams({ tab: parsedTab }, { replace: true })
      } else {
        setSearchParams({}, { replace: true })
      }
    }
  }, [searchKey, searchParams, rawTabParam, parsedTab, setSearchParams])

  useEffect(() => {
    setCurrentTab(tab)
    setTabError(null)
    setTabError401(false)
  }, [tab, setCurrentTab])

  useEffect(() => {
    if (!sidebarOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setSidebarOpen(false)
        menuButtonRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [sidebarOpen, setSidebarOpen])

  function onRetry() {
    setTabError(null)
    setTabError401(false)
    setRetryTick((value) => value + 1)
  }

  function onRenderError(error: unknown) {
    const details = getErrorInfo(error)
    setTabError(details.message)
    setTabError401(details.is401)
  }

  async function onLogout() {
    await logout()
    navigate('/login', { replace: true })
  }

  function closeMobileSidebar() {
    setSidebarOpen(false)
    menuButtonRef.current?.focus()
  }

  const page = useMemo<React.ReactNode>(() => {
    switch (tab) {
      case 'predict':
        return <PredictTab />
      case 'compare':
        return <CompareTab />
      case 'strategy':
        return <StrategyTab />
      case 'market-sizing':
        return <MarketSizingTab />
      case 'risk-register':
        return <RiskRegisterTab />
      case 'financial-detail':
        return <FinancialDetailTab />
      case 'executive-summary':
        return <ExecutiveSummaryTab />
      case 'competition':
        return <CompetitiveTab />
      case 'regulatory':
        return <RegulatoryTab />
      case 'partnerships':
        return <PartnershipsTab />
      case 'roadmap':
        return <RoadmapTab />
      case 'pipeline':
        return <PipelineTab />
      case 'history':
        return <HistoryTab />
      case 'scenarios':
        return <ScenariosTab />
      case 'financial':
        return <FinancialTab />
      case 'financial-planning':
        return <FinancialPlanningTab />
      default:
        return <ExecutiveSummaryTab />
    }
  }, [tab])

  const normalizedTab: TabKey = tabTitles[tab] ? tab : DEFAULT_WORKSPACE_TAB
  const title = tabTitles[normalizedTab]
  const content = (
    <TabShell isLoading={false} error={tabError} is401={tabError401} onRetry={onRetry}>
      <TabErrorBoundary resetKey={`${normalizedTab}-${retryTick}`} onError={onRenderError}>
        <Suspense
          fallback={
            <TabShell isLoading>
              <div className="h-20" />
            </TabShell>
          }
        >
          <PageErrorBoundary pageName={title}>{page}</PageErrorBoundary>
        </Suspense>
      </TabErrorBoundary>
    </TabShell>
  )

  return (
    <ConfigProvider
      theme={{
        token: {
          colorPrimary: '#18A07D',
          colorInfo: '#4D8FFF',
          colorSuccess: '#18A07D',
          colorWarning: '#F59E0B',
          colorError: '#EF4444',
          borderRadius: 12,
          fontFamily: 'DM Sans, sans-serif',
        },
      }}
    >
      <div
        className="pn-app-shell pn-workspace-quiet relative min-h-screen overflow-x-hidden bg-[#08101c] text-ink-primary"
        data-theme="nexacliniq"
      style={{
        ['--sidebar-width' as string]: '236px',
        ['--topbar-height' as string]: '72px',
        ['--accent-purple' as string]: '#7F77DD',
        ['--dot-api' as string]: '#1D9E75',
        ['--dot-static' as string]: '#888780',
        ['--dot-live' as string]: '#D85A30',
      }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[linear-gradient(180deg,#08101c_0%,#0a1423_55%,#070e18_100%)]"
      />
      <div className="relative z-10 flex min-h-screen min-w-0">
        {sidebarOpen ? (
          <div
            aria-hidden="true"
            className="fixed inset-0 z-30 bg-slate-950/70 backdrop-blur-[1px] md:hidden"
            onClick={closeMobileSidebar}
          />
        ) : null}
        <Sidebar activeTab={normalizedTab} onCloseMobile={closeMobileSidebar} />
        <div className="flex-1 min-w-0 md:ml-[var(--sidebar-width)]">
          <header className="pn-topbar-shell fixed top-0 right-0 left-0 md:left-[var(--sidebar-width)] h-[var(--topbar-height)] z-20">
            <div className="h-full px-3 sm:px-5 md:px-6 flex items-center justify-between gap-2 sm:gap-4">
              <div className="min-w-0 flex items-center gap-2.5 md:gap-4">
                <button
                  ref={menuButtonRef}
                  type="button"
                  className="md:hidden shrink-0 rounded-md border border-white/20 bg-slate-900/90 px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:bg-slate-800"
                  onClick={() => setSidebarOpen(!sidebarOpen)}
                  aria-label="Toggle sidebar"
                  aria-expanded={sidebarOpen}
                  aria-controls="workspace-sidebar"
                >
                  Menu
                </button>
                <div className="hidden md:block h-8 w-[3px] rounded-full bg-gradient-to-b from-cyan-300 via-indigo-400 to-emerald-300 opacity-90" />
                <div className="min-w-0">
                  <p className="pn-topbar-kicker truncate">NexaCliniQ Workspace</p>
                  <h1 className="pn-topbar-title truncate">{title}</h1>
                </div>
              </div>
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {isAdmin ? (
                  <button
                    type="button"
                    className="pn-admin-btn rounded-md px-2.5 sm:px-3 py-1.5 text-xs border whitespace-nowrap"
                    onClick={() => navigate('/admin-site')}
                  >
                    Admin Console
                  </button>
                ) : null}
                <button
                  type="button"
                  className="pn-admin-btn hidden sm:inline-flex rounded-md px-3 py-1.5 text-xs border whitespace-nowrap"
                  onClick={() => navigate('/profile')}
                >
                  Profile
                </button>
                <button
                  type="button"
                  className="pn-admin-btn rounded-md px-2.5 sm:px-3 py-1.5 text-xs border whitespace-nowrap"
                  onClick={() => void onLogout()}
                >
                  Logout
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/profile')}
                  className="pn-avatar h-8 w-8 rounded-full text-[11px] font-semibold inline-flex items-center justify-center shrink-0"
                  aria-label="Open profile settings"
                >
                  {getInitials(user?.name)}
                </button>
              </div>
            </div>
          </header>
          <main className="h-screen pt-[var(--topbar-height)] overflow-y-auto overflow-x-hidden">
            <div className="p-3.5 sm:p-5">{content}</div>
          </main>
        </div>
      </div>
      </div>
    </ConfigProvider>
  )
}
