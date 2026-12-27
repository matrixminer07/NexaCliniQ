-- Migration: 20261223000001_core_schema.sql
-- Purpose: Core NexaCliniQ relational schema with protected roles, composite owner
--          constraints, immutable scenario revisions, verified run guards,
--          bounded text, UTC timestamps, schema versions, idempotency keys,
--          and isolated legacy quarantine tables.
-- Target:  Supabase PostgreSQL 15+ (DO NOT apply directly to production without staging review).

BEGIN;

-- =============================================================================
-- 1. Extensions & Non-Exposed Schemas
-- =============================================================================
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Protected internal schema (NOT exposed via PostgREST api.schemas)
CREATE SCHEMA IF NOT EXISTS app_private;

-- Isolated legacy quarantine schema (NOT exposed via PostgREST api.schemas)
CREATE SCHEMA IF NOT EXISTS legacy;

-- =============================================================================
-- 2. Protected Role Store (NEVER derive privileges from editable profiles)
-- =============================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'app_role' AND n.nspname = 'app_private'
  ) THEN
    CREATE TYPE app_private.app_role AS ENUM ('viewer', 'researcher', 'admin');
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS app_private.user_roles (
  user_id        UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role           app_private.app_role NOT NULL DEFAULT 'researcher',
  granted_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  granted_at     TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  reason         TEXT CHECK (reason IS NULL OR char_length(reason) <= 500),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1)
);

CREATE INDEX IF NOT EXISTS idx_user_roles_role ON app_private.user_roles(role);

-- Shared UTC updated_at trigger helper
CREATE OR REPLACE FUNCTION app_private.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := timezone('utc', now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_user_roles_updated_at ON app_private.user_roles;
CREATE TRIGGER trg_user_roles_updated_at
  BEFORE UPDATE ON app_private.user_roles
  FOR EACH ROW
  EXECUTE FUNCTION app_private.set_updated_at();

-- Protected role lookup helpers (least privilege: NULL / false when unauthenticated)
CREATE OR REPLACE FUNCTION app_private.current_user_role()
RETURNS app_private.app_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT ur.role
  FROM app_private.user_roles AS ur
  WHERE ur.user_id = auth.uid()
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION app_private.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM app_private.user_roles AS ur
    WHERE ur.user_id = auth.uid()
      AND ur.role = 'admin'::app_private.app_role
  );
$$;

CREATE OR REPLACE FUNCTION app_private.has_role(required_role app_private.app_role)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM app_private.user_roles AS ur
    WHERE ur.user_id = auth.uid()
      AND ur.role = required_role
  );
$$;

-- =============================================================================
-- 3. User Profiles (strictly editable metadata — NO role/privilege columns)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.profiles (
  id             UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name   TEXT NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 140),
  organization   TEXT CHECK (organization IS NULL OR char_length(organization) <= 180),
  job_title      TEXT CHECK (job_title IS NULL OR char_length(job_title) <= 120),
  avatar_path    TEXT CHECK (
    avatar_path IS NULL OR (
      char_length(avatar_path) BETWEEN 1 AND 512
      AND avatar_path NOT LIKE '%..%'
      AND avatar_path NOT LIKE '/%'
    )
  ),
  preferences    JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(preferences) = 'object'),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  archived_at    TIMESTAMPTZ,
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1)
);

CREATE INDEX IF NOT EXISTS idx_profiles_created_at ON public.profiles(created_at DESC);

CREATE OR REPLACE FUNCTION app_private.guard_profile_immutable_cols()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'profiles.id is immutable' USING ERRCODE = '42501';
  END IF;
  IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'profiles.created_at is immutable' USING ERRCODE = '42501';
  END IF;
  IF NEW.schema_version IS DISTINCT FROM OLD.schema_version THEN
    RAISE EXCEPTION 'profiles.schema_version is managed by migrations' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_immutable ON public.profiles;
CREATE TRIGGER trg_profiles_immutable
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION app_private.guard_profile_immutable_cols();

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION app_private.set_updated_at();

