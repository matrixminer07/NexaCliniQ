import { Link, Outlet } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import type { AppRole } from '@/types/supabase'

type RoleRouteProps = {
  allowedRoles: AppRole[]
}

export function RoleRoute({ allowedRoles }: RoleRouteProps) {
  const { role, loading, roleLoading, configured } = useAuth()

  if (loading || roleLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="flex min-h-screen items-center justify-center bg-slate-950 px-6 text-slate-100"
      >
        <div className="flex items-center gap-3 rounded-xl border border-white/15 bg-slate-900/90 px-5 py-4 text-sm">
          <span
            className="h-4 w-4 animate-spin rounded-full border-2 border-blue-400 border-t-transparent"
            aria-hidden="true"
          />
          <span>Checking workspace permissions...</span>
        </div>
      </div>
    )
  }

  // Fail closed when Supabase is unconfigured or role is unavailable/insufficient.
  if (!configured || !role || !allowedRoles.includes(role)) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-6 text-slate-100">
        <div
          role="alert"
          className="w-full max-w-md rounded-2xl border border-red-400/30 bg-slate-900/95 p-8 shadow-2xl"
        >
          <p className="text-xs font-semibold uppercase tracking-widest text-red-300">Access denied</p>
          <h1 className="mt-2 text-2xl font-semibold text-white">Restricted area</h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-300">
            Your account does not have the required permissions to open this administration view.
            Permissions are verified strictly from the protected role store.
          </p>
          <p className="mt-2 text-xs text-slate-400">
            Current role: {role ?? 'unassigned'}
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              to="/app"
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-500"
            >
              Return to workspace
            </Link>
            <Link
              to="/profile"
              className="rounded-lg border border-white/20 bg-white/5 px-4 py-2 text-sm font-medium text-slate-200 transition hover:bg-white/10"
            >
              View account
            </Link>
          </div>
        </div>
      </main>
    )
  }

  return <Outlet />
}
