-- =============================================================================
-- NexaCliniQ Read-Only Supabase Database Verification Script
-- File:    supabase/verify_schema.sql
-- Purpose: Inspects an existing or fresh Supabase PostgreSQL project WITHOUT
--          modifying any schema, data, roles, or storage objects.
--          Run in Supabase SQL Editor or via:
--            psql "$DATABASE_URL" -f supabase/verify_schema.sql
-- Safety:  STRICTLY READ-ONLY (SELECT queries only; zero DDL or DML).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Extensions, Schemas, and Custom Enums
-- -----------------------------------------------------------------------------
WITH expected_items(kind, object_name) AS (
  VALUES
    ('extension', 'pgcrypto'),
    ('schema',    'public'),
    ('schema',    'app_private'),
    ('schema',    'legacy'),
    ('enum',      'app_private.app_role')
)
SELECT
  e.kind,
  e.object_name,
  CASE e.kind
    WHEN 'extension' THEN EXISTS (
      SELECT 1 FROM pg_extension WHERE extname = e.object_name
    )
    WHEN 'schema' THEN EXISTS (
      SELECT 1 FROM information_schema.schemata WHERE schema_name = e.object_name
    )
    WHEN 'enum' THEN EXISTS (
      SELECT 1
      FROM pg_type t
      JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname || '.' || t.typname = e.object_name
        AND t.typtype = 'e'
    )
  END AS exists_in_db
FROM expected_items e
ORDER BY e.kind, e.object_name;

-- -----------------------------------------------------------------------------
-- 2. Expected Tables, RLS Status, and Anon Privilege Audit
--    (anon_has_any_privilege MUST be false on every workspace/private table)
-- -----------------------------------------------------------------------------
WITH expected_tables(schema_name, table_name, migration) AS (
  VALUES
    ('app_private', 'user_roles',             '001/002'),
    ('public',      'profiles',               '001/002'),
    ('public',      'projects',               '001/002'),
    ('public',      'scenarios',              '001/002'),
    ('public',      'scenario_revisions',     '001/002'),
    ('public',      'run_history',            '001/002'),
    ('public',      'notes',                  '001/002'),
    ('public',      'tags',                   '001/002'),
    ('public',      'scenario_tags',          '001/002'),
    ('public',      'run_history_tags',       '001/002'),
    ('public',      'report_metadata',        '001/002'),
    ('public',      'audit_events',           '001/002'),
    ('legacy',      'import_batches',         '001/002'),
    ('legacy',      'legacy_records',         '001/002'),
    ('legacy',      'quarantine_items',       '001/002'),
    ('public',      'risk_register_items',    '006'),
    ('public',      'roadmap_milestones',     '006'),
    ('public',      'compound_comparisons',   '006'),
    ('public',      'contact_subscriptions',  '006')
)
SELECT
  et.migration,
  et.schema_name || '.' || et.table_name AS table_fqn,
  (c.oid IS NOT NULL) AS exists_in_db,
  COALESCE(c.relrowsecurity, false) AS rls_enabled,
  COALESCE(c.relforcerowsecurity, false) AS rls_forced,
  CASE
    WHEN c.oid IS NULL THEN NULL
    ELSE (
      has_table_privilege('anon', c.oid, 'SELECT')
      OR has_table_privilege('anon', c.oid, 'INSERT')
      OR has_table_privilege('anon', c.oid, 'UPDATE')
      OR has_table_privilege('anon', c.oid, 'DELETE')
    )
  END AS anon_has_any_privilege,
  CASE
    WHEN c.oid IS NULL THEN NULL
    ELSE (
      SELECT count(*)::int
      FROM pg_policies p
      WHERE p.schemaname = et.schema_name
        AND p.tablename = et.table_name
    )
  END AS policy_count
FROM expected_tables et
LEFT JOIN pg_namespace n ON n.nspname = et.schema_name
LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = et.table_name AND c.relkind = 'r'
ORDER BY et.migration, et.schema_name, et.table_name;

