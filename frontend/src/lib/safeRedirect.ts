const AUTH_LOOP_PREFIXES = ['/login', '/auth/callback', '/auth/reset-password']

/**
 * Validates that a post-authentication return target is strictly a safe
 * internal application path (blocks open redirects, protocol-relative URLs,
 * backslashes, control characters, and redirect loops back into auth screens).
 */
export function sanitizeReturnTo(raw: string | null | undefined, fallback = '/app'): string {
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim()
  if (!trimmed) return fallback
  if (!trimmed.startsWith('/')) return fallback
  if (trimmed.startsWith('//')) return fallback
  if (trimmed.includes('\\')) return fallback
  if (/[\r\n\t\0]/.test(trimmed)) return fallback

  // Decode once to reject encoded protocol-relative or backslash bypasses.
  let decoded = trimmed
  try {
    decoded = decodeURIComponent(trimmed)
  } catch {
    return fallback
  }
  if (!decoded.startsWith('/') || decoded.startsWith('//') || decoded.includes('\\')) {
    return fallback
  }
  if (/[\r\n\t\0]/.test(decoded)) return fallback

  // Verify URL parser resolves strictly to a relative same-origin path.
  try {
    const base = 'https://nexacliniq.invalid'
    const parsed = new URL(trimmed, base)
    if (parsed.origin !== base) return fallback
    const pathname = parsed.pathname
    if (AUTH_LOOP_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
      return fallback
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return fallback
  }
}

export function buildReturnPath(location: { pathname?: string; search?: string; hash?: string } | null | undefined): string {
  if (!location || typeof location.pathname !== 'string') return '/app'
  return sanitizeReturnTo(`${location.pathname}${location.search ?? ''}${location.hash ?? ''}`, '/app')
}
