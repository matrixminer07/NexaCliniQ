-- RLS, Role Isolation, Constraint, Immutability, Storage & RPC Verification Suite
-- Target: Run against local/staging Supabase Postgres AFTER migrations + seed.sql.
-- Usage:  psql "$STAGING_OR_LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_and_constraints.sql
-- Every test runs inside a single transaction and ends with ROLLBACK.

BEGIN;

-- =============================================================================
-- Test 1: ANONYMOUS (role = anon) — zero workspace access
-- =============================================================================
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{}', true);
SELECT set_config('request.jwt.claim.role', 'anon', true);
SELECT set_config('request.jwt.claim.sub', '', true);

DO $$
BEGIN
  BEGIN
    PERFORM 1 FROM public.projects LIMIT 1;
    RAISE EXCEPTION 'FAIL: anon could SELECT public.projects';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: anon denied SELECT public.projects';
  END;

  BEGIN
    PERFORM 1 FROM public.run_history_summary_v LIMIT 1;
    RAISE EXCEPTION 'FAIL: anon could SELECT public.run_history_summary_v';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: anon denied SELECT public.run_history_summary_v';
  END;

  BEGIN
    PERFORM 1 FROM app_private.user_roles LIMIT 1;
    RAISE EXCEPTION 'FAIL: anon could SELECT app_private.user_roles';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: anon denied SELECT app_private.user_roles';
  END;

  BEGIN
    PERFORM 1 FROM public.save_scenario_with_revision(
      'aaaaaaaa-0000-4000-8000-000000000001', NULL, 'Bad', '', '{}'::jsonb
    );
    RAISE EXCEPTION 'FAIL: anon could execute save_scenario_with_revision';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: anon denied RPC save_scenario_with_revision';
  END;

  BEGIN
    INSERT INTO storage.objects (bucket_id, name) VALUES ('reports', '11111111-1111-4111-8111-111111111111/anon.pdf');
    RAISE EXCEPTION 'FAIL: anon could INSERT into private reports bucket';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: anon denied private reports storage insert';
  END;
END;
$$;

-- =============================================================================
-- Test 2: ALICE (authenticated researcher) — own CRUD allowed, Bob/admin blocked
-- =============================================================================
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);

DO $$
DECLARE
  v_cnt INTEGER;
  v_scen UUID;
  v_rev1 UUID;
  v_scen_replay UUID;
  v_rev_replay UUID;
  v_replayed BOOLEAN;
