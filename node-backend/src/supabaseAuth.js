const { createClient } = require('@supabase/supabase-js')

const VALID_ROLES = new Set(['viewer', 'researcher', 'admin'])

function decodeJwtRole(token) {
  const parts = String(token || '').split('.')
  if (parts.length !== 3) return null
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'))
    return typeof payload?.role === 'string' ? payload.role.toLowerCase() : null
  } catch {
    return null
  }
}

function classifySupabasePublicKey(rawKey) {
  const key = String(rawKey || '').trim()
  if (!key) return { valid: false, keyType: 'missing' }
  if (key.startsWith('sb_secret_')) {
    return { valid: false, keyType: 'invalid', reason: 'sb_secret_key_rejected' }
  }
  if (key.startsWith('sb_publishable_')) {
    return key.length >= 24
      ? { valid: true, keyType: 'publishable' }
      : { valid: false, keyType: 'invalid', reason: 'incomplete_publishable_key' }
  }
  if (decodeJwtRole(key) === 'service_role') {
    return { valid: false, keyType: 'invalid', reason: 'service_role_jwt_rejected' }
  }
  return { valid: true, keyType: 'legacy_anon' }
}

function readSupabaseServerConfig(env = process.env) {
  const url = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '')
  const anonKey = String(env.SUPABASE_ANON_KEY || '').trim()
  const keyInfo = classifySupabasePublicKey(anonKey)
  const configured = Boolean(url && keyInfo.valid)
  return {
    url,
    anonKey: keyInfo.valid ? anonKey : '',
    keyType: keyInfo.keyType,
    configured,
    ...(keyInfo.reason ? { keyError: keyInfo.reason } : {}),
  }
}

/**
 * Server-only configuration for privileged Supabase operations.
 * Explicitly unavailable (configured: false) when SUPABASE_SERVICE_ROLE_KEY is missing.
 */
function readSupabaseAdminConfig(env = process.env) {
  const url = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '')
  const serviceRoleKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
  const missingKeys = []
  if (!url) missingKeys.push('SUPABASE_URL')
  if (!serviceRoleKey) missingKeys.push('SUPABASE_SERVICE_ROLE_KEY')
  return {
    url: url || '',
    serviceRoleKey: serviceRoleKey || '',
    configured: missingKeys.length === 0,
    missingKeys,
  }
}

function extractBearerToken(authHeader) {
  if (typeof authHeader !== 'string') return null
  const match = authHeader.match(/^Bearer\s+(\S+)$/i)
  return match ? match[1].trim() : null
}

/**
 * Verifies a Bearer JWT strictly via Supabase Auth (`auth.getUser(token)`) and
 * reads the caller's authoritative role via `public.get_my_role()` under that
 * verified JWT — never from client-supplied fields or editable profiles.
 */
function createSupabaseAuthVerifier({ env = process.env, fetchImpl } = {}) {
  const config = readSupabaseServerConfig(env)

  const baseClient = config.configured
    ? createClient(config.url, config.anonKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
        global: fetchImpl ? { fetch: fetchImpl } : undefined,
      })
    : null

  async function verifyBearerToken(authHeader) {
    if (!config.configured || !baseClient) {
      return { ok: false, reason: 'not_configured', status: 503 }
    }
    const token = extractBearerToken(authHeader)
    if (!token) {
      return { ok: false, reason: 'missing_token', status: 401 }
    }

    try {
      const { data: userData, error: userError } = await baseClient.auth.getUser(token)
      if (userError || !userData?.user?.id) {
        return { ok: false, reason: 'invalid_token', status: 401 }
      }

      const verifiedUser = userData.user
      const scopedClient = createClient(config.url, config.anonKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
        global: {
          headers: { Authorization: `Bearer ${token}` },
          ...(fetchImpl ? { fetch: fetchImpl } : {}),
        },
      })

      const { data: roleData, error: roleError } = await scopedClient.rpc('get_my_role')
      const role = !roleError && typeof roleData === 'string' && VALID_ROLES.has(roleData)
        ? roleData
        : null

      return {
        ok: true,
        user: {
          id: verifiedUser.id,
          sub: verifiedUser.id,
          email: verifiedUser.email || '',
          email_verified: Boolean(verifiedUser.email_confirmed_at || verifiedUser.confirmed_at),
          name:
            (verifiedUser.user_metadata && (verifiedUser.user_metadata.full_name || verifiedUser.user_metadata.name)) ||
            undefined,
          role,
        },
      }
    } catch {
      return { ok: false, reason: 'verification_error', status: 401 }
    }
  }

  return {
    configured: config.configured,
    verifyBearerToken,
  }
}

module.exports = {
  classifySupabasePublicKey,
  createSupabaseAuthVerifier,
  extractBearerToken,
  readSupabaseAdminConfig,
  readSupabaseServerConfig,
}
