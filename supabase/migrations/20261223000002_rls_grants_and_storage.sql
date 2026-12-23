-- Migration: 20261223000002_rls_grants_and_storage.sql
-- Purpose: Enable RLS on every exposed table, revoke default privileges, grant
--          least-privilege action permissions, enforce owner policies (including
--          both USING and WITH CHECK on UPDATE), deny anonymous workspace access,
--          restrict roles/audit/verified results to trusted service_role, and
--          configure private owner-scoped report storage policies.

BEGIN;

-- =============================================================================
-- 1. Lock Down Schemas & Default Privileges
-- =============================================================================
REVOKE ALL ON SCHEMA app_private FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SCHEMA legacy FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA app_private TO authenticated, service_role;
GRANT USAGE ON SCHEMA legacy TO service_role;

-- Internal role store: zero direct client access
ALTER TABLE app_private.user_roles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE app_private.user_roles FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE app_private.user_roles TO service_role;

DROP POLICY IF EXISTS user_roles_service_role_all ON app_private.user_roles;
CREATE POLICY user_roles_service_role_all
  ON app_private.user_roles
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- Legacy quarantine tables: RLS enabled, service_role only (never exposed to clients)
ALTER TABLE legacy.import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE legacy.legacy_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE legacy.quarantine_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE legacy.import_batches, legacy.legacy_records, legacy.quarantine_items FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE legacy.import_batches, legacy.legacy_records, legacy.quarantine_items TO service_role;

-- Helper function execution grants
REVOKE ALL ON FUNCTION app_private.current_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.current_user_role() TO authenticated, service_role;

REVOKE ALL ON FUNCTION app_private.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.is_admin() TO authenticated, service_role;

REVOKE ALL ON FUNCTION app_private.has_role(app_private.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.has_role(app_private.app_role) TO authenticated, service_role;

-- =============================================================================
-- 2. Enable RLS & Revoke Default Privileges on ALL Exposed Public Tables
-- =============================================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scenarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scenario_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.run_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scenario_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.run_history_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.profiles,
  public.projects,
  public.scenarios,
  public.scenario_revisions,
  public.run_history,
  public.notes,
  public.tags,
  public.scenario_tags,
  public.run_history_tags,
  public.report_metadata,
  public.audit_events
FROM PUBLIC, anon, authenticated;

-- Trusted server role retains explicit full control (still bound by immutable/append-only triggers)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.profiles,
  public.projects,
  public.scenarios,
  public.run_history,
  public.notes,
  public.tags,
  public.scenario_tags,
  public.run_history_tags,
  public.report_metadata
TO service_role;

GRANT SELECT, INSERT, DELETE ON TABLE public.scenario_revisions TO service_role;
GRANT SELECT, INSERT ON TABLE public.audit_events TO service_role;

-- =============================================================================
-- 3. Minimum Grants for Authenticated Users (ZERO grants to anon)
-- =============================================================================
GRANT SELECT, INSERT, UPDATE ON TABLE public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.projects TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.scenarios TO authenticated;
GRANT SELECT, INSERT ON TABLE public.scenario_revisions TO authenticated; -- immutable: no UPDATE/DELETE
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.run_history TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.notes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tags TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.scenario_tags TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.run_history_tags TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.report_metadata TO authenticated;
GRANT SELECT ON TABLE public.audit_events TO authenticated; -- read own/admin only; writes via service_role only

-- =============================================================================
-- 4. Owner Policies (Explicit per-action; UPDATE enforces BOTH USING & WITH CHECK)
-- =============================================================================

-- 4.1 public.profiles
DROP POLICY IF EXISTS profiles_select_own_or_admin ON public.profiles;
CREATE POLICY profiles_select_own_or_admin
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (id = auth.uid() OR app_private.is_admin());

DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;
CREATE POLICY profiles_insert_own
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- 4.2 public.projects
DROP POLICY IF EXISTS projects_select_own_or_admin ON public.projects;
CREATE POLICY projects_select_own_or_admin
  ON public.projects
  FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid() OR app_private.is_admin());

DROP POLICY IF EXISTS projects_insert_own ON public.projects;
CREATE POLICY projects_insert_own
  ON public.projects
  FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS projects_update_own ON public.projects;
CREATE POLICY projects_update_own
  ON public.projects
  FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS projects_delete_own ON public.projects;
CREATE POLICY projects_delete_own
  ON public.projects
  FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid());

-- 4.3 public.scenarios
DROP POLICY IF EXISTS scenarios_select_own_or_admin ON public.scenarios;
CREATE POLICY scenarios_select_own_or_admin
  ON public.scenarios
  FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid() OR app_private.is_admin());

DROP POLICY IF EXISTS scenarios_insert_own ON public.scenarios;
CREATE POLICY scenarios_insert_own
  ON public.scenarios
  FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS scenarios_update_own ON public.scenarios;
CREATE POLICY scenarios_update_own
  ON public.scenarios
  FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS scenarios_delete_own ON public.scenarios;
CREATE POLICY scenarios_delete_own
  ON public.scenarios
  FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid());

-- 4.4 public.scenario_revisions (immutable append-only per owner)
DROP POLICY IF EXISTS scenario_revisions_select_own_or_admin ON public.scenario_revisions;
CREATE POLICY scenario_revisions_select_own_or_admin
  ON public.scenario_revisions
  FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid() OR app_private.is_admin());

DROP POLICY IF EXISTS scenario_revisions_insert_own ON public.scenario_revisions;
CREATE POLICY scenario_revisions_insert_own
  ON public.scenario_revisions
  FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid() AND created_by = auth.uid());

-- 4.5 public.run_history (verified flags/columns additionally blocked by trigger)
DROP POLICY IF EXISTS run_history_select_own_or_admin ON public.run_history;
CREATE POLICY run_history_select_own_or_admin
  ON public.run_history
  FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid() OR app_private.is_admin());