BEGIN
  -- Alice sees only her own project
  SELECT count(*) INTO v_cnt FROM public.projects;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'FAIL: Alice expected 1 project, saw %', v_cnt;
  END IF;

  -- Alice sees only her own rows in security_invoker views
  SELECT count(*) INTO v_cnt FROM public.project_summary_v;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'FAIL: Alice expected 1 row in project_summary_v, saw %', v_cnt;
  END IF;

  -- Alice cannot read app_private.user_roles directly
  BEGIN
    PERFORM 1 FROM app_private.user_roles LIMIT 1;
    RAISE EXCEPTION 'FAIL: Alice could SELECT app_private.user_roles';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: Alice denied direct access to app_private.user_roles';
  END;

  -- Alice cannot read legacy quarantine schema
  BEGIN
    PERFORM 1 FROM legacy.quarantine_items LIMIT 1;
    RAISE EXCEPTION 'FAIL: Alice could SELECT legacy.quarantine_items';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: Alice denied legacy.quarantine_items';
  END;

  -- Alice cannot reassign her project owner_id to Bob
  BEGIN
    UPDATE public.projects
       SET owner_id = '22222222-2222-4222-8222-222222222222'
     WHERE id = 'aaaaaaaa-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'FAIL: Alice reassigned project owner_id to Bob';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: Alice blocked from reassigning owner_id';
  END;

  -- Alice cannot attach a scenario to Bob's project (RLS + composite owner FK)
  BEGIN
    INSERT INTO public.scenarios (owner_id, project_id, name)
    VALUES ('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-0000-4000-8000-000000000001', 'Cross-owner Attack');
    RAISE EXCEPTION 'FAIL: Alice linked scenario to Bob project';
  EXCEPTION WHEN foreign_key_violation OR insufficient_privilege THEN
    RAISE NOTICE 'PASS: Alice blocked from linking scenario to Bob project';
  END;

  -- Alice cannot spoof verified run results
  BEGIN
    INSERT INTO public.run_history (
      owner_id, compound_name, input_params, probability, verdict, verification_status, verified_at
    )
    VALUES (
      '11111111-1111-4111-8111-111111111111', 'Spoofed', '{}'::jsonb, 0.99, 'PASS', 'verified', timezone('utc', now())
    );
    RAISE EXCEPTION 'FAIL: Alice inserted verified run directly';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: Alice blocked from inserting verified run_history';
  END;

  -- Alice cannot modify immutable scenario_revisions
  BEGIN
    UPDATE public.scenario_revisions
       SET change_summary = 'tampered'
     WHERE id = 'aaaaaaaa-0000-4000-8000-000000000011';
    RAISE EXCEPTION 'FAIL: Alice updated immutable scenario_revisions';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: Alice blocked from updating scenario_revisions';
  END;

  -- Alice cannot insert audit_events directly
  BEGIN
    INSERT INTO public.audit_events (actor_id, event_type, entity_table)
    VALUES ('11111111-1111-4111-8111-111111111111', 'forged', 'public.projects');
    RAISE EXCEPTION 'FAIL: Alice inserted audit_events directly';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: Alice blocked from writing audit_events';
  END;

  -- Alice cannot call service_role-only assign_user_role
  BEGIN
    PERFORM 1 FROM public.assign_user_role(
      '11111111-1111-4111-8111-111111111111', 'admin'::app_private.app_role, NULL, 'self-escalation'
    );
    RAISE EXCEPTION 'FAIL: Alice executed assign_user_role';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: Alice denied RPC assign_user_role';
  END;

  -- Alice cannot insert report metadata pointing into Bob's storage folder
  BEGIN
    INSERT INTO public.report_metadata (
      owner_id, title, report_type, storage_bucket, storage_path, mime_type, byte_size
    )
    VALUES (
      '11111111-1111-4111-8111-111111111111',
      'Cross-user Report',
      'executive_pdf',
      'reports',
      '22222222-2222-4222-8222-222222222222/stolen.pdf',
      'application/pdf',
      1024
    );
    RAISE EXCEPTION 'FAIL: Alice referenced Bob storage prefix';
  EXCEPTION WHEN check_violation OR insufficient_privilege THEN
    RAISE NOTICE 'PASS: Alice blocked from referencing Bob storage prefix';
  END;

  -- Transactional idempotent save_scenario_with_revision works and replays cleanly
  SELECT scenario_id, revision_id, replayed
    INTO v_scen, v_rev1, v_replayed
  FROM public.save_scenario_with_revision(
    'aaaaaaaa-0000-4000-8000-000000000001',
    NULL,
    'Idempotent Scenario',
    'Created inside test tx',
    '{"toxicity":0.2,"bioavailability":0.8}'::jsonb,
    NULL,
    'v1',
    'test-idem-alice-1'
  );
  IF v_replayed IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'FAIL: First save should not be marked replayed';
  END IF;

  SELECT scenario_id, revision_id, replayed
    INTO v_scen_replay, v_rev_replay, v_replayed
  FROM public.save_scenario_with_revision(
    'aaaaaaaa-0000-4000-8000-000000000001',
    NULL,
    'Idempotent Scenario',
    'Created inside test tx',
    '{"toxicity":0.2,"bioavailability":0.8}'::jsonb,
    NULL,
    'v1',
    'test-idem-alice-1'
  );
  IF v_replayed IS DISTINCT FROM true OR v_rev_replay <> v_rev1 OR v_scen_replay <> v_scen THEN
    RAISE EXCEPTION 'FAIL: Idempotency replay did not return original scenario/revision';
  END IF;
  RAISE NOTICE 'PASS: Transactional idempotent save_scenario_with_revision succeeded';
END;
$$;

-- =============================================================================
-- Test 3: BOB (authenticated researcher) — isolated from Alice's rows
-- =============================================================================
SELECT set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);

DO $$
DECLARE
  v_cnt INTEGER;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.projects WHERE owner_id = '11111111-1111-4111-8111-111111111111';
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL: Bob saw Alice project!';
  END IF;

  UPDATE public.notes
     SET body = 'Bob tamper'
   WHERE id = 'aaaaaaaa-0000-4000-8000-000000000040';
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL: Bob modified Alice note!';
  END IF;

  DELETE FROM public.report_metadata WHERE id = 'aaaaaaaa-0000-4000-8000-000000000050';
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL: Bob deleted Alice report_metadata!';
  END IF;

  RAISE NOTICE 'PASS: Bob isolated from Alice rows across SELECT/UPDATE/DELETE';
END;
$$;

