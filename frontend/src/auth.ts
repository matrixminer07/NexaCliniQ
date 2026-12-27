import type { AppRole } from '@/types/supabase'

const LEGACY_SESSION_KEYS = [
  'pharma_nexus_auth_user',
  'pharma_nexus_auth_access_token',
] as const

const LEGACY_LOCAL_KEYS = [
  'pharma_nexus_auth_refresh_token',
] as const

let currentAccessTokenMemory: string | null = null

export type AuthUser = {
  id: string
  email: string
  emailVerified: boolean
  name?: string
  organization?: string | null
  jobTitle?: string | null
  picture?: string
  role: AppRole | null
}

/**
 * Removes any legacy duplicate token/user keys written by older builds.
 * Supabase owns session storage exclusively via the singleton client.
 */
export function clearLegacyAuthStorage(): void {
  try {
    for (const key of LEGACY_SESSION_KEYS) {
      sessionStorage.removeItem(key)
    }
  } catch {
    // Ignore storage access errors in restricted browsing contexts.
  }
  try {
    for (const key of LEGACY_LOCAL_KEYS) {
      localStorage.removeItem(key)
    }
  } catch {
    // Ignore storage access errors in restricted browsing contexts.
  }
}

/**
 * Updates the in-memory access token mirror maintained solely by AuthProvider
 * for synchronous HTTP client header attachment. Never persists to Web Storage.
 */
export function bindAccessToken(token: string | null): void {
  currentAccessTokenMemory = token && token.trim().length > 0 ? token.trim() : null
}

export function getAuthToken(): string | null {
  return currentAccessTokenMemory
}

export function clearAuthSession(): void {
  currentAccessTokenMemory = null
  clearLegacyAuthStorage()
}

export function isAuthenticated(): boolean {
  return Boolean(currentAccessTokenMemory)
}