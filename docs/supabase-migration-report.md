# NexaCliniQ Supabase Dry-Run Migration Report

> **Status**: DRY RUN / STAGING ONLY. No production database or Supabase project has been modified. Live PostgreSQL execution was skipped in this workspace because `supabase`, `psql`, and `docker` CLIs are not installed here.

## 1. Existing Source Data Shape Audit

| Source File | Tables Found | Ownership Column? | Role Store | Drift / Risk Notes |
|---|---|---|---|---|
| `database/init.sql` | `users`, `sessions`, `audit_logs`, `predictions`, `scenarios`, `active_learning_queue`, `raw_bioactivity`, `training_data`, `model_versions`, `drift_alerts` | **NO** (`predictions`, `scenarios`, `audit_logs`, `active_learning_queue` have zero `owner_id`) | None on `users` | Uses legacy custom `sessions` token table; no RLS; unbounded `TEXT` columns |
| `alembic/versions/20260329_001_postgres_consolidation.py` | Same 9 tables (minus `sessions`), adds `users.role`, `mfa_secret`, `mfa_enabled`, `model_versions.sync_metadata` | **NO** | Editable `users.role` column | Missing `alembic.ini` & `alembic/env.py`; no RLS or owner constraints |
| `backend/db_pg.py` | Mirrors Alembic 9 tables | **NO** | Editable `users.role` column | Default `role = 'researcher'`; no FK ownership links |
| `node-backend/src/index.js` | `app_users`, `nexus_contacts` | **NO** | Hardcoded `'admin'` in Turn 1 Express tokens | Integer `SERIAL` IDs; not aligned with `auth.users` UUIDs |
| `frontend/src/types/index.ts` | `HistoryRecord`, `Scenario`, `FeatureSet`, `PredictionResponse`, `ShapBreakdown`, `AdmetProfile` | Client-side only | N/A | Maps cleanly into `public.run_history`, `public.scenarios`, `public.scenario_revisions`, `public.notes`, `public.tags` |

## 2. Target Supabase Schema Summary

- **Migrations** (`supabase/migrations/`):
  - `20261223000001_core_schema.sql` — extensions, non-exposed `app_private` and `legacy` schemas, protected `app_private.user_roles`, `public.profiles` (no `role` column), `public.projects`, `public.scenarios`, immutable `public.scenario_revisions`, guarded `public.run_history`, `public.notes`, `public.tags`, `public.scenario_tags`, `public.run_history_tags`, `public.report_metadata`, append-only `public.audit_events`, and `legacy.{import_batches,legacy_records,quarantine_items}`.
  - `20261223000002_rls_grants_and_storage.sql` — RLS enabled on all 15 tables (`public.*`, `app_private.user_roles`, `legacy.*`), `REVOKE ALL` from `PUBLIC`/`anon`/`authenticated`, least-privilege per-action owner policies (`USING` + `WITH CHECK` on `UPDATE`), zero `anon` workspace access, and private `reports` bucket with owner folder prefix policies.
  - `20261223000003_views_and_rpcs.sql` — `security_invoker = true` views (`project_summary_v`, `scenario_latest_revision_v`, `run_history_summary_v`), transactional `save_scenario_with_revision`, `archive_project`, and `service_role`-only `assign_user_role`, `record_verified_run`, and `log_audit_event`.
- **Generated TypeScript Types**: `frontend/src/types/supabase.ts` (`Database` interface matching every table, view, composite relationship, enum, and RPC).
- **Cross-owner Protection**: Every parent exposes `UNIQUE (id, owner_id)` and every child enforces a composite foreign key `(parent_id, owner_id)` so mismatched parent/child ownership is impossible even for privileged bugs.
- **Role Protection**: Privileges are queried exclusively from `app_private.user_roles` via `app_private.is_admin()` / `app_private.current_user_role()` (`SECURITY DEFINER`, `SET search_path = ''`). `public.profiles` contains **zero** role or privilege columns.

## 3. Legacy Ownership Mapping Strategy (Dry Run)

| Legacy Table | Target Table | Ownership Mapping Rule | When Owner Cannot Be Proven |
|---|---|---|---|
| `users` / `app_users` | `auth.users` + `public.profiles` + `app_private.user_roles` | Match by normalized lowercase `email`; never auto-grant `admin` from legacy `role` column (default `'researcher'`) | Quarantine to `legacy.quarantine_items` (`reason_code = 'unknown_email'`) |
| `predictions` | `public.run_history` (`verification_status = 'legacy_unverified'`) | Only migrate if an authenticated owner mapping table exists from external audit logs | **Quarantine** (`reason_code = 'missing_owner'`) — never assign to admin or a random user |
| `scenarios` | `public.scenarios` + initial `public.scenario_revisions` (`rev 1`) | Requires explicit `owner_id` mapping + target `project_id` | **Quarantine** (`reason_code = 'missing_owner'`) |
| `audit_logs` | `legacy.legacy_records` (read-only archive) | Do **not** mix untrusted legacy logs into append-only `public.audit_events` | Retain in `legacy.legacy_records` with `source_table = 'audit_logs'` |
| `active_learning_queue`, `raw_bioactivity`, `training_data`, `model_versions`, `drift_alerts` | Kept separate in `legacy.*` until ML service review | Not workspace user-owned data; do **not** expose to clients | Stage in `legacy.legacy_records` / review separately (do **not** load `*.joblib`) |
| `nexus_contacts` | Out of workspace scope | Public contact submissions should move to a dedicated server-only table/Edge Function | Retain in `legacy.legacy_records` (`source_table = 'nexus_contacts'`) |

## 4. Orphan Quarantine Rules & Count Reconciliation

Because legacy `predictions` and `scenarios` have **no `owner_id`**, a dry-run migration against any legacy snapshot must quarantine **100% of unowned rows** until a human steward approves an ownership CSV mapping.

