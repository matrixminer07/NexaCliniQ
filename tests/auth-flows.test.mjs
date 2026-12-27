import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { createRequire as createCjs } from 'node:module'

const ROOT = process.cwd()
const require = createRequire(import.meta.url)

function read(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8')
}

async function loadSafeRedirect() {
  // Compile/evaluate safeRedirect via Vite's bundled TypeScript or Node native strip-types if available.
  const esbuild = createCjs(pathToFileURL(path.join(ROOT, 'frontend/package.json')))('esbuild')
  const source = read('frontend/src/lib/safeRedirect.ts')
  const transformed = await esbuild.transform(source, { loader: 'ts', format: 'esm' })
  const dataUrl = `data:text/javascript;base64,${Buffer.from(transformed.code, 'utf8').toString('base64')}`
  return import(dataUrl)
}

test('sanitizeReturnTo blocks open redirects, protocol-relative URLs, backslashes, and auth loops', async () => {
  const { sanitizeReturnTo, buildReturnPath } = await loadSafeRedirect()

  assert.equal(sanitizeReturnTo('/app'), '/app')
  assert.equal(sanitizeReturnTo('/app?tab=history#top'), '/app?tab=history#top')
  assert.equal(sanitizeReturnTo('/profile'), '/profile')
  assert.equal(sanitizeReturnTo('/admin-site'), '/admin-site')

  assert.equal(sanitizeReturnTo('https://evil.example/phish'), '/app')
  assert.equal(sanitizeReturnTo('http://evil.example'), '/app')
  assert.equal(sanitizeReturnTo('//evil.example/steal'), '/app')
  assert.equal(sanitizeReturnTo('/%2f%2fevil.example'), '/app')
  assert.equal(sanitizeReturnTo('/\\evil.example'), '/app')
  assert.equal(sanitizeReturnTo('javascript:alert(1)'), '/app')
  assert.equal(sanitizeReturnTo('/app\r\nSet-Cookie: evil=1'), '/app')

  assert.equal(sanitizeReturnTo('/login'), '/app')
  assert.equal(sanitizeReturnTo('/login?next=/app'), '/app')
  assert.equal(sanitizeReturnTo('/auth/callback?code=abc'), '/app')
  assert.equal(sanitizeReturnTo('/auth/reset-password'), '/app')

  assert.equal(buildReturnPath({ pathname: '/app', search: '?tab=scenarios', hash: '#v2' }), '/app?tab=scenarios#v2')
  assert.equal(buildReturnPath({ pathname: '//evil.example' }), '/app')
})

