-- Migration: 20261223000006_planning_crud_and_intake.sql
-- Purpose: Real persisted owner-scoped CRUD tables for Risk Register,
--          Roadmap Milestones, and Compound Comparisons; PII-protected
--          Contact/Newsletter Subscriptions with unsubscribe lifecycle;
--          and admin-only workspace analytics/profile RPCs using real DB data.

BEGIN;

-- =============================================================================
-- 1. Risk Register Items (owner-scoped CRUD linked to projects)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.risk_register_items (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  project_id      UUID NULL,
  title           TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 180),
  category        TEXT NOT NULL CHECK (category IN ('Data', 'Regulatory', 'Execution', 'Financial', 'Partnership', 'Clinical')),
  severity        TEXT NOT NULL CHECK (severity IN ('high', 'medium', 'low')),
  probability     INTEGER NOT NULL CHECK (probability BETWEEN 1 AND 5),
  impact          INTEGER NOT NULL CHECK (impact BETWEEN 1 AND 5),
  score           INTEGER GENERATED ALWAYS AS (probability * impact) STORED,
  status          TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Mitigating', 'Monitored', 'Closed')),
  description     TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  mitigation      TEXT NOT NULL DEFAULT '' CHECK (char_length(mitigation) <= 4000),
  due_quarter     TEXT NOT NULL DEFAULT '' CHECK (char_length(due_quarter) <= 24),
  idempotency_key TEXT NULL CHECK (idempotency_key IS NULL OR char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  schema_version  INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  CONSTRAINT fk_risk_register_project_owner
    FOREIGN KEY (project_id, owner_id)
    REFERENCES public.projects(id, owner_id)
    ON DELETE SET NULL (project_id)
);

CREATE INDEX IF NOT EXISTS idx_risk_register_owner_updated
  ON public.risk_register_items(owner_id, updated_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_risk_register_owner_idempotency
  ON public.risk_register_items(owner_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

DROP TRIGGER IF EXISTS trg_risk_register_owner_immutable ON public.risk_register_items;
CREATE TRIGGER trg_risk_register_owner_immutable
  BEFORE UPDATE ON public.risk_register_items
  FOR EACH ROW
  EXECUTE FUNCTION app_private.guard_owner_immutable();

DROP TRIGGER IF EXISTS trg_risk_register_updated_at ON public.risk_register_items;
CREATE TRIGGER trg_risk_register_updated_at
  BEFORE UPDATE ON public.risk_register_items
  FOR EACH ROW
  EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.risk_register_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.risk_register_items FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.risk_register_items TO authenticated;
GRANT ALL ON TABLE public.risk_register_items TO service_role;

DROP POLICY IF EXISTS risk_register_select_own_or_admin ON public.risk_register_items;
CREATE POLICY risk_register_select_own_or_admin
  ON public.risk_register_items FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid() OR app_private.is_admin());

DROP POLICY IF EXISTS risk_register_insert_own ON public.risk_register_items;
CREATE POLICY risk_register_insert_own
  ON public.risk_register_items FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS risk_register_update_own ON public.risk_register_items;
CREATE POLICY risk_register_update_own
  ON public.risk_register_items FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS risk_register_delete_own ON public.risk_register_items;
CREATE POLICY risk_register_delete_own
  ON public.risk_register_items FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid());

-- =============================================================================
-- 2. Roadmap Milestones (owner-scoped CRUD linked to projects)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.roadmap_milestones (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  project_id      UUID NULL,
  phase_name      TEXT NOT NULL CHECK (char_length(btrim(phase_name)) BETWEEN 1 AND 80),
  phase_years     TEXT NOT NULL DEFAULT '' CHECK (char_length(phase_years) <= 40),
  phase_color     TEXT NOT NULL DEFAULT '#2563EB' CHECK (phase_color ~ '^#[0-9A-Fa-f]{6}$'),
  budget_musd     NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (budget_musd >= 0),
  year            INTEGER NOT NULL CHECK (year BETWEEN 1 AND 5),
  quarter         TEXT NOT NULL CHECK (quarter IN ('Q1', 'Q2', 'Q3', 'Q4')),
  title           TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 180),
  description     TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  kpi             TEXT NOT NULL DEFAULT '' CHECK (char_length(kpi) <= 500),
  status          TEXT NOT NULL DEFAULT 'Planned' CHECK (status IN ('Planned', 'In Progress', 'Completed', 'Delayed')),
  idempotency_key TEXT NULL CHECK (idempotency_key IS NULL OR char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  schema_version  INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  CONSTRAINT fk_roadmap_milestones_project_owner
    FOREIGN KEY (project_id, owner_id)
    REFERENCES public.projects(id, owner_id)
    ON DELETE SET NULL (project_id)
);

