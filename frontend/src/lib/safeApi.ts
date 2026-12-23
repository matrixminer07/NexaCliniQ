import type { ZodType } from 'zod'
import { clearAuthSession, getAuthToken, getRefreshToken, setAccessToken } from '@/auth'
import {
  buildTypedHeaders,
  createHttpClient,
  readAppConfig,
  type RequestOptions,
} from '@/adapters'

const config = readAppConfig()

async function refreshAccessToken(): Promise<string | null> {
  if (!config.apiBaseUrl) return null
  const refreshToken = getRefreshToken()
  try {
    const response = await fetch(`${config.apiBaseUrl}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: buildTypedHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(refreshToken ? { refresh_token: refreshToken } : {}),
    })
    if (!response.ok) return null
    const json: unknown = await response.json()
    const payload =
      json && typeof json === 'object' && 'data' in json && (json as { data?: unknown }).data
        ? (json as { data: unknown }).data
        : json
    if (!payload || typeof payload !== 'object') return null
    const record = payload as { access_token?: unknown; token?: unknown }
    const token =
      typeof record.access_token === 'string'
        ? record.access_token
        : typeof record.token === 'string'
          ? record.token
          : ''
    setAccessToken(token || null)
    return token || null
  } catch {
    setAccessToken(null)
    return null
  }
}

export const sharedApiClient = createHttpClient({
  baseUrl: config.apiBaseUrl,
  timeoutMs: 12_000,
  maxRetries: 1,
  getAuthToken: () => getAuthToken(),
  onRefreshToken: refreshAccessToken,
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
