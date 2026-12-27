import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { buildReturnPath } from '@/lib/safeRedirect'

function AuthLoadingScreen({ label }: { label: string }) {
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
        <span>{label}</span>
      </div>
    </div>
  )
}

export function ProtectedRoute() {
  const { isAuthenticated, loading } = useAuth()
  const location = useLocation()

  if (loading) {
    return <AuthLoadingScreen label="Verifying your session..." />
  }

  if (!isAuthenticated) {
    const returnTo = buildReturnPath(location)
    const loginSearch = `?next=${encodeURIComponent(returnTo)}`
    return <Navigate to={`/login${loginSearch}`} replace state={{ from: returnTo }} />
  }

  return <Outlet />
}
