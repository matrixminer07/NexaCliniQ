import { sharedApiClient } from '@/lib/safeApi'
import type { HttpMethod } from '@/adapters'

type ApiRequestOptions = {
  method?: HttpMethod
  body?: unknown
  headers?: Record<string, string>
  signal?: AbortSignal
  requestKey?: string
  timeoutMs?: number
}

export const apiRequest = async <T = unknown>(endpoint: string, options: ApiRequestOptions = {}): Promise<T> => {
  return sharedApiClient.request<T>({
    method: options.method ?? 'GET',
    path: endpoint,
    body: options.body,
    headers: options.headers,
    signal: options.signal,
    requestKey: options.requestKey,
    timeoutMs: options.timeoutMs,
    unwrapDataEnvelope: false,
  })
}

export const apiPost = async <T = unknown>(endpoint: string, data: unknown): Promise<T> => {
  return apiRequest<T>(endpoint, {
    method: 'POST',
    body: data,
  })
}

export const apiGet = async <T = unknown>(endpoint: string): Promise<T> => {
  return apiRequest<T>(endpoint, {
    method: 'GET',
  })
}
