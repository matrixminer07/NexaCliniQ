import { Navigate, Route, Routes, useSearchParams } from 'react-router-dom'
import { AppDashboard } from '@/AppDashboard'
import { LandingPage } from '@/pages/LandingPage'
import { LoginPage } from '@/pages/LoginPage'
import { AuthCallbackPage } from '@/pages/AuthCallbackPage'
import { ResetPasswordPage } from '@/pages/ResetPasswordPage'
import { ProfilePage } from '@/pages/ProfilePage'
import { ProtectedRoute } from '@/components/ProtectedRoute'
import { RoleRoute } from '@/components/RoleRoute'
import { AdminDashboard } from '@/pages/AdminDashboard'
import { useAuth } from '@/contexts/AuthContext'
import { sanitizeReturnTo } from '@/lib/safeRedirect'

function LoginRoute() {
  const { isAuthenticated, loading } = useAuth()
  const [searchParams] = useSearchParams()
  if (loading) {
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
          <span>Checking session...</span>
        </div>
      </div>
    )
  }
  if (isAuthenticated) {
    return <Navigate to={sanitizeReturnTo(searchParams.get('next'), '/app')} replace />
  }
  return <LoginPage />
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/intro" element={<LandingPage />} />
      <Route path="/login" element={<LoginRoute />} />
      <Route path="/auth/callback" element={<AuthCallbackPage />} />
      <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
      <Route element={<ProtectedRoute />}>
        <Route path="/app" element={<AppDashboard />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/dashboard" element={<Navigate to="/app" replace />} />
        <Route element={<RoleRoute allowedRoles={['admin']} />}>
          <Route path="/admin-site" element={<AdminDashboard />} />
          <Route path="/admin" element={<Navigate to="/admin-site" replace />} />
          <Route path="/admin/analytics" element={<Navigate to="/admin-site" replace />} />
          <Route path="/admin/controls" element={<Navigate to="/admin-site" replace />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
