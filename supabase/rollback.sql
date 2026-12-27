-- Manual Rollback Script for NexaCliniQ Supabase Migrations
-- WARNING: DESTRUCTIVE — drops NexaCliniQ schemas, tables, views, RPCs, and storage policies.
-- DO NOT run against production without a verified pg_dump backup and explicit approval.
--
-- Recommended staging rollback workflow:
--   1. Export backup:  pg_dump --format=custom "$STAGING_DB_URL" > nexacliniq-pre-rollback.dump
--   2. Remove confirmation comment guard below OR run inside a transaction to inspect first.

BEGIN;

-- Storage policies (does not delete physical objects — empty bucket manually if required)
DROP POLICY IF EXISTS reports_storage_select_own_or_admin ON storage.objects;
DROP POLICY IF EXISTS reports_storage_insert_own ON storage.objects;
DROP POLICY IF EXISTS reports_storage_update_own ON storage.objects;
DROP POLICY IF EXISTS reports_storage_delete_own ON storage.objects;

-- RPCs & Views (20261223000006 + 20261223000005 + 20261223000004 + 20261223000003)
DROP FUNCTION IF EXISTS public.admin_list_profiles(INTEGER, INTEGER);
DROP FUNCTION IF EXISTS public.admin_workspace_overview();
DROP VIEW IF EXISTS public.financial_revision_history_v;
DROP FUNCTION IF EXISTS public.archive_financial_scenario(UUID);
DROP FUNCTION IF EXISTS public.duplicate_financial_scenario(UUID, TEXT, UUID, TEXT);
DROP FUNCTION IF EXISTS public.save_financial_scenario_revision(UUID, UUID, TEXT, TEXT, TEXT, JSONB, TEXT, INTEGER, TEXT);
DROP FUNCTION IF EXISTS public.calculate_npv_legacy_ramp(TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, INTEGER);
DROP FUNCTION IF EXISTS public.calculate_npv_simple_annual(TEXT, NUMERIC, NUMERIC[], NUMERIC);
DROP FUNCTION IF EXISTS public.financial_currency_decimals(TEXT);
DROP FUNCTION IF EXISTS public.get_my_role();
DROP FUNCTION IF EXISTS public.log_audit_event(UUID, UUID, TEXT, TEXT, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, JSONB);
DROP FUNCTION IF EXISTS public.record_verified_run(UUID, UUID, UUID, TEXT, JSONB, DOUBLE PRECISION, TEXT, TEXT, TEXT, UUID, JSONB, JSONB, JSONB, JSONB, JSONB, TEXT);
DROP FUNCTION IF EXISTS public.assign_user_role(UUID, app_private.app_role, UUID, TEXT);
DROP FUNCTION IF EXISTS public.archive_project(UUID);
DROP FUNCTION IF EXISTS public.save_scenario_with_revision(UUID, UUID, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT);

-- Views (20261223000003)
DROP VIEW IF EXISTS public.run_history_summary_v;
DROP VIEW IF EXISTS public.scenario_latest_revision_v;
DROP VIEW IF EXISTS public.project_summary_v;

-- Auth trigger
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

-- Public workspace tables (dependency order)
DROP TABLE IF EXISTS public.contact_subscriptions;
DROP TABLE IF EXISTS public.compound_comparisons;
DROP TABLE IF EXISTS public.roadmap_milestones;
DROP TABLE IF EXISTS public.risk_register_items;
DROP TABLE IF EXISTS public.audit_events;
DROP TABLE IF EXISTS public.report_metadata;
DROP TABLE IF EXISTS public.run_history_tags;
DROP TABLE IF EXISTS public.scenario_tags;
DROP TABLE IF EXISTS public.tags;
DROP TABLE IF EXISTS public.notes;
DROP TABLE IF EXISTS public.run_history;
DROP TABLE IF EXISTS public.scenario_revisions;
DROP TABLE IF EXISTS public.scenarios;
DROP TABLE IF EXISTS public.projects;
DROP TABLE IF EXISTS public.profiles;

-- Protected internal & legacy quarantine schemas
DROP SCHEMA IF EXISTS legacy CASCADE;
DROP SCHEMA IF EXISTS app_private CASCADE;

COMMIT;
