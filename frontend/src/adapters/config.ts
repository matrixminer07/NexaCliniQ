export interface AppEnv {
  VITE_API_URL?: string
  VITE_NODE_API_URL?: string
  VITE_SOCKET_URL?: string
  VITE_SUPABASE_URL?: string
  VITE_SUPABASE_ANON_KEY?: string
  VITE_GOOGLE_CLIENT_ID?: string
  PROD?: boolean
}

export interface SupabaseConfig {
  url: string
  anonKey: string
  configured: boolean
  missingKeys: string[]
}

export interface ApiConfig {
  apiBaseUrl: string | null
  adminBaseUrl: string | null
  nodeApiBaseUrl: string | null
  socketUrl: string | null
  googleClientId: string | null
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
  const rawKey = cleanEnvValue(env.VITE_SUPABASE_ANON_KEY)
  const missingKeys: string[] = []

  const urlValid =
    rawUrl.length > 0 &&
    !isPlaceholder(rawUrl) &&
    isValidHttpOrRelativeUrl(rawUrl) &&
    !(env.PROD && LOOPBACK_PATTERN.test(rawUrl))
  if (!urlValid) missingKeys.push('VITE_SUPABASE_URL')

  const keyValid = rawKey.length > 0 && !isPlaceholder(rawKey)
  if (!keyValid) missingKeys.push('VITE_SUPABASE_ANON_KEY')

  return {
    url: urlValid ? rawUrl : '',
    anonKey: keyValid ? rawKey : '',
    configured: missingKeys.length === 0,
    missingKeys,
  }
}

export function buildAppConfig(env: AppEnv): ApiConfig {
  const isProd = Boolean(env.PROD)
  const issues: string[] = []

  const apiBaseUrl = normalizeApiBase(env.VITE_API_URL, isProd)
  if (env.VITE_API_URL && !apiBaseUrl) {
    issues.push('VITE_API_URL is invalid or points to localhost in production.')
  }

  const rawNodeApi = cleanEnvValue(env.VITE_NODE_API_URL)
  let nodeApiBaseUrl: string | null = '/api'
  if (rawNodeApi) {
    if (!isValidHttpOrRelativeUrl(rawNodeApi) || (isProd && LOOPBACK_PATTERN.test(rawNodeApi))) {
      nodeApiBaseUrl = null
      issues.push('VITE_NODE_API_URL is invalid or points to localhost in production.')
    } else {
      nodeApiBaseUrl = rawNodeApi
    }
  }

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

  const supabase = readSupabaseConfig(env)

  return {
    apiBaseUrl,
    adminBaseUrl: apiBaseUrl ? apiBaseUrl.replace(/\/api$/i, '') : null,
    nodeApiBaseUrl,
    socketUrl,
    googleClientId,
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
    VITE_GOOGLE_CLIENT_ID: import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined,
    PROD: Boolean(import.meta.env.PROD),
  }
  return buildAppConfig(metaEnv)
}
