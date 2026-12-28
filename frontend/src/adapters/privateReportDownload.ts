import { AdapterError } from './errors'

export type SupportedReportMimeType = 'text/csv' | 'application/json'

export interface VerifiedReportBlob {
  blob: Blob
  byteSize: number
  sha256Hex: string
  mimeType: string
}

export interface TriggerBlobDownloadParams {
  blob: Blob
  filename: string
  mimeType?: string
  revokeDelayMs?: number
}

export interface TriggerBlobDownloadResult {
  filename: string
  byteSize: number
  mimeType: string
}

const SIGNED_URL_PATTERN = /https?:\/\/[^\s"'<>]*\/storage\/v1\/object\/sign\/[^\s"'<>]*/gi
const QUERY_TOKEN_PATTERN =
  /((?:[?&]|\b)(?:token|access_token|jwt|signature|x-amz-signature|x-amz-credential|apikey)=)[^&\s"'<>]+/gi
const BEARER_TOKEN_PATTERN = /\b(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi

/**
 * Strips signed Supabase Storage URLs, query tokens, and bearer tokens from diagnostic strings
 * so private download links and credentials are never exposed in logs or user-facing errors.
 */
export function redactSignedUrls(input: string): string {
  return input
    .replace(SIGNED_URL_PATTERN, '[redacted-private-storage-url]')
    .replace(QUERY_TOKEN_PATTERN, '$1[redacted]')
    .replace(BEARER_TOKEN_PATTERN, '$1[redacted]')
}

function normalizeMimeType(rawMime?: string | null): string {
  const cleaned = (rawMime ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
  if (cleaned === 'text/csv' || cleaned === 'application/csv') return 'text/csv'
  if (cleaned === 'application/json' || cleaned === 'text/json') return 'application/json'
  return cleaned || 'application/octet-stream'
}

function extensionForMimeType(mimeType: string): '.csv' | '.json' | null {
  const normalized = normalizeMimeType(mimeType)
  if (normalized === 'text/csv') return '.csv'
  if (normalized === 'application/json') return '.json'
  return null
}

/**
 * Produces a safe, cross-platform download filename with an accurate extension
 * for CSV and JSON reports.
 */
export function sanitizeReportFilename(
  rawName: string,
  mimeType?: string,
  fallbackBase = 'nexacliniq-report'
): string {
  const leaf = rawName.split(/[\\/]/).pop() ?? ''
  const withoutTraversal = leaf.replace(/\.\./g, '')
  const withoutControls = Array.from(withoutTraversal)
    .filter((ch) => {
      const code = ch.charCodeAt(0)
      return code >= 0x20 && code !== 0x7f
    })
    .join('')
  const cleaned = withoutControls
    .replace(/[<>:"|?*]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')

  const expectedExt = mimeType ? extensionForMimeType(mimeType) : null
  let base = cleaned || fallbackBase

  if (expectedExt) {
    const lower = base.toLowerCase()
    if (lower.endsWith(expectedExt)) {
      base = base.slice(0, -expectedExt.length)
    } else if (lower.endsWith('.csv') || lower.endsWith('.json')) {
      base = base.slice(0, base.lastIndexOf('.'))
    }
    const trimmedBase = base.replace(/[.-]+$/g, '').slice(0, 96) || fallbackBase
    return `${trimmedBase}${expectedExt}`
  }

  return base.slice(0, 100) || fallbackBase
}

export async function computeArrayBufferSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export async function computeBlobSha256Hex(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer()
  return computeArrayBufferSha256Hex(buffer)
}

/**
 * Maps storage, HTTP, expiry, auth, and network errors into explicit typed AdapterErrors
 * while ensuring signed URLs are never surfaced.
 */
export function mapPrivateReportDownloadError(error: unknown, fallbackMessage: string): AdapterError {
  if (error instanceof AdapterError) {
    const safeMsg = redactSignedUrls(error.message)
    if (safeMsg === error.message) return error
    return new AdapterError({
      kind: error.kind,
      status: error.status,
      code: error.code,
      message: safeMsg,
      actionHint: error.actionHint ? redactSignedUrls(error.actionHint) : undefined,
      retryable: error.retryable,
    })
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return new AdapterError({
      kind: 'network',
      code: 'OFFLINE',
      message: 'You are offline. Reconnect to download private reports.',
      retryable: true,
    })
  }

  const raw = (error && typeof error === 'object' ? error : {}) as {
    status?: number
    statusCode?: number | string
    code?: string
    message?: string
    error?: string
  }

  const statusNum =
    typeof raw.status === 'number'
      ? raw.status
      : typeof raw.statusCode === 'number'
        ? raw.statusCode
        : typeof raw.statusCode === 'string' && /^\d+$/.test(raw.statusCode)
          ? Number(raw.statusCode)
          : undefined

  const rawMessage = redactSignedUrls(
    String(raw.message ?? raw.error ?? (error instanceof Error ? error.message : '')).trim()
  )
  const lower = rawMessage.toLowerCase()

  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network error') ||
    lower.includes('network request failed') ||
    lower.includes('load failed') ||
    lower.includes('econnrefused') ||
    lower.includes('offline')
  ) {
    return new AdapterError({
      kind: 'network',
      code: 'NETWORK_ERROR',
      message: 'Network error while downloading the private report.',
      actionHint: 'Check your connection and retry the download.',
      retryable: true,
    })
  }

  if (
    statusNum === 401 &&
    !lower.includes('signature')
  ) {
    return new AdapterError({
      kind: 'unauthorized',
      status: 401,
      code: 'UNAUTHORIZED',
      message: lower.includes('expired')
        ? 'Your session has expired. Sign in again to download private reports.'
        : 'Your session is missing or unauthorized. Sign in again to download private reports.',
      retryable: false,
    })
  }

  if (
    statusNum === 410 ||
    lower.includes('expired') ||
    lower.includes('invalid signature') ||
    lower.includes('signature has expired')
  ) {
    return new AdapterError({
      kind: 'unavailable',
      status: statusNum ?? 410,
      code: 'DOWNLOAD_LINK_EXPIRED',
      message: 'This private report download link has expired.',
      actionHint: 'Retry the download to request a fresh authorized download.',
      retryable: true,
    })
  }

  if (
    lower.includes('unauthorized') ||
    lower.includes('authentication required') ||
    lower.includes('invalid jwt')
  ) {
    return new AdapterError({
      kind: 'unauthorized',
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Your session is missing or unauthorized. Sign in again to download private reports.',
      retryable: false,
    })
  }

  if (
    statusNum === 403 ||
    lower.includes('forbidden') ||
    lower.includes('row-level security') ||
    lower.includes('access denied') ||
    lower.includes('not authorized')
  ) {
    return new AdapterError({
      kind: 'forbidden',
      status: 403,
      code: 'FORBIDDEN',
      message: 'Access denied. You can only download private reports owned by your account.',
      retryable: false,
    })
  }

  if (statusNum === 404 || lower.includes('object not found') || lower.includes('not found')) {
    return new AdapterError({
      kind: 'not_found',
      status: 404,
      code: 'REPORT_NOT_FOUND',
      message: 'The private report file could not be found in storage.',
      retryable: false,
    })
  }

  return new AdapterError({
    kind: 'server',
    status: statusNum,
    code: 'REPORT_DOWNLOAD_FAILED',
    message: rawMessage || fallbackMessage,
    retryable: false,
  })
}

/**
 * Verifies a downloaded private report Blob (non-empty, optional SHA-256 integrity check)
 * and returns a cleanly typed Blob ready for same-origin object URL download.
 */
export async function verifyPrivateReportBlob(
  rawBlob: Blob,
  options?: { expectedSha256?: string | null; mimeType?: string }
): Promise<VerifiedReportBlob> {
  const buffer = await rawBlob.arrayBuffer()
  if (buffer.byteLength === 0) {
    throw new AdapterError({
      kind: 'validation',
      code: 'EMPTY_REPORT',
      message: 'Downloaded report file is empty.',
      retryable: false,
    })
  }

  const actualSha = await computeArrayBufferSha256Hex(buffer)
  const expected = options?.expectedSha256?.trim().toLowerCase()
  if (expected && actualSha !== expected) {
    throw new AdapterError({
      kind: 'validation',
      code: 'CHECKSUM_MISMATCH',
      message: 'Downloaded report SHA-256 checksum did not match the saved metadata checksum.',
      actionHint: 'Do not use this file; refresh and retry or re-export the report.',
      retryable: false,
    })
  }

  const resolvedMimeType = normalizeMimeType(options?.mimeType || rawBlob.type)
  const typedBlob = new Blob([buffer], { type: resolvedMimeType })

  return {
    blob: typedBlob,
    byteSize: buffer.byteLength,
    sha256Hex: actualSha,
    mimeType: resolvedMimeType,
  }
}

/**
 * Securely fetches an authorized signed URL into a Blob (never navigating to the URL
 * and never exposing the URL in logs or errors), verifying HTTP status and optional SHA-256.
 */
export async function fetchPrivateReportBlobFromSignedUrl(
  signedUrl: string,
  options?: {
    expectedSha256?: string | null
    mimeType?: string
    fetchImpl?: typeof fetch
  }
): Promise<VerifiedReportBlob> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new AdapterError({
      kind: 'network',
      code: 'OFFLINE',
      message: 'You are offline. Reconnect to download private reports.',
      retryable: true,
    })
  }

  if (!signedUrl || !/^https?:\/\//i.test(signedUrl)) {
    throw new AdapterError({
      kind: 'validation',
      code: 'INVALID_DOWNLOAD_URL',
      message: 'Private report download URL is invalid.',
      retryable: false,
    })
  }

  const fetchFn = options?.fetchImpl ?? globalThis.fetch
  if (typeof fetchFn !== 'function') {
    throw new AdapterError({
      kind: 'unavailable',
      code: 'FETCH_UNAVAILABLE',
      message: 'Browser fetch API is unavailable for downloading private reports.',
      retryable: false,
    })
  }

  let response: Response
  try {
    response = await fetchFn(signedUrl, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
    })
  } catch (err) {
    throw mapPrivateReportDownloadError(err, 'Network error while fetching private report.')
  }

  if (!response.ok) {
    let bodySnippet = ''
    try {
      bodySnippet = (await response.text()).slice(0, 300)
    } catch {
      bodySnippet = ''
    }
    const lowerBody = bodySnippet.toLowerCase()
    if (
      response.status === 410 ||
      ((response.status === 400 || response.status === 403) &&
        (lowerBody.includes('expired') || lowerBody.includes('invalid signature') || lowerBody.includes('exp')))
    ) {
      throw new AdapterError({
        kind: 'unavailable',
        status: response.status,
        code: 'DOWNLOAD_LINK_EXPIRED',
        message: 'This private report download link has expired.',
        actionHint: 'Retry the download to generate a fresh authorized download.',
        retryable: true,
      })
    }
    throw mapPrivateReportDownloadError(
      { status: response.status, message: bodySnippet || response.statusText },
      `Failed to download private report (HTTP ${response.status}).`
    )
  }

  const rawBlob = await response.blob()
  const headerMime = response.headers.get('content-type')
  return verifyPrivateReportBlob(rawBlob, {
    expectedSha256: options?.expectedSha256,
    mimeType: options?.mimeType || headerMime || rawBlob.type,
  })
}

/**
 * Triggers a same-origin Blob download via URL.createObjectURL(), keeping the user
 * inside the SPA dashboard (preventing cross-origin navigation on JSON/CSV downloads)
 * and revoking the temporary object URL safely after use.
 */
export function triggerPrivateReportBlobDownload(
  params: TriggerBlobDownloadParams
): TriggerBlobDownloadResult {
  if (!params.blob || params.blob.size === 0) {
    throw new AdapterError({
      kind: 'validation',
      code: 'EMPTY_REPORT',
      message: 'Cannot download an empty report.',
      retryable: false,
    })
  }

  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    typeof URL.revokeObjectURL !== 'function'
  ) {
    throw new AdapterError({
      kind: 'unavailable',
      code: 'DOWNLOAD_API_UNAVAILABLE',
      message: 'Browser file download APIs are unavailable in this environment.',
      retryable: false,
    })
  }

  const resolvedMimeType = normalizeMimeType(params.mimeType || params.blob.type)
  const downloadBlob =
    params.blob.type === resolvedMimeType
      ? params.blob
      : new Blob([params.blob], { type: resolvedMimeType })

  const safeFilename = sanitizeReportFilename(params.filename, resolvedMimeType)
  const objectUrl = URL.createObjectURL(downloadBlob)
  const link = document.createElement('a')

  try {
    link.href = objectUrl
    link.download = safeFilename
    link.rel = 'noopener noreferrer'
    link.style.display = 'none'
    document.body.appendChild(link)
    link.click()
  } catch (err) {
    URL.revokeObjectURL(objectUrl)
    throw new AdapterError({
      kind: 'unavailable',
      code: 'DOWNLOAD_TRIGGER_FAILED',
      message:
        err instanceof Error && err.message
          ? `Browser download could not be initiated: ${redactSignedUrls(err.message)}`
          : 'Browser download could not be initiated.',
      retryable: false,
    })
  } finally {
    if (link.parentNode) {
      link.parentNode.removeChild(link)
    }
  }

  const revokeDelayMs = params.revokeDelayMs ?? 1500
  if (revokeDelayMs <= 0) {
    URL.revokeObjectURL(objectUrl)
  } else {
    setTimeout(() => {
      try {
        URL.revokeObjectURL(objectUrl)
      } catch {
        // Ignore cleanup errors if document context already unloaded.
      }
    }, revokeDelayMs)
  }

  return {
    filename: safeFilename,
    byteSize: downloadBlob.size,
    mimeType: resolvedMimeType,
  }
}

/**
 * Synchronous single-flight guard to prevent duplicate downloads from rapid repeated clicks
 * before React state disables the trigger button.
 */
export function createDownloadGuard() {
  const activeKeys = new Set<string>()
  return {
    acquire(key: string): boolean {
      if (activeKeys.has(key)) return false
      activeKeys.add(key)
      return true
    },
    release(key: string): void {
      activeKeys.delete(key)
    },
    isActive(key?: string): boolean {
      if (key === undefined) return activeKeys.size > 0
      return activeKeys.has(key)
    },
  }
}
