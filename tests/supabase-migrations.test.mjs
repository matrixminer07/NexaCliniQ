import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const MIGRATIONS_DIR = path.join(ROOT, 'supabase/migrations')

function read(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8')
}

const migrationFiles = readdirSync(MIGRATIONS_DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort()

const coreSql = read('supabase/migrations/20261223000001_core_schema.sql')
const rlsSql = read('supabase/migrations/20261223000002_rls_grants_and_storage.sql')
const viewsRpcSql = read('supabase/migrations/20261223000003_views_and_rpcs.sql')
const seedSql = read('supabase/seed.sql')
const testSql = read('supabase/tests/rls_and_constraints.sql')
const rollbackSql = read('supabase/rollback.sql')
const typesTs = read('frontend/src/types/supabase.ts')

const EXPOSED_TABLES = [
  'profiles',
  'projects',
  'scenarios',
  'scenario_revisions',
  'run_history',
  'notes',
  'tags',
  'scenario_tags',
  'run_history_tags',
  'report_metadata',
  'audit_events',
]

const INTERNAL_AND_LEGACY_TABLES = [
  'app_private.user_roles',
  'legacy.import_batches',
  'legacy.legacy_records',
  'legacy.quarantine_items',
]

test('versioned migrations are ordered and transaction-wrapped', () => {
  assert.deepEqual(migrationFiles, [
    '20261223000001_core_schema.sql',
    '20261223000002_rls_grants_and_storage.sql',
    '20261223000003_views_and_rpcs.sql',
  ])
  for (const file of migrationFiles) {
    const sql = read(`supabase/migrations/${file}`)
    assert.match(sql, /^\s*(?:--.*\n)*BEGIN;/m, `${file} must start with BEGIN;`)
    assert.match(sql, /COMMIT;\s*$/, `${file} must end with COMMIT;`)
  }
})

test('roles are protected in app_private.user_roles and never stored on profiles', () => {
  assert.match(coreSql, /CREATE TABLE IF NOT EXISTS app_private\.user_roles/)
  assert.match(coreSql, /CREATE TYPE app_private\.app_role AS ENUM \('viewer', 'researcher', 'admin'\)/)

  const profilesBlockMatch = coreSql.match(/CREATE TABLE IF NOT EXISTS public\.profiles \(([\s\S]*?)\n\);/)
  assert.ok(profilesBlockMatch, 'public.profiles table definition missing')
  assert.doesNotMatch(profilesBlockMatch[1], /\brole\b/i, 'public.profiles must not contain a role column')
  const profilesTypeMatch = typesTs.match(/profiles:\s*\{\s*Row:\s*\{([\s\S]*?)\}/)
  assert.ok(profilesTypeMatch, 'TS profiles Row type missing')
  assert.doesNotMatch(profilesTypeMatch[1], /\brole\s*:/, 'TS profiles type must not contain a role column')

  assert.match(rlsSql, /REVOKE ALL ON TABLE app_private\.user_roles FROM PUBLIC, anon, authenticated;/)
  assert.match(rlsSql, /ALTER TABLE app_private\.user_roles ENABLE ROW LEVEL SECURITY;/)
})

test('core schema enforces UTC timestamps, schema_version, bounded text, idempotency keys, and composite owner FKs', () => {
  for (const table of EXPOSED_TABLES) {
    const re = new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table} \\(([\\s\\S]*?)\\n\\);`)
    const match = coreSql.match(re)
    assert.ok(match, `Missing table definition for public.${table}`)
    const block = match[1]
    assert.match(block, /schema_version\s+INTEGER NOT NULL DEFAULT 1 CHECK \(schema_version >= 1\)/, `${table} missing schema_version`)
    assert.match(block, /TIMESTAMPTZ NOT NULL DEFAULT timezone\('utc', now\(\)\)/, `${table} missing UTC timestamptz default`)
    if (/\bTEXT\b/.test(block)) {
      assert.match(block, /char_length\(/, `${table} missing bounded text CHECK constraint`)
    }
  }

  // Composite owner FKs prevent mismatched parent/child ownership
  assert.match(coreSql, /FOREIGN KEY \(project_id, owner_id\)\s+REFERENCES public\.projects\(id, owner_id\)/)
  assert.match(coreSql, /FOREIGN KEY \(scenario_id, owner_id\)\s+REFERENCES public\.scenarios\(id, owner_id\)/)
  assert.match(coreSql, /FOREIGN KEY \(scenario_revision_id, owner_id\)\s+REFERENCES public\.scenario_revisions\(id, owner_id\)/)
  assert.match(coreSql, /FOREIGN KEY \(run_history_id, owner_id\)\s+REFERENCES public\.run_history\(id, owner_id\)/)
  assert.match(coreSql, /FOREIGN KEY \(tag_id, owner_id\)\s+REFERENCES public\.tags\(id, owner_id\)/)

  // Unique idempotency indexes
  for (const idx of [
    'uq_projects_owner_idempotency',
    'uq_scenarios_owner_idempotency',
    'uq_scenario_revisions_owner_idempotency',
    'uq_run_history_owner_idempotency',
    'uq_report_metadata_owner_idempotency',
    'uq_audit_events_idempotency',
  ]) {
    assert.match(coreSql, new RegExp(`CREATE UNIQUE INDEX IF NOT EXISTS ${idx}`))
  }

  // Immutable revisions + append-only audit + verified run guard
  assert.match(coreSql, /prevent_revision_mutation/)
  assert.match(coreSql, /prevent_audit_mutation/)
  assert.match(coreSql, /guard_run_history_verification/)
})

test('every exposed, internal, and legacy table enables RLS with zero anon workspace access', () => {
  for (const table of EXPOSED_TABLES) {
    assert.match(rlsSql, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY;`))
  }
  for (const table of INTERNAL_AND_LEGACY_TABLES) {
    assert.match(rlsSql, new RegExp(`ALTER TABLE ${table.replace('.', '\\.')} ENABLE ROW LEVEL SECURITY;`))
  }

  const rlsCodeOnly = rlsSql.replace(/--.*$/gm, '')
  assert.match(rlsCodeOnly, /FROM PUBLIC, anon, authenticated;/)
  assert.doesNotMatch(rlsCodeOnly, /GRANT .* TO anon\b/i, 'anon must receive zero workspace grants')
  assert.doesNotMatch(rlsCodeOnly, /CREATE POLICY[\s\S]*?\bTO anon\b/i, 'no policy should grant workspace access to anon')
  assert.doesNotMatch(rlsCodeOnly, /TO authenticated[\s\S]{0,120}USING \(true\)/i, 'no broad USING (true) policy for authenticated')
})