-- =============================================================================
-- Test 4: ADMIN (authenticated with role='admin' in app_private.user_roles)
-- =============================================================================
SELECT set_config('request.jwt.claims', '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);

DO $$
DECLARE
  v_cnt INTEGER;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.projects;
  IF v_cnt < 2 THEN
    RAISE EXCEPTION 'FAIL: Admin expected to view Alice + Bob projects, saw %', v_cnt;
  END IF;

  SELECT count(*) INTO v_cnt FROM public.audit_events;
  IF v_cnt < 1 THEN
    RAISE EXCEPTION 'FAIL: Admin expected to read audit_events';
  END IF;

  -- Even admin authenticated JWT cannot directly mutate audit_events or user_roles
  BEGIN
    UPDATE public.audit_events SET event_type = 'tampered';
    RAISE EXCEPTION 'FAIL: Admin JWT updated audit_events';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: Admin JWT still denied direct audit_events mutation';
  END;

  RAISE NOTICE 'PASS: Admin role derived solely from app_private.user_roles';
END;
$$;

-- =============================================================================
-- Test 5: TRUSTED SERVICE ROLE — can record verified runs & audit events
-- =============================================================================
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT set_config('request.jwt.claim.role', 'service_role', true);

DO $$
DECLARE
  v_run_id UUID;
BEGIN
  v_run_id := public.record_verified_run(
    '11111111-1111-4111-8111-111111111111',
    'aaaaaaaa-0000-4000-8000-000000000001',
    'aaaaaaaa-0000-4000-8000-000000000010',
    'NX-TRUSTED-TEST',
    '{"toxicity":0.18,"bioavailability":0.84,"solubility":0.75,"binding":0.88,"molecular_weight":0.42}'::jsonb,
    0.81,
    'PASS',
    'verified-test-model',
    'v1.0.0',
    '33333333-3333-4333-8333-333333333333',
    NULL, NULL, NULL, NULL, '[]'::jsonb,
    'test-verified-run-idem-1'
  );
  IF v_run_id IS NULL THEN
    RAISE EXCEPTION 'FAIL: service_role record_verified_run returned NULL';
  END IF;

  -- Even service_role cannot violate append-only audit_events
  BEGIN
    DELETE FROM public.audit_events WHERE id = '33333333-0000-4000-8000-000000000099';
    RAISE EXCEPTION 'FAIL: audit_events allowed DELETE';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: audit_events strictly append-only';
  END;

  RAISE NOTICE 'PASS: service_role verified run recording and append-only audit enforced';
END;
$$;

-- =============================================================================
-- Test 6: FINANCIAL PLANNING NPV VERTICAL SLICE (Migration 000005)
-- =============================================================================
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);

DO $$
DECLARE
  v_calc      JSONB;
  v_saved_1   RECORD;
  v_replay    RECORD;
  v_saved_2   RECORD;
  v_dup       RECORD;
  v_archived  BOOLEAN;
