-- Migration: 20261223000003_views_and_rpcs.sql
-- Purpose: Ownership-respecting views (security_invoker = true) and atomic
--          transactional RPCs for scenario revisions, archiving, verified run
--          recording, role assignment, and audit logging.

BEGIN;

-- =============================================================================
-- 1. Ownership-Respecting Views (security_invoker = true enforces caller RLS)
-- =============================================================================
CREATE OR REPLACE VIEW public.project_summary_v
WITH (security_invoker = true)
AS
SELECT
  p.id,
  p.owner_id,
  p.name,
  p.description,
  p.therapeutic_area,
  p.status,
  p.created_at,
  p.updated_at,
  p.archived_at,
  p.schema_version,
  (SELECT count(*)::bigint FROM public.scenarios s WHERE s.project_id = p.id AND s.owner_id = p.owner_id AND s.status = 'active') AS active_scenario_count,
  (SELECT count(*)::bigint FROM public.run_history r WHERE r.project_id = p.id AND r.owner_id = p.owner_id AND r.status = 'active') AS active_run_count,
  (SELECT count(*)::bigint FROM public.report_metadata rm WHERE rm.project_id = p.id AND rm.owner_id = p.owner_id AND rm.status = 'active') AS active_report_count
FROM public.projects p;

CREATE OR REPLACE VIEW public.scenario_latest_revision_v
WITH (security_invoker = true)
AS
SELECT
  s.id AS scenario_id,
  s.owner_id,
  s.project_id,
  s.name,
  s.description,
  s.status,
  s.current_revision_num,
  s.created_at,
  s.updated_at,
  s.archived_at,
  sr.id AS latest_revision_id,
  sr.inputs AS latest_inputs,
  sr.outputs AS latest_outputs,
  sr.change_summary AS latest_change_summary,
  sr.created_at AS latest_revision_created_at
FROM public.scenarios s
LEFT JOIN public.scenario_revisions sr
  ON sr.scenario_id = s.id
 AND sr.owner_id = s.owner_id
 AND sr.revision_number = s.current_revision_num;

CREATE OR REPLACE VIEW public.run_history_summary_v
WITH (security_invoker = true)
AS
SELECT
  r.owner_id,
  count(*)::bigint AS total_runs,
  count(*) FILTER (WHERE r.verification_status = 'verified')::bigint AS verified_runs,
  count(*) FILTER (WHERE r.verdict = 'PASS')::bigint AS pass_count,
  count(*) FILTER (WHERE r.verdict = 'CAUTION')::bigint AS caution_count,
  count(*) FILTER (WHERE r.verdict = 'FAIL')::bigint AS fail_count,
  avg(r.probability) FILTER (WHERE r.probability IS NOT NULL) AS avg_probability,
  max(r.created_at) AS latest_run_at
FROM public.run_history r
WHERE r.status = 'active'
GROUP BY r.owner_id;

REVOKE ALL ON TABLE
  public.project_summary_v,
  public.scenario_latest_revision_v,
  public.run_history_summary_v
FROM PUBLIC, anon;

GRANT SELECT ON TABLE
  public.project_summary_v,
  public.scenario_latest_revision_v,
  public.run_history_summary_v
TO authenticated, service_role;

