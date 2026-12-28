export interface AppEnv {
  VITE_API_URL?: string
  VITE_NODE_API_URL?: string
  VITE_SOCKET_URL?: string
  VITE_SUPABASE_URL?: string
  VITE_SUPABASE_ANON_KEY?: string
  VITE_SUPABASE_GOOGLE_ENABLED?: string
  VITE_GOOGLE_CLIENT_ID?: string
  PROD?: boolean
}

export type SupabasePublicKeyType = 'publishable' | 'legacy_anon' | 'invalid' | 'missing'

export interface SupabaseConfig {
  url: string
  anonKey: string
  configured: boolean
  missingKeys: string[]
  keyType?: SupabasePublicKeyType
  keyError?: string
}

export interface ApiConfig {
  apiBaseUrl: string | null
  adminBaseUrl: string | null
  nodeApiBaseUrl: string | null
  socketUrl: string | null
  googleClientId: string | null
  supabaseGoogleEnabled: boolean
  supabase: SupabaseConfig
  issues: string[]
}

const LOOPBACK_PATTERN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i

function cleanEnvValue(value: string | undefined): string {
  if (!value) return ''
  return value.trim().replace(/\/+$/, '')
}

function isPlaceholder(value: string): boolean {
  const lower = value.toLowerCase()
  return (
    lower.startsWith('your-') ||
    lower.includes('example.com') ||
    lower.includes('placeholder')
  )
}

function isValidHttpOrRelativeUrl(value: string): boolean {
  if (!value) return false
  if (value.startsWith('/')) return true
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

function decodeJwtRole(token: string): string | null {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const decoded =
      typeof atob === 'function'
        ? atob(padded)
        : Buffer.from(padded, 'base64').toString('utf8')
    const payload = JSON.parse(decoded) as { role?: unknown }
    return typeof payload.role === 'string' ? payload.role.toLowerCase() : null
  } catch {
    return null
  }
}

/**
 * Classifies a browser-safe Supabase public key.
 * Accepts modern `sb_publishable_*` keys and legacy anon keys,
 * while explicitly rejecting privileged `sb_secret_*` and `service_role` JWTs.
 */
export function classifySupabasePublicKey(rawKey: string | undefined): {
  valid: boolean
  keyType: SupabasePublicKeyType
  reason?: string
} {
  const key = (rawKey ?? '').trim()
  if (!key || isPlaceholder(key)) {
    return { valid: false, keyType: 'missing' }
  }
  if (/\s/.test(key)) {
    return { valid: false, keyType: 'invalid', reason: 'VITE_SUPABASE_ANON_KEY must not contain whitespace.' }
  }
  if (key.startsWith('sb_secret_')) {
    return {
      valid: false,
      keyType: 'invalid',
      reason: 'Privileged Supabase secret keys (sb_secret_*) must never be used in VITE_SUPABASE_ANON_KEY.',
    }
  }
  if (key.startsWith('sb_publishable_')) {
    if (key.length < 24) {
      return {
        valid: false,
        keyType: 'invalid',
        reason: 'VITE_SUPABASE_ANON_KEY looks like an incomplete sb_publishable_ key.',
      }
    }
    return { valid: true, keyType: 'publishable' }
  }
  const jwtRole = decodeJwtRole(key)
  if (jwtRole === 'service_role') {
    return {
      valid: false,
      keyType: 'invalid',
      reason: 'Privileged Supabase service_role JWT keys must never be used in VITE_SUPABASE_ANON_KEY.',
    }
  }
  return { valid: true, keyType: 'legacy_anon' }
}

export function isPublishableSupabaseKey(rawKey: string | undefined): boolean {
  return (rawKey ?? '').trim().startsWith('sb_publishable_')
}

export function normalizeApiBase(raw: string | undefined, isProd: boolean): string | null {
  const cleaned = cleanEnvValue(raw)
  if (!cleaned) {
    return '/api'
  }
  if (!isValidHttpOrRelativeUrl(cleaned)) {
    return null
  }
  if (isProd && LOOPBACK_PATTERN.test(cleaned)) {
    return null
  }
  if (cleaned.startsWith('/')) {
    return cleaned
  }
  if (/\/api\/v\d+(?:\/|$)/i.test(cleaned)) {
    return cleaned.replace(/\/api\/v\d+(?=\/|$)/i, '/api')
  }
  if (/\/api(?:\/|$)/i.test(cleaned)) {
    return cleaned
  }
  return `${cleaned}/api`
}

