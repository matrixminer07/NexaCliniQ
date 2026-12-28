import { Suspense, lazy } from 'react'
import { Navigate, Route, Routes, useSearchParams } from 'react-router-dom'
import { LandingPage } from '@/pages/LandingPage'
import { ProtectedRoute } from '@/components/ProtectedRoute'
import { RoleRoute } from '@/components/RoleRoute'
import { PageErrorBoundary } from '@/components/PageErrorBoundary'
import { useAuth } from '@/contexts/AuthContext'
import { sanitizeReturnTo } from '@/lib/safeRedirect'
import { buildWorkspaceTabUrl, parseWorkspaceTabParam } from '@/lib/workspaceTabs'

const AppDashboard = lazy(() => import('@/AppDashboard').then((m) => ({ default: m.AppDashboard })))
const AdminDashboard = lazy(() => import('@/pages/AdminDashboard').then((m) => ({ default: m.AdminDashboard })))
const ProfilePage = lazy(() => import('@/pages/ProfilePage').then((m) => ({ default: m.ProfilePage })))
const LoginPage = lazy(() => import('@/pages/LoginPage').then((m) => ({ default: m.LoginPage })))
const AuthCallbackPage = lazy(() => import('@/pages/AuthCallbackPage').then((m) => ({ default: m.AuthCallbackPage })))
const ResetPasswordPage = lazy(() => import('@/pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage })))

function RouteLoadingFallback({ label = 'Loading page...' }: { label?: string }) {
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

function DashboardRedirect() {
  const [searchParams] = useSearchParams()
  const parsed = parseWorkspaceTabParam(searchParams.get('tab'))
  return <Navigate to={parsed ? buildWorkspaceTabUrl(parsed) : '/app'} replace />
}

function LoginRoute() {
  const { isAuthenticated, loading } = useAuth()
  const [searchParams] = useSearchParams()
  if (loading) {
    return <RouteLoadingFallback label="Checking session..." />
  }
  if (isAuthenticated) {
    return <Navigate to={sanitizeReturnTo(searchParams.get('next'), '/app')} replace />
  }
  return <LoginPage />
}

export default function App() {
  return (
    <PageErrorBoundary pageName="NexaCliniQ">
      <Suspense fallback={<RouteLoadingFallback />}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/intro" element={<LandingPage />} />
          <Route path="/login" element={<LoginRoute />} />
          <Route path="/auth/callback" element={<AuthCallbackPage />} />
          <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
          <Route element={<ProtectedRoute />}>
            <Route path="/app" element={<AppDashboard />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/dashboard" element={<DashboardRedirect />} />
            <Route element={<RoleRoute allowedRoles={['admin']} />}>
              <Route path="/admin-site" element={<AdminDashboard />} />
              <Route path="/admin" element={<Navigate to="/admin-site" replace />} />
              <Route path="/admin/analytics" element={<Navigate to="/admin-site" replace />} />
              <Route path="/admin/controls" element={<Navigate to="/admin-site" replace />} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </PageErrorBoundary>
  )
}
