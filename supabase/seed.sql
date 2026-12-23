-- Local development & staging test fixtures ONLY (DO NOT run in production).
-- Deterministic UUIDs for anonymous (unauthenticated), Alice, Bob, and Admin.
-- Note: Passwords are NOT valid production credentials; local Auth uses test-only placeholders.

BEGIN;

-- =============================================================================
-- 1. Local Auth Users (Alice, Bob, Admin)
-- =============================================================================
INSERT INTO auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
VALUES
  (
    '11111111-1111-4111-8111-111111111111',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'alice.local@nexacliniq.test',
    crypt('LocalTestOnly-Alice-NotProd!', gen_salt('bf')),
    timezone('utc', now()),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"display_name":"Alice Researcher"}'::jsonb,
    timezone('utc', now()),
    timezone('utc', now())
  ),
  (
    '22222222-2222-4222-8222-222222222222',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'bob.local@nexacliniq.test',
    crypt('LocalTestOnly-Bob-NotProd!', gen_salt('bf')),
    timezone('utc', now()),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"display_name":"Bob Analyst"}'::jsonb,
    timezone('utc', now()),
    timezone('utc', now())
  ),
  (
    '33333333-3333-4333-8333-333333333333',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'admin.local@nexacliniq.test',
    crypt('LocalTestOnly-Admin-NotProd!', gen_salt('bf')),
    timezone('utc', now()),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{"display_name":"Admin Operator"}'::jsonb,
    timezone('utc', now()),
    timezone('utc', now())
  )
ON CONFLICT (id) DO NOTHING;

-- Ensure profiles exist (trigger handles fresh inserts; safe idempotent upsert here)
INSERT INTO public.profiles (id, display_name, organization, job_title)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'Alice Researcher', 'NexaCliniQ Local Lab', 'Lead Scientist'),
  ('22222222-2222-4222-8222-222222222222', 'Bob Analyst', 'NexaCliniQ Local Lab', 'Bioinformatics Analyst'),
  ('33333333-3333-4333-8333-333333333333', 'Admin Operator', 'NexaCliniQ Ops', 'Platform Administrator')
ON CONFLICT (id) DO NOTHING;

-- Protected role store assignments (NEVER stored on profiles)
INSERT INTO app_private.user_roles (user_id, role, reason)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'researcher', 'local_fixture'),
  ('22222222-2222-4222-8222-222222222222', 'researcher', 'local_fixture'),
  ('33333333-3333-4333-8333-333333333333', 'admin', 'local_fixture_admin')
ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role, reason = EXCLUDED.reason;

-- =============================================================================
-- 2. Owned Projects (Alice & Bob)
-- =============================================================================
INSERT INTO public.projects (id, owner_id, name, description, therapeutic_area, idempotency_key)
VALUES
  (
    'aaaaaaaa-0000-4000-8000-000000000001',
    '11111111-1111-4111-8111-111111111111',
    'Alice Oncology Kinase Program',
    'Local fixture project owned by Alice.',
    'oncology',
    'seed-alice-proj-1'
  ),
  (
    'bbbbbbbb-0000-4000-8000-000000000001',
    '22222222-2222-4222-8222-222222222222',
    'Bob CNS BBB Screening',
    'Local fixture project owned by Bob.',
    'cns',
    'seed-bob-proj-1'
  )
ON CONFLICT (id) DO NOTHING;

