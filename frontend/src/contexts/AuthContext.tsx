import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { bindAccessToken, clearAuthSession, clearLegacyAuthStorage, type AuthUser } from '@/auth'
import { sanitizeReturnTo } from '@/lib/safeRedirect'
import {
  isSupabaseConfigured,
  isSupabaseGoogleEnabled,
  supabase,
  supabaseMissingKeys,
} from '@/lib/supabaseClient'
import { api } from '@/services/api'
import { disconnectSharedSocket } from '@/services/socket'
import { useAppStore } from '@/store'
import type { AppRole } from '@/types/supabase'

export type AuthActionResult<T = undefined> =
  | { ok: true; data?: T }
  | { ok: false; code: string; message: string; needsVerification?: boolean }

export type SignUpPayload = {
  name: string
  email: string
  password: string
  returnTo?: string
}

export type UpdateProfilePayload = {
  displayName: string
  organization?: string | null
  jobTitle?: string | null
}

type AuthContextValue = {
  user: AuthUser | null
  role: AppRole | null
  isAuthenticated: boolean
  loading: boolean
  roleLoading: boolean
  configured: boolean
  missingConfigKeys: string[]
  googleEnabled: boolean
  signInWithPassword: (email: string, password: string) => Promise<AuthActionResult>
  signUpWithPassword: (payload: SignUpPayload) => Promise<AuthActionResult<{ requiresEmailVerification: boolean }>>
  resendVerificationEmail: (email: string, returnTo?: string) => Promise<AuthActionResult>
  signInWithGoogle: (returnTo?: string) => Promise<AuthActionResult>
  requestPasswordReset: (email: string) => Promise<AuthActionResult>
  updatePassword: (newPassword: string) => Promise<AuthActionResult>
  updateProfile: (payload: UpdateProfilePayload) => Promise<AuthActionResult>
  refreshProfile: () => Promise<void>
  signOut: () => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

function isValidAppRole(value: unknown): value is AppRole {
  return value === 'viewer' || value === 'researcher' || value === 'admin'
}

function getOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin
  }
  return ''
}

function buildCallbackUrl(path: string, returnTo?: string): string {
  const origin = getOrigin()
  const safePath = path.startsWith('/') ? path : `/${path}`
  if (!returnTo) return `${origin}${safePath}`
  const safeNext = sanitizeReturnTo(returnTo, '/app')
  if (safeNext === '/app') return `${origin}${safePath}`
  const url = new URL(`${origin}${safePath}`)
  url.searchParams.set('next', safeNext)
  return url.toString()
}

function mapSupabaseError(error: unknown, fallback: string): { code: string; message: string; needsVerification?: boolean } {
  if (!error || typeof error !== 'object') {
    return { code: 'AUTH_ERROR', message: fallback }
  }
  const err = error as { message?: string; code?: string; status?: number }
  const raw = (err.message ?? '').trim()
  const lower = raw.toLowerCase()
  const code = (err.code ?? '').toLowerCase()

  if (code === 'email_not_confirmed' || lower.includes('email not confirmed')) {
    return {
      code: 'EMAIL_NOT_CONFIRMED',
      message: 'Please verify your email address before signing in. You can resend the confirmation email below.',
      needsVerification: true,
    }
  }
  if (code === 'invalid_credentials' || lower.includes('invalid login credentials')) {
    return { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' }
  }
  if (code === 'user_already_exists' || lower.includes('already registered')) {
    return { code: 'USER_EXISTS', message: 'An account with this email already exists.' }
  }
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' || err.status === 429) {
    return { code: 'RATE_LIMITED', message: 'Too many requests. Please wait a minute and try again.' }
  }
  if (code === 'weak_password' || lower.includes('password should be')) {
    return { code: 'WEAK_PASSWORD', message: raw || 'Password does not meet security requirements.' }
  }
  if (code === 'otp_expired' || lower.includes('expired') || lower.includes('invalid token')) {
    return { code: 'LINK_EXPIRED', message: 'This verification or reset link has expired. Request a new link to continue.' }
  }
  if (code === 'provider_disabled' || lower.includes('provider is not enabled')) {
    return { code: 'PROVIDER_DISABLED', message: 'Google sign-in is not enabled in Supabase Auth for this environment.' }
  }
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return { code: 'NETWORK_ERROR', message: 'Unable to reach the authentication service. Check your connection and try again.' }
  }
  return { code: code || 'AUTH_ERROR', message: raw || fallback }
}