BEGIN
  -- Reference exactness check: outlay 100, inflow 110 after 1 year at 10% => EXACT 0
  v_calc := public.calculate_npv_simple_annual('USD', 100, ARRAY[110]::numeric[], 10);
  IF (v_calc ->> 'npv')::numeric <> 0 THEN
    RAISE EXCEPTION 'FAIL: expected exact NPV 0 for 100 / [110] / 10%%, got %', v_calc ->> 'npv';
  END IF;

  -- Reject discount rate <= -100%
  BEGIN
    PERFORM public.calculate_npv_simple_annual('USD', 100, ARRAY[110]::numeric[], -100);
    RAISE EXCEPTION 'FAIL: rate -100%% should have been rejected';
  EXCEPTION WHEN invalid_parameter_value THEN
    RAISE NOTICE 'PASS: rate -100%% rejected';
  END;

  -- Reject non-finite NaN
  BEGIN
    PERFORM public.calculate_npv_simple_annual('USD', 'NaN'::numeric, ARRAY[110]::numeric[], 10);
    RAISE EXCEPTION 'FAIL: NaN outlay should have been rejected';
  EXCEPTION WHEN invalid_parameter_value THEN
    RAISE NOTICE 'PASS: NaN outlay rejected';
  END;

  -- Atomic create + idempotent replay
  SELECT * INTO v_saved_1
  FROM public.save_financial_scenario_revision(
    'aaaaaaaa-0000-4000-8000-000000000001',
    NULL,
    'SQL Test NPV Scenario',
    'Exact zero verification',
    'simple_annual_npv',
    '{"currency":"USD","initial_outlay":100,"annual_cash_flows":[110],"discount_rate_pct":10}'::jsonb,
    'Initial commit',
    NULL,
    'sql-test-npv-idem-1'
  );
  IF v_saved_1.replayed OR v_saved_1.revision_number <> 1 OR (v_saved_1.outputs ->> 'npv')::numeric <> 0 THEN
    RAISE EXCEPTION 'FAIL: unexpected save_financial_scenario_revision result';
  END IF;

  SELECT * INTO v_replay
  FROM public.save_financial_scenario_revision(
    'aaaaaaaa-0000-4000-8000-000000000001',
    NULL,
    'SQL Test NPV Scenario',
    'Exact zero verification',
    'simple_annual_npv',
    '{"currency":"USD","initial_outlay":100,"annual_cash_flows":[110],"discount_rate_pct":10}'::jsonb,
    'Retry commit',
    NULL,
    'sql-test-npv-idem-1'
  );
  IF NOT v_replay.replayed OR v_replay.revision_id <> v_saved_1.revision_id THEN
    RAISE EXCEPTION 'FAIL: idempotency retry did not replay original committed revision';
  END IF;

  -- Save rev 2 with matching expected_revision_num = 1
  SELECT * INTO v_saved_2
  FROM public.save_financial_scenario_revision(
    'aaaaaaaa-0000-4000-8000-000000000001',
    v_saved_1.scenario_id,
    'SQL Test NPV Scenario',
    'Updated cash flow',
    'simple_annual_npv',
    '{"currency":"USD","initial_outlay":100,"annual_cash_flows":[121],"discount_rate_pct":10}'::jsonb,
    'Rev 2 update',
    1,
    'sql-test-npv-idem-2'
  );
  IF v_saved_2.revision_number <> 2 OR (v_saved_2.outputs ->> 'npv')::numeric <> 10 THEN
    RAISE EXCEPTION 'FAIL: expected rev 2 NPV=10, got rev=% npv=%', v_saved_2.revision_number, v_saved_2.outputs ->> 'npv';
  END IF;

  -- Stale optimistic concurrency check (expected_revision_num = 1 when current is 2) must raise 40001
  BEGIN
    PERFORM * FROM public.save_financial_scenario_revision(
      'aaaaaaaa-0000-4000-8000-000000000001',
      v_saved_1.scenario_id,
      'Stale Edit',
      '',
      'simple_annual_npv',
      '{"currency":"USD","initial_outlay":100,"annual_cash_flows":[130],"discount_rate_pct":10}'::jsonb,
      'Stale edit attempt',
      1,
      'sql-test-npv-idem-stale'
    );
    RAISE EXCEPTION 'FAIL: stale revision edit should have raised serialization_failure';
  EXCEPTION WHEN serialization_failure THEN
    RAISE NOTICE 'PASS: concurrent edit conflict rejected with 40001';
  END;

  -- Duplicate scenario + archive
  SELECT * INTO v_dup
  FROM public.duplicate_financial_scenario(
    v_saved_1.scenario_id,
    'SQL Test NPV Copy',
    v_saved_1.revision_id,
    'sql-test-npv-dup-1'
  );
  IF v_dup.scenario_id = v_saved_1.scenario_id OR (v_dup.outputs ->> 'npv')::numeric <> 0 THEN
    RAISE EXCEPTION 'FAIL: duplicate_financial_scenario did not preserve source revision 1';
  END IF;

  v_archived := public.archive_financial_scenario(v_dup.scenario_id);
  IF NOT v_archived THEN
    RAISE EXCEPTION 'FAIL: archive_financial_scenario returned false for own active scenario';
  END IF;

  -- Bob cannot archive or duplicate Alice's scenario
  PERFORM set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}', true);
  PERFORM set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);

  IF public.archive_financial_scenario(v_saved_1.scenario_id) THEN
    RAISE EXCEPTION 'FAIL: Bob archived Alice scenario';
  END IF;

  BEGIN
    PERFORM * FROM public.duplicate_financial_scenario(
      v_saved_1.scenario_id, 'Bob Theft Copy', NULL, 'bob-theft-dup'
    );
    RAISE EXCEPTION 'FAIL: Bob duplicated Alice scenario';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS: Bob blocked from duplicating Alice scenario';
  END;

  RAISE NOTICE 'PASS: Financial planning NPV RPC, idempotency, concurrency, duplicate, archive & isolation verified';
END;
$$;

ROLLBACK;