-- -----------------------------------------------------------------------------
-- 3. Expected Views & security_invoker Verification
-- -----------------------------------------------------------------------------
WITH expected_views(schema_name, view_name, migration) AS (
  VALUES
    ('public', 'project_summary_v',            '003'),
    ('public', 'scenario_latest_revision_v',   '003'),
    ('public', 'run_history_summary_v',        '003'),
    ('public', 'financial_revision_history_v', '005')
)
SELECT
  ev.migration,
  ev.schema_name || '.' || ev.view_name AS view_fqn,
  (c.oid IS NOT NULL) AS exists_in_db,
  CASE
    WHEN c.oid IS NULL THEN NULL
    ELSE COALESCE('security_invoker=true' = ANY(c.reloptions), false)
  END AS security_invoker_enabled,
  CASE
    WHEN c.oid IS NULL THEN NULL
    ELSE has_table_privilege('anon', c.oid, 'SELECT')
  END AS anon_can_select,
  CASE
    WHEN c.oid IS NULL THEN NULL
    ELSE has_table_privilege('authenticated', c.oid, 'SELECT')
  END AS authenticated_can_select
FROM expected_views ev
LEFT JOIN pg_namespace n ON n.nspname = ev.schema_name
LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = ev.view_name AND c.relkind = 'v'
ORDER BY ev.migration, ev.view_name;

-- -----------------------------------------------------------------------------
-- 4. Expected Functions / RPCs, Security Mode, search_path, & Execute Grants
-- -----------------------------------------------------------------------------
WITH expected_functions(schema_name, fn_name, migration) AS (
  VALUES
    ('app_private', 'set_updated_at',                    '001'),
    ('app_private', 'current_user_role',                 '001'),
    ('app_private', 'is_admin',                          '001'),
    ('app_private', 'has_role',                          '001'),
    ('app_private', 'guard_profile_immutable_cols',      '001'),
    ('app_private', 'handle_new_user',                   '001'),
    ('app_private', 'guard_owner_immutable',             '001'),
    ('app_private', 'prevent_revision_mutation',         '001'),
    ('app_private', 'guard_run_history_verification',    '001'),
    ('app_private', 'prevent_audit_mutation',            '001'),
    ('public',      'save_scenario_with_revision',       '003'),
    ('public',      'archive_project',                   '003'),
    ('public',      'assign_user_role',                  '003'),
    ('public',      'record_verified_run',               '003'),
    ('public',      'log_audit_event',                   '003'),
    ('public',      'get_my_role',                       '004'),
    ('public',      'financial_currency_decimals',       '005'),
    ('public',      'calculate_npv_simple_annual',       '005'),
    ('public',      'calculate_npv_legacy_ramp',         '005'),
    ('public',      'save_financial_scenario_revision',  '005'),
    ('public',      'duplicate_financial_scenario',      '005'),
    ('public',      'archive_financial_scenario',        '005'),
    ('public',      'admin_workspace_overview',          '006'),
    ('public',      'admin_list_profiles',               '006')
)
SELECT
  ef.migration,
  ef.schema_name || '.' || ef.fn_name AS function_fqn,
  (p.oid IS NOT NULL) AS exists_in_db,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_config,
  CASE
    WHEN p.oid IS NULL THEN NULL
    ELSE has_function_privilege('anon', p.oid, 'EXECUTE')
  END AS anon_can_execute,
  CASE
    WHEN p.oid IS NULL THEN NULL
    ELSE has_function_privilege('authenticated', p.oid, 'EXECUTE')
  END AS authenticated_can_execute,
  CASE
    WHEN p.oid IS NULL THEN NULL
    ELSE has_function_privilege('service_role', p.oid, 'EXECUTE')
  END AS service_role_can_execute
FROM expected_functions ef
LEFT JOIN pg_namespace n ON n.nspname = ef.schema_name
LEFT JOIN pg_proc p ON p.pronamespace = n.oid AND p.proname = ef.fn_name
ORDER BY ef.migration, ef.schema_name, ef.fn_name;

