import React, { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'

export function ProfilePage() {
  const navigate = useNavigate()
  const { user, role, roleLoading, updateProfile, signOut } = useAuth()

  const [displayName, setDisplayName] = useState(user?.name ?? '')
  const [organization, setOrganization] = useState(user?.organization ?? '')
  const [jobTitle, setJobTitle] = useState(user?.jobTitle ?? '')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [saving, setSaving] = useState(false)
  const inFlightRef = useRef(false)

  useEffect(() => {
    setDisplayName(user?.name ?? '')
    setOrganization(user?.organization ?? '')
    setJobTitle(user?.jobTitle ?? '')
  }, [user?.name, user?.organization, user?.jobTitle])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (inFlightRef.current) return
    setError('')
    setSuccess('')

    const trimmedName = displayName.trim()
    if (!trimmedName) {
      setError('Display name is required.')
      return
    }
    if (trimmedName.length > 120) {
      setError('Display name must be 120 characters or fewer.')
      return
    }

    inFlightRef.current = true
    setSaving(true)
    try {
      const result = await updateProfile({
        displayName: trimmedName,
        organization,
        jobTitle,
      })
      if (!result.ok) {
        setError(result.message)
      } else {
        setSuccess('Profile saved.')
      }
    } finally {
      inFlightRef.current = false
      setSaving(false)
    }
  }

  async function handleSignOut() {
    await signOut()
    navigate('/login', { replace: true })
  }

  return (
    <main className="min-h-screen bg-slate-950 px-6 py-10 text-slate-100">
      <div className="mx-auto max-w-xl">
        <div className="mb-6 flex items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-blue-400">NexaCliniQ Account</p>
            <h1 className="mt-1 text-2xl font-semibold text-white">Profile settings</h1>
          </div>
          <Link
            to="/app"
            className="rounded-lg border border-white/20 bg-white/5 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/10"
          >
            Back to workspace
          </Link>
        </div>

        <section className="rounded-2xl border border-white/15 bg-slate-900/90 p-6 shadow-xl">
          <div className="mb-6 grid gap-4 rounded-xl border border-white/10 bg-slate-950/60 p-4 text-sm sm:grid-cols-2">
            <div>
              <p className="text-xs uppercase tracking-wide text-slate-400">Email</p>
              <p className="mt-1 truncate font-medium text-white">{user?.email || '—'}</p>
              <p className="mt-0.5 text-xs text-slate-400">
                {user?.emailVerified ? 'Verified' : 'Pending email verification'}
              </p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-slate-400">Workspace role (read-only)</p>
              <p className="mt-1 font-medium capitalize text-white">
                {roleLoading ? 'Verifying...' : role ?? 'Unassigned'}
              </p>
              <p className="mt-0.5 text-xs text-slate-400">Managed by protected role store</p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div>
              <label htmlFor="profile-display-name" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-200">
                Display name
              </label>
              <input
                id="profile-display-name"
                type="text"
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value)
                  setError('')
                  setSuccess('')
                }}
                maxLength={120}
                required
                aria-invalid={Boolean(error)}
                className="h-10 w-full rounded-lg border border-white/20 bg-white/10 px-3 text-sm text-white placeholder-slate-400 focus:border-blue-400 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="profile-organization" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-200">
                Organization
              </label>
              <input
                id="profile-organization"
                type="text"
                value={organization}
                onChange={(e) => {
                  setOrganization(e.target.value)
                  setSuccess('')
                }}
                maxLength={160}
                placeholder="Optional"
                className="h-10 w-full rounded-lg border border-white/20 bg-white/10 px-3 text-sm text-white placeholder-slate-400 focus:border-blue-400 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="profile-job-title" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-200">
                Title
              </label>
              <input
                id="profile-job-title"
                type="text"
                value={jobTitle}
                onChange={(e) => {
                  setJobTitle(e.target.value)
                  setSuccess('')
                }}
                maxLength={120}
                placeholder="Optional"
                className="h-10 w-full rounded-lg border border-white/20 bg-white/10 px-3 text-sm text-white placeholder-slate-400 focus:border-blue-400 focus:outline-none"
              />
            </div>

            {error && (
              <div role="alert" className="rounded-lg border border-red-400/40 bg-red-500/20 p-3 text-xs text-red-100">
                {error}
              </div>
            )}

            {success && (
              <div role="status" aria-live="polite" className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 p-3 text-xs text-emerald-100">
                {success}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="submit"
                disabled={saving}
                aria-busy={saving}
                className="h-10 rounded-lg bg-blue-600 px-5 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Save changes'}
              </button>

              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="h-10 rounded-lg border border-white/20 bg-white/5 px-4 text-sm font-medium text-slate-200 transition hover:bg-white/10"
              >
                Sign out
              </button>
            </div>
          </form>
        </section>
      </div>
    </main>
  )
}