test('every UPDATE policy enforces both USING and WITH CHECK, and storage bucket is private and owner-scoped', () => {
  const updatePolicies = [...rlsSql.matchAll(/CREATE POLICY\s+(\w+)[\s\S]*?FOR UPDATE[\s\S]*?;/g)]
  assert.ok(updatePolicies.length >= 6, 'expected explicit UPDATE policies')
  for (const match of updatePolicies) {
    const [full, name] = match
    assert.match(full, /\bUSING\s*\(/, `UPDATE policy ${name} must check existing row via USING`)
    assert.match(full, /\bWITH CHECK\s*\(/, `UPDATE policy ${name} must check new row via WITH CHECK`)
  }

  // Private report bucket & owner folder prefix check
  assert.match(rlsSql, /'reports',\s*'reports',\s*false,/)
  assert.match(rlsSql, /\(storage\.foldername\(name\)\)\[1\] = auth\.uid\(\)::text/)
})

test('views use security_invoker and SECURITY DEFINER functions set empty search_path', () => {
  for (const view of ['project_summary_v', 'scenario_latest_revision_v', 'run_history_summary_v']) {
    const re = new RegExp(`CREATE OR REPLACE VIEW public\\.${view}\\s+WITH \\(security_invoker = true\\)`)
    assert.match(viewsRpcSql, re, `${view} must use security_invoker = true`)
  }

  const allSql = `${coreSql}\n${viewsRpcSql}`
  const definerFns = [...allSql.matchAll(/SECURITY DEFINER([\s\S]{0,160}?)AS \$\$/g)]
  assert.ok(definerFns.length >= 6, 'expected protected SECURITY DEFINER helper and RPC functions')
  for (const match of definerFns) {
    assert.match(match[1], /SET search_path = ''/, 'every SECURITY DEFINER function must set search_path = empty')
  }

  // Service-role-only RPCs revoked from anon and authenticated
  for (const fn of ['assign_user_role', 'record_verified_run', 'log_audit_event']) {
    assert.match(viewsRpcSql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([\\s\\S]*?FROM PUBLIC, anon, authenticated;`))
  }
})

test('TypeScript Database types match all exposed tables, views, and RPCs', () => {
  for (const table of EXPOSED_TABLES) {
    assert.match(typesTs, new RegExp(`\\b${table}:\\s*\\{\\s*Row:`))
  }
  for (const view of ['project_summary_v', 'scenario_latest_revision_v', 'run_history_summary_v']) {
    assert.match(typesTs, new RegExp(`\\b${view}:\\s*\\{\\s*Row:`))
  }
  for (const rpc of [
    'save_scenario_with_revision',
    'archive_project',
    'assign_user_role',
    'record_verified_run',
    'log_audit_event',
  ]) {
    assert.match(typesTs, new RegExp(`\\b${rpc}:\\s*\\{\\s*Args:`))
  }
})

test('seed fixtures, RLS test suite, and rollback cover anon, Alice, Bob, admin, and service_role', () => {
  assert.match(seedSql, /alice\.local@nexacliniq\.test/)
  assert.match(seedSql, /bob\.local@nexacliniq\.test/)
  assert.match(seedSql, /admin\.local@nexacliniq\.test/)
  assert.match(seedSql, /legacy\.quarantine_items/)

  assert.match(testSql, /SET LOCAL ROLE anon;/)
  assert.match(testSql, /SET LOCAL ROLE authenticated;/)
  assert.match(testSql, /SET LOCAL ROLE service_role;/)
  assert.match(testSql, /11111111-1111-4111-8111-111111111111/)
  assert.match(testSql, /22222222-2222-4222-8222-222222222222/)
  assert.match(testSql, /33333333-3333-4333-8333-333333333333/)
  assert.match(testSql, /ROLLBACK;\s*$/)

  assert.match(rollbackSql, /DROP SCHEMA IF EXISTS legacy CASCADE;/)
  assert.match(rollbackSql, /DROP SCHEMA IF EXISTS app_private CASCADE;/)
  for (const table of EXPOSED_TABLES) {
    assert.match(rollbackSql, new RegExp(`DROP TABLE IF EXISTS public\\.${table};`))
  }
})
