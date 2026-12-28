import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { z } from 'zod'

const require = createRequire(import.meta.url)
const esbuild = require(require.resolve('esbuild', { paths: [process.cwd(), path.join(process.cwd(), 'frontend')] }))

let tempDir
let adapters
let exportUtils

test.before(async () => {
  tempDir = mkdtempSync(path.join(tmpdir(), 'nexacliniq-adapters-'))

  const adaptersEntry = path.resolve(process.cwd(), 'frontend/src/adapters/index.ts')
  const exportEntry = path.resolve(process.cwd(), 'frontend/src/utils/export.ts')
  const adaptersOut = path.join(tempDir, 'adapters.mjs')
  const exportOut = path.join(tempDir, 'export.mjs')

  await esbuild.build({
    entryPoints: [adaptersEntry],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    outfile: adaptersOut,
    alias: { '@': path.resolve(process.cwd(), 'frontend/src') },
  })

  await esbuild.build({
    entryPoints: [exportEntry],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    outfile: exportOut,
    alias: { '@': path.resolve(process.cwd(), 'frontend/src') },
  })

  adapters = await import(pathToFileURL(adaptersOut).href)
  exportUtils = await import(pathToFileURL(exportOut).href)
})

test.after(() => {
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true })
  }
})

test('missing configuration returns actionable missing_config error and rejects localhost in production', async () => {
  const prodConfig = adapters.buildAppConfig({
    PROD: true,
    VITE_API_URL: 'http://localhost:5000',
    VITE_SOCKET_URL: 'http://127.0.0.1:5000',
    VITE_SUPABASE_URL: 'https://your-project.example.com',
    VITE_SUPABASE_ANON_KEY: 'your-anon-key',
  })

  assert.equal(prodConfig.apiBaseUrl, null)
  assert.equal(prodConfig.socketUrl, null)
  assert.equal(prodConfig.supabase.configured, false)
  assert.deepEqual(prodConfig.supabase.missingKeys, ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'])
  assert.ok(prodConfig.issues.length >= 2)

  const supabase = adapters.createSupabaseAdapter({ config: prodConfig.supabase })
  const rowSchema = z.object({ id: z.string() })

  await assert.rejects(
    () => supabase.selectRows('scenarios', rowSchema),
    (err) => {
      assert.ok(adapters.isAdapterError(err))
      assert.equal(err.kind, 'missing_config')
      assert.equal(err.code, 'MISSING_CONFIG')
      assert.match(err.actionHint ?? '', /VITE_SUPABASE_URL/)
      return true
    }
  )

  const unconfiguredClient = adapters.createHttpClient({ baseUrl: prodConfig.apiBaseUrl })
  await assert.rejects(
    () => unconfiguredClient.get('/health'),
    (err) => err.kind === 'missing_config' && err.missingKeys.includes('VITE_API_URL')
  )
})

test('partial payload fails strict schema validation instead of filling silent defaults', async () => {
  const payloadSchema = z.object({
    id: z.string(),
    success_probability: z.number(),
    summary: z.string(),
  })

  const client = adapters.createHttpClient({
    baseUrl: 'https://api.nexacliniq.test/api',
    fetchImpl: async () =>
      new Response(JSON.stringify({ id: 'cmp-1' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  })

  await assert.rejects(
    () => client.get('/predict/cmp-1', payloadSchema),
    (err) => {
      assert.ok(adapters.isAdapterError(err))
      assert.equal(err.kind, 'validation')
      assert.equal(err.code, 'INVALID_RESPONSE_SHAPE')
      assert.match(err.message, /success_probability/)
      return true
    }
  )
})

test('timeout aborts slow calls and retries only safe GET/HEAD reads', async () => {
  let getCalls = 0
  const getClient = adapters.createHttpClient({
    baseUrl: 'https://api.nexacliniq.test/api',
    timeoutMs: 25,
    maxRetries: 1,
    retryDelayMs: 5,
    fetchImpl: async (_url, init) => {
      getCalls += 1
      return await new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const abortErr = new Error('aborted')
          abortErr.name = 'AbortError'
          reject(abortErr)
        })
      })
    },
  })

  await assert.rejects(
    () => getClient.get('/history'),
    (err) => err.kind === 'timeout' && err.code === 'TIMEOUT'
  )
  assert.equal(getCalls, 2)

  let postCalls = 0
  const postClient = adapters.createHttpClient({
    baseUrl: 'https://api.nexacliniq.test/api',
    timeoutMs: 25,
    maxRetries: 2,
    retryDelayMs: 5,
    fetchImpl: async (_url, init) => {
      postCalls += 1
      return await new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const abortErr = new Error('aborted')
          abortErr.name = 'AbortError'
          reject(abortErr)
        })
      })
    },
  })

  await assert.rejects(
    () => postClient.post('/scenarios', { name: 'Trial A' }),
    (err) => err.kind === 'timeout' && err.retryable === false
  )
  assert.equal(postCalls, 1)
})

