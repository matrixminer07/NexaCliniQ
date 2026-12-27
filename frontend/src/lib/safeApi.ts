import type { ZodType } from 'zod'
import { bindAccessToken, clearAuthSession, getAuthToken } from '@/auth'
import {
  buildTypedHeaders,
  createHttpClient,
  readAppConfig,
  type RequestOptions,
} from '@/adapters'
import { supabase } from '@/lib/supabaseClient'

const config = readAppConfig()

let supabaseRefreshInFlight: Promise<string | null> | null = null

/**
 * Refreshes the active session exclusively via the single Supabase Auth client.
 * Never calls legacy Flask/Node /api/auth/refresh endpoints or stores token copies.
 */
export async function refreshSupabaseAccessToken(): Promise<string | null> {
  if (!supabase) {
    bindAccessToken(null)
    return null
  }
  if (!supabaseRefreshInFlight) {
    supabaseRefreshInFlight = (async () => {
      try {
        const { data, error } = await supabase.auth.refreshSession()
        if (error || !data.session?.access_token) {
          bindAccessToken(null)
          return null
        }
        bindAccessToken(data.session.access_token)
        return data.session.access_token
      } catch {
        bindAccessToken(null)
        return null
      } finally {
        supabaseRefreshInFlight = null
      }
    })()
  }
  return supabaseRefreshInFlight
}

export const sharedApiClient = createHttpClient({
  baseUrl: config.apiBaseUrl,
  timeoutMs: 12_000,
  maxRetries: 1,
  getAuthToken: () => getAuthToken(),
  onRefreshToken: refreshSupabaseAccessToken,
  onUnauthorized: () => {
    clearAuthSession()
  },
  serviceLabel: 'NexaCliniQ API',
})

export function safeGet<T>(
  path: string,
  schema: ZodType<T>,
  options: Omit<RequestOptions<T>, 'method' | 'path' | 'schema'> = {}
): Promise<T> {
  return sharedApiClient.get(path, schema, options)
}

export function safePost<T>(
  path: string,
  body: unknown,
  schema: ZodType<T>,
  options: Omit<RequestOptions<T>, 'method' | 'path' | 'body' | 'schema'> = {}
): Promise<T> {
  return sharedApiClient.post(path, body, schema, options)
}

export { buildTypedHeaders }
