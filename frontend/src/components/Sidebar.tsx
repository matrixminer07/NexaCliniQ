import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { useAppStore } from '@/store'
import { useWorkspaceNavigation } from '@/hooks/useWorkspaceNavigation'
import { isReferenceTab } from '@/lib/workspaceTabs'
import type { TabKey } from '@/types'

type NavItem = {
  key: TabKey
  label: string
  isApiDriven: boolean
}

const primaryItems: NavItem[] = [
  { key: 'executive-summary', label: 'Workspace Summary', isApiDriven: true },
  { key: 'financial-planning', label: 'Financial Planning', isApiDriven: true },
  { key: 'scenarios', label: 'Saved Scenarios', isApiDriven: true },
  { key: 'risk-register', label: 'Risk Register', isApiDriven: true },
  { key: 'roadmap', label: 'Roadmap', isApiDriven: true },
  { key: 'history', label: 'History & Reports', isApiDriven: true },
]

const secondaryToolItems: NavItem[] = [
  { key: 'compare', label: 'Compare compounds', isApiDriven: true },
  { key: 'predict', label: 'Predict (Pending)', isApiDriven: false },
]

const referenceItems: NavItem[] = [
  { key: 'market-sizing', label: 'Market sizing (Ref)', isApiDriven: false },
  { key: 'regulatory', label: 'Regulatory (Ref)', isApiDriven: false },
  { key: 'partnerships', label: 'Partnerships (Ref)', isApiDriven: false },
  { key: 'strategy', label: 'Strategy (Ref)', isApiDriven: false },
  { key: 'financial', label: 'Budget (Ref)', isApiDriven: false },
  { key: 'financial-detail', label: 'Financial detail (Ref)', isApiDriven: false },
  { key: 'pipeline', label: 'Pipeline (Ref)', isApiDriven: false },
]

interface SidebarProps {
  activeTab: TabKey
  onCloseMobile?: () => void
}

export function Sidebar({ activeTab, onCloseMobile }: SidebarProps) {
  const sidebarOpen = useAppStore((s) => s.sidebarOpen)
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen)
  const { goToTab } = useWorkspaceNavigation()
  const [referencesOpen, setReferencesOpen] = useState<boolean>(() => isReferenceTab(activeTab))

  useEffect(() => {
    if (isReferenceTab(activeTab)) {
      setReferencesOpen(true)
    }
  }, [activeTab])

  const baseItemClasses =
    'w-full text-left text-[13.5px] py-2 px-3 rounded-xl transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/80'

  const renderNavButton = (item: NavItem) => {
    const active = activeTab === item.key
    return (
      <button
        key={item.key}
        type="button"
        aria-current={active ? 'page' : undefined}
        className={clsx(
          baseItemClasses,
          active
            ? 'font-semibold border border-[rgba(127,119,221,0.5)] bg-[rgba(127,119,221,0.18)] text-white'
            : 'border border-transparent font-medium text-ink-secondary hover:bg-white/[0.06] hover:text-ink-primary'
        )}
        onClick={() => {
          goToTab(item.key)
          setSidebarOpen(false)
        }}
      >
        <span className="inline-flex items-center gap-2.5 min-w-0">
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: item.isApiDriven ? 'var(--dot-api)' : 'var(--dot-static)' }}
          />
          <span className="truncate">{item.label}</span>
        </span>
      </button>
    )
  }

  return (
    <aside
      id="workspace-sidebar"
      aria-label="Workspace navigation"
      className={clsx(
        'pn-sidebar-shell fixed z-40 top-0 left-0 h-screen w-[82vw] max-w-[300px] md:w-[var(--sidebar-width)] border-r border-white/15 bg-[#0b1322] transition-transform duration-200 flex flex-col',
        sidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
      )}
    >
      <div className="flex items-center justify-between px-3 py-3 border-b border-white/10 md:hidden">
        <span className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-secondary">
          Navigation
        </span>
        <button
          type="button"
          className="rounded-md border border-white/20 px-2.5 py-1 text-xs text-ink-primary hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/80"
          onClick={() => {
            if (onCloseMobile) {
              onCloseMobile()
            } else {
              setSidebarOpen(false)
            }
          }}
          aria-label="Close sidebar"
        >
          Close
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5">
        <section>
          <h3 className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-tertiary">
            Workspace
          </h3>
          <div className="space-y-0.5">{primaryItems.map(renderNavButton)}</div>
        </section>

        <section>
          <h3 className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-tertiary">
            Tools
          </h3>
          <div className="space-y-0.5">{secondaryToolItems.map(renderNavButton)}</div>
        </section>

        <section>
          <button
            type="button"
            className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-tertiary hover:bg-white/[0.05] hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/80"
            aria-expanded={referencesOpen}
            aria-controls="sidebar-reference-nav"
            onClick={() => setReferencesOpen((prev) => !prev)}
          >
            <span>Reference examples</span>
            <span aria-hidden="true" className="text-[10px]">
              {referencesOpen ? '▾' : '▸'}
            </span>
          </button>
          {referencesOpen ? (
            <div id="sidebar-reference-nav" className="mt-1 space-y-0.5">
              <p className="px-3 pb-1.5 text-[11px] leading-snug text-ink-tertiary">
                Illustrative example templates — separate from your saved data.
              </p>
              {referenceItems.map(renderNavButton)}
            </div>
          ) : null}
        </section>
      </nav>
    </aside>
  )
}