test('single Supabase client and zero duplicate token storage or legacy GoogleOAuthProvider remain', () => {
  const mainTsx = read('frontend/src/main.tsx')
  const authTs = read('frontend/src/auth.ts')
  const authCtx = read('frontend/src/contexts/AuthContext.tsx')
  const safeApi = read('frontend/src/lib/safeApi.ts')
  const apiTs = read('frontend/src/services/api.ts')
  const loginPage = read('frontend/src/pages/LoginPage.tsx')
  const profilePage = read('frontend/src/pages/ProfilePage.tsx')
  const roleRoute = read('frontend/src/components/RoleRoute.tsx')
  const supabaseClientTs = read('frontend/src/lib/supabaseClient.ts')
  const frontendPkg = read('frontend/package.json')

  assert.doesNotMatch(frontendPkg, /@react-oauth\/google/)
  assert.match(frontendPkg, /@supabase\/supabase-js/)

  for (const [name, content] of [
    ['main.tsx', mainTsx],
    ['auth.ts', authTs],
    ['AuthContext.tsx', authCtx],
    ['safeApi.ts', safeApi],
    ['api.ts', apiTs],
    ['LoginPage.tsx', loginPage],
  ]) {
    assert.doesNotMatch(content, /GoogleOAuthProvider|@react-oauth\/google/, `${name} must not use GoogleOAuthProvider`)
    assert.doesNotMatch(content, /sessionStorage\.setItem\(/, `${name} must not persist duplicate tokens in sessionStorage`)
    assert.doesNotMatch(content, /localStorage\.setItem\(/, `${name} must not persist duplicate tokens in localStorage`)
    assert.doesNotMatch(content, /VITE_SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SERVICE_ROLE_KEY/, `${name} must never reference service role key`)
  }

  // Only lib/supabaseClient.ts calls createClient
  assert.match(supabaseClientTs, /createClient<Database>\(/)
  assert.match(supabaseClientTs, /flowType:\s*'pkce'/)
  assert.doesNotMatch(authCtx, /createClient\(/)
  assert.doesNotMatch(loginPage, /createClient\(/)

  // Legacy login/register/refresh helpers removed from api.ts
  assert.doesNotMatch(apiTs, /\/auth\/login|\/auth\/register|\/auth\/refresh|\/auth\/google\/verify/)

  // AuthContext clears private state on sign-out and user switch, and loads role strictly from RPC
  assert.match(authCtx, /api\.cancelAll\(\)/)
  assert.match(authCtx, /disconnectSharedSocket\(\)/)
  assert.match(authCtx, /resetPrivateState\(\)/)
  assert.match(authCtx, /\.rpc\('get_my_role'\)/)
  assert.doesNotMatch(authCtx, /\.select\([^)]*\brole\b/)

  // Profile page never writes role
  assert.doesNotMatch(profilePage, /updateProfile\([^)]*role/i)

  // RoleRoute fails closed with explicit access denied UI
  assert.match(roleRoute, /!configured \|\| !role \|\| !allowedRoles\.includes\(role\)/)
  assert.match(roleRoute, /Access denied/)
})

test('vercel.json preserves explicit SPA rewrites including auth callback, reset, and profile routes', () => {
  const vercel = JSON.parse(read('vercel.json'))
  assert.equal(vercel.installCommand, 'npm ci')
  assert.equal(vercel.buildCommand, 'npm run build')
  assert.equal(vercel.outputDirectory, 'frontend/dist')

  const sources = new Set((vercel.rewrites || []).map((r) => r.source))
  for (const route of [
    '/intro',
    '/login',
    '/auth/callback',
    '/auth/reset-password',
    '/profile',
    '/app',
    '/dashboard',
    '/admin-site',
    '/admin',
    '/admin/analytics',
    '/admin/controls',
  ]) {
    assert.ok(sources.has(route), `Missing SPA rewrite for ${route} in vercel.json`)
  }
})

test('node-backend supabaseAuth verifies Bearer JWT and reads authoritative role via RPC', async () => {
  const { createSupabaseAuthVerifier } = require('../node-backend/src/supabaseAuth')

  // Unconfigured verifier fails closed with 503
  const unconfigured = createSupabaseAuthVerifier({ env: {} })
  const uncfgRes = await unconfigured.verifyBearerToken('Bearer abc')
  assert.equal(uncfgRes.ok, false)
  assert.equal(uncfgRes.status, 503)

  // Configured verifier validates user via /auth/v1/user and role via /rest/v1/rpc/get_my_role
  const calls = []
  const mockFetch = async (url, init) => {
    const target = String(url)
    calls.push({ target, headers: init?.headers })
    if (target.includes('/auth/v1/user')) {
      return new Response(
        JSON.stringify({
          id: '11111111-1111-4111-8111-111111111111',
          email: 'alice@nexacliniq.test',
          email_confirmed_at: '2026-12-23T00:00:00Z',
          user_metadata: { full_name: 'Alice Researcher', role: 'admin' }, // spoofed metadata role must be ignored!
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }
    if (target.includes('/rest/v1/rpc/get_my_role')) {
      return new Response(JSON.stringify('researcher'), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({ message: 'not found' }), { status: 404 })
  }

  const verifier = createSupabaseAuthVerifier({
    env: {
      SUPABASE_URL: 'https://test-project.supabase.co',
      SUPABASE_ANON_KEY: 'test-anon-key',
    },
    fetchImpl: mockFetch,
  })

  const missingToken = await verifier.verifyBearerToken('')
  assert.equal(missingToken.ok, false)
  assert.equal(missingToken.status, 401)

  const verified = await verifier.verifyBearerToken('Bearer valid-user-jwt')
  assert.equal(verified.ok, true)
  assert.equal(verified.user.id, '11111111-1111-4111-8111-111111111111')
  assert.equal(verified.user.email, 'alice@nexacliniq.test')
  // Must use RPC result ('researcher'), never spoofed user_metadata.role ('admin')!
  assert.equal(verified.user.role, 'researcher')
  assert.ok(calls.some((c) => c.target.includes('/auth/v1/user')))
  assert.ok(calls.some((c) => c.target.includes('/rest/v1/rpc/get_my_role')))
})

test('node-backend supports sb_publishable_*, rejects secret/service_role keys, and fails closed without service role key', () => {
  const { readSupabaseServerConfig, readSupabaseAdminConfig } = require('../node-backend/src/supabaseAuth')

  const publishable = readSupabaseServerConfig({
    SUPABASE_URL: 'https://test-project.supabase.co',
    SUPABASE_ANON_KEY: 'sb_publishable_1234567890abcdef1234567890',
  })
  assert.equal(publishable.configured, true)
  assert.equal(publishable.keyType, 'publishable')

  const rejectedSecret = readSupabaseServerConfig({
    SUPABASE_URL: 'https://test-project.supabase.co',
    SUPABASE_ANON_KEY: 'sb_secret_never_allow_in_public_verifier',
  })
  assert.equal(rejectedSecret.configured, false)
  assert.equal(rejectedSecret.keyType, 'invalid')

  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')
  const rejectedJwt = readSupabaseServerConfig({
    SUPABASE_URL: 'https://test-project.supabase.co',
    SUPABASE_ANON_KEY: `${header}.${payload}.sig`,
  })
  assert.equal(rejectedJwt.configured, false)
  assert.equal(rejectedJwt.keyType, 'invalid')

  const missingAdmin = readSupabaseAdminConfig({
    SUPABASE_URL: 'https://test-project.supabase.co',
    SUPABASE_ANON_KEY: 'sb_publishable_1234567890abcdef1234567890',
  })
  assert.equal(missingAdmin.configured, false)
  assert.deepEqual(missingAdmin.missingKeys, ['SUPABASE_SERVICE_ROLE_KEY'])

  const configuredAdmin = readSupabaseAdminConfig({
    SUPABASE_URL: 'https://test-project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'srv-placeholder-for-unit-test',
  })
  assert.equal(configuredAdmin.configured, true)
  assert.deepEqual(configuredAdmin.missingKeys, [])
})