function unconfiguredResult(): AuthActionResult<never> {
  return {
    ok: false,
    code: 'SUPABASE_NOT_CONFIGURED',
    message: `Authentication is unavailable until configured (${supabaseMissingKeys.join(', ')}).`,
  }
}

async function fetchUserProfileAndRole(verifiedUser: User): Promise<{
  profile: { displayName: string; organization: string | null; jobTitle: string | null; avatarPath: string | null } | null
  role: AppRole | null
}> {
  if (!supabase) return { profile: null, role: null }

  const [profileResp, roleResp] = await Promise.all([
    supabase
      .from('profiles')
      .select('display_name, organization, job_title, avatar_path')
      .eq('id', verifiedUser.id)
      .maybeSingle(),
    supabase.rpc('get_my_role'),
  ])

  const profile =
    !profileResp.error && profileResp.data
      ? {
          displayName: profileResp.data.display_name,
          organization: profileResp.data.organization,
          jobTitle: profileResp.data.job_title,
          avatarPath: profileResp.data.avatar_path,
        }
      : null

  const role = !roleResp.error && isValidAppRole(roleResp.data) ? roleResp.data : null

  return { profile, role }
}

function buildAuthUser(
  verifiedUser: User,
  profile: { displayName: string; organization: string | null; jobTitle: string | null; avatarPath: string | null } | null,
  role: AppRole | null
): AuthUser {
  const metadata = verifiedUser.user_metadata ?? {}
  const fallbackName =
    typeof metadata.full_name === 'string'
      ? metadata.full_name
      : typeof metadata.name === 'string'
        ? metadata.name
        : undefined
  const picture =
    typeof metadata.avatar_url === 'string'
      ? metadata.avatar_url
      : typeof metadata.picture === 'string'
        ? metadata.picture
        : undefined

  return {
    id: verifiedUser.id,
    email: verifiedUser.email ?? '',
    emailVerified: Boolean(verifiedUser.email_confirmed_at || verifiedUser.confirmed_at),
    name: profile?.displayName ?? fallbackName,
    organization: profile?.organization ?? null,
    jobTitle: profile?.jobTitle ?? null,
    picture,
    role,
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [role, setRole] = useState<AppRole | null>(null)
  const [loading, setLoading] = useState(true)
  const [roleLoading, setRoleLoading] = useState(false)
  const currentUserIdRef = useRef<string | null>(null)
  const mountedRef = useRef(true)

  const clearPrivateState = useCallback(() => {
    currentUserIdRef.current = null
    clearAuthSession()
    api.cancelAll()
    disconnectSharedSocket()
    useAppStore.getState().resetPrivateState()
    if (mountedRef.current) {
      setUser(null)
      setRole(null)
      setRoleLoading(false)
    }
  }, [])

  const hydrateFromSession = useCallback(
    async (session: Session | null, options?: { verifyWithServer?: boolean }) => {
      if (!supabase || !session?.access_token) {
        clearPrivateState()
        return
      }

      // Always verify claims with Supabase Auth rather than trusting raw session objects.
      let verifiedUser: User | null = session.user ?? null
      if (options?.verifyWithServer !== false) {
        const { data, error } = await supabase.auth.getUser(session.access_token)
        if (error || !data.user) {
          clearPrivateState()
          return
        }
        verifiedUser = data.user
      }

      if (!verifiedUser) {
        clearPrivateState()
        return
      }

      // If the authenticated user changed, wipe previous user's caches and in-flight requests first.
      if (currentUserIdRef.current && currentUserIdRef.current !== verifiedUser.id) {
        api.cancelAll()
        disconnectSharedSocket()
        useAppStore.getState().resetPrivateState()
      }

      currentUserIdRef.current = verifiedUser.id
      bindAccessToken(session.access_token)

      if (mountedRef.current) {
        setRoleLoading(true)
        // Set minimal verified identity immediately so routes don't flash, while keeping role null (fail-closed).
        setUser((prev) =>
          prev && prev.id === verifiedUser.id
            ? { ...prev, email: verifiedUser.email ?? prev.email, emailVerified: Boolean(verifiedUser.email_confirmed_at || verifiedUser.confirmed_at) }
            : buildAuthUser(verifiedUser, null, null)
        )
      }

      const { profile, role: fetchedRole } = await fetchUserProfileAndRole(verifiedUser)
      if (!mountedRef.current || currentUserIdRef.current !== verifiedUser.id) {
        return
      }

      setRole(fetchedRole)
      setUser(buildAuthUser(verifiedUser, profile, fetchedRole))
      setRoleLoading(false)
    },
    [clearPrivateState]
  )

  useEffect(() => {
    mountedRef.current = true
    clearLegacyAuthStorage()

    if (!supabase) {
      bindAccessToken(null)
      setLoading(false)
      return () => {
        mountedRef.current = false
      }
    }

    let initialized = false

    async function bootstrap() {
      try {
        const { data, error } = await supabase!.auth.getSession()
        if (error || !data.session) {
          clearPrivateState()
          return
        }
        await hydrateFromSession(data.session, { verifyWithServer: true })
      } catch {
        clearPrivateState()
      } finally {
        initialized = true
        if (mountedRef.current) {
          setLoading(false)
        }
      }
    }

    void bootstrap()

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || !session) {
        clearPrivateState()
        if (mountedRef.current && initialized) {
          setLoading(false)
        }
        return
      }

      if (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN' || event === 'USER_UPDATED' || event === 'PASSWORD_RECOVERY') {
        void hydrateFromSession(session, { verifyWithServer: event !== 'TOKEN_REFRESHED' })
      }
    })

    return () => {
      mountedRef.current = false
      listener.subscription.unsubscribe()
    }
  }, [clearPrivateState, hydrateFromSession])

  const signInWithPassword = useCallback(async (email: string, password: string): Promise<AuthActionResult> => {
    if (!supabase) return unconfiguredResult()
    const normalizedEmail = email.trim().toLowerCase()
    const { data, error } = await supabase.auth.signInWithPassword({
      email: normalizedEmail,
      password,
    })
    if (error || !data.session) {
      const mapped = mapSupabaseError(error, 'Unable to sign in. Please check your credentials.')
      return { ok: false, ...mapped }
    }
    await hydrateFromSession(data.session, { verifyWithServer: true })
    return { ok: true }
  }, [hydrateFromSession])

  const signUpWithPassword = useCallback(
    async ({
      name,
      email,
      password,
      returnTo,
    }: SignUpPayload): Promise<AuthActionResult<{ requiresEmailVerification: boolean }>> => {
      if (!supabase) return unconfiguredResult()
      const normalizedEmail = email.trim().toLowerCase()
      const trimmedName = name.trim()
      const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          data: { full_name: trimmedName },
          emailRedirectTo: buildCallbackUrl('/auth/callback', returnTo),
        },
      })
      if (error) {
        const mapped = mapSupabaseError(error, 'Unable to create your account.')
        return { ok: false, ...mapped }
      }
      if (data.session) {
        await hydrateFromSession(data.session, { verifyWithServer: true })
        return { ok: true, data: { requiresEmailVerification: false } }
      }
      return { ok: true, data: { requiresEmailVerification: true } }
    },
    [hydrateFromSession]
  )

  const resendVerificationEmail = useCallback(async (email: string, returnTo?: string): Promise<AuthActionResult> => {
    if (!supabase) return unconfiguredResult()
    const normalizedEmail = email.trim().toLowerCase()
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: normalizedEmail,
      options: {
        emailRedirectTo: buildCallbackUrl('/auth/callback', returnTo),
      },
    })
    if (error) {
      const mapped = mapSupabaseError(error, 'Unable to resend verification email.')
      return { ok: false, ...mapped }
    }
    return { ok: true }
  }, [])

  const signInWithGoogle = useCallback(async (returnTo?: string): Promise<AuthActionResult> => {
    if (!supabase) return unconfiguredResult()
    if (!isSupabaseGoogleEnabled) {
      return {
        ok: false,
        code: 'PROVIDER_DISABLED',
        message: 'Google sign-in is not configured in this environment.',
      }
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: buildCallbackUrl('/auth/callback', returnTo),
        queryParams: {
          access_type: 'offline',
          prompt: 'select_account',
        },
      },
    })
    if (error) {
      const mapped = mapSupabaseError(error, 'Unable to start Google sign-in.')
      return { ok: false, ...mapped }
    }
    return { ok: true }
  }, [])

  const requestPasswordReset = useCallback(async (email: string): Promise<AuthActionResult> => {
    if (!supabase) return unconfiguredResult()
    const normalizedEmail = email.trim().toLowerCase()
    const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
      redirectTo: buildCallbackUrl('/auth/reset-password'),
    })
    if (error) {
      const mapped = mapSupabaseError(error, 'Unable to send password reset email.')
      return { ok: false, ...mapped }
    }
    return { ok: true }
  }, [])

  const updatePassword = useCallback(async (newPassword: string): Promise<AuthActionResult> => {
    if (!supabase) return unconfiguredResult()
    const { error } = await supabase.auth.updateUser({ password: newPassword })
    if (error) {
      const mapped = mapSupabaseError(error, 'Unable to update your password.')
      return { ok: false, ...mapped }
    }
    return { ok: true }
  }, [])

  const updateProfile = useCallback(
    async ({ displayName, organization, jobTitle }: UpdateProfilePayload): Promise<AuthActionResult> => {
      if (!supabase) return unconfiguredResult()
      const { data: userData, error: userError } = await supabase.auth.getUser()
      if (userError || !userData.user) {
        clearPrivateState()
        return { ok: false, code: 'UNAUTHORIZED', message: 'Your session expired. Please sign in again.' }
      }

      const trimmedName = displayName.trim()
      if (trimmedName.length < 1 || trimmedName.length > 120) {
        return { ok: false, code: 'INVALID_NAME', message: 'Display name must be between 1 and 120 characters.' }
      }

      const cleanOrg = organization?.trim() ? organization.trim().slice(0, 160) : null
      const cleanTitle = jobTitle?.trim() ? jobTitle.trim().slice(0, 120) : null

      // Strictly update editable metadata only — never pass role, id, or email.
      const { error } = await supabase
        .from('profiles')
        .update({
          display_name: trimmedName,
          organization: cleanOrg,
          job_title: cleanTitle,
        })
        .eq('id', userData.user.id)

      if (error) {
        const mapped = mapSupabaseError(error, 'Unable to save profile changes.')
        return { ok: false, ...mapped }
      }

      const { profile, role: fetchedRole } = await fetchUserProfileAndRole(userData.user)
      if (mountedRef.current && currentUserIdRef.current === userData.user.id) {
        setRole(fetchedRole)
        setUser(buildAuthUser(userData.user, profile, fetchedRole))
      }
      return { ok: true }
    },
    [clearPrivateState]
  )

  const refreshProfile = useCallback(async () => {
    if (!supabase) return
    const { data: sessionData } = await supabase.auth.getSession()
    await hydrateFromSession(sessionData.session, { verifyWithServer: true })
  }, [hydrateFromSession])

  const signOut = useCallback(async () => {
    try {
      if (supabase) {
        await supabase.auth.signOut({ scope: 'local' })
      }
    } catch {
      // Clear local private state even if remote revocation fails.
    } finally {
      clearPrivateState()
    }
  }, [clearPrivateState])

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      role,
      isAuthenticated: Boolean(user?.id),
      loading,
      roleLoading,
      configured: isSupabaseConfigured,
      missingConfigKeys: supabaseMissingKeys,
      googleEnabled: isSupabaseGoogleEnabled,
      signInWithPassword,
      signUpWithPassword,
      resendVerificationEmail,
      signInWithGoogle,
      requestPasswordReset,
      updatePassword,
      updateProfile,
      refreshProfile,
      signOut,
      logout: signOut,
    }),
    [
      user,
      role,
      loading,
      roleLoading,
      signInWithPassword,
      signUpWithPassword,
      resendVerificationEmail,
      signInWithGoogle,
      requestPasswordReset,
      updatePassword,
      updateProfile,
      refreshProfile,
      signOut,
    ]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider')
  }
  return context
}