| Metric | Reconciliation Rule | Dry-Run Expectation |
|---|---|---|
| `total_source_rows` | Count from legacy export per `source_table` | Recorded in `legacy.import_batches.total_source_rows` |
| `mapped_rows` | Rows linked to a verified `auth.users.id` UUID | `0` for unmapped legacy tables until ownership mapping CSV is reviewed |
| `quarantined_rows` | Rows inserted into `legacy.quarantine_items` (`pending_review`) | Equals `total_source_rows - mapped_rows` |
| **Balance check** | `mapped_rows + quarantined_rows = total_source_rows` | Must hold with **0 discrepancy** before approving any staging apply |

Dry-run reconciliation query (staging only, run as `service_role`/DBA):

```sql
SELECT
  b.id AS batch_id,
  b.source_system,
  b.dry_run,
  b.total_source_rows,
  b.mapped_rows,
  b.quarantined_rows,
  (b.mapped_rows + b.quarantined_rows) - b.total_source_rows AS reconciliation_delta,
  count(q.id) FILTER (WHERE q.resolution_status = 'pending_review') AS pending_quarantine_count
FROM legacy.import_batches b
LEFT JOIN legacy.quarantine_items q ON q.batch_id = b.id
GROUP BY b.id;
```

## 5. Archive & Deletion Behavior

| Entity | Archive Behavior | Deletion Behavior |
|---|---|---|
| `profiles` | Optional `archived_at` | No direct client `DELETE`; cascades only when `auth.users` row is deleted |
| `projects` | `public.archive_project(project_id)` atomically sets `status = 'archived'`, `archived_at`, `archived_by` across project, scenarios, runs, and reports | `ON DELETE RESTRICT` blocks deleting projects that still own scenarios, runs, notes, or reports |
| `scenarios` | Soft-archive via `status = 'archived'` + `archived_at`/`archived_by` | `ON DELETE RESTRICT` from `scenario_revisions` and `run_history` preserves revision auditability |
| `scenario_revisions` | Immutable snapshot (never archived separately) | `UPDATE` always blocked by trigger; `DELETE` revoked from clients and blocked unless trusted purge sets `app.allow_admin_purge = 'on'` |
| `run_history` | Soft-archive via `status = 'archived'` | Clients may delete **only** their own `unverified` runs; verified/legacy runs are retained |
| `report_metadata` | Soft-archive via `status = 'archived'` | Owner may delete metadata row; delete physical object from private `reports` bucket separately |
| `audit_events` | N/A | Strictly append-only (`BEFORE UPDATE OR DELETE` trigger blocks all mutations) |

## 6. Automated GitHub Actions Migration Workflow (Browser-Only — No Local CLI Required)

Because local software installation is not required, `.github/workflows/supabase-migrations.yml` automates Supabase migrations safely via the official Supabase CLI:

- **Manual trigger only (`workflow_dispatch`)** — never runs on pull requests or automatic pushes.
- **Defaults to `dry-run`** — previews pending migrations via `supabase db push --dry-run` and runs a read-only schema audit without modifying the database.
- **Main-branch and explicit confirmation guard for `apply`** — requires `refs/heads/main` and exact input `confirm_apply: APPLY_PRODUCTION_MIGRATIONS`.
- **No destructive operations** — never runs `supabase db reset`, `--include-seed`, `seed.sql`, or `rollback.sql`.
- **Automated read-only post-verification** — verifies 15 `public` tables, 19 total tables, 19 RLS-enabled tables, 0 `anon` privileges, 4 `security_invoker` views, 9 core RPCs, `on_auth_user_created` trigger, and the private `reports` bucket (`public = false`) via Supabase Management API `/database/query/read-only`.

## 7. Rollback Instructions

1. Export a restorable backup **before** rolling back:
   ```bash
   pg_dump --format=custom "$STAGING_DB_URL" > nexacliniq-pre-rollback.dump
   ```
2. Run the ordered teardown script against **staging only**:
   ```bash
   psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollback.sql
   ```
3. To roll back a local dev instance without manual SQL: `supabase db reset`.
4. Note: `rollback.sql` removes storage **policies** but does not delete uploaded files inside the private `reports` bucket — review and purge objects manually if needed.

## 8. Required External Settings (Variable Names Only)

| Setting / Env Var | Where Configured | Purpose |
|---|---|---|
| `VITE_SUPABASE_URL` | Vercel Environment Variables | Supabase project HTTPS URL |
| `VITE_SUPABASE_ANON_KEY` | Vercel Environment Variables | Browser-safe publishable (`sb_publishable_*`) or anon key (enforces RLS) |
| `VITE_SUPABASE_GOOGLE_ENABLED` | Vercel Environment Variables (optional, default `false`) | Set `true` only after configuring Google OAuth in Supabase Auth |
| `SUPABASE_ACCESS_TOKEN` | GitHub Actions Secrets | Personal Access Token for official Supabase CLI & read-only schema verification |
| `SUPABASE_PROJECT_REF` | GitHub Actions Secrets | Target Supabase project reference ID |
| `SUPABASE_DB_PASSWORD` | GitHub Actions Secrets | Target Supabase PostgreSQL password for `supabase link` / `supabase db push` |
| `SUPABASE_SERVICE_ROLE_KEY` | Trusted server / Edge Functions only (**never `VITE_`**) | Executes `assign_user_role`, `record_verified_run`, `log_audit_event`, and legacy quarantine jobs |
| `SUPABASE_AUTH_GOOGLE_CLIENT_ID` / `SUPABASE_AUTH_GOOGLE_SECRET` | Supabase Dashboard Auth provider settings | Optional Google OAuth SSO consolidated into Supabase Auth |