-- =============================================================================
-- 2. Transactional Scenario + Immutable Revision Save (caller-owned, idempotent)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.save_scenario_with_revision(
  p_project_id      UUID,
  p_scenario_id     UUID,
  p_name            TEXT,
  p_description     TEXT,
  p_inputs          JSONB,
  p_outputs         JSONB DEFAULT NULL,
  p_change_summary  TEXT DEFAULT '',
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS TABLE (
  scenario_id     UUID,
  revision_id     UUID,
  revision_number INTEGER,
  replayed        BOOLEAN
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid           UUID := auth.uid();
  v_scenario_id   UUID;
  v_rev_id        UUID;
  v_next_rev      INTEGER;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_inputs IS NULL OR jsonb_typeof(p_inputs) <> 'object' THEN
    RAISE EXCEPTION 'inputs must be a JSON object' USING ERRCODE = '22023';
  END IF;

  -- Idempotency replay check scoped to authenticated owner
  IF p_idempotency_key IS NOT NULL AND char_length(btrim(p_idempotency_key)) > 0 THEN
    SELECT sr.scenario_id, sr.id, sr.revision_number
      INTO v_scenario_id, v_rev_id, v_next_rev
    FROM public.scenario_revisions sr
    WHERE sr.owner_id = v_uid
      AND sr.idempotency_key = p_idempotency_key
    LIMIT 1;

    IF FOUND THEN
      RETURN QUERY SELECT v_scenario_id, v_rev_id, v_next_rev, true;
      RETURN;
    END IF;
  END IF;

  -- Enforce parent project ownership & active status
  IF NOT EXISTS (
    SELECT 1
    FROM public.projects p
    WHERE p.id = p_project_id
      AND p.owner_id = v_uid
      AND p.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Target project not found, archived, or owned by another user'
      USING ERRCODE = '42501';
  END IF;

  IF p_scenario_id IS NULL THEN
    INSERT INTO public.scenarios (
      owner_id, project_id, name, description, current_revision_num, idempotency_key
    )
    VALUES (
      v_uid, p_project_id, p_name, COALESCE(p_description, ''), 1, NULLIF(btrim(p_idempotency_key), '')
    )
    RETURNING id, current_revision_num INTO v_scenario_id, v_next_rev;
  ELSE
    UPDATE public.scenarios s
       SET name = p_name,
           description = COALESCE(p_description, s.description),
           current_revision_num = s.current_revision_num + 1
     WHERE s.id = p_scenario_id
       AND s.owner_id = v_uid
       AND s.project_id = p_project_id
       AND s.status = 'active'
    RETURNING s.id, s.current_revision_num INTO v_scenario_id, v_next_rev;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Scenario not found, archived, or mismatched owner/project'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  INSERT INTO public.scenario_revisions (
    scenario_id, owner_id, revision_number, inputs, outputs, change_summary, created_by, idempotency_key
  )
  VALUES (
    v_scenario_id,
    v_uid,
    v_next_rev,
    p_inputs,
    p_outputs,
    COALESCE(p_change_summary, ''),
    v_uid,
    NULLIF(btrim(p_idempotency_key), '')
  )
  RETURNING id INTO v_rev_id;

  RETURN QUERY SELECT v_scenario_id, v_rev_id, v_next_rev, false;
END;
$$;

REVOKE ALL ON FUNCTION public.save_scenario_with_revision(UUID, UUID, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_scenario_with_revision(UUID, UUID, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT) TO authenticated, service_role;

-- =============================================================================
-- 3. Archive RPCs (explicit archive-first lifecycle)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.archive_project(p_project_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_now TIMESTAMPTZ := timezone('utc', now());
  v_updated INTEGER;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  UPDATE public.projects
     SET status = 'archived',
         archived_at = v_now,
         archived_by = v_uid
   WHERE id = p_project_id
     AND owner_id = v_uid
     AND status = 'active';
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  IF v_updated = 0 THEN
    RETURN false;
  END IF;

  UPDATE public.scenarios
     SET status = 'archived',
         archived_at = v_now,
         archived_by = v_uid
   WHERE project_id = p_project_id
     AND owner_id = v_uid
     AND status = 'active';

  UPDATE public.run_history
     SET status = 'archived',
         archived_at = v_now,
         archived_by = v_uid
   WHERE project_id = p_project_id
     AND owner_id = v_uid
     AND status = 'active';

  UPDATE public.report_metadata
     SET status = 'archived',
         archived_at = v_now,
         archived_by = v_uid
   WHERE project_id = p_project_id
     AND owner_id = v_uid
     AND status = 'active';

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.archive_project(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_project(UUID) TO authenticated, service_role;

-- =============================================================================
-- 4. Trusted Server-Only Operations (REVOKED from anon & authenticated)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.assign_user_role(
  p_target_user_id UUID,
  p_role           app_private.app_role,
  p_granted_by     UUID DEFAULT NULL,
  p_reason         TEXT DEFAULT NULL
)
RETURNS TABLE (user_id UUID, role app_private.app_role, granted_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now TIMESTAMPTZ := timezone('utc', now());
BEGIN
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), CASE WHEN current_setting('role', true) IN ('anon', 'authenticated') THEN current_setting('role', true) END, session_user) NOT IN ('service_role', 'postgres') THEN
    RAISE EXCEPTION 'assign_user_role requires service_role' USING ERRCODE = '42501';
  END IF;

  INSERT INTO app_private.user_roles AS ur (user_id, role, granted_by, granted_at, updated_at, reason)
  VALUES (p_target_user_id, p_role, p_granted_by, v_now, v_now, p_reason)
  ON CONFLICT ON CONSTRAINT user_roles_pkey DO UPDATE
    SET role = EXCLUDED.role,
        granted_by = EXCLUDED.granted_by,
        granted_at = v_now,
        updated_at = v_now,
        reason = EXCLUDED.reason;

  INSERT INTO public.audit_events (
    actor_id, owner_id, event_type, entity_table, entity_id, http_method, metadata
  )
  VALUES (
    p_granted_by,
    p_target_user_id,
    'role_assigned',
    'app_private.user_roles',
    p_target_user_id,
    'RPC',
    jsonb_build_object('role', p_role::text, 'reason', COALESCE(p_reason, ''))
  );

  RETURN QUERY
  SELECT ur.user_id, ur.role, ur.granted_at
  FROM app_private.user_roles ur
  WHERE ur.user_id = p_target_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_user_role(UUID, app_private.app_role, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_user_role(UUID, app_private.app_role, UUID, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.record_verified_run(
  p_owner_id            UUID,
  p_project_id          UUID,
  p_scenario_id         UUID,
  p_compound_name       TEXT,
  p_input_params        JSONB,
  p_probability         DOUBLE PRECISION,
  p_verdict             TEXT,
  p_model_name          TEXT,
  p_model_version       TEXT,
  p_verified_by         UUID DEFAULT NULL,
  p_confidence_interval JSONB DEFAULT NULL,
  p_shap_breakdown      JSONB DEFAULT NULL,
  p_phase_probabilities JSONB DEFAULT NULL,
  p_admet               JSONB DEFAULT NULL,
  p_warnings            JSONB DEFAULT '[]'::jsonb,
  p_idempotency_key     TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_existing_id UUID;
  v_new_id      UUID;
  v_now         TIMESTAMPTZ := timezone('utc', now());
BEGIN
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), CASE WHEN current_setting('role', true) IN ('anon', 'authenticated') THEN current_setting('role', true) END, session_user) NOT IN ('service_role', 'postgres') THEN
    RAISE EXCEPTION 'record_verified_run requires service_role' USING ERRCODE = '42501';
  END IF;

  IF p_idempotency_key IS NOT NULL AND char_length(btrim(p_idempotency_key)) > 0 THEN
    SELECT id INTO v_existing_id
    FROM public.run_history
    WHERE owner_id = p_owner_id
      AND idempotency_key = p_idempotency_key
    LIMIT 1;
    IF FOUND THEN
      RETURN v_existing_id;
    END IF;
  END IF;

  INSERT INTO public.run_history (
    owner_id,
    project_id,
    scenario_id,
    compound_name,
    input_params,
    toxicity,
    bioavailability,
    solubility,
    binding,
    molecular_weight,
    probability,
    verdict,
    confidence_interval,
    shap_breakdown,
    phase_probabilities,
    admet,
    warnings,
    model_name,
    model_version,
    verification_status,
    verified_by,
    verified_at,
    idempotency_key
  )
  VALUES (
    p_owner_id,
    p_project_id,
    p_scenario_id,
    p_compound_name,
    p_input_params,
    NULLIF(p_input_params ->> 'toxicity', '')::double precision,
    NULLIF(p_input_params ->> 'bioavailability', '')::double precision,
    NULLIF(p_input_params ->> 'solubility', '')::double precision,
    NULLIF(p_input_params ->> 'binding', '')::double precision,
    NULLIF(p_input_params ->> 'molecular_weight', '')::double precision,
    p_probability,
    p_verdict,
    p_confidence_interval,
    p_shap_breakdown,
    p_phase_probabilities,
    p_admet,
    COALESCE(p_warnings, '[]'::jsonb),
    p_model_name,
    p_model_version,
    'verified',
    p_verified_by,
    v_now,
    NULLIF(btrim(p_idempotency_key), '')
  )
  RETURNING id INTO v_new_id;

  INSERT INTO public.audit_events (
    actor_id, owner_id, event_type, entity_table, entity_id, http_method, metadata
  )
  VALUES (
    p_verified_by,
    p_owner_id,
    'verified_run_recorded',
    'public.run_history',
    v_new_id,
    'RPC',
    jsonb_build_object('model_version', COALESCE(p_model_version, ''), 'verdict', p_verdict)
  );

  RETURN v_new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_verified_run(
  UUID, UUID, UUID, TEXT, JSONB, DOUBLE PRECISION, TEXT, TEXT, TEXT, UUID, JSONB, JSONB, JSONB, JSONB, JSONB, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_verified_run(
  UUID, UUID, UUID, TEXT, JSONB, DOUBLE PRECISION, TEXT, TEXT, TEXT, UUID, JSONB, JSONB, JSONB, JSONB, JSONB, TEXT
) TO service_role;

CREATE OR REPLACE FUNCTION public.log_audit_event(
  p_actor_id        UUID,
  p_owner_id        UUID,
  p_event_type      TEXT,
  p_entity_table    TEXT,
  p_entity_id       UUID DEFAULT NULL,
  p_http_method     TEXT DEFAULT NULL,
  p_request_path    TEXT DEFAULT NULL,
  p_http_status     INTEGER DEFAULT NULL,
  p_request_id      TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL,
  p_metadata        JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id UUID;
BEGIN
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), CASE WHEN current_setting('role', true) IN ('anon', 'authenticated') THEN current_setting('role', true) END, session_user) NOT IN ('service_role', 'postgres') THEN
    RAISE EXCEPTION 'log_audit_event requires service_role' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.audit_events (
    actor_id, owner_id, event_type, entity_table, entity_id,
    http_method, request_path, http_status, request_id, idempotency_key, metadata
  )
  VALUES (
    p_actor_id, p_owner_id, p_event_type, p_entity_table, p_entity_id,
    p_http_method, p_request_path, p_http_status, p_request_id,
    NULLIF(btrim(p_idempotency_key), ''), COALESCE(p_metadata, '{}'::jsonb)
  )
  ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL AND p_idempotency_key IS NOT NULL THEN
    SELECT id INTO v_id FROM public.audit_events WHERE idempotency_key = p_idempotency_key LIMIT 1;
  END IF;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.log_audit_event(UUID, UUID, TEXT, TEXT, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, JSONB)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_audit_event(UUID, UUID, TEXT, TEXT, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, JSONB)
  TO service_role;

COMMIT;