test('zero rows from Supabase returns explicit empty state without error or fallback rows', async () => {
  const rowSchema = z.object({ id: z.string(), name: z.string() })
  const supabase = adapters.createSupabaseAdapter({
    config: {
      url: 'https://proj.supabase.co',
      anonKey: 'anon-key-valid',
      configured: true,
      missingKeys: [],
    },
    fetchImpl: async () =>
      new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  })

  const state = await supabase.selectRows('scenarios', rowSchema)
  assert.equal(state.status, 'empty')
  assert.deepEqual(state.data, [])
  assert.equal(state.error, null)
  assert.equal(typeof state.lastUpdatedAt, 'number')
})

test('failed save never retries POST and never returns a fabricated identifier', async () => {
  let postAttempts = 0
  const rowSchema = z.object({ id: z.string(), name: z.string() })
  const supabase = adapters.createSupabaseAdapter({
    config: {
      url: 'https://proj.supabase.co',
      anonKey: 'anon-key-valid',
      configured: true,
      missingKeys: [],
    },
    fetchImpl: async () => {
      postAttempts += 1
      return new Response(
        JSON.stringify({ error: 'Database write unavailable.', code: 'SERVICE_UNAVAILABLE' }),
        {
          status: 503,
          headers: { 'content-type': 'application/json' },
        }
      )
    },
  })

  await assert.rejects(
    () => supabase.insertRow('scenarios', { name: 'Phase II' }, rowSchema),
    (err) => {
      assert.ok(adapters.isAdapterError(err))
      assert.equal(err.kind, 'unavailable')
      assert.equal(err.status, 503)
      assert.equal(err.retryable, false)
      return true
    }
  )
  assert.equal(postAttempts, 1)

  const unconfirmedSupabase = adapters.createSupabaseAdapter({
    config: {
      url: 'https://proj.supabase.co',
      anonKey: 'anon-key-valid',
      configured: true,
      missingKeys: [],
    },
    fetchImpl: async () =>
      new Response(JSON.stringify([]), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
  })

  await assert.rejects(
    () => unconfirmedSupabase.insertRow('scenarios', { name: 'Phase II' }, rowSchema),
    (err) => err.code === 'SAVE_NOT_CONFIRMED'
  )
})

test('unavailable CSV export throws typed EXPORT_EMPTY error and valid rows serialize cleanly', () => {
  assert.throws(
    () => exportUtils.buildCsvContent([]),
    (err) => err.kind === 'unavailable' && err.code === 'EXPORT_EMPTY'
  )
  assert.throws(
    () => exportUtils.buildCsvContent([{}]),
    (err) => err.kind === 'unavailable' && err.code === 'EXPORT_EMPTY'
  )

  const csv = exportUtils.buildCsvContent([
    { compound: 'NX-101, alpha', score: 0, note: 'quote "test"' },
  ])
  assert.equal(csv, 'compound,score,note\n"NX-101, alpha",0,"quote ""test"""')
})

test('basic Supabase auth requires only VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY with sb_publishable_* support', async () => {
  const publishableKey = 'sb_publishable_1234567890abcdef1234567890'
  const minimalProdConfig = adapters.buildAppConfig({
    PROD: true,
    VITE_SUPABASE_URL: 'https://proj.supabase.co',
    VITE_SUPABASE_ANON_KEY: publishableKey,
  })

  assert.equal(minimalProdConfig.supabase.configured, true)
  assert.equal(minimalProdConfig.supabase.keyType, 'publishable')
  assert.deepEqual(minimalProdConfig.supabase.missingKeys, [])
  assert.equal(minimalProdConfig.supabaseGoogleEnabled, false)
  assert.equal(minimalProdConfig.nodeApiBaseUrl, null)
  assert.equal(minimalProdConfig.socketUrl, null)
  assert.deepEqual(minimalProdConfig.issues, [])

  // Google OAuth enables only when explicitly set to 'true' AND Supabase is configured
  const googleEnabledConfig = adapters.buildAppConfig({
    PROD: true,
    VITE_SUPABASE_URL: 'https://proj.supabase.co',
    VITE_SUPABASE_ANON_KEY: publishableKey,
    VITE_SUPABASE_GOOGLE_ENABLED: 'true',
  })
  assert.equal(googleEnabledConfig.supabaseGoogleEnabled, true)

  // Modern sb_publishable_* key must be passed via apikey header, NOT Authorization Bearer JWT
  let capturedHeaders = null
  const supabase = adapters.createSupabaseAdapter({
    config: minimalProdConfig.supabase,
    fetchImpl: async (_url, init) => {
      capturedHeaders = new Headers(init?.headers)
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    },
  })
  const result = await supabase.selectRows('projects', z.object({ id: z.string() }))
  assert.equal(result.status, 'empty')
  assert.equal(capturedHeaders.get('apikey'), publishableKey)
  assert.equal(capturedHeaders.get('authorization'), null)
})

test('frontend config explicitly rejects sb_secret_* and service_role JWT keys', () => {
  const secretKeyConfig = adapters.buildAppConfig({
    PROD: true,
    VITE_SUPABASE_URL: 'https://proj.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'sb_secret_should_never_be_in_vite_123456',
  })
  assert.equal(secretKeyConfig.supabase.configured, false)
  assert.equal(secretKeyConfig.supabase.keyType, 'invalid')
  assert.ok(secretKeyConfig.supabase.missingKeys.includes('VITE_SUPABASE_ANON_KEY'))
  assert.ok(secretKeyConfig.issues.some((issue) => issue.includes('sb_secret_')))

  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({ role: 'service_role', iss: 'supabase' })).toString('base64url')
  const serviceJwt = `${header}.${payload}.signature`

  const serviceRoleConfig = adapters.buildAppConfig({
    PROD: true,
    VITE_SUPABASE_URL: 'https://proj.supabase.co',
    VITE_SUPABASE_ANON_KEY: serviceJwt,
  })
  assert.equal(serviceRoleConfig.supabase.configured, false)
  assert.equal(serviceRoleConfig.supabase.keyType, 'invalid')
  assert.ok(serviceRoleConfig.issues.some((issue) => issue.includes('service_role')))
})