export function readSupabaseConfig(env: AppEnv): SupabaseConfig {
  const rawUrl = cleanEnvValue(env.VITE_SUPABASE_URL)
  const rawKey = (env.VITE_SUPABASE_ANON_KEY ?? '').trim()
  const missingKeys: string[] = []

  const urlValid =
    rawUrl.length > 0 &&
    !isPlaceholder(rawUrl) &&
    isValidHttpOrRelativeUrl(rawUrl) &&
    !(env.PROD && LOOPBACK_PATTERN.test(rawUrl))
  if (!urlValid) missingKeys.push('VITE_SUPABASE_URL')

  const keyInfo = classifySupabasePublicKey(rawKey)
  if (!keyInfo.valid) missingKeys.push('VITE_SUPABASE_ANON_KEY')

  return {
    url: urlValid ? rawUrl : '',
    anonKey: keyInfo.valid ? rawKey : '',
    configured: missingKeys.length === 0,
    missingKeys,
    keyType: keyInfo.keyType,
    keyError: keyInfo.reason,
  }
}

export function buildAppConfig(env: AppEnv): ApiConfig {
  const isProd = Boolean(env.PROD)
  const issues: string[] = []

  const apiBaseUrl = normalizeApiBase(env.VITE_API_URL, isProd)
  if (env.VITE_API_URL && !apiBaseUrl) {
    issues.push('VITE_API_URL is invalid or points to localhost in production.')
  }

  // Optional separate Node backend: disabled (null) unless explicitly configured
  // via VITE_NODE_API_URL so frontend-only deployments and local runs do not
  // request unconfigured feeds or render unconfigured intake forms.
  const rawNodeApi = cleanEnvValue(env.VITE_NODE_API_URL)
  let nodeApiBaseUrl: string | null = null
  if (rawNodeApi) {
    if (
      isPlaceholder(rawNodeApi) ||
      !isValidHttpOrRelativeUrl(rawNodeApi) ||
      (isProd && LOOPBACK_PATTERN.test(rawNodeApi))
    ) {
      nodeApiBaseUrl = null
      issues.push('VITE_NODE_API_URL is invalid or points to localhost in production.')
    } else {
      nodeApiBaseUrl = rawNodeApi
    }
  }

  // Optional WebSocket server: disabled (null) when unset.
  const rawSocket = cleanEnvValue(env.VITE_SOCKET_URL)
  let socketUrl: string | null = null
  if (rawSocket) {
    if (isValidHttpOrRelativeUrl(rawSocket) && !(isProd && LOOPBACK_PATTERN.test(rawSocket))) {
      socketUrl = rawSocket
    } else {
      issues.push('VITE_SOCKET_URL is invalid or points to localhost in production.')
    }
  }

  const rawGoogle = cleanEnvValue(env.VITE_GOOGLE_CLIENT_ID)
  const googleClientId = rawGoogle && !isPlaceholder(rawGoogle) ? rawGoogle : null
  // Defaults strictly to false until explicitly enabled after Google OAuth setup.
  const supabaseGoogleEnabled = cleanEnvValue(env.VITE_SUPABASE_GOOGLE_ENABLED).toLowerCase() === 'true'

  const supabase = readSupabaseConfig(env)
  if (supabase.keyError) {
    issues.push(supabase.keyError)
  }

  return {
    apiBaseUrl,
    adminBaseUrl: apiBaseUrl ? apiBaseUrl.replace(/\/api$/i, '') : null,
    nodeApiBaseUrl,
    socketUrl,
    googleClientId,
    supabaseGoogleEnabled: supabase.configured && supabaseGoogleEnabled,
    supabase,
    issues,
  }
}

export function readAppConfig(): ApiConfig {
  const metaEnv: AppEnv = {
    VITE_API_URL: import.meta.env.VITE_API_URL as string | undefined,
    VITE_NODE_API_URL: import.meta.env.VITE_NODE_API_URL as string | undefined,
    VITE_SOCKET_URL: import.meta.env.VITE_SOCKET_URL as string | undefined,
    VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL as string | undefined,
    VITE_SUPABASE_ANON_KEY: import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined,
    VITE_SUPABASE_GOOGLE_ENABLED: import.meta.env.VITE_SUPABASE_GOOGLE_ENABLED as string | undefined,
    VITE_GOOGLE_CLIENT_ID: import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined,
    PROD: Boolean(import.meta.env.PROD),
  }
  return buildAppConfig(metaEnv)
}