DROP POLICY IF EXISTS run_history_insert_own_unverified ON public.run_history;
CREATE POLICY run_history_insert_own_unverified
  ON public.run_history
  FOR INSERT
  TO authenticated
  WITH CHECK (
    owner_id = auth.uid()
    AND verification_status = 'unverified'
    AND verified_by IS NULL
    AND verified_at IS NULL
  );

DROP POLICY IF EXISTS run_history_update_own ON public.run_history;
CREATE POLICY run_history_update_own
  ON public.run_history
  FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS run_history_delete_own_unverified ON public.run_history;
CREATE POLICY run_history_delete_own_unverified
  ON public.run_history
  FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid() AND verification_status = 'unverified');

-- 4.6 public.notes
DROP POLICY IF EXISTS notes_select_own_or_admin ON public.notes;
CREATE POLICY notes_select_own_or_admin
  ON public.notes
  FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid() OR app_private.is_admin());

DROP POLICY IF EXISTS notes_insert_own ON public.notes;
CREATE POLICY notes_insert_own
  ON public.notes
  FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS notes_update_own ON public.notes;
CREATE POLICY notes_update_own
  ON public.notes
  FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS notes_delete_own ON public.notes;
CREATE POLICY notes_delete_own
  ON public.notes
  FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid());

-- 4.7 public.tags
DROP POLICY IF EXISTS tags_select_own_or_admin ON public.tags;
CREATE POLICY tags_select_own_or_admin
  ON public.tags
  FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid() OR app_private.is_admin());

DROP POLICY IF EXISTS tags_insert_own ON public.tags;
CREATE POLICY tags_insert_own
  ON public.tags
  FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS tags_update_own ON public.tags;
CREATE POLICY tags_update_own
  ON public.tags
  FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS tags_delete_own ON public.tags;
CREATE POLICY tags_delete_own
  ON public.tags
  FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid());

-- 4.8 public.scenario_tags
DROP POLICY IF EXISTS scenario_tags_select_own_or_admin ON public.scenario_tags;
CREATE POLICY scenario_tags_select_own_or_admin
  ON public.scenario_tags
  FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid() OR app_private.is_admin());

DROP POLICY IF EXISTS scenario_tags_insert_own ON public.scenario_tags;
CREATE POLICY scenario_tags_insert_own
  ON public.scenario_tags
  FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS scenario_tags_delete_own ON public.scenario_tags;
CREATE POLICY scenario_tags_delete_own
  ON public.scenario_tags
  FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid());

-- 4.9 public.run_history_tags
DROP POLICY IF EXISTS run_history_tags_select_own_or_admin ON public.run_history_tags;
CREATE POLICY run_history_tags_select_own_or_admin
  ON public.run_history_tags
  FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid() OR app_private.is_admin());

DROP POLICY IF EXISTS run_history_tags_insert_own ON public.run_history_tags;
CREATE POLICY run_history_tags_insert_own
  ON public.run_history_tags
  FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS run_history_tags_delete_own ON public.run_history_tags;
CREATE POLICY run_history_tags_delete_own
  ON public.run_history_tags
  FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid());

-- 4.10 public.report_metadata
DROP POLICY IF EXISTS report_metadata_select_own_or_admin ON public.report_metadata;
CREATE POLICY report_metadata_select_own_or_admin
  ON public.report_metadata
  FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid() OR app_private.is_admin());

DROP POLICY IF EXISTS report_metadata_insert_own ON public.report_metadata;
CREATE POLICY report_metadata_insert_own
  ON public.report_metadata
  FOR INSERT
  TO authenticated
  WITH CHECK (
    owner_id = auth.uid()
    AND storage_bucket = 'reports'
    AND split_part(storage_path, '/', 1) = auth.uid()::text
  );

DROP POLICY IF EXISTS report_metadata_update_own ON public.report_metadata;
CREATE POLICY report_metadata_update_own
  ON public.report_metadata
  FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (
    owner_id = auth.uid()
    AND storage_bucket = 'reports'
    AND split_part(storage_path, '/', 1) = auth.uid()::text
  );

DROP POLICY IF EXISTS report_metadata_delete_own ON public.report_metadata;
CREATE POLICY report_metadata_delete_own
  ON public.report_metadata
  FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid());

-- 4.11 public.audit_events (read own or admin; NO client writes)
DROP POLICY IF EXISTS audit_events_select_own_or_admin ON public.audit_events;
CREATE POLICY audit_events_select_own_or_admin
  ON public.audit_events
  FOR SELECT
  TO authenticated
  USING (
    app_private.is_admin()
    OR actor_id = auth.uid()
    OR owner_id = auth.uid()
  );

-- =============================================================================
-- 5. Private Report Storage Bucket & Owner-Scoped Policies
-- =============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'reports',
  'reports',
  false,
  26214400, -- 25 MiB
  ARRAY['application/pdf', 'text/csv', 'image/png', 'application/json']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS reports_storage_select_own_or_admin ON storage.objects;
CREATE POLICY reports_storage_select_own_or_admin
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'reports'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR app_private.is_admin()
    )
  );

DROP POLICY IF EXISTS reports_storage_insert_own ON storage.objects;
CREATE POLICY reports_storage_insert_own
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'reports'
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND name NOT LIKE '%..%'
  );

DROP POLICY IF EXISTS reports_storage_update_own ON storage.objects;
CREATE POLICY reports_storage_update_own
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'reports'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'reports'
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND name NOT LIKE '%..%'
  );

DROP POLICY IF EXISTS reports_storage_delete_own ON storage.objects;
CREATE POLICY reports_storage_delete_own
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'reports'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

COMMIT;