test('optional Node API stays disabled unless VITE_NODE_API_URL is explicitly configured and reports its own missing key', async () => {
  const devUnset = adapters.buildAppConfig({ PROD: false })
  assert.equal(devUnset.nodeApiBaseUrl, null)

  const prodUnset = adapters.buildAppConfig({ PROD: true })
  assert.equal(prodUnset.nodeApiBaseUrl, null)

  const prodLoopback = adapters.buildAppConfig({
    PROD: true,
    VITE_NODE_API_URL: 'http://localhost:4000/api',
  })
  assert.equal(prodLoopback.nodeApiBaseUrl, null)
  assert.ok(prodLoopback.issues.some((issue) => issue.includes('VITE_NODE_API_URL')))

  const prodConfigured = adapters.buildAppConfig({
    PROD: true,
    VITE_NODE_API_URL: 'https://node.nexacliniq.test/api/',
  })
  assert.equal(prodConfigured.nodeApiBaseUrl, 'https://node.nexacliniq.test/api')

  const unconfiguredNodeClient = adapters.createHttpClient({
    baseUrl: prodUnset.nodeApiBaseUrl,
    serviceLabel: 'NexaCliniQ Platform API',
    missingConfigKeys: ['VITE_NODE_API_URL'],
  })
  await assert.rejects(
    () => unconfiguredNodeClient.get('/strategies'),
    (err) => err.kind === 'missing_config' && err.missingKeys.includes('VITE_NODE_API_URL')
  )
})


