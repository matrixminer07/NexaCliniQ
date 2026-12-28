import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { sanitizeReturnTo } from '@/lib/safeRedirect'

type AuthMode = 'login' | 'register' | 'forgot'

type FieldErrors = {
  name?: string
  email?: string
  password?: string
  confirmPassword?: string
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const locationState = (location.state as { tab?: string; from?: string | { pathname?: string } } | null) ?? null

  const redirectPath = useMemo(() => {
    const queryNext = searchParams.get('next')
    if (queryNext) return sanitizeReturnTo(queryNext, '/app')
    if (typeof locationState?.from === 'string') return sanitizeReturnTo(locationState.from, '/app')
    if (locationState?.from && typeof locationState.from === 'object' && locationState.from.pathname) {
      return sanitizeReturnTo(locationState.from.pathname, '/app')
    }
    return '/app'
  }, [locationState, searchParams])

  const {
    isAuthenticated,
    loading: authLoading,
    configured,
    missingConfigKeys,
    googleEnabled,
    signInWithPassword,
    signUpWithPassword,
    resendVerificationEmail,
    signInWithGoogle,
    requestPasswordReset,
  } = useAuth()

  const [mode, setMode] = useState<AuthMode>(() => {
    if (searchParams.get('mode') === 'forgot') return 'forgot'
    if (searchParams.get('mode') === 'register' || locationState?.tab === 'register') return 'register'
    return 'login'
  })

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState('')
  const [infoMessage, setInfoMessage] = useState('')
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [resendBusy, setResendBusy] = useState(false)
  const inFlightRef = useRef(false)

  useEffect(() => {
    if (!authLoading && isAuthenticated) {
      navigate(redirectPath, { replace: true })
    }
  }, [authLoading, isAuthenticated, navigate, redirectPath])

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode)
    setFieldErrors({})
    setFormError('')
    setInfoMessage('')
    if (nextMode !== 'login') {
      setPendingVerificationEmail(null)
    }
  }

  function validateForm(): boolean {
    const errors: FieldErrors = {}
    const trimmedEmail = email.trim().toLowerCase()

    if (!trimmedEmail) {
      errors.email = 'Work email is required.'
    } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
      errors.email = 'Enter a valid email address.'
    }

    if (mode === 'register') {
      if (!name.trim()) {
        errors.name = 'Full name is required.'
      } else if (name.trim().length > 120) {
        errors.name = 'Full name must be 120 characters or fewer.'
      }
      if (!password) {
        errors.password = 'Password is required.'
      } else if (password.length < 8) {
        errors.password = 'Password must be at least 8 characters long.'
      }
      if (password !== confirmPassword) {
        errors.confirmPassword = 'Passwords do not match.'
      }
    }

    if (mode === 'login' && !password) {
      errors.password = 'Password is required.'
    }

    setFieldErrors(errors)
    return Object.keys(errors).length === 0
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (inFlightRef.current || !configured) return
    setFormError('')
    setInfoMessage('')

    if (!validateForm()) return

    inFlightRef.current = true
    setSubmitting(true)
    const normalizedEmail = email.trim().toLowerCase()

    try {
      if (mode === 'login') {
        const result = await signInWithPassword(normalizedEmail, password)
        if (!result.ok) {
          setFormError(result.message)
          if (result.needsVerification) {
            setPendingVerificationEmail(normalizedEmail)
          }
          return
        }
        navigate(redirectPath, { replace: true })
        return
      }

      if (mode === 'register') {
        const result = await signUpWithPassword({
          name: name.trim(),
          email: normalizedEmail,
          password,
          returnTo: redirectPath,
        })
        if (!result.ok) {
          setFormError(result.message)
          return
        }
        if (result.data?.requiresEmailVerification) {
          setPendingVerificationEmail(normalizedEmail)
          setInfoMessage(
            `Account created. We sent a verification link to ${normalizedEmail}. Confirm your email before signing in.`
          )
          setPassword('')
          setConfirmPassword('')
          setMode('login')
          return
        }
        navigate(redirectPath, { replace: true })
        return
      }

      const result = await requestPasswordReset(normalizedEmail)
      if (!result.ok) {
        setFormError(result.message)
        return
      }
      setInfoMessage(
        'If an account matches this email address, a password reset link has been sent. Check your inbox and spam folder.'
      )
    } finally {
      inFlightRef.current = false
      setSubmitting(false)
    }
  }

  async function handleResendVerification() {
    const targetEmail = (pendingVerificationEmail ?? email).trim().toLowerCase()
    if (!EMAIL_PATTERN.test(targetEmail) || resendBusy || !configured) return
    setResendBusy(true)
    setFormError('')
    setInfoMessage('')
    try {
      const result = await resendVerificationEmail(targetEmail, redirectPath)
      if (!result.ok) {
        setFormError(result.message)
      } else {
        setInfoMessage(`A fresh verification link has been sent to ${targetEmail} if it awaits confirmation.`)
      }
    } finally {
      setResendBusy(false)
    }
  }

  async function handleGoogleSignIn() {
    if (inFlightRef.current || !configured || !googleEnabled) return
    setFormError('')
    setInfoMessage('')
    inFlightRef.current = true
    setSubmitting(true)
    try {
      const result = await signInWithGoogle(redirectPath)
      if (!result.ok) {
        setFormError(result.message)
        inFlightRef.current = false
        setSubmitting(false)
      }
    } catch {
      setFormError('Unable to start Google sign-in. Please try again.')
      inFlightRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <div className="relative min-h-screen overflow-hidden">
      <video
        autoPlay
        muted
        loop
        playsInline
        className="absolute inset-0 h-full w-full scale-110 object-cover [filter:brightness(1.22)_contrast(1.18)_saturate(1.28)] md:scale-105"
      >
        <source src="/loginvideo.mp4" type="video/mp4" />
      </video>

      <div className="absolute inset-0 bg-black/18 dark:bg-black/28" />

      <div className="relative z-20 flex min-h-screen">
        <div className="hidden flex-col justify-between bg-gradient-to-br from-[rgba(6,15,35,0.85)] to-[rgba(10,22,40,0.85)] p-12 backdrop-blur-sm md:flex md:w-[55%]">
          <div className="flex items-center gap-4">
            <div className="h-14 w-14 overflow-hidden rounded-xl bg-white/10 shadow-[0_0_30px_rgba(37,99,235,0.65)] ring-2 ring-blue-300/40">
              <img src="/logo.png" alt="NexaCliniQ logo" className="h-full w-full object-cover" />
            </div>
            <div className="text-3xl font-semibold tracking-[0.08em] text-white drop-shadow-[0_0_14px_rgba(37,99,235,0.35)]">
              NEXACLIN<span className="text-blue-500">I</span>Q
            </div>
          </div>

          <div className="flex flex-1 flex-col justify-center">
            <p className="mb-6 text-xs font-semibold uppercase tracking-widest text-blue-400">
              R&amp;D financial planning workspace
            </p>
            <h1 className="mb-6 max-w-sm text-4xl font-medium leading-normal text-white">
              Plan your next R&amp;D investment
            </h1>
            <p className="mb-8 max-w-sm text-sm leading-relaxed text-gray-200">
              Model project cash flows, save immutable scenario revisions, track program risks, and export verifiable planning reports.
            </p>
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="mt-2 h-1 w-1 flex-shrink-0 rounded-full bg-blue-400" />
                <span className="text-sm text-gray-200">Database-backed NPV calculations with immutable revision history</span>
              </div>
              <div className="flex items-start gap-3">
                <div className="mt-2 h-1 w-1 flex-shrink-0 rounded-full bg-blue-400" />
                <span className="text-sm text-gray-200">Private risk register, milestone roadmap, and saved comparisons</span>
              </div>
              <div className="flex items-start gap-3">
                <div className="mt-2 h-1 w-1 flex-shrink-0 rounded-full bg-blue-400" />
                <span className="text-sm text-gray-200">Account-scoped CSV and JSON report exports with SHA-256 verification</span>
              </div>
            </div>
          </div>

          <p className="text-xs text-gray-400">© 2026 NexaCliniQ. Planning workspace only — not clinical or investment advice.</p>
        </div>

        <div className="flex w-full items-center justify-center bg-gradient-to-br from-[rgba(15,23,42,0.88)] to-[rgba(30,41,59,0.88)] p-6 backdrop-blur-sm md:w-[45%]">
          <div className="w-full max-w-sm">
            <h2 className="mb-2 text-2xl font-medium text-white">
              {mode === 'login' ? 'Welcome back' : mode === 'register' ? 'Create account' : 'Reset password'}
            </h2>
            <p className="mb-6 text-sm text-gray-200">
              {mode === 'login'
                ? 'Sign in to your NexaCliniQ workspace'
                : mode === 'register'
                  ? 'Register with your work email to request access'
                  : 'Enter your account email to receive a recovery link'}
            </p>

            {!configured && (
              <div
                role="alert"
                className="mb-6 rounded-lg border border-amber-400/50 bg-amber-500/20 p-3.5 text-sm text-amber-100"
              >
                <p className="font-semibold">Authentication unavailable</p>
                <p className="mt-1 text-xs leading-relaxed text-amber-100/90">
                  Supabase Auth is not configured for this environment. Missing:{' '}
                  <span className="font-mono">{missingConfigKeys.join(', ')}</span>.
                </p>
              </div>
            )}

            {mode !== 'forgot' && (
              <>
                <div className="mb-5">
                  {googleEnabled ? (
                    <button
                      type="button"
                      onClick={() => void handleGoogleSignIn()}
                      disabled={submitting || !configured}
                      aria-busy={submitting}
                      className="flex h-10 w-full items-center justify-center gap-2.5 rounded-lg border border-white/25 bg-white/10 px-4 text-sm font-medium text-white transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                        <path fill="#EA4335" d="M12 5.04c1.66 0 3.16.57 4.34 1.69l3.25-3.25C17.63 1.66 15.05.5 12 .5 7.42.5 3.47 3.13 1.56 6.96l3.78 2.93C6.24 7.12 8.88 5.04 12 5.04z" />
                        <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.45c-.28 1.49-1.12 2.75-2.39 3.6l3.67 2.85c2.14-1.98 3.76-4.89 3.76-8.48z" />
                        <path fill="#FBBC05" d="M5.34 14.11a6.94 6.94 0 0 1 0-4.22L1.56 6.96a11.49 11.49 0 0 0 0 10.08l3.78-2.93z" />
                        <path fill="#34A853" d="M12 23.5c3.05 0 5.61-1.01 7.48-2.75l-3.67-2.85c-1.01.68-2.31 1.09-3.81 1.09-3.12 0-5.76-2.08-6.66-4.88L1.56 17.04C3.47 20.87 7.42 23.5 12 23.5z" />
                      </svg>
                      <span>Continue with Google</span>
                    </button>
                  ) : (
                    <div className="rounded-lg border border-amber-400/40 bg-amber-500/15 p-3 text-xs text-amber-100">
                      Google sign-in is disabled until configured in Supabase Auth
                      (<span className="font-mono">VITE_SUPABASE_GOOGLE_ENABLED=true</span>). Use email and password.
                    </div>
                  )}
                </div>

                <div className="relative mb-5">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-white/20" />
                  </div>
                  <div className="relative flex justify-center text-xs">
                    <span className="bg-[rgba(22,32,51,0.95)] px-2 text-gray-300">or continue with email</span>
                  </div>
                </div>

                <div role="tablist" aria-label="Authentication mode" className="mb-5 flex gap-6 border-b border-white/20">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'login'}
                    onClick={() => switchMode('login')}
                    className={`pb-3 text-sm font-medium transition-colors ${
                      mode === 'login' ? 'border-b-2 border-blue-400 text-blue-400' : 'text-gray-300 hover:text-gray-100'
                    }`}
                  >
                    Sign in
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'register'}
                    onClick={() => switchMode('register')}
                    className={`pb-3 text-sm font-medium transition-colors ${
                      mode === 'register' ? 'border-b-2 border-blue-400 text-blue-400' : 'text-gray-300 hover:text-gray-100'
                    }`}
                  >
                    Sign up
                  </button>
                </div>
              </>
            )}

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              {mode === 'register' && (
                <div>
                  <label htmlFor="auth-name" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-200">
                    Full name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value)
                      setFieldErrors((prev) => ({ ...prev, name: undefined }))
                    }}
                    aria-invalid={Boolean(fieldErrors.name)}
                    aria-describedby={fieldErrors.name ? 'auth-name-error' : undefined}
                    placeholder="Alex Rivera"
                    className="h-10 w-full rounded-lg border border-white/20 bg-white/10 px-3 text-sm text-white placeholder-gray-400 focus:border-blue-400 focus:outline-none"
                    required
                  />
                  {fieldErrors.name && (
                    <p id="auth-name-error" role="alert" className="mt-1 text-xs text-red-300">
                      {fieldErrors.name}
                    </p>
                  )}
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-200">
                  Work email
                </label>
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value)
                    setFieldErrors((prev) => ({ ...prev, email: undefined }))
                  }}
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? 'auth-email-error' : undefined}
                  placeholder="you@organization.com"
                  className="h-10 w-full rounded-lg border border-white/20 bg-white/10 px-3 text-sm text-white placeholder-gray-400 focus:border-blue-400 focus:outline-none"
                  required
                />
                {fieldErrors.email && (
                  <p id="auth-email-error" role="alert" className="mt-1 text-xs text-red-300">
                    {fieldErrors.email}
                  </p>
                )}
              </div>

              {mode !== 'forgot' && (
                <div>
                  <label htmlFor="auth-password" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-200">
                    Password
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value)
                      setFieldErrors((prev) => ({ ...prev, password: undefined }))
                    }}
                    aria-invalid={Boolean(fieldErrors.password)}
                    aria-describedby={fieldErrors.password ? 'auth-password-error' : undefined}
                    placeholder="••••••••"
                    className="h-10 w-full rounded-lg border border-white/20 bg-white/10 px-3 text-sm text-white placeholder-gray-400 focus:border-blue-400 focus:outline-none"
                    required
                  />
                  {fieldErrors.password && (
                    <p id="auth-password-error" role="alert" className="mt-1 text-xs text-red-300">
                      {fieldErrors.password}
                    </p>
                  )}
                  {mode === 'login' && (
                    <div className="mt-2 text-right">
                      <button
                        type="button"
                        onClick={() => switchMode('forgot')}
                        className="text-xs text-blue-400 transition-colors hover:text-blue-300"
                      >
                        Forgot password?
                      </button>
                    </div>
                  )}
                </div>
              )}

              {mode === 'register' && (
                <div>
                  <label htmlFor="auth-confirm-password" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-200">
                    Confirm password
                  </label>
                  <input
                    id="auth-confirm-password"
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value)
                      setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }))
                    }}
                    aria-invalid={Boolean(fieldErrors.confirmPassword)}
                    aria-describedby={fieldErrors.confirmPassword ? 'auth-confirm-error' : undefined}
                    placeholder="••••••••"
                    className="h-10 w-full rounded-lg border border-white/20 bg-white/10 px-3 text-sm text-white placeholder-gray-400 focus:border-blue-400 focus:outline-none"
                    required
                  />
                  {fieldErrors.confirmPassword && (
                    <p id="auth-confirm-error" role="alert" className="mt-1 text-xs text-red-300">
                      {fieldErrors.confirmPassword}
                    </p>
                  )}
                </div>
              )}

              {infoMessage && (
                <div role="status" aria-live="polite" className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 p-3 text-xs leading-relaxed text-emerald-100">
                  {infoMessage}
                </div>
              )}

              {formError && (
                <div role="alert" className="rounded-lg border border-red-400/50 bg-red-500/20 p-3 text-xs leading-relaxed text-red-100">
                  {formError}
                </div>
              )}

              {pendingVerificationEmail && (
                <button
                  type="button"
                  onClick={() => void handleResendVerification()}
                  disabled={resendBusy || !configured}
                  aria-busy={resendBusy}
                  className="h-9 w-full rounded-lg border border-blue-300/40 bg-blue-500/15 text-xs font-medium text-blue-100 transition hover:bg-blue-500/25 disabled:opacity-60"
                >
                  {resendBusy ? 'Resending verification email...' : 'Resend verification email'}
                </button>
              )}

              <button
                type="submit"
                disabled={submitting || !configured}
                aria-busy={submitting}
                className="flex h-10 w-full items-center justify-center rounded-lg bg-blue-600 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? (
                  <span className="inline-flex items-center gap-2">
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" aria-hidden="true" />
                    <span>
                      {mode === 'login' ? 'Signing in...' : mode === 'register' ? 'Creating account...' : 'Sending reset link...'}
                    </span>
                  </span>
                ) : mode === 'login' ? (
                  'Sign in to NexaCliniQ'
                ) : mode === 'register' ? (
                  'Create your account'
                ) : (
                  'Send password reset link'
                )}
              </button>

              {mode === 'forgot' && (
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="h-9 w-full rounded-lg border border-white/20 bg-white/5 text-xs font-medium text-gray-200 transition hover:bg-white/10"
                >
                  Back to sign in
                </button>
              )}
            </form>

            <p className="mt-6 text-center text-xs leading-relaxed text-gray-300">
              By continuing, you agree to NexaCliniQ's Terms of Use and Privacy Policy.
              <br />
              Not intended for clinical decision-making.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