-- =============================================================================
-- 3. Scenarios & Immutable Revisions
-- =============================================================================
INSERT INTO public.scenarios (id, owner_id, project_id, name, description, current_revision_num, idempotency_key)
VALUES
  (
    'aaaaaaaa-0000-4000-8000-000000000010',
    '11111111-1111-4111-8111-111111111111',
    'aaaaaaaa-0000-4000-8000-000000000001',
    'Alice Baseline Kinase Screen',
    'Baseline parameters for Alice fixture scenario.',
    1,
    'seed-alice-scen-1'
  ),
  (
    'bbbbbbbb-0000-4000-8000-000000000010',
    '22222222-2222-4222-8222-222222222222',
    'bbbbbbbb-0000-4000-8000-000000000001',
    'Bob BBB Penetration Case',
    'Baseline parameters for Bob fixture scenario.',
    1,
    'seed-bob-scen-1'
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.scenario_revisions (id, scenario_id, owner_id, revision_number, inputs, outputs, change_summary, created_by, idempotency_key)
VALUES
  (
    'aaaaaaaa-0000-4000-8000-000000000011',
    'aaaaaaaa-0000-4000-8000-000000000010',
    '11111111-1111-4111-8111-111111111111',
    1,
    '{"toxicity":0.24,"bioavailability":0.76,"solubility":0.68,"binding":0.82,"molecular_weight":0.46}'::jsonb,
    '{"note":"fixture_unverified"}'::jsonb,
    'Initial local seed snapshot',
    '11111111-1111-4111-8111-111111111111',
    'seed-alice-rev-1'
  ),
  (
    'bbbbbbbb-0000-4000-8000-000000000011',
    'bbbbbbbb-0000-4000-8000-000000000010',
    '22222222-2222-4222-8222-222222222222',
    1,
    '{"toxicity":0.31,"bioavailability":0.64,"solubility":0.59,"binding":0.74,"molecular_weight":0.39}'::jsonb,
    '{"note":"fixture_unverified"}'::jsonb,
    'Initial local seed snapshot',
    '22222222-2222-4222-8222-222222222222',
    'seed-bob-rev-1'
  )
ON CONFLICT (id) DO NOTHING;

-- =============================================================================
-- 4. Tags, Join Rows, Notes, Run History & Report Metadata
-- =============================================================================
INSERT INTO public.tags (id, owner_id, name, color)
VALUES
  ('aaaaaaaa-0000-4000-8000-000000000020', '11111111-1111-4111-8111-111111111111', 'oncology', '#E24B4A'),
  ('bbbbbbbb-0000-4000-8000-000000000020', '22222222-2222-4222-8222-222222222222', 'cns', '#7F77DD')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.scenario_tags (scenario_id, tag_id, owner_id)
VALUES
  ('aaaaaaaa-0000-4000-8000-000000000010', 'aaaaaaaa-0000-4000-8000-000000000020', '11111111-1111-4111-8111-111111111111'),
  ('bbbbbbbb-0000-4000-8000-000000000010', 'bbbbbbbb-0000-4000-8000-000000000020', '22222222-2222-4222-8222-222222222222')
ON CONFLICT (scenario_id, tag_id) DO NOTHING;

INSERT INTO public.run_history (
  id, owner_id, project_id, scenario_id, scenario_revision_id, compound_name,
  therapeutic_area, input_params, toxicity, bioavailability, solubility, binding,
  molecular_weight, probability, verdict, model_name, model_version,
  verification_status, verified_by, verified_at, idempotency_key
)
VALUES
  (
    'aaaaaaaa-0000-4000-8000-000000000030',
    '11111111-1111-4111-8111-111111111111',
    'aaaaaaaa-0000-4000-8000-000000000001',
    'aaaaaaaa-0000-4000-8000-000000000010',
    'aaaaaaaa-0000-4000-8000-000000000011',
    'NX-ALICE-001',
    'oncology',
    '{"toxicity":0.24,"bioavailability":0.76,"solubility":0.68,"binding":0.82,"molecular_weight":0.46}'::jsonb,
    0.24, 0.76, 0.68, 0.82, 0.46,
    0.72, 'PASS', 'fixture-verified-stub', 'local-v1',
    'verified', '33333333-3333-4333-8333-333333333333', timezone('utc', now()),
    'seed-alice-run-1'
  ),
  (
    'bbbbbbbb-0000-4000-8000-000000000030',
    '22222222-2222-4222-8222-222222222222',
    'bbbbbbbb-0000-4000-8000-000000000001',
    'bbbbbbbb-0000-4000-8000-000000000010',
    'bbbbbbbb-0000-4000-8000-000000000011',
    'NX-BOB-001',
    'cns',
    '{"toxicity":0.31,"bioavailability":0.64,"solubility":0.59,"binding":0.74,"molecular_weight":0.39}'::jsonb,
    0.31, 0.64, 0.59, 0.74, 0.39,
    NULL, NULL, NULL, NULL,
    'unverified', NULL, NULL,
    'seed-bob-run-1'
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.notes (id, owner_id, scenario_id, body)
VALUES
  ('aaaaaaaa-0000-4000-8000-000000000040', '11111111-1111-4111-8111-111111111111', 'aaaaaaaa-0000-4000-8000-000000000010', 'Alice private scenario note.'),
  ('bbbbbbbb-0000-4000-8000-000000000040', '22222222-2222-4222-8222-222222222222', 'bbbbbbbb-0000-4000-8000-000000000010', 'Bob private scenario note.')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.report_metadata (
  id, owner_id, project_id, scenario_id, title, report_type,
  storage_bucket, storage_path, mime_type, byte_size, idempotency_key
)
VALUES
  (
    'aaaaaaaa-0000-4000-8000-000000000050',
    '11111111-1111-4111-8111-111111111111',
    'aaaaaaaa-0000-4000-8000-000000000001',
    'aaaaaaaa-0000-4000-8000-000000000010',
    'Alice Executive Summary PDF',
    'executive_pdf',
    'reports',
    '11111111-1111-4111-8111-111111111111/exec-summary-001.pdf',
    'application/pdf',
    42000,
    'seed-alice-report-1'
  ),
  (
    'bbbbbbbb-0000-4000-8000-000000000050',
    '22222222-2222-4222-8222-222222222222',
    'bbbbbbbb-0000-4000-8000-000000000001',
    'bbbbbbbb-0000-4000-8000-000000000010',
    'Bob Market CSV Export',
    'market_csv',
    'reports',
    '22222222-2222-4222-8222-222222222222/market-001.csv',
    'text/csv',
    1024,
    'seed-bob-report-1'
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.audit_events (id, actor_id, owner_id, event_type, entity_table, entity_id, http_method, metadata, idempotency_key)
VALUES
  (
    '33333333-0000-4000-8000-000000000099',
    '33333333-3333-4333-8333-333333333333',
    '11111111-1111-4111-8111-111111111111',
    'local_seed_initialized',
    'public.projects',
    'aaaaaaaa-0000-4000-8000-000000000001',
    'RPC',
    '{"fixture":true}'::jsonb,
    'seed-audit-init-1'
  )
ON CONFLICT (id) DO NOTHING;

-- Isolated legacy quarantine fixture example
INSERT INTO legacy.import_batches (id, source_system, source_snapshot, dry_run, total_source_rows, mapped_rows, quarantined_rows, completed_at)
VALUES (
  '99999999-0000-4000-8000-000000000001',
  'legacy_flask_postgres',
  'dry-run-fixture-2026-12-23',
  true,
  1,
  0,
  1,
  timezone('utc', now())
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO legacy.quarantine_items (id, batch_id, source_table, source_id, reason_code, reason_detail, raw_payload)
VALUES (
  '99999999-0000-4000-8000-000000000002',
  '99999999-0000-4000-8000-000000000001',
  'predictions',
  'legacy-pred-orphan-1',
  'missing_owner',
  'Legacy predictions table has no owner_id column; quarantined for manual review.',
  '{"compound_name":"Legacy-Orphan","probability":0.55}'::jsonb
)
ON CONFLICT (id) DO NOTHING;

COMMIT;
