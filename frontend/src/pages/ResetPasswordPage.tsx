import React, { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabaseClient'

type RecoveryStatus = 'checking' | 'ready' | 'expired' | 'updated'

function parseHashParams(): URLSearchParams {
  if (typeof window === 'undefined') return new URLSearchParams()
  const hash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash
  return new URLSearchParams(hash)
}

export function ResetPasswordPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { configured, missingConfigKeys, updatePassword, requestPasswordReset } = useAuth()

  const [status, setStatus] = useState<RecoveryStatus>('checking')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [recoveryEmail, setRecoveryEmail] = useState('')
  const [resendMessage, setResendMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const inFlightRef = useRef(false)

  useEffect(() => {
    let active = true

    async function checkRecoverySession() {
      if (!configured || !supabase) {
        if (active) setStatus('expired')
        return
      }

      const hashParams = parseHashParams()
      const errCode = searchParams.get('error_code') ?? hashParams.get('error_code') ?? ''
      const errDesc = searchParams.get('error_description') ?? hashParams.get('error_description') ?? ''
      if (errCode || errDesc) {
        if (active) setStatus('expired')
        return
      }

      const { data: initialData } = await supabase.auth.getSession()
      if (!initialData.session) {
        const tokenHash = searchParams.get('token_hash')
        const rawType = searchParams.get('type')
        if (tokenHash && rawType === 'recovery') {
          const { error: otpError } = await supabase.auth.verifyOtp({
            token_hash: tokenHash,
            type: 'recovery',
          })
          if (otpError) {
            if (active) setStatus('expired')
            return
          }
        } else {
          const code = searchParams.get('code')
          if (code) {
            const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code)
            if (exchangeError) {
              if (active) setStatus('expired')
              return
            }
          }
        }
      }

      const { data } = await supabase.auth.getSession()
      if (!active) return
      setStatus(data.session ? 'ready' : 'expired')
    }

    void checkRecoverySession()

    const authSub = supabase?.auth.onAuthStateChange((event, session) => {
      if (!active) return
      if (event === 'PASSWORD_RECOVERY' && session) {
        setStatus('ready')
      }
    })

    return () => {
      active = false
      authSub?.data.subscription.unsubscribe()
    }
  }, [configured, searchParams])

  async function handleUpdatePassword(e: React.FormEvent) {
    e.preventDefault()
    if (inFlightRef.current) return
    setError('')

    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters long.')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }

    inFlightRef.current = true
    setSubmitting(true)
    try {
      const result = await updatePassword(newPassword)
      if (!result.ok) {
        setError(result.message)
        return
      }
      setStatus('updated')
      setNewPassword('')
      setConfirmPassword('')
    } finally {
      inFlightRef.current = false
      setSubmitting(false)
    }
  }

  async function handleRequestFreshLink(e: React.FormEvent) {
    e.preventDefault()
    if (inFlightRef.current) return
    const normalized = recoveryEmail.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      setResendMessage({ kind: 'error', text: 'Please enter a valid email address.' })
      return
    }

    inFlightRef.current = true
    setSubmitting(true)
    setResendMessage(null)
    try {
      const result = await requestPasswordReset(normalized)
      if (result.ok) {
        setResendMessage({ kind: 'success', text: 'If an account matches this email, a new reset link has been sent.' })
      } else {
        setResendMessage({ kind: 'error', text: result.message })
      }
    } finally {
      inFlightRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-6 py-12 text-slate-100">
      <div className="w-full max-w-md rounded-2xl border border-white/15 bg-slate-900/95 p-8 shadow-2xl">
        <p className="text-xs font-semibold uppercase tracking-widest text-blue-400">NexaCliniQ Security</p>
        <h1 className="mt-2 text-2xl font-semibold text-white">Reset password</h1>

        {!configured && (
          <div role="alert" className="mt-4 rounded-lg border border-amber-400/40 bg-amber-500/15 p-4 text-sm text-amber-100">
            Authentication is unavailable until configured ({missingConfigKeys.join(', ')}).
          </div>
        )}

        {configured && status === 'checking' && (
          <div role="status" aria-live="polite" aria-busy="true" className="mt-5 flex items-center gap-3 text-sm text-slate-300">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-blue-400 border-t-transparent" aria-hidden="true" />
            <span>Verifying your recovery link...</span>
          </div>
        )}

        {configured && status === 'ready' && (
          <form onSubmit={handleUpdatePassword} className="mt-6 space-y-4" noValidate>
            <div>
              <label htmlFor="new-password" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-200">
                New password
              </label>
              <input
                id="new-password"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value)
                  setError('')
                }}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'reset-error' : 'reset-hint'}
                minLength={8}
                required
                className="h-10 w-full rounded-lg border border-white/20 bg-white/10 px-3 text-sm text-white placeholder-slate-400 focus:border-blue-400 focus:outline-none"
              />
              <p id="reset-hint" className="mt-1 text-xs text-slate-400">Use at least 8 characters.</p>
            </div>

            <div>
              <label htmlFor="confirm-new-password" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-200">
                Confirm new password
              </label>
              <input
                id="confirm-new-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value)
                  setError('')
                }}
                aria-invalid={Boolean(error)}
                required
                className="h-10 w-full rounded-lg border border-white/20 bg-white/10 px-3 text-sm text-white placeholder-slate-400 focus:border-blue-400 focus:outline-none"
              />
            </div>

            {error && (
              <div id="reset-error" role="alert" className="rounded-lg border border-red-400/40 bg-red-500/20 p-3 text-sm text-red-100">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              aria-busy={submitting}
              className="h-10 w-full rounded-lg bg-blue-600 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:opacity-60"
            >
              {submitting ? 'Updating password...' : 'Save new password'}
            </button>
          </form>
        )}

        {configured && status === 'expired' && (
          <div className="mt-5 space-y-4">
            <div role="alert" className="rounded-lg border border-amber-400/40 bg-amber-500/15 p-4 text-sm text-amber-100">
              This password reset link is invalid or has expired. Enter your email to request a new link.
            </div>
            <form onSubmit={handleRequestFreshLink} className="space-y-3" noValidate>
              <label htmlFor="recovery-email" className="block text-xs font-semibold uppercase tracking-wide text-slate-200">
                Work email
              </label>
              <input
                id="recovery-email"
                type="email"
                autoComplete="email"
                value={recoveryEmail}
                onChange={(e) => {
                  setRecoveryEmail(e.target.value)
                  setResendMessage(null)
                }}
                placeholder="you@organization.com"
                required
                className="h-10 w-full rounded-lg border border-white/20 bg-white/10 px-3 text-sm text-white placeholder-slate-400 focus:border-blue-400 focus:outline-none"
              />
              {resendMessage && (
                <p
                  role={resendMessage.kind === 'error' ? 'alert' : 'status'}
                  className={`text-xs ${resendMessage.kind === 'error' ? 'text-red-300' : 'text-emerald-300'}`}
                >
                  {resendMessage.text}
                </p>
              )}
              <button
                type="submit"
                disabled={submitting}
                aria-busy={submitting}
                className="h-10 w-full rounded-lg bg-blue-600 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:opacity-60"
              >
                {submitting ? 'Sending reset link...' : 'Send new reset link'}
              </button>
            </form>
          </div>
        )}

        {status === 'updated' && (
          <div className="mt-5 space-y-4">
            <div role="status" aria-live="polite" className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 p-4 text-sm text-emerald-100">
              Your password has been updated successfully.
            </div>
            <button
              type="button"
              onClick={() => navigate('/app', { replace: true })}
              className="h-10 w-full rounded-lg bg-blue-600 text-sm font-semibold text-white transition hover:bg-blue-500"
            >
              Continue to NexaCliniQ
            </button>
          </div>
        )}

        <div className="mt-6 text-center">
          <Link to="/login" className="text-xs text-blue-400 hover:text-blue-300">
            Back to sign in
          </Link>
        </div>
      </div>
    </main>
  )
}