CREATE INDEX IF NOT EXISTS idx_roadmap_milestones_owner_year
  ON public.roadmap_milestones(owner_id, year ASC, quarter ASC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_roadmap_milestones_owner_idempotency
  ON public.roadmap_milestones(owner_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

DROP TRIGGER IF EXISTS trg_roadmap_milestones_owner_immutable ON public.roadmap_milestones;
CREATE TRIGGER trg_roadmap_milestones_owner_immutable
  BEFORE UPDATE ON public.roadmap_milestones
  FOR EACH ROW
  EXECUTE FUNCTION app_private.guard_owner_immutable();

DROP TRIGGER IF EXISTS trg_roadmap_milestones_updated_at ON public.roadmap_milestones;
CREATE TRIGGER trg_roadmap_milestones_updated_at
  BEFORE UPDATE ON public.roadmap_milestones
  FOR EACH ROW
  EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.roadmap_milestones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.roadmap_milestones FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.roadmap_milestones TO authenticated;
GRANT ALL ON TABLE public.roadmap_milestones TO service_role;

DROP POLICY IF EXISTS roadmap_milestones_select_own_or_admin ON public.roadmap_milestones;
CREATE POLICY roadmap_milestones_select_own_or_admin
  ON public.roadmap_milestones FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid() OR app_private.is_admin());

DROP POLICY IF EXISTS roadmap_milestones_insert_own ON public.roadmap_milestones;
CREATE POLICY roadmap_milestones_insert_own
  ON public.roadmap_milestones FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS roadmap_milestones_update_own ON public.roadmap_milestones;
CREATE POLICY roadmap_milestones_update_own
  ON public.roadmap_milestones FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS roadmap_milestones_delete_own ON public.roadmap_milestones;
CREATE POLICY roadmap_milestones_delete_own
  ON public.roadmap_milestones FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid());

-- =============================================================================
-- 3. Compound Comparisons (owner-scoped persisted user property inputs)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.compound_comparisons (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  project_id       UUID NULL,
  name             TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 180),
  therapeutic_area TEXT NOT NULL CHECK (therapeutic_area IN ('oncology', 'cns', 'rare', 'cardiology', 'infectious', 'metabolic')),
  compound_a       JSONB NOT NULL CHECK (jsonb_typeof(compound_a) = 'object'),
  compound_b       JSONB NOT NULL CHECK (jsonb_typeof(compound_b) = 'object'),
  notes            TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 4000),
  idempotency_key  TEXT NULL CHECK (idempotency_key IS NULL OR char_length(btrim(idempotency_key)) BETWEEN 1 AND 128),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  schema_version   INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  CONSTRAINT fk_compound_comparisons_project_owner
    FOREIGN KEY (project_id, owner_id)
    REFERENCES public.projects(id, owner_id)
    ON DELETE SET NULL (project_id)
);

CREATE INDEX IF NOT EXISTS idx_compound_comparisons_owner_updated
  ON public.compound_comparisons(owner_id, updated_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_compound_comparisons_owner_idempotency
  ON public.compound_comparisons(owner_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

DROP TRIGGER IF EXISTS trg_compound_comparisons_owner_immutable ON public.compound_comparisons;
CREATE TRIGGER trg_compound_comparisons_owner_immutable
  BEFORE UPDATE ON public.compound_comparisons
  FOR EACH ROW
  EXECUTE FUNCTION app_private.guard_owner_immutable();

DROP TRIGGER IF EXISTS trg_compound_comparisons_updated_at ON public.compound_comparisons;
CREATE TRIGGER trg_compound_comparisons_updated_at
  BEFORE UPDATE ON public.compound_comparisons
  FOR EACH ROW
  EXECUTE FUNCTION app_private.set_updated_at();

ALTER TABLE public.compound_comparisons ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.compound_comparisons FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.compound_comparisons TO authenticated;
GRANT ALL ON TABLE public.compound_comparisons TO service_role;

DROP POLICY IF EXISTS compound_comparisons_select_own_or_admin ON public.compound_comparisons;
CREATE POLICY compound_comparisons_select_own_or_admin
  ON public.compound_comparisons FOR SELECT
  TO authenticated
  USING (owner_id = auth.uid() OR app_private.is_admin());

DROP POLICY IF EXISTS compound_comparisons_insert_own ON public.compound_comparisons;
CREATE POLICY compound_comparisons_insert_own
  ON public.compound_comparisons FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS compound_comparisons_update_own ON public.compound_comparisons;
CREATE POLICY compound_comparisons_update_own
  ON public.compound_comparisons FOR UPDATE
  TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS compound_comparisons_delete_own ON public.compound_comparisons;
CREATE POLICY compound_comparisons_delete_own
  ON public.compound_comparisons FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid());

-- =============================================================================
-- 4. Contact & Newsletter Subscriptions (server-write, admin-read, PII-safe)
--    Distinguishes stored request from email provider acceptance.
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.contact_subscriptions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_type        TEXT NOT NULL DEFAULT 'contact' CHECK (request_type IN ('contact', 'newsletter')),
  name                TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 140),
  email               TEXT NOT NULL CHECK (char_length(btrim(email)) BETWEEN 3 AND 180),
  company             TEXT NOT NULL DEFAULT '' CHECK (char_length(company) <= 180),
  message             TEXT NOT NULL DEFAULT '' CHECK (char_length(message) <= 4000),
  unsubscribe_token   TEXT NOT NULL UNIQUE CHECK (char_length(unsubscribe_token) BETWEEN 16 AND 128),
  unsubscribed_at     TIMESTAMPTZ NULL,
  email_status        TEXT NOT NULL DEFAULT 'not_attempted'
    CHECK (email_status IN ('not_attempted', 'skipped_unconfigured', 'provider_accepted', 'provider_rejected', 'failed')),
  provider_name       TEXT NULL CHECK (provider_name IS NULL OR char_length(provider_name) <= 64),
  provider_message_id TEXT NULL CHECK (provider_message_id IS NULL OR char_length(provider_message_id) <= 180),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  schema_version      INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1)
);