-- -----------------------------------------------------------------------------
-- 5. Expected Triggers (Immutability, Updated-At, Auth Provisioning, Audit)
-- -----------------------------------------------------------------------------
WITH expected_triggers(schema_name, table_name, trigger_name, migration) AS (
  VALUES
    ('app_private', 'user_roles',           'trg_user_roles_updated_at',              '001'),
    ('public',      'profiles',             'trg_profiles_immutable',                 '001'),
    ('public',      'profiles',             'trg_profiles_updated_at',                '001'),
    ('auth',        'users',                'on_auth_user_created',                   '001'),
    ('public',      'projects',             'trg_projects_owner_immutable',           '001'),
    ('public',      'projects',             'trg_projects_updated_at',                '001'),
    ('public',      'scenarios',            'trg_scenarios_owner_immutable',          '001'),
    ('public',      'scenarios',            'trg_scenarios_updated_at',               '001'),
    ('public',      'scenario_revisions',   'trg_scenario_revisions_immutable',       '001'),
    ('public',      'run_history',          'trg_run_history_verification_guard',     '001'),
    ('public',      'run_history',          'trg_run_history_updated_at',             '001'),
    ('public',      'notes',                'trg_notes_owner_immutable',              '001'),
    ('public',      'notes',                'trg_notes_updated_at',                   '001'),
    ('public',      'report_metadata',      'trg_report_metadata_owner_immutable',    '001'),
    ('public',      'report_metadata',      'trg_report_metadata_updated_at',         '001'),
    ('public',      'audit_events',         'trg_audit_events_append_only',           '001'),
    ('public',      'risk_register_items',  'trg_risk_register_owner_immutable',      '006'),
    ('public',      'risk_register_items',  'trg_risk_register_updated_at',           '006'),
    ('public',      'roadmap_milestones',   'trg_roadmap_milestones_owner_immutable', '006'),
    ('public',      'roadmap_milestones',   'trg_roadmap_milestones_updated_at',      '006'),
    ('public',      'compound_comparisons', 'trg_compound_comparisons_owner_immutable','006'),
    ('public',      'compound_comparisons', 'trg_compound_comparisons_updated_at',    '006')
)
SELECT
  et.migration,
  et.schema_name || '.' || et.table_name AS table_fqn,
  et.trigger_name,
  (t.oid IS NOT NULL) AS exists_in_db,
  CASE WHEN t.oid IS NOT NULL THEN (t.tgenabled <> 'D') ELSE NULL END AS trigger_enabled
FROM expected_triggers et
LEFT JOIN pg_namespace n ON n.nspname = et.schema_name
LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = et.table_name
LEFT JOIN pg_trigger t ON t.tgrelid = c.oid AND t.tgname = et.trigger_name AND NOT t.tgisinternal
ORDER BY et.migration, et.schema_name, et.table_name, et.trigger_name;

