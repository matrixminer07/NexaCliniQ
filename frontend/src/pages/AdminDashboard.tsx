import { useCallback, useEffect, useMemo, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { AdminPanelLayout } from '@/components/admin/AdminPanelLayout'
import { StatCard } from '@/components/admin/StatCard'
import { ToastContainer } from '@/components/admin/ToastContainer'
import { useAuth } from '@/contexts/AuthContext'
import { useToast, type ToastItem } from '@/hooks/useToast'
import { supabase } from '@/lib/supabaseClient'
import {
  createPlanningWorkspaceAdapter,
  formatUserError,
  type AdminAuditEvent,
  type AdminOverview,
  type AdminProfileRow,
  type AdminSubscriptionRow,
} from '@/adapters'

type SectionKey = 'overview' | 'users' | 'audit' | 'subscriptions' | 'models'

const sectionTabs: Array<{ key: SectionKey; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'users', label: 'Users & Roles' },
  { key: 'audit', label: 'Audit Events' },
  { key: 'subscriptions', label: 'Contact & Subscriptions' },
  { key: 'models', label: 'ML Models (Pending)' },
]

export function AdminDashboard() {
  const { role } = useAuth()
  const adapter = useMemo(() => createPlanningWorkspaceAdapter(supabase), [])
  const [section, setSection] = useState<SectionKey>('overview')
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const toast = useToast(setToasts)

  const [overview, setOverview] = useState<AdminOverview | null>(null)
  const [profiles, setProfiles] = useState<AdminProfileRow[]>([])
  const [auditEvents, setAuditEvents] = useState<AdminAuditEvent[]>([])
  const [subscriptions, setSubscriptions] = useState<AdminSubscriptionRow[]>([])
  const [loading, setLoading] = useState(false)
  const [errors, setErrors] = useState<Partial<Record<'overview' | 'users' | 'audit' | 'subscriptions', string>>>({})

  const refreshAll = useCallback(async () => {
    setLoading(true)
    const [overviewRes, profilesRes, auditRes, subsRes] = await Promise.allSettled([
      adapter.getAdminOverview(),
      adapter.listAdminProfiles(50, 0),
      adapter.listAdminAuditEvents(60),
      adapter.listAdminSubscriptions(50),
    ])

    const nextErrors: Partial<Record<'overview' | 'users' | 'audit' | 'subscriptions', string>> = {}
    if (overviewRes.status === 'fulfilled') {
      setOverview(overviewRes.value)
    } else {
      nextErrors.overview = formatUserError(overviewRes.reason, 'Failed to load admin overview.')
    }
    if (profilesRes.status === 'fulfilled') {
      setProfiles(profilesRes.value)
    } else {
      nextErrors.users = formatUserError(profilesRes.reason, 'Failed to load user profiles.')
    }
    if (auditRes.status === 'fulfilled') {
      setAuditEvents(auditRes.value)
    } else {
      nextErrors.audit = formatUserError(auditRes.reason, 'Failed to load audit events.')
    }
    if (subsRes.status === 'fulfilled') {
      setSubscriptions(subsRes.value)
    } else {
      nextErrors.subscriptions = formatUserError(subsRes.reason, 'Failed to load contact & subscription requests.')
    }

    setErrors(nextErrors)
    setLoading(false)
    if (Object.keys(nextErrors).length === 0) {
      toast.success('Admin records refreshed from Supabase.')
    }
  }, [adapter, toast])

  useEffect(() => {
    if (role === 'admin') {
      void refreshAll()
    }
  }, [refreshAll, role])

  if (role !== 'admin') {
    return <Navigate to="/" replace />
  }

  return (
    <AdminPanelLayout
      title="Admin Console"
      subtitle="Authorized Supabase database governance, audit records, and intake review (explicit refresh — zero polling)."
      onRefresh={() => void refreshAll()}
      refreshing={loading}
    >
      <ToastContainer toasts={toasts} onDismiss={(id) => setToasts((prev) => prev.filter((item) => item.id !== id))} />

      <section className="card-p">
        <div className="flex flex-wrap gap-2">
          {sectionTabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className="btn-ghost"
              onClick={() => setSection(tab.key)}
              style={
                section === tab.key
                  ? { background: 'var(--color-background-secondary)', border: '1px solid var(--color-border-tertiary)' }
                  : undefined
              }
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {section === 'overview' ? (
        <section className="space-y-4">
          {errors.overview ? (
            <div role="alert" className="rounded-md border border-red-400/40 bg-red-500/10 px-4 py-2 text-sm text-red-100">
              {errors.overview}
            </div>
          ) : null}

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Registered Users" value={overview ? String(overview.total_users) : '—'} footer="public.profiles" />
            <StatCard label="Projects" value={overview ? String(overview.total_projects) : '—'} footer="public.projects" />
            <StatCard
              label="Scenarios / Revisions"
              value={overview ? `${overview.total_scenarios} / ${overview.total_revisions}` : '—'}
              footer="immutable financial history"
            />
            <StatCard label="Saved Reports" value={overview ? String(overview.total_reports) : '—'} footer="private storage metadata" />
            <StatCard label="Risk Items" value={overview ? String(overview.total_risks) : '—'} footer="public.risk_register_items" />
            <StatCard label="Roadmap Milestones" value={overview ? String(overview.total_milestones) : '—'} footer="public.roadmap_milestones" />
            <StatCard
              label="Active Subscriptions"
              value={overview ? String(overview.active_subscriptions) : '—'}
              footer={overview ? `${overview.unsubscribed_count} unsubscribed` : 'intake table'}
            />
            <StatCard label="Audit Events (24h)" value={overview ? String(overview.audit_events_24h) : '—'} footer="append-only log" />
          </div>

          <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
            Live model AUC, drift alerts, active session termination, and rollback controls are pending separate Python ML hosting and server-side session administration. They are not simulated with placeholder metrics.
          </div>
        </section>
      ) : null}

      {section === 'users' ? (
        <section className="card-p space-y-3">
          <div>
            <h3 className="font-display text-base">Users & Protected Roles</h3>
            <p className="text-xs text-ink-secondary">
              Roles are read from <code>app_private.user_roles</code> via the admin-guarded RPC. Role changes must be executed via trusted service-role <code>assign_user_role()</code> operations.
            </p>
          </div>
          {errors.users ? (
            <div role="alert" className="rounded-md border border-red-400/40 bg-red-500/10 px-4 py-2 text-sm text-red-100">
              {errors.users}
            </div>
          ) : null}
          <div className="overflow-auto">
            <table className="w-full text-sm">
              <thead className="text-xs uppercase text-ink-secondary">
                <tr>
                  <th className="text-left py-2 pr-3">Name</th>
                  <th className="text-left pr-3">Email</th>
                  <th className="text-left pr-3">Organization</th>
                  <th className="text-left pr-3">Role</th>
                  <th className="text-left">Joined</th>
                </tr>
              </thead>
              <tbody>
                {profiles.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-4 text-ink-secondary">No profiles returned.</td>
                  </tr>
                ) : (
                  profiles.map((p) => (
                    <tr key={p.id} className="border-t border-white/10">
                      <td className="py-2 pr-3 font-medium">{p.display_name || '—'}</td>
                      <td className="pr-3">{p.email}</td>
                      <td className="pr-3 text-ink-secondary">{p.organization || '—'}</td>
                      <td className="pr-3">
                        <span className="rounded border border-white/20 px-2 py-0.5 text-xs uppercase">{p.role}</span>
                      </td>
                      <td className="text-ink-secondary">{p.created_at.slice(0, 10)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {section === 'audit' ? (
        <section className="card-p space-y-3">
          <div>
            <h3 className="font-display text-base">Append-Only Audit Events</h3>
            <p className="text-xs text-ink-secondary">Recent entries read from <code>public.audit_events</code>.</p>
          </div>
          {errors.audit ? (
            <div role="alert" className="rounded-md border border-red-400/40 bg-red-500/10 px-4 py-2 text-sm text-red-100">
              {errors.audit}
            </div>
          ) : null}
          <div className="overflow-auto max-h-[420px]">
            <table className="w-full text-sm">
              <thead className="text-xs uppercase text-ink-secondary">
                <tr>
                  <th className="text-left py-2 pr-3">UTC Timestamp</th>
                  <th className="text-left pr-3">Event</th>
                  <th className="text-left pr-3">Table</th>
                  <th className="text-left pr-3">HTTP</th>
                  <th className="text-left">Request ID</th>
                </tr>
              </thead>
              <tbody>
                {auditEvents.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-4 text-ink-secondary">No audit events recorded yet.</td>
                  </tr>
                ) : (
                  auditEvents.map((ev) => (
                    <tr key={ev.id} className="border-t border-white/10">
                      <td className="py-2 pr-3 whitespace-nowrap text-ink-secondary">{ev.created_at.replace('T', ' ').slice(0, 19)}</td>
                      <td className="pr-3 font-medium">{ev.event_type}</td>
                      <td className="pr-3 font-mono text-xs">{ev.entity_table}</td>
                      <td className="pr-3 text-xs">{ev.http_method ?? '—'} {ev.http_status ?? ''}</td>
                      <td className="font-mono text-xs text-ink-tertiary">{ev.request_id ?? '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {section === 'subscriptions' ? (
        <section className="card-p space-y-3">
          <div>
            <h3 className="font-display text-base">Contact & Newsletter Requests</h3>
            <p className="text-xs text-ink-secondary">
              Clearly separates stored request persistence from confirmed email provider acceptance.
            </p>
          </div>
          {errors.subscriptions ? (
            <div role="alert" className="rounded-md border border-red-400/40 bg-red-500/10 px-4 py-2 text-sm text-red-100">
              {errors.subscriptions}
            </div>
          ) : null}
          <div className="overflow-auto max-h-[420px]">
            <table className="w-full text-sm">
              <thead className="text-xs uppercase text-ink-secondary">
                <tr>
                  <th className="text-left py-2 pr-3">Created</th>
                  <th className="text-left pr-3">Type</th>
                  <th className="text-left pr-3">Email</th>
                  <th className="text-left pr-3">Email Delivery Status</th>
                  <th className="text-left">Subscription</th>
                </tr>
              </thead>
              <tbody>
                {subscriptions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-4 text-ink-secondary">No stored contact or newsletter requests found.</td>
                  </tr>
                ) : (
                  subscriptions.map((sub) => (
                    <tr key={sub.id} className="border-t border-white/10">
                      <td className="py-2 pr-3 text-ink-secondary whitespace-nowrap">{sub.created_at.slice(0, 10)}</td>
                      <td className="pr-3 capitalize">{sub.request_type}</td>
                      <td className="pr-3">{sub.email}</td>
                      <td className="pr-3 font-mono text-xs">{sub.email_status}</td>
                      <td className="text-xs">
                        {sub.unsubscribed_at ? `Unsubscribed (${sub.unsubscribed_at.slice(0, 10)})` : 'Active'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {section === 'models' ? (
        <section className="card-p space-y-3">
          <h3 className="font-display text-base">ML Model Deployment & Monitoring — Pending</h3>
          <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 p-4 text-sm text-amber-100 space-y-2">
            <p>
              Model retraining, deployment, calibration charts, drift monitoring, and rollback controls are unavailable in this runtime because they require separate Python hosting and independently validated model artifacts.
            </p>
            <p className="text-xs text-amber-100/90">
              Legacy serialized artifacts (<code>model.joblib</code>, <code>ensemble.joblib</code>) are intentionally not loaded, and <code>model_metadata.json</code> reports unverified 1.00 metrics on a small split (n_train=126, n_test=32).
            </p>
          </div>
        </section>
      ) : null}
    </AdminPanelLayout>
  )
}
