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
const selfRoleSql = read('supabase/migrations/20261223000004_auth_self_role_rpc.sql')
const financialRpcSql = read('supabase/migrations/20261223000005_financial_npv_rpc.sql')
const planningCrudSql = read('supabase/migrations/20261223000006_planning_crud_and_intake.sql')
const allSchemaSql = `${coreSql}\n${planningCrudSql}`
const allRlsSql = `${rlsSql}\n${planningCrudSql}`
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
  'risk_register_items',
  'roadmap_milestones',
  'compound_comparisons',
  'contact_subscriptions',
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
    '20261223000004_auth_self_role_rpc.sql',
    '20261223000005_financial_npv_rpc.sql',
    '20261223000006_planning_crud_and_intake.sql',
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
    const match = allSchemaSql.match(re)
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
    assert.match(allRlsSql, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY;`))
  }
  for (const table of INTERNAL_AND_LEGACY_TABLES) {
    assert.match(allRlsSql, new RegExp(`ALTER TABLE ${table.replace('.', '\\.')} ENABLE ROW LEVEL SECURITY;`))
  }

  const rlsCodeOnly = allRlsSql.replace(/--.*$/gm, '')
  assert.match(rlsCodeOnly, /FROM PUBLIC, anon, authenticated;/)
  assert.doesNotMatch(rlsCodeOnly, /GRANT .* TO anon\b/i, 'anon must receive zero workspace grants')
  assert.doesNotMatch(rlsCodeOnly, /CREATE POLICY[\s\S]*?\bTO anon\b/i, 'no policy should grant workspace access to anon')
  assert.doesNotMatch(rlsCodeOnly, /TO authenticated[\s\S]{0,120}USING \(true\)/i, 'no broad USING (true) policy for authenticated')
})

test('every UPDATE policy enforces both USING and WITH CHECK, and storage bucket is private and owner-scoped', () => {
  const updatePolicies = [...allRlsSql.matchAll(/CREATE POLICY\s+(\w+)[\s\S]*?FOR UPDATE[\s\S]*?;/g)]
  assert.ok(updatePolicies.length >= 9, 'expected explicit UPDATE policies')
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

  const allSql = `${coreSql}\n${viewsRpcSql}\n${selfRoleSql}\n${planningCrudSql}`
  const definerFns = [...allSql.matchAll(/SECURITY DEFINER([\s\S]{0,160}?)AS \$\$/g)]
  assert.ok(definerFns.length >= 9, 'expected protected SECURITY DEFINER helper and RPC functions')
  for (const match of definerFns) {
    assert.match(match[1], /SET search_path = ''/, 'every SECURITY DEFINER function must set search_path = empty')
  }

  // Self-role lookup RPC revoked from PUBLIC and anon, granted only to authenticated + service_role
  assert.match(selfRoleSql, /REVOKE ALL ON FUNCTION public\.get_my_role\(\) FROM PUBLIC, anon;/)
  assert.match(selfRoleSql, /GRANT EXECUTE ON FUNCTION public\.get_my_role\(\) TO authenticated, service_role;/)
  assert.match(selfRoleSql, /app_private\.current_user_role\(\)/)

  // Service-role-only RPCs revoked from anon and authenticated
  for (const fn of ['assign_user_role', 'record_verified_run', 'log_audit_event']) {
    assert.match(viewsRpcSql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([\\s\\S]*?FROM PUBLIC, anon, authenticated;`))
  }
})

