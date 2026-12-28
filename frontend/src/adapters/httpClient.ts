import type { ZodType } from 'zod'
import { AdapterError, createMissingConfigError } from './errors'

export type HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const SAFE_RETRY_METHODS = new Set<HttpMethod>(['GET', 'HEAD'])

export interface HttpClientOptions {
  baseUrl: string | null
  timeoutMs?: number
  maxRetries?: number
  retryDelayMs?: number
  getAuthToken?: () => string | null
  onRefreshToken?: () => Promise<string | null>
  onUnauthorized?: () => void
  fetchImpl?: typeof fetch
  credentials?: RequestCredentials
  serviceLabel?: string
  missingConfigKeys?: string[]
}

export interface RequestOptions<T> {
  method?: HttpMethod
  path: string
  params?: Record<string, string | number | boolean | undefined>
  body?: unknown
  headers?: Record<string, string>
  schema?: ZodType<T>
  timeoutMs?: number
  retries?: number
  signal?: AbortSignal
  requestKey?: string
  unwrapDataEnvelope?: boolean
  skipAuthRetry?: boolean
}

function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `req-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
}

export function buildTypedHeaders(
  baseHeaders: Record<string, string> = {},
  token?: string | null,
  requestId?: string
): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const [key, value] of Object.entries(baseHeaders)) {
    if (typeof value === 'string' && value.length > 0) {
      headers[key] = value
    }
  }
  if (typeof token === 'string' && token.trim().length > 0) {
    headers.Authorization = `Bearer ${token.trim()}`
  }
  if (typeof requestId === 'string' && requestId.trim().length > 0) {
    headers['X-Request-ID'] = requestId.trim()
  }
  return headers
}

function appendQueryParams(url: string, params?: Record<string, string | number | boolean | undefined>): string {
  if (!params) return url
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(key, String(value))
    }
  }
  const serialized = search.toString()
  if (!serialized) return url
  return `${url}${url.includes('?') ? '&' : '?'}${serialized}`
}

function unwrapEnvelope(payload: unknown): unknown {
  if (payload && typeof payload === 'object' && 'data' in payload) {
    const candidate = (payload as { data?: unknown }).data
    if (candidate !== undefined && candidate !== null) {
      return candidate
    }
  }
  return payload
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

export function createHttpClient(options: HttpClientOptions) {
  const inflightByKey = new Map<string, AbortController>()
  const defaultTimeoutMs = options.timeoutMs ?? 12_000
  const defaultMaxRetries = options.maxRetries ?? 1
  const retryDelayMs = options.retryDelayMs ?? 250
  const fetchFn = options.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init))
  const serviceLabel = options.serviceLabel ?? 'API'

  async function executeOnce<T>(
    req: RequestOptions<T>,
    method: HttpMethod,
    token: string | null,
    externalSignal?: AbortSignal
  ): Promise<{ status: number; data: unknown; requestId: string }> {
    if (!options.baseUrl) {
      throw createMissingConfigError(options.missingConfigKeys ?? ['VITE_API_URL'], serviceLabel)
    }

    const requestId = createRequestId()
    const cleanBase = options.baseUrl.replace(/\/+$/, '')
    const cleanPath = req.path.startsWith('/') ? req.path : `/${req.path}`
    const fullUrl = appendQueryParams(`${cleanBase}${cleanPath}`, req.params)

    const headers = buildTypedHeaders(req.headers, token, requestId)
    let serializedBody: BodyInit | undefined
    if (req.body !== undefined) {
      if (typeof FormData !== 'undefined' && req.body instanceof FormData) {
        serializedBody = req.body
      } else if (typeof req.body === 'string') {
        serializedBody = req.body
        if (!headers['Content-Type']) headers['Content-Type'] = 'application/json'
      } else {
        serializedBody = JSON.stringify(req.body)
        headers['Content-Type'] = 'application/json'
      }
    }

    const timeoutController = new AbortController()
    let timedOut = false
    const timeoutMs = req.timeoutMs ?? defaultTimeoutMs
    const timer = setTimeout(() => {
      timedOut = true
      timeoutController.abort()
    }, timeoutMs)

    const onExternalAbort = () => timeoutController.abort()
    if (externalSignal) {
      if (externalSignal.aborted) {
        clearTimeout(timer)
        throw new AdapterError({
          kind: 'aborted',
          message: 'Request was cancelled because a newer request superseded it.',
          retryable: false,
          requestId,
        })
      }
      externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }

    try {
      const response = await fetchFn(fullUrl, {
        method,
        headers,
        body: serializedBody,
        signal: timeoutController.signal,
        credentials: options.credentials ?? 'include',
      })

      const respRequestId = response.headers.get('x-request-id') ?? requestId
      const contentType = response.headers.get('content-type') ?? ''
      let data: unknown = null

      if (response.status !== 204 && method !== 'HEAD') {
        if (contentType.includes('application/json')) {
          try {
            data = await response.json()
          } catch {
            if (response.ok) {
              throw new AdapterError({
                kind: 'validation',
                status: response.status,
                message: `Invalid JSON received from ${req.path}.`,
                retryable: false,
                requestId: respRequestId,
              })
            }
          }
        } else {
          const text = await response.text()
          data = text.length > 0 ? { message: text } : null
        }
      }

      if (!response.ok) {
        const errorObj = data && typeof data === 'object' ? (data as { error?: unknown; message?: unknown; code?: unknown }) : {}
        const serverMessage =
          typeof errorObj.error === 'string' && errorObj.error.trim()
            ? errorObj.error.trim()
            : typeof errorObj.message === 'string' && errorObj.message.trim()
              ? errorObj.message.trim()
              : `${serviceLabel} returned HTTP ${response.status}.`
        const serverCode = typeof errorObj.code === 'string' ? errorObj.code : undefined

        if (response.status === 401) {
          throw new AdapterError({
            kind: 'unauthorized',
            status: 401,
            code: serverCode ?? 'UNAUTHORIZED',
            message: serverMessage,
            actionHint: 'Sign in again to continue.',
            retryable: false,
            requestId: respRequestId,
          })
        }
        if (response.status === 403) {
          throw new AdapterError({
            kind: 'forbidden',
            status: 403,
            code: serverCode ?? 'FORBIDDEN',
            message: serverMessage,
            actionHint: 'Your account does not have permission for this action.',
            retryable: false,
            requestId: respRequestId,
          })
        }
        if (response.status === 404) {
          throw new AdapterError({
            kind: 'not_found',
            status: 404,
            code: serverCode ?? 'NOT_FOUND',
            message: serverMessage,
            retryable: false,
            requestId: respRequestId,
          })
        }
        if (response.status === 503) {
          throw new AdapterError({
            kind: 'unavailable',
            status: 503,
            code: serverCode ?? 'SERVICE_UNAVAILABLE',
            message: serverMessage,
            actionHint: 'Check service configuration and try again later.',
            retryable: SAFE_RETRY_METHODS.has(method),
            requestId: respRequestId,
          })
        }
        if (response.status >= 500) {
          throw new AdapterError({
            kind: 'server',
            status: response.status,
            code: serverCode ?? 'SERVER_ERROR',
            message: serverMessage,
            retryable: SAFE_RETRY_METHODS.has(method),
            requestId: respRequestId,
          })
        }

        throw new AdapterError({
          kind: 'validation',
          status: response.status,
          code: serverCode ?? 'REQUEST_FAILED',
          message: serverMessage,
          retryable: false,
          requestId: respRequestId,
        })
      }

      return { status: response.status, data, requestId: respRequestId }
    } catch (error) {
      if (error instanceof AdapterError) {
        throw error
      }
      if (timedOut) {
        throw new AdapterError({
          kind: 'timeout',
          code: 'TIMEOUT',
          message: `Request to ${req.path} timed out after ${timeoutMs}ms.`,
          actionHint: 'Check connectivity and retry.',
          retryable: SAFE_RETRY_METHODS.has(method),
          requestId,
        })
      }
      if (error instanceof Error && error.name === 'AbortError') {
        throw new AdapterError({
          kind: 'aborted',
          code: 'ABORTED',
          message: 'Request was cancelled.',
          retryable: false,
          requestId,
        })
      }
      throw new AdapterError({
        kind: 'network',
        code: 'NETWORK_ERROR',
        message: `Unable to reach ${serviceLabel} for ${req.path}.`,
        actionHint: 'Verify the server is reachable and try again.',
        retryable: SAFE_RETRY_METHODS.has(method),
        requestId,
      })
    } finally {
      clearTimeout(timer)
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort)
      }
    }
  }

  async function request<T>(req: RequestOptions<T>): Promise<T> {
    const method: HttpMethod = req.method ?? 'GET'
    const isSafeRead = SAFE_RETRY_METHODS.has(method)
    const allowedRetries = isSafeRead ? Math.max(0, req.retries ?? defaultMaxRetries) : 0

    let keyController: AbortController | null = null
    if (req.requestKey) {
      const existing = inflightByKey.get(req.requestKey)
      if (existing) {
        existing.abort()
      }
      keyController = new AbortController()
      inflightByKey.set(req.requestKey, keyController)
    }

    const compositeController = new AbortController()
    const propagateAbort = () => compositeController.abort()
    if (req.signal) {
      if (req.signal.aborted) compositeController.abort()
      else req.signal.addEventListener('abort', propagateAbort, { once: true })
    }
    if (keyController) {
      keyController.signal.addEventListener('abort', propagateAbort, { once: true })
    }

    try {
      let attempt = 0
      let authRetried = false
      while (true) {
        try {
          const token = options.getAuthToken?.() ?? null
          const result = await executeOnce(req, method, token, compositeController.signal)
          const raw = req.unwrapDataEnvelope === false ? result.data : unwrapEnvelope(result.data)
          if (req.schema) {
            const parsed = req.schema.safeParse(raw)
            if (!parsed.success) {
              const fields = parsed.error.issues.map((issue) => issue.path.join('.') || 'root').slice(0, 5)
              throw new AdapterError({
                kind: 'validation',
                code: 'INVALID_RESPONSE_SHAPE',
                status: result.status,
                message: `Incomplete or invalid response payload from ${req.path} (${fields.join(', ')}).`,
                actionHint: 'Verify backend API version and payload schema.',
                retryable: false,
                requestId: result.requestId,
              })
            }
            return parsed.data
          }
          return raw as T
        } catch (error) {
          if (
            error instanceof AdapterError &&
            error.kind === 'unauthorized' &&
            !authRetried &&
            !req.skipAuthRetry &&
            options.onRefreshToken
          ) {
            authRetried = true
            const nextToken = await options.onRefreshToken()
            if (nextToken) {
              continue
            }
            options.onUnauthorized?.()
          }

          if (
            error instanceof AdapterError &&
            error.retryable &&
            isSafeRead &&
            attempt < allowedRetries
          ) {
            attempt += 1
            await sleep(retryDelayMs * attempt)
            continue
          }

          throw error
        }
      }
    } finally {
      if (req.signal) {
        req.signal.removeEventListener('abort', propagateAbort)
      }
      if (keyController && req.requestKey && inflightByKey.get(req.requestKey) === keyController) {
        inflightByKey.delete(req.requestKey)
      }
    }
  }

  function cancelByKey(requestKey: string): void {
    const existing = inflightByKey.get(requestKey)
    if (existing) {
      existing.abort()
      inflightByKey.delete(requestKey)
    }
  }

  function cancelAll(): void {
    for (const controller of inflightByKey.values()) {
      controller.abort()
    }
    inflightByKey.clear()
  }

  return {
    request,
    cancelByKey,
    cancelAll,
    get<T>(path: string, schema?: ZodType<T>, opts: Omit<RequestOptions<T>, 'method' | 'path' | 'schema'> = {}) {
      return request<T>({ ...opts, method: 'GET', path, schema })
    },
    post<T>(path: string, body?: unknown, schema?: ZodType<T>, opts: Omit<RequestOptions<T>, 'method' | 'path' | 'body' | 'schema'> = {}) {
      return request<T>({ ...opts, method: 'POST', path, body, schema })
    },
    patch<T>(path: string, body?: unknown, schema?: ZodType<T>, opts: Omit<RequestOptions<T>, 'method' | 'path' | 'body' | 'schema'> = {}) {
      return request<T>({ ...opts, method: 'PATCH', path, body, schema })
    },
    delete<T>(path: string, schema?: ZodType<T>, opts: Omit<RequestOptions<T>, 'method' | 'path' | 'schema'> = {}) {
      return request<T>({ ...opts, method: 'DELETE', path, schema })
    },
  }
}

export type HttpClient = ReturnType<typeof createHttpClient>