-- -----------------------------------------------------------------------------
-- 6. Expected RLS Policies Across public, app_private, and storage.objects
-- -----------------------------------------------------------------------------
WITH expected_policies(schema_name, table_name, policy_name, migration) AS (
  VALUES
    ('app_private', 'user_roles',           'user_roles_service_role_all',           '002'),
    ('public',      'profiles',             'profiles_select_own_or_admin',          '002'),
    ('public',      'profiles',             'profiles_insert_own',                   '002'),
    ('public',      'profiles',             'profiles_update_own',                   '002'),
    ('public',      'projects',             'projects_select_own_or_admin',          '002'),
    ('public',      'projects',             'projects_insert_own',                   '002'),
    ('public',      'projects',             'projects_update_own',                   '002'),
    ('public',      'projects',             'projects_delete_own',                   '002'),
    ('public',      'scenarios',            'scenarios_select_own_or_admin',         '002'),
    ('public',      'scenarios',            'scenarios_insert_own',                  '002'),
    ('public',      'scenarios',            'scenarios_update_own',                  '002'),
    ('public',      'scenarios',            'scenarios_delete_own',                  '002'),
    ('public',      'scenario_revisions',   'scenario_revisions_select_own_or_admin','002'),
    ('public',      'scenario_revisions',   'scenario_revisions_insert_own',         '002'),
    ('public',      'run_history',          'run_history_select_own_or_admin',       '002'),
    ('public',      'run_history',          'run_history_insert_own_unverified',     '002'),
    ('public',      'run_history',          'run_history_update_own',                '002'),
    ('public',      'run_history',          'run_history_delete_own_unverified',     '002'),
    ('public',      'notes',                'notes_select_own_or_admin',             '002'),
    ('public',      'notes',                'notes_insert_own',                      '002'),
    ('public',      'notes',                'notes_update_own',                      '002'),
    ('public',      'notes',                'notes_delete_own',                      '002'),
    ('public',      'tags',                 'tags_select_own_or_admin',              '002'),
    ('public',      'tags',                 'tags_insert_own',                       '002'),
    ('public',      'tags',                 'tags_update_own',                       '002'),
    ('public',      'tags',                 'tags_delete_own',                       '002'),
    ('public',      'scenario_tags',        'scenario_tags_select_own_or_admin',     '002'),
    ('public',      'scenario_tags',        'scenario_tags_insert_own',              '002'),
    ('public',      'scenario_tags',        'scenario_tags_delete_own',              '002'),
    ('public',      'run_history_tags',     'run_history_tags_select_own_or_admin',  '002'),
    ('public',      'run_history_tags',     'run_history_tags_insert_own',           '002'),
    ('public',      'run_history_tags',     'run_history_tags_delete_own',           '002'),
    ('public',      'report_metadata',      'report_metadata_select_own_or_admin',   '002'),
    ('public',      'report_metadata',      'report_metadata_insert_own',            '002'),
    ('public',      'report_metadata',      'report_metadata_update_own',            '002'),
    ('public',      'report_metadata',      'report_metadata_delete_own',            '002'),
    ('public',      'audit_events',         'audit_events_select_own_or_admin',      '002'),
    ('storage',     'objects',              'reports_storage_select_own_or_admin',   '002'),
    ('storage',     'objects',              'reports_storage_insert_own',            '002'),
    ('storage',     'objects',              'reports_storage_update_own',            '002'),
    ('storage',     'objects',              'reports_storage_delete_own',            '002'),
    ('public',      'risk_register_items',  'risk_register_select_own_or_admin',     '006'),
    ('public',      'risk_register_items',  'risk_register_insert_own',              '006'),
    ('public',      'risk_register_items',  'risk_register_update_own',              '006'),
    ('public',      'risk_register_items',  'risk_register_delete_own',              '006'),
    ('public',      'roadmap_milestones',   'roadmap_milestones_select_own_or_admin','006'),
    ('public',      'roadmap_milestones',   'roadmap_milestones_insert_own',         '006'),
    ('public',      'roadmap_milestones',   'roadmap_milestones_update_own',         '006'),
    ('public',      'roadmap_milestones',   'roadmap_milestones_delete_own',         '006'),
    ('public',      'compound_comparisons', 'compound_comparisons_select_own_or_admin','006'),
    ('public',      'compound_comparisons', 'compound_comparisons_insert_own',       '006'),
    ('public',      'compound_comparisons', 'compound_comparisons_update_own',       '006'),
    ('public',      'compound_comparisons', 'compound_comparisons_delete_own',       '006'),
    ('public',      'contact_subscriptions','contact_subscriptions_select_admin_only','006')
)
SELECT
  ep.migration,
  ep.schema_name || '.' || ep.table_name AS table_fqn,
  ep.policy_name,
  (p.policyname IS NOT NULL) AS exists_in_db,
  p.cmd AS policy_command,
  p.roles AS policy_roles,
  (p.qual IS NOT NULL) AS has_using_expr,
  (p.with_check IS NOT NULL) AS has_with_check_expr
FROM expected_policies ep
LEFT JOIN pg_policies p
  ON p.schemaname = ep.schema_name
 AND p.tablename = ep.table_name
 AND p.policyname = ep.policy_name
ORDER BY ep.migration, ep.schema_name, ep.table_name, ep.policy_name;

-- -----------------------------------------------------------------------------
-- 7. Private Storage Bucket Check ('reports' MUST be public = false)
-- -----------------------------------------------------------------------------
SELECT
  b.id,
  b.name,
  b.public AS is_public_should_be_false,
  b.file_size_limit,
  b.allowed_mime_types,
  b.created_at
FROM storage.buckets b
WHERE b.id = 'reports';

-- -----------------------------------------------------------------------------
-- 8. Existing Supabase Migration History (if managed via Supabase CLI)
-- -----------------------------------------------------------------------------
SELECT
  CASE
    WHEN to_regclass('supabase_migrations.schema_migrations') IS NOT NULL
      THEN 'supabase_migrations.schema_migrations table present (inspect with SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version;)'
    ELSE 'supabase_migrations.schema_migrations table not present yet (fresh project or SQL-Editor-applied migrations)'
  END AS migration_tracker_status;