CREATE INDEX IF NOT EXISTS idx_contact_subscriptions_created
  ON public.contact_subscriptions(created_at DESC);

ALTER TABLE public.contact_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.contact_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.contact_subscriptions TO authenticated;
GRANT ALL ON TABLE public.contact_subscriptions TO service_role;

DROP POLICY IF EXISTS contact_subscriptions_select_admin_only ON public.contact_subscriptions;
CREATE POLICY contact_subscriptions_select_admin_only
  ON public.contact_subscriptions FOR SELECT
  TO authenticated
  USING (app_private.is_admin());

-- =============================================================================
-- 5. Admin-Only Workspace Overview & Profiles RPCs (Real DB Data Only)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.admin_workspace_overview()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_result JSONB;
BEGIN
  IF v_uid IS NULL OR NOT app_private.is_admin() THEN
    RAISE EXCEPTION 'Admin role required' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'total_users', (SELECT count(*)::int FROM public.profiles),
    'total_projects', (SELECT count(*)::int FROM public.projects),
    'total_scenarios', (SELECT count(*)::int FROM public.scenarios),
    'total_revisions', (SELECT count(*)::int FROM public.scenario_revisions),
    'total_reports', (SELECT count(*)::int FROM public.report_metadata),
    'total_risks', (SELECT count(*)::int FROM public.risk_register_items),
    'total_milestones', (SELECT count(*)::int FROM public.roadmap_milestones),
    'total_comparisons', (SELECT count(*)::int FROM public.compound_comparisons),
    'active_subscriptions', (SELECT count(*)::int FROM public.contact_subscriptions WHERE unsubscribed_at IS NULL),
    'unsubscribed_count', (SELECT count(*)::int FROM public.contact_subscriptions WHERE unsubscribed_at IS NOT NULL),
    'audit_events_24h', (SELECT count(*)::int FROM public.audit_events WHERE created_at >= timezone('utc', now()) - interval '24 hours'),
    'generated_at_utc', timezone('utc', now())
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_workspace_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_workspace_overview() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_list_profiles(
  p_limit  INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  id           UUID,
  email        TEXT,
  display_name TEXT,
  organization TEXT,
  job_title    TEXT,
  role         app_private.app_role,
  created_at   TIMESTAMPTZ,
  updated_at   TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   UUID := auth.uid();
  v_limit INTEGER := LEAST(100, GREATEST(1, COALESCE(p_limit, 50)));
  v_off   INTEGER := GREATEST(0, COALESCE(p_offset, 0));
BEGIN
  IF v_uid IS NULL OR NOT app_private.is_admin() THEN
    RAISE EXCEPTION 'Admin role required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    COALESCE(u.email::text, '') AS email,
    p.display_name,
    p.organization,
    p.job_title,
    COALESCE(ur.role, 'viewer'::app_private.app_role) AS role,
    p.created_at,
    p.updated_at
  FROM public.profiles p
  LEFT JOIN auth.users u
    ON u.id = p.id
  LEFT JOIN app_private.user_roles ur
    ON ur.user_id = p.id
  ORDER BY p.created_at DESC
  LIMIT v_limit OFFSET v_off;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_profiles(INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_profiles(INTEGER, INTEGER) TO authenticated, service_role;

COMMIT;