test('TypeScript Database types match all exposed tables, views, and RPCs', () => {
  for (const table of EXPOSED_TABLES) {
    assert.match(typesTs, new RegExp(`\\b${table}:\\s*\\{\\s*Row:`))
  }
  for (const view of ['project_summary_v', 'scenario_latest_revision_v', 'run_history_summary_v', 'financial_revision_history_v']) {
    assert.match(typesTs, new RegExp(`\\b${view}:\\s*\\{\\s*Row:`))
  }
  assert.match(financialRpcSql, /CREATE OR REPLACE VIEW public\.financial_revision_history_v\s+WITH \(security_invoker = true\)/)
  assert.match(financialRpcSql, /REVOKE ALL ON TABLE public\.financial_revision_history_v FROM PUBLIC, anon;/)
  assert.match(financialRpcSql, /CONCURRENT_EDIT:/)
  for (const rpc of [
    'get_my_role',
    'financial_currency_decimals',
    'calculate_npv_simple_annual',
    'calculate_npv_legacy_ramp',
    'save_financial_scenario_revision',
    'duplicate_financial_scenario',
    'archive_financial_scenario',
    'save_scenario_with_revision',
    'archive_project',
    'assign_user_role',
    'record_verified_run',
    'log_audit_event',
    'admin_workspace_overview',
    'admin_list_profiles',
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

test('migrations avoid PostgreSQL runtime traps and verify_schema.sql is strictly read-only', () => {
  // admin_list_profiles must join auth.users rather than referencing nonexistent public.profiles.email
  assert.doesNotMatch(planningCrudSql, /\bp\.email\b/)
  assert.match(planningCrudSql, /LEFT JOIN auth\.users u\s+ON u\.id = p\.id/)

  // Composite FKs with NOT NULL owner_id must scope ON DELETE SET NULL to (project_id)
  const scopedSetNulls = [...planningCrudSql.matchAll(/ON DELETE SET NULL \(project_id\)/g)]
  assert.equal(scopedSetNulls.length, 3, 'expected 3 column-scoped ON DELETE SET NULL (project_id) FKs in migration 006')

  // assign_user_role avoids PL/pgSQL OUT parameter ambiguity on user_id
  assert.match(viewsRpcSql, /ON CONFLICT ON CONSTRAINT user_roles_pkey DO UPDATE/)

  // Every CREATE POLICY in 002 and 006 is guarded by DROP POLICY IF EXISTS for idempotency
  const policyCount = [...allRlsSql.matchAll(/CREATE POLICY\s+\w+/g)].length
  const dropPolicyCount = [...allRlsSql.matchAll(/DROP POLICY IF EXISTS\s+\w+/g)].length
  assert.equal(dropPolicyCount, policyCount, 'every CREATE POLICY must have a matching DROP POLICY IF EXISTS')

  // Read-only verification script contains zero DDL/DML statements
  const verifySql = read('supabase/verify_schema.sql')
  const verifyCodeOnly = verifySql.replace(/--.*$/gm, '').replace(/'(?:''|[^'])*'/g, "''")
  assert.doesNotMatch(
    verifyCodeOnly,
    /\b(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE)\b/i,
    'supabase/verify_schema.sql must be strictly read-only'
  )
  for (const table of EXPOSED_TABLES) {
    assert.match(verifySql, new RegExp(`'${table}'`), `verify_schema.sql missing check for ${table}`)
  }
  assert.match(verifySql, /'reports'/)
  assert.match(verifySql, /on_auth_user_created/)
  assert.match(verifySql, /pg_policies/)
  assert.match(verifySql, /pg_trigger/)
  assert.match(verifySql, /storage\.buckets/)
})

test('GitHub Actions Supabase migration workflow enforces manual dispatch, dry-run default, main-only apply, and read-only verification', () => {
  const wf = read('.github/workflows/supabase-migrations.yml')
  assert.match(wf, /workflow_dispatch:/)
  assert.doesNotMatch(wf, /^\s*pull_request:/m, 'migration workflow must never run on pull_request')
  assert.doesNotMatch(wf, /^\s*push:/m, 'migration workflow must never auto-run on push')
  assert.match(wf, /default:\s*"dry-run"/)
  assert.match(wf, /APPLY_PRODUCTION_MIGRATIONS/)
  assert.match(wf, /refs\/heads\/main/)
  assert.match(wf, /supabase\/setup-cli@/)
  assert.match(wf, /secrets\.SUPABASE_ACCESS_TOKEN/)
  assert.match(wf, /secrets\.SUPABASE_PROJECT_REF/)
  assert.match(wf, /secrets\.SUPABASE_DB_PASSWORD/)
  assert.match(wf, /supabase db push --dry-run/)
  assert.match(wf, /supabase db push --yes/)
  assert.match(wf, /\/database\/query\/read-only/)
  assert.doesNotMatch(wf, /supabase db reset/i, 'workflow must never reset the database')
  assert.doesNotMatch(wf, /--include-seed/i, 'workflow must never run seed.sql in production')
  assert.doesNotMatch(wf, /-f\s+supabase\/(?:seed|rollback)\.sql/i, 'workflow must never execute seed.sql or rollback.sql')
  assert.doesNotMatch(wf, /echo\s+[^\n]*(?:\$\{?SUPABASE_(?:ACCESS_TOKEN|DB_PASSWORD)|\$\{\{\s*secrets\.)/i, 'workflow must never print secret values')
})


