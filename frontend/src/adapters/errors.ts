export type DataErrorKind =
  | 'missing_config'
  | 'timeout'
  | 'aborted'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'validation'
  | 'unavailable'
  | 'network'
  | 'server'

export type LoadStatus =
  | 'idle'
  | 'loading'
  | 'empty'
  | 'stale'
  | 'unauthorized'
  | 'error'
  | 'success'

export interface LoadState<T> {
  status: LoadStatus
  data: T | null
  error: AdapterError | null
  lastUpdatedAt: number | null
}

export function createInitialLoadState<T>(): LoadState<T> {
  return {
    status: 'idle',
    data: null,
    error: null,
    lastUpdatedAt: null,
  }
}

export interface AdapterErrorOptions {
  kind: DataErrorKind
  message: string
  status?: number
  retryable?: boolean
  actionHint?: string
  requestId?: string
  missingKeys?: string[]
  code?: string
}

export class AdapterError extends Error {
  readonly kind: DataErrorKind
  readonly status?: number
  readonly retryable: boolean
  readonly actionHint?: string
  readonly requestId?: string
  readonly missingKeys: string[]
  readonly code: string

  constructor(options: AdapterErrorOptions) {
    super(options.message)
    this.name = 'AdapterError'
    this.kind = options.kind
    this.status = options.status
    this.retryable = options.retryable ?? false
    this.actionHint = options.actionHint
    this.requestId = options.requestId
    this.missingKeys = options.missingKeys ?? []
    this.code = options.code ?? options.kind.toUpperCase()
  }
}

export function isAdapterError(value: unknown): value is AdapterError {
  return value instanceof AdapterError
}

export function isUnauthorizedError(value: unknown): boolean {
  if (isAdapterError(value)) {
    return value.kind === 'unauthorized' || value.status === 401
  }
  if (value && typeof value === 'object' && 'status' in value) {
    return (value as { status?: unknown }).status === 401
  }
  return false
}

export function formatUserError(error: unknown, fallbackMessage = 'Request could not be completed.'): string {
  if (isAdapterError(error)) {
    return error.actionHint ? `${error.message} ${error.actionHint}` : error.message
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message
  }
  return fallbackMessage
}

export function createMissingConfigError(missingKeys: string[], context: string): AdapterError {
  const keyList = missingKeys.join(', ')
  return new AdapterError({
    kind: 'missing_config',
    code: 'MISSING_CONFIG',
    message: `${context} is unavailable because required configuration is missing (${keyList}).`,
    actionHint: `Set ${keyList} in your environment and reload.`,
    retryable: false,
    missingKeys,
  })
}

export function createUnavailableError(service: string, message?: string, status = 503): AdapterError {
  return new AdapterError({
    kind: 'unavailable',
    code: 'SERVICE_UNAVAILABLE',
    status,
    message: message ?? `${service} is currently unavailable.`,
    actionHint: 'Verify that the backend service is configured and try again.',
    retryable: false,
  })
}
