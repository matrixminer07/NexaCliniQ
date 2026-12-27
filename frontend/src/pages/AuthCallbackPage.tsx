import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { sanitizeReturnTo } from '@/lib/safeRedirect'
import { isSupabaseConfigured, supabase, supabaseMissingKeys } from '@/lib/supabaseClient'
import { useAuth } from '@/contexts/AuthContext'

type CallbackState = 'verifying' | 'success' | 'expired' | 'error'

function parseHashParams(): URLSearchParams {
  if (typeof window === 'undefined') return new URLSearchParams()
  const hash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash
  return new URLSearchParams(hash)
}

export function AuthCallbackPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { refreshProfile, resendVerificationEmail } = useAuth()

  const nextPath = sanitizeReturnTo(searchParams.get('next'), '/app')
  const [status, setStatus] = useState<CallbackState>('verifying')
  const [message, setMessage] = useState('Completing sign-in and verifying your link...')
  const [resendEmail, setResendEmail] = useState('')
  const [resendBusy, setResendBusy] = useState(false)
  const [resendFeedback, setResendFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  useEffect(() => {
    let active = true

    async function completeCallback() {
      if (!isSupabaseConfigured || !supabase) {
        if (active) {
          setStatus('error')
          setMessage(`Authentication is not configured (${supabaseMissingKeys.join(', ')}).`)
        }
        return
      }

      const hashParams = parseHashParams()
      const errorCode = searchParams.get('error_code') ?? hashParams.get('error_code') ?? ''
      const errorDesc = searchParams.get('error_description') ?? hashParams.get('error_description') ?? ''
      const errorParam = searchParams.get('error') ?? hashParams.get('error') ?? ''

      if (errorParam || errorCode || errorDesc) {
        const isExpired =
          errorCode.toLowerCase().includes('expired') ||
          errorDesc.toLowerCase().includes('expired') ||
          errorDesc.toLowerCase().includes('invalid')
        if (active) {
          setStatus(isExpired ? 'expired' : 'error')
          setMessage(
            isExpired
              ? 'This verification or sign-in link has expired or has already been used. Request a fresh link below.'
              : errorDesc || 'We could not complete authentication. Please try signing in again.'
          )
        }
        return
      }

      try {
        const { data: initialData } = await supabase.auth.getSession()
        if (!initialData.session) {
          const tokenHash = searchParams.get('token_hash')
          const rawType = searchParams.get('type')
          const allowedOtpTypes = ['signup', 'invite', 'magiclink', 'recovery', 'email_change', 'email'] as const
          type AllowedOtpType = (typeof allowedOtpTypes)[number]
          const otpType = allowedOtpTypes.find((candidate): candidate is AllowedOtpType => candidate === rawType)

          if (tokenHash && otpType) {
            const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: otpType })
            if (error) {
              const expired = error.message.toLowerCase().includes('expired') || error.message.toLowerCase().includes('invalid')
              if (active) {
                setStatus(expired ? 'expired' : 'error')
                setMessage(
                  expired
                    ? 'This verification link has expired or has already been used. Request a new link below.'
                    : 'We could not verify this authentication link. Please try signing in again.'
                )
              }
              return
            }
          } else {
            const code = searchParams.get('code')
            if (code) {
              const { error } = await supabase.auth.exchangeCodeForSession(code)
              if (error) {
                const expired = error.message.toLowerCase().includes('expired') || error.message.toLowerCase().includes('invalid')
                if (active) {
                  setStatus(expired ? 'expired' : 'error')
                  setMessage(
                    expired
                      ? 'This sign-in or confirmation link has expired. Request a new link to continue.'
                      : 'We could not verify this authentication code. Please try signing in again.'
                  )
                }
                return
              }
            }
          }
        }

        const { data, error: sessionError } = await supabase.auth.getSession()
        if (sessionError || !data.session) {
          if (active) {
            setStatus('expired')
            setMessage('No active session was returned from this link. It may have expired or been opened in a different browser.')
          }
          return
        }

        await refreshProfile()
        if (!active) return
        setStatus('success')
        setMessage('Verified. Redirecting to your NexaCliniQ workspace...')
        navigate(nextPath, { replace: true })
      } catch {
        if (active) {
          setStatus('error')
          setMessage('An unexpected error occurred while verifying your authentication link.')
        }
      }
    }

    void completeCallback()

    return () => {
      active = false
    }
  }, [navigate, nextPath, refreshProfile, searchParams])

  async function handleResend(e: React.FormEvent) {
    e.preventDefault()
    if (resendBusy) return
    const trimmed = resendEmail.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setResendFeedback({ kind: 'error', text: 'Enter a valid email address.' })
      return
    }
    setResendBusy(true)
    setResendFeedback(null)
    const result = await resendVerificationEmail(trimmed, nextPath)
    setResendBusy(false)
    if (result.ok) {
      setResendFeedback({ kind: 'success', text: 'If your account awaits verification, a new link has been sent.' })
    } else {
      setResendFeedback({ kind: 'error', text: result.message })
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-6 py-12 text-slate-100">
      <div className="w-full max-w-md rounded-2xl border border-white/15 bg-slate-900/95 p-8 shadow-2xl">
        <p className="text-xs font-semibold uppercase tracking-widest text-blue-400">NexaCliniQ Authentication</p>

        {status === 'verifying' && (
          <div role="status" aria-live="polite" aria-busy="true" className="mt-4 flex items-center gap-3 text-sm text-slate-200">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-blue-400 border-t-transparent" aria-hidden="true" />
            <span>{message}</span>
          </div>
        )}

        {status === 'success' && (
          <div role="status" aria-live="polite" className="mt-4 rounded-lg border border-emerald-400/40 bg-emerald-500/15 p-4 text-sm text-emerald-100">
            {message}
          </div>
        )}

        {(status === 'expired' || status === 'error') && (
          <div className="mt-4 space-y-5">
            <div role="alert" className="rounded-lg border border-amber-400/40 bg-amber-500/15 p-4 text-sm text-amber-100">
              {message}
            </div>

            {status === 'expired' && isSupabaseConfigured && (
              <form onSubmit={handleResend} className="space-y-3" noValidate>
                <label htmlFor="resend-email" className="block text-xs font-semibold uppercase tracking-wide text-slate-200">
                  Resend verification email
                </label>
                <input
                  id="resend-email"
                  type="email"
                  value={resendEmail}
                  onChange={(e) => {
                    setResendEmail(e.target.value)
                    setResendFeedback(null)
                  }}
                  placeholder="you@organization.com"
                  className="h-10 w-full rounded-lg border border-white/20 bg-white/10 px-3 text-sm text-white placeholder-slate-400 focus:border-blue-400 focus:outline-none"
                  required
                />
                {resendFeedback && (
                  <p
                    role={resendFeedback.kind === 'error' ? 'alert' : 'status'}
                    className={`text-xs ${resendFeedback.kind === 'error' ? 'text-red-300' : 'text-emerald-300'}`}
                  >
                    {resendFeedback.text}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={resendBusy}
                  aria-busy={resendBusy}
                  className="h-10 w-full rounded-lg bg-blue-600 text-sm font-medium text-white transition hover:bg-blue-500 disabled:opacity-60"
                >
                  {resendBusy ? 'Sending...' : 'Send new verification link'}
                </button>
              </form>
            )}

            <div className="flex flex-wrap gap-3 pt-1">
              <Link
                to="/login"
                className="rounded-lg border border-white/20 bg-white/5 px-4 py-2 text-sm font-medium text-slate-200 transition hover:bg-white/10"
              >
                Back to sign in
              </Link>
              <Link
                to="/login?mode=forgot"
                className="rounded-lg border border-white/20 bg-white/5 px-4 py-2 text-sm font-medium text-slate-200 transition hover:bg-white/10"
              >
                Request password reset
              </Link>
            </div>
          </div>
        )}
      </div>
    </main>
  )
}