-- Auto-provision profile + least-privilege default role on auth.users creation
CREATE OR REPLACE FUNCTION app_private.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_display_name TEXT;
BEGIN
  v_display_name := left(
    btrim(
      COALESCE(
        NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'display_name', '')), ''),
        NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')), ''),
        NULLIF(btrim(split_part(COALESCE(NEW.email, ''), '@', 1)), ''),
        'Researcher'
      )
    ),
    140
  );

  INSERT INTO public.profiles (id, display_name)
  VALUES (NEW.id, v_display_name)
  ON CONFLICT (id) DO NOTHING;

  -- Never derive admin or elevated roles from signup metadata
  INSERT INTO app_private.user_roles (user_id, role, reason)
  VALUES (NEW.id, 'researcher'::app_private.app_role, 'default_signup_role')
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION app_private.handle_new_user();

-- =============================================================================
-- 4. Projects (owned workspace container; archive-first, restrict hard delete)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.projects (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name            TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 160),
  description     TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  therapeutic_area TEXT CHECK (
    therapeutic_area IS NULL OR therapeutic_area IN (
      'oncology', 'cns', 'rare', 'cardiology', 'infectious', 'metabolic'
    )
  ),
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  idempotency_key TEXT CHECK (
    idempotency_key IS NULL OR char_length(btrim(idempotency_key)) BETWEEN 1 AND 128
  ),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  archived_at     TIMESTAMPTZ,
  archived_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  schema_version  INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  CONSTRAINT uq_projects_id_owner UNIQUE (id, owner_id),
  CONSTRAINT chk_projects_archive_consistency CHECK (
    (status = 'archived' AND archived_at IS NOT NULL)
    OR (status = 'active' AND archived_at IS NULL AND archived_by IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_projects_owner_idempotency
  ON public.projects(owner_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_projects_owner_created ON public.projects(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_owner_status ON public.projects(owner_id, status);

CREATE OR REPLACE FUNCTION app_private.guard_owner_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'owner_id cannot be reassigned' USING ERRCODE = '42501';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'primary key id is immutable' USING ERRCODE = '42501';
  END IF;
  IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'created_at is immutable' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_projects_owner_immutable ON public.projects;
CREATE TRIGGER trg_projects_owner_immutable
  BEFORE UPDATE ON public.projects
  FOR EACH ROW
  EXECUTE FUNCTION app_private.guard_owner_immutable();

DROP TRIGGER IF EXISTS trg_projects_updated_at ON public.projects;
CREATE TRIGGER trg_projects_updated_at
  BEFORE UPDATE ON public.projects
  FOR EACH ROW
  EXECUTE FUNCTION app_private.set_updated_at();

-- =============================================================================
-- 5. Scenarios (composite FK guarantees project.owner_id = scenario.owner_id)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.scenarios (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id             UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  project_id           UUID NOT NULL,
  name                 TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 180),
  description          TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  current_revision_num INTEGER NOT NULL DEFAULT 0 CHECK (current_revision_num >= 0),
  idempotency_key      TEXT CHECK (
    idempotency_key IS NULL OR char_length(btrim(idempotency_key)) BETWEEN 1 AND 128
  ),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  archived_at          TIMESTAMPTZ,
  archived_by          UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  schema_version       INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  CONSTRAINT uq_scenarios_id_owner UNIQUE (id, owner_id),
  CONSTRAINT fk_scenarios_project_owner
    FOREIGN KEY (project_id, owner_id)
    REFERENCES public.projects(id, owner_id)
    ON DELETE RESTRICT,
  CONSTRAINT chk_scenarios_archive_consistency CHECK (
    (status = 'archived' AND archived_at IS NOT NULL)
    OR (status = 'active' AND archived_at IS NULL AND archived_by IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_scenarios_owner_idempotency
  ON public.scenarios(owner_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_scenarios_owner_created ON public.scenarios(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scenarios_project_owner ON public.scenarios(project_id, owner_id);

DROP TRIGGER IF EXISTS trg_scenarios_owner_immutable ON public.scenarios;
CREATE TRIGGER trg_scenarios_owner_immutable
  BEFORE UPDATE ON public.scenarios
  FOR EACH ROW
  EXECUTE FUNCTION app_private.guard_owner_immutable();

DROP TRIGGER IF EXISTS trg_scenarios_updated_at ON public.scenarios;
CREATE TRIGGER trg_scenarios_updated_at
  BEFORE UPDATE ON public.scenarios
  FOR EACH ROW
  EXECUTE FUNCTION app_private.set_updated_at();

-- =============================================================================
-- 6. Immutable Scenario Revisions (append-only snapshots; UPDATE blocked)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.scenario_revisions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scenario_id     UUID NOT NULL,
  owner_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL CHECK (revision_number >= 1),
  inputs          JSONB NOT NULL CHECK (jsonb_typeof(inputs) = 'object'),
  outputs         JSONB CHECK (outputs IS NULL OR jsonb_typeof(outputs) = 'object'),
  change_summary  TEXT NOT NULL DEFAULT '' CHECK (char_length(change_summary) <= 1000),
  created_by      UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  idempotency_key TEXT CHECK (
    idempotency_key IS NULL OR char_length(btrim(idempotency_key)) BETWEEN 1 AND 128
  ),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  schema_version  INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  CONSTRAINT uq_scenario_revisions_scenario_rev UNIQUE (scenario_id, revision_number),
  CONSTRAINT uq_scenario_revisions_id_owner UNIQUE (id, owner_id),
  CONSTRAINT fk_scenario_revisions_scenario_owner
    FOREIGN KEY (scenario_id, owner_id)
    REFERENCES public.scenarios(id, owner_id)
    ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_scenario_revisions_owner_idempotency
  ON public.scenario_revisions(owner_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_scenario_revisions_owner_created
  ON public.scenario_revisions(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_scenario_revisions_scenario_rev
  ON public.scenario_revisions(scenario_id, revision_number DESC);

CREATE OR REPLACE FUNCTION app_private.prevent_revision_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'scenario_revisions rows are immutable and cannot be updated'
      USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF current_setting('app.allow_admin_purge', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'scenario_revisions rows are immutable and cannot be deleted directly'
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_scenario_revisions_immutable ON public.scenario_revisions;
CREATE TRIGGER trg_scenario_revisions_immutable
  BEFORE UPDATE OR DELETE ON public.scenario_revisions
  FOR EACH ROW
  EXECUTE FUNCTION app_private.prevent_revision_mutation();

-- =============================================================================
-- 7. Run History (prediction/analysis runs; verified results guarded)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.run_history (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id            UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  project_id          UUID,
  scenario_id         UUID,
  scenario_revision_id UUID,
  compound_name       TEXT NOT NULL CHECK (char_length(btrim(compound_name)) BETWEEN 1 AND 200),
  therapeutic_area    TEXT CHECK (
    therapeutic_area IS NULL OR therapeutic_area IN (
      'oncology', 'cns', 'rare', 'cardiology', 'infectious', 'metabolic'
    )
  ),
  input_params        JSONB NOT NULL CHECK (jsonb_typeof(input_params) = 'object'),
  toxicity            DOUBLE PRECISION CHECK (toxicity IS NULL OR (toxicity >= 0 AND toxicity <= 1)),
  bioavailability     DOUBLE PRECISION CHECK (bioavailability IS NULL OR (bioavailability >= 0 AND bioavailability <= 1)),
  solubility          DOUBLE PRECISION CHECK (solubility IS NULL OR (solubility >= 0 AND solubility <= 1)),
  binding             DOUBLE PRECISION CHECK (binding IS NULL OR (binding >= 0 AND binding <= 1)),
  molecular_weight    DOUBLE PRECISION CHECK (molecular_weight IS NULL OR (molecular_weight >= 0 AND molecular_weight <= 1)),
  probability         DOUBLE PRECISION CHECK (probability IS NULL OR (probability >= 0 AND probability <= 1)),
  verdict             TEXT CHECK (verdict IS NULL OR verdict IN ('PASS', 'CAUTION', 'FAIL')),
  confidence_interval JSONB CHECK (confidence_interval IS NULL OR jsonb_typeof(confidence_interval) = 'object'),
  shap_breakdown      JSONB CHECK (shap_breakdown IS NULL OR jsonb_typeof(shap_breakdown) = 'object'),
  phase_probabilities JSONB CHECK (phase_probabilities IS NULL OR jsonb_typeof(phase_probabilities) = 'object'),
  admet               JSONB CHECK (admet IS NULL OR jsonb_typeof(admet) = 'object'),
  warnings            JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(warnings) = 'array'),
  model_name          TEXT CHECK (model_name IS NULL OR char_length(model_name) <= 120),
  model_version       TEXT CHECK (model_version IS NULL OR char_length(model_version) <= 64),
  verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (
    verification_status IN ('unverified', 'verified', 'failed_verification', 'legacy_unverified')
  ),
  verified_by         UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  verified_at         TIMESTAMPTZ,
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  idempotency_key     TEXT CHECK (
    idempotency_key IS NULL OR char_length(btrim(idempotency_key)) BETWEEN 1 AND 128
  ),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  archived_at         TIMESTAMPTZ,
  archived_by         UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  schema_version      INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  CONSTRAINT uq_run_history_id_owner UNIQUE (id, owner_id),
  CONSTRAINT fk_run_history_project_owner
    FOREIGN KEY (project_id, owner_id)
    REFERENCES public.projects(id, owner_id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_run_history_scenario_owner
    FOREIGN KEY (scenario_id, owner_id)
    REFERENCES public.scenarios(id, owner_id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_run_history_revision_owner
    FOREIGN KEY (scenario_revision_id, owner_id)
    REFERENCES public.scenario_revisions(id, owner_id)
    ON DELETE RESTRICT,
  CONSTRAINT chk_run_history_verified_metadata CHECK (
    (verification_status = 'verified' AND verified_at IS NOT NULL AND probability IS NOT NULL AND verdict IS NOT NULL)
    OR (verification_status <> 'verified' AND verified_at IS NULL)
  ),
  CONSTRAINT chk_run_history_archive_consistency CHECK (
    (status = 'archived' AND archived_at IS NOT NULL)
    OR (status = 'active' AND archived_at IS NULL AND archived_by IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_run_history_owner_idempotency
  ON public.run_history(owner_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_run_history_owner_created ON public.run_history(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_run_history_owner_verdict ON public.run_history(owner_id, verdict);
CREATE INDEX IF NOT EXISTS idx_run_history_project_owner ON public.run_history(project_id, owner_id);
CREATE INDEX IF NOT EXISTS idx_run_history_input_params ON public.run_history USING GIN(input_params);

-- Only trusted service_role may write verified results or modify verified rows
CREATE OR REPLACE FUNCTION app_private.guard_run_history_verification()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_jwt_role TEXT := NULLIF(current_setting('request.jwt.claim.role', true), '');
  v_is_trusted BOOLEAN := (v_jwt_role = 'service_role' OR (v_jwt_role IS NULL AND current_user = 'postgres'));
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT v_is_trusted THEN
      IF NEW.verification_status <> 'unverified' OR NEW.verified_at IS NOT NULL OR NEW.verified_by IS NOT NULL THEN
        RAISE EXCEPTION 'Only trusted server operations may write verified run results'
          USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.owner_id IS DISTINCT FROM OLD.owner_id OR NEW.id IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION 'run_history owner_id and id are immutable' USING ERRCODE = '42501';
    END IF;

    IF NOT v_is_trusted THEN
      IF NEW.verification_status IS DISTINCT FROM OLD.verification_status
        OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
        OR NEW.verified_by IS DISTINCT FROM OLD.verified_by THEN
        RAISE EXCEPTION 'Only trusted server operations may alter verification status'
          USING ERRCODE = '42501';
      END IF;

      IF OLD.verification_status = 'verified' AND (
        NEW.input_params IS DISTINCT FROM OLD.input_params
        OR NEW.probability IS DISTINCT FROM OLD.probability
        OR NEW.verdict IS DISTINCT FROM OLD.verdict
        OR NEW.confidence_interval IS DISTINCT FROM OLD.confidence_interval
        OR NEW.shap_breakdown IS DISTINCT FROM OLD.shap_breakdown
        OR NEW.phase_probabilities IS DISTINCT FROM OLD.phase_probabilities
        OR NEW.admet IS DISTINCT FROM OLD.admet
        OR NEW.model_name IS DISTINCT FROM OLD.model_name
        OR NEW.model_version IS DISTINCT FROM OLD.model_version
      ) THEN
        RAISE EXCEPTION 'Verified run_history result columns are immutable'
          USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_run_history_verification_guard ON public.run_history;
CREATE TRIGGER trg_run_history_verification_guard
  BEFORE INSERT OR UPDATE ON public.run_history
  FOR EACH ROW
  EXECUTE FUNCTION app_private.guard_run_history_verification();

DROP TRIGGER IF EXISTS trg_run_history_updated_at ON public.run_history;
CREATE TRIGGER trg_run_history_updated_at
  BEFORE UPDATE ON public.run_history
  FOR EACH ROW
  EXECUTE FUNCTION app_private.set_updated_at();

-- =============================================================================
-- 8. Notes (exactly one owned parent target; composite FKs block cross-owner links)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.notes (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  project_id     UUID,
  scenario_id    UUID,
  run_history_id UUID,
  body           TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 8000),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  CONSTRAINT chk_notes_single_target CHECK (
    num_nonnulls(project_id, scenario_id, run_history_id) = 1
  ),
  CONSTRAINT fk_notes_project_owner
    FOREIGN KEY (project_id, owner_id)
    REFERENCES public.projects(id, owner_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_notes_scenario_owner
    FOREIGN KEY (scenario_id, owner_id)
    REFERENCES public.scenarios(id, owner_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_notes_run_history_owner
    FOREIGN KEY (run_history_id, owner_id)
    REFERENCES public.run_history(id, owner_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_notes_owner_created ON public.notes(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_project ON public.notes(project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notes_scenario ON public.notes(scenario_id) WHERE scenario_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notes_run_history ON public.notes(run_history_id) WHERE run_history_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_notes_owner_immutable ON public.notes;
CREATE TRIGGER trg_notes_owner_immutable
  BEFORE UPDATE ON public.notes
  FOR EACH ROW
  EXECUTE FUNCTION app_private.guard_owner_immutable();

DROP TRIGGER IF EXISTS trg_notes_updated_at ON public.notes;
CREATE TRIGGER trg_notes_updated_at
  BEFORE UPDATE ON public.notes
  FOR EACH ROW
  EXECUTE FUNCTION app_private.set_updated_at();

-- =============================================================================
-- 9. Tags & Join Tables (normalized per-owner tags with composite FKs)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.tags (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name           TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 64),
  color          TEXT CHECK (color IS NULL OR color ~ '^#[0-9A-Fa-f]{6}$'),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  CONSTRAINT uq_tags_id_owner UNIQUE (id, owner_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tags_owner_name_ci
  ON public.tags(owner_id, lower(name));
CREATE INDEX IF NOT EXISTS idx_tags_owner_created ON public.tags(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.scenario_tags (
  scenario_id    UUID NOT NULL,
  tag_id         UUID NOT NULL,
  owner_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  PRIMARY KEY (scenario_id, tag_id),
  CONSTRAINT fk_scenario_tags_scenario_owner
    FOREIGN KEY (scenario_id, owner_id)
    REFERENCES public.scenarios(id, owner_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_scenario_tags_tag_owner
    FOREIGN KEY (tag_id, owner_id)
    REFERENCES public.tags(id, owner_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_scenario_tags_owner_created ON public.scenario_tags(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.run_history_tags (
  run_history_id UUID NOT NULL,
  tag_id         UUID NOT NULL,
  owner_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  PRIMARY KEY (run_history_id, tag_id),
  CONSTRAINT fk_run_history_tags_run_owner
    FOREIGN KEY (run_history_id, owner_id)
    REFERENCES public.run_history(id, owner_id)
    ON DELETE CASCADE,
  CONSTRAINT fk_run_history_tags_tag_owner
    FOREIGN KEY (tag_id, owner_id)
    REFERENCES public.tags(id, owner_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_run_history_tags_owner_created ON public.run_history_tags(owner_id, created_at DESC);

-- =============================================================================
-- 10. Report Metadata (bound strictly to private bucket 'reports'/<owner_id>/...)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.report_metadata (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  project_id      UUID,
  scenario_id     UUID,
  run_history_id  UUID,
  title           TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  report_type     TEXT NOT NULL CHECK (
    report_type IN ('executive_pdf', 'market_csv', 'risk_csv', 'financial_csv', 'chart_png', 'transparency_json')
  ),
  storage_bucket  TEXT NOT NULL DEFAULT 'reports' CHECK (storage_bucket = 'reports'),
  storage_path    TEXT NOT NULL CHECK (
    char_length(storage_path) BETWEEN 3 AND 512
    AND storage_path NOT LIKE '%..%'
    AND storage_path NOT LIKE '/%'
    AND split_part(storage_path, '/', 1) = owner_id::text
  ),
  mime_type       TEXT NOT NULL CHECK (
    mime_type IN ('application/pdf', 'text/csv', 'image/png', 'application/json')
  ),
  byte_size       BIGINT NOT NULL CHECK (byte_size > 0 AND byte_size <= 26214400),
  sha256_checksum TEXT CHECK (sha256_checksum IS NULL OR sha256_checksum ~ '^[0-9a-f]{64}$'),
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  idempotency_key TEXT CHECK (
    idempotency_key IS NULL OR char_length(btrim(idempotency_key)) BETWEEN 1 AND 128
  ),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  archived_at     TIMESTAMPTZ,
  archived_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  schema_version  INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  CONSTRAINT uq_report_metadata_storage UNIQUE (storage_bucket, storage_path),
  CONSTRAINT fk_report_metadata_project_owner
    FOREIGN KEY (project_id, owner_id)
    REFERENCES public.projects(id, owner_id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_report_metadata_scenario_owner
    FOREIGN KEY (scenario_id, owner_id)
    REFERENCES public.scenarios(id, owner_id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_report_metadata_run_owner
    FOREIGN KEY (run_history_id, owner_id)
    REFERENCES public.run_history(id, owner_id)
    ON DELETE RESTRICT,
  CONSTRAINT chk_report_metadata_archive_consistency CHECK (
    (status = 'archived' AND archived_at IS NOT NULL)
    OR (status = 'active' AND archived_at IS NULL AND archived_by IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_report_metadata_owner_idempotency
  ON public.report_metadata(owner_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_report_metadata_owner_created ON public.report_metadata(owner_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_report_metadata_owner_immutable ON public.report_metadata;
CREATE TRIGGER trg_report_metadata_owner_immutable
  BEFORE UPDATE ON public.report_metadata
  FOR EACH ROW
  EXECUTE FUNCTION app_private.guard_owner_immutable();

DROP TRIGGER IF EXISTS trg_report_metadata_updated_at ON public.report_metadata;
CREATE TRIGGER trg_report_metadata_updated_at
  BEFORE UPDATE ON public.report_metadata
  FOR EACH ROW
  EXECUTE FUNCTION app_private.set_updated_at();

-- =============================================================================
-- 11. Audit Events (append-only; writable ONLY by trusted server operations)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.audit_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id        UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  owner_id        UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type      TEXT NOT NULL CHECK (char_length(btrim(event_type)) BETWEEN 1 AND 80),
  entity_table    TEXT NOT NULL CHECK (char_length(btrim(entity_table)) BETWEEN 1 AND 80),
  entity_id       UUID,
  http_method     TEXT CHECK (http_method IS NULL OR http_method IN ('GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'RPC')),
  request_path    TEXT CHECK (request_path IS NULL OR char_length(request_path) <= 500),
  http_status     INTEGER CHECK (http_status IS NULL OR (http_status BETWEEN 100 AND 599)),
  request_id      TEXT CHECK (request_id IS NULL OR char_length(request_id) <= 128),
  idempotency_key TEXT CHECK (
    idempotency_key IS NULL OR char_length(btrim(idempotency_key)) BETWEEN 1 AND 128
  ),
  metadata        JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object'),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  schema_version  INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_audit_events_idempotency
  ON public.audit_events(idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_audit_events_created_at ON public.audit_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_events_owner_created ON public.audit_events(owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_events_actor_created ON public.audit_events(actor_id, created_at DESC);

CREATE OR REPLACE FUNCTION app_private.prevent_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only; % is prohibited', TG_OP
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_events_append_only ON public.audit_events;
CREATE TRIGGER trg_audit_events_append_only
  BEFORE UPDATE OR DELETE ON public.audit_events
  FOR EACH ROW
  EXECUTE FUNCTION app_private.prevent_audit_mutation();

-- =============================================================================
-- 12. Isolated Legacy Quarantine Schema (NEVER merged silently into public)
-- =============================================================================
CREATE TABLE IF NOT EXISTS legacy.import_batches (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_system     TEXT NOT NULL CHECK (char_length(btrim(source_system)) BETWEEN 1 AND 100),
  source_snapshot   TEXT NOT NULL CHECK (char_length(btrim(source_snapshot)) BETWEEN 1 AND 200),
  dry_run           BOOLEAN NOT NULL DEFAULT true,
  total_source_rows INTEGER NOT NULL DEFAULT 0 CHECK (total_source_rows >= 0),
  mapped_rows       INTEGER NOT NULL DEFAULT 0 CHECK (mapped_rows >= 0),
  quarantined_rows  INTEGER NOT NULL DEFAULT 0 CHECK (quarantined_rows >= 0),
  started_at        TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  completed_at      TIMESTAMPTZ,
  schema_version    INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1)
);

CREATE TABLE IF NOT EXISTS legacy.legacy_records (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id       UUID NOT NULL REFERENCES legacy.import_batches(id) ON DELETE RESTRICT,
  source_table   TEXT NOT NULL CHECK (char_length(btrim(source_table)) BETWEEN 1 AND 100),
  source_id      TEXT NOT NULL CHECK (char_length(btrim(source_id)) BETWEEN 1 AND 160),
  legacy_email   TEXT CHECK (legacy_email IS NULL OR char_length(legacy_email) <= 320),
  mapped_owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  payload        JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  imported_at    TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  CONSTRAINT uq_legacy_records_source UNIQUE (batch_id, source_table, source_id)
);

CREATE TABLE IF NOT EXISTS legacy.quarantine_items (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id       UUID NOT NULL REFERENCES legacy.import_batches(id) ON DELETE RESTRICT,
  source_table   TEXT NOT NULL CHECK (char_length(btrim(source_table)) BETWEEN 1 AND 100),
  source_id      TEXT NOT NULL CHECK (char_length(btrim(source_id)) BETWEEN 1 AND 160),
  reason_code    TEXT NOT NULL CHECK (
    reason_code IN ('missing_owner', 'unknown_email', 'invalid_payload', 'duplicate_key', 'unverified_metric')
  ),
  reason_detail  TEXT NOT NULL CHECK (char_length(reason_detail) <= 1000),
  raw_payload    JSONB NOT NULL CHECK (jsonb_typeof(raw_payload) = 'object'),
  resolution_status TEXT NOT NULL DEFAULT 'pending_review' CHECK (
    resolution_status IN ('pending_review', 'resolved', 'discarded')
  ),
  resolved_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  resolved_at    TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1)
);

CREATE INDEX IF NOT EXISTS idx_legacy_quarantine_status ON legacy.quarantine_items(resolution_status, created_at DESC);

COMMIT;
