# NexaClinIQ Maintainer Rebuild Rules & Baseline Audit

> Copy-only maintainer charter. Preserve and follow these rules in every subsequent stage.

## 1. Non-Negotiable Rules

1. **Work in this copy only.** Do not publish, delete repositories, or modify production data.
2. **Never print or commit secrets.** Reference environment variable names only (never values).
3. **Never silently replace working features.** Every behavioral change must be documented with before/after status.
4. **Never invent metrics or use a fake backend.** Any deterministic/heuristic or placeholder data must be explicitly labeled, never represented as live ML output or production telemetry.
5. **Keep the existing React / Vite / TypeScript project** (`frontend/`).
6. **Target backend platform: Supabase** for:
   - Identity / authentication (single login system)
   - Relational database (PostgreSQL + RLS)
   - Storage (datasets, reports, model metadata — never untrusted pickled artifacts loaded blindly)
   - Trusted server operations (Edge Functions / server-side routes with verified Supabase JWTs)
7. **Do not add Firebase or a second login system.** Consolidate legacy Flask JWT, Node JWT, and Google OAuth verification into Supabase Auth.
8. **Never load untrusted serialized artifacts** (`*.joblib`: `model.joblib`, `ensemble.joblib`, `backend/model.joblib`, `backend/ensemble.joblib`, `backend/ensemble/*.joblib`).
9. **Never mark a skipped check as passed.** Report skipped checks with explicit reason.
10. **End every stage with:**
    - Changed paths
    - Commands run
    - Actual results
    - Skipped checks
    - Manual setup required
    - Rollback checkpoint

## 2. Imported Repository State & Revision

- **Source repository**: `matrixminer07/NexaCliniQ`
- **Git revision**: Not available — `.git` is not present in this workspace (`fatal: not a git repository`).
- **Runtime environment**: Node.js `v22.24.0`, npm `10.9.9`, Python `3.11.2` (`pip3` not installed in PATH).
- **Pre-existing Turn 1 AI Studio import-migration changes present before this audit**:
  - Created: `/package.json`, `/metadata.json`, `/node-backend/src/mockData.js`
  - Deleted: `/requirements.txt`, `/requirements-gnn.txt`
  - Modified: `/node-backend/src/app.js`, `/node-backend/src/index.js`, `/.env.example`, `/frontend/tsconfig.json`, `/frontend/vite.config.ts`, `/frontend/src/services/api.ts`, `/frontend/src/lib/safeApi.ts`, `/frontend/src/utils/api.ts`, `/frontend/src/services/socket.ts`, `/frontend/src/hooks/useSocket.ts`, `/frontend/src/hooks/useWebSocket.ts`
  - **Important caveat**: `node-backend/src/mockData.js` and the extra routes added to `node-backend/src/app.js` act as a temporary in-memory mock/heuristic layer that enabled single-port boot in Turn 1. Under rule #4 above, this **must be replaced** by real Supabase persistence/auth and honest server operations (and `default dbAvailable = false` caused 5 regressions in `node-backend/test/api.test.js` — see Section 6).

## 3. Alternate Entry Points, Duplicates & Stale Files

| Area | Entry Point / Artifact | Notes |
|---|---|---|
| Frontend active SPA | `frontend/src/main.tsx` → `App.tsx` → `AppDashboard.tsx` | Primary UI (Vite + React 18 + TS + Tailwind v3 + DaisyUI + AntD v5) |
| Frontend empty stub | `frontend/app.py` (0 bytes) | Empty file referenced by nothing |
| Root Flask monolith | `app.py` (3,978 lines) | Legacy full-stack Flask + SocketIO + optional blueprint registration |
| Root legacy Flask API | `api.py` (711+ lines) | Older standalone Flask API (`debug=True`, open `CORS(app)`, port 5000) |
| Root alternate Flask | `api_52332.py`, `app_52332.py` | Alternate port-52332 Flask entry points (`debug=True`, open `CORS(app)`) |
| Backend Flask API | `backend/api.py` (1,969 lines) | Duplicate Flask + SocketIO API with `SKIP_AUTH_FOR_TESTS` bypass |
| Backend alternate Flask | `backend/api_52332.py` | Duplicate port-52332 Flask API (`debug=True`, open `CORS(app)`) |
| Backend blueprints | `backend/blueprints/*.py` | 61 of 75 routes are `501 Not implemented` TODO stubs (`auth.py` 10, `finance.py` 6, `governance.py` 7, `history.py` 7, `integrations.py` 14, `strategy.py` 17) |
| Node Express backend | `node-backend/src/index.js` → `app.js` | Active single-port runtime on `0.0.0.0:3000` (originally port 5050 for landing/auth/contact) |
| Legacy Streamlit | `docker/Dockerfile.streamlit`, `docker-compose.yml` | References `./app.py` as a Streamlit app though `app.py` is Flask |
| Untrusted artifacts | `model.joblib`, `ensemble.joblib`, `backend/model.joblib`, `backend/ensemble.joblib`, `backend/ensemble/*.joblib`, `backend/celerybeat-schedule` | Do **not** load in rebuild/tests; treat as untrusted serialized blobs |
| Legacy metadata | `model_metadata.json` | Reports `1.0` across accuracy/AUC/precision/recall/F1 on `n_train=126`, `n_test=32` — **unverified**, do not display as validated clinical accuracy |

## 4. Dev Auth, Test-Only Flags, Timers & Fallback Inventory

### Auth Bypasses / Dev Flags
- `backend/api.py:385`: `testing_bypass = app.config.get("TESTING") or os.getenv("SKIP_AUTH_FOR_TESTS") == "1" or "PYTEST_CURRENT_TEST" in os.environ` — bypasses JWT auth completely when set.
- `.github/workflows/ci.yml:39`: Sets `SKIP_AUTH_FOR_TESTS: "1"` in backend CI job.
- `app.py:1275`: `is_dev_mode = os.getenv('FLASK_ENV', '').lower() == 'development' or bool(app.debug)` — widens CORS to any `Origin`.
- `api.py:711`, `api_52332.py:801`, `backend/api_52332.py:751`: Run with `debug=True` and unrestricted `CORS(app)`.
- `node-backend/src/app.js` (Turn 1 state): Hardcodes `role: 'admin'` on issued tokens and newly registered in-memory users (inherited from original `node-backend/src/app.js:28`). **Must be replaced with proper least-privilege roles in Supabase.**
- `node-backend/src/index.js` (Turn 1 state): Generates ephemeral random `AUTH_JWT_SECRET` when unset; original exited with code 1.
- `frontend/src/services/api.ts:838`: `if (import.meta.env.DEV) return buildLocalPredictionResponse(payload)` — silently falls back to local heuristic prediction on API failure in dev mode.

### Hardcoded Fallback Values & Generated Confidence
- `frontend/src/utils/localPrediction.ts`: Client-side linear heuristic scoring (`0.05 + 0.3*bio + 0.3*bind + 0.2*sol - 0.4*tox + 0.05*mw`), synthetic `confidence_interval` (`spread = clamp(0.08 + (1-p)*0.06)`), synthetic `shap_breakdown`, synthetic `admet` profile, and synthetic `phase_probabilities`.
- `frontend/src/utils/confidence.ts`: Maps arbitrary CI width to confidence labels.
- `frontend/src/pages/PredictTab.tsx:42-47`: Computes `localPreview` via `buildLocalPredictionResponse` and displays it as `visiblePrediction` even before any API call.
- `frontend/src/pages/ExecutiveSummaryTab.tsx:22-40`: Hardcoded `FALLBACK_DATA` (`total_predictions: 847`, `pass_rate: 31`, `average_probability: 0.62`, `ai_advantage_years: 3.4`, `model_accuracy: 0.84`).
- `frontend/src/pages/MarketSizingTab.tsx:8-24`: Hardcoded `FALLBACK` (`TAM_label: '$1.48T'`, `SAM_label: '$310B'`, `SOM_label: '$4.0B'`, `cagr: 29.6`, 7 therapeutic areas).
- `frontend/src/pages/RiskRegisterTab.tsx:27-38`: Hardcoded `FALLBACK_RISKS` (10 risk items).
- `frontend/src/pages/FinancialDetailTab.tsx:61-163`: Hardcoded `FALLBACK_FINANCIAL_DETAILS` (3 strategic options).
- `frontend/src/pages/RoadmapTab.tsx:18-46`: Hardcoded inline fallback roadmap (5 phases, 16 milestones).
- `frontend/src/pages/CompetitiveTab.tsx:26-34`: Defaults to `marketBubbles` from `novacuraData.ts`.
- `frontend/src/components/strategy/novacuraData.ts`: Entire static dataset powering `StrategyTab`, `RegulatoryTab`, `PartnershipsTab`, `FinancialTab`, and `CompetitiveTab`.
- `frontend/src/pages/PipelineTab.tsx`: Static hardcoded `8.9 years` vs `5.5 years` (`3.4 years saved`).
- `node-backend/src/mockData.js` (added Turn 1): In-memory port of the above fallbacks/heuristics. **Scheduled for replacement by Supabase tables + honest server routes.**

### Client Timers (`setTimeout` / `setInterval`)
- `frontend/src/AppDashboard.tsx:128`: `setTimeout(..., 450)` fake tab-switch loading shimmer on API-driven tabs.
- `frontend/src/pages/ExecutiveSummaryTab.tsx:76`: `setTimeout(..., 5000)` switches to `FALLBACK_DATA` if request hasn't resolved.
- `frontend/src/pages/HistoryTab.tsx:30`: `setTimeout(..., 6000)` stops loading and displays empty-state message.
- `frontend/src/pages/AdminDashboard.tsx:410`: `setInterval(..., 30_000)` polls `refreshOverview()`.
- `frontend/src/hooks/useAdminData.ts:28`: `setInterval(...)` (unused hook).
- `frontend/src/hooks/useInsights.ts:31`: `setTimeout(...)` (used only by disconnected `AIInsightsPanel`).
- `frontend/src/hooks/usePrediction.ts:19`: `setTimeout(...)` debounce (unused hook).
- `frontend/src/hooks/useToast.ts:16`: `setTimeout(...)` toast auto-dismiss.

## 5. Missing Files Referenced by Code / Config

| Referenced Path | Referenced By | Status |
|---|---|---|
| `alembic.ini` & `alembic/env.py` | `alembic/README.md` | **MISSING** (only `alembic/versions/20260329_001_postgres_consolidation.py` exists) |
| `requirements.txt`, `requirements-gnn.txt` | `render.yaml`, `setup.sh` | **MISSING** (removed in Turn 1 because `pip3` is absent in Node container) |
| `frontend/.env`, `backend/.env`, `node-backend/.env` | `frontend/src/main.tsx` warning, `dotenv` | **MISSING** (expected; use `.env.example` keys) |
| `backend/data/strategies.py` | `backend/blueprints/strategy.py:44` comment | **MISSING** (never created) |
| `frontend/src/components/strategy/strategies.ts` | N/A | **MISSING** (strategy data lives in `novacuraData.ts`) |
| `.git` directory | Git revision audit | **MISSING** (imported snapshot without git history) |

## 6. Migrations, CI & Deployment Drift

- **Schema drift**: `alembic/versions/20260329_001_postgres_consolidation.py` defines `users` (with `role`, `mfa_secret`, `mfa_enabled`), `audit_logs`, `predictions`, `active_learning_queue`, `scenarios`, `raw_bioactivity`, `training_data`, `model_versions`, `drift_alerts`. `database/init.sql` omits `role`/`mfa_*` on `users`, adds `sessions`, and omits `sync_metadata` on `model_versions`. Neither defines `nexus_contacts` or `app_users` (which `node-backend/src/index.js` creates at startup).
- **CI (`.github/workflows/ci.yml`)**:
  - `backend` job expects `postgres` (`pgvector/pgvector:pg16`), `redis`, `backend/requirements.txt`, `pytest backend`, and sets `SKIP_AUTH_FOR_TESTS=1`.
  - `frontend` job runs `npm ci`, `npm run lint`, `npm run typecheck`, `npm run build` in `frontend/`. **Currently fails at `npm run typecheck` (17 TS errors).**
- **Deployment files**:
  - `render.yaml` points to removed root `requirements.txt` and `python app.py`.
  - `docker-compose.yml` runs 12 services including `postgres`, `redis`, `backend`, `node-backend`, `pgadmin`, `streamlit` (wrongly pointing at Flask `app.py`), `celery-worker`, `celery-beat`, `flower`, `prometheus`, `grafana` (port 3000 conflict with frontend), `nginx`.
  - `docker/nginx.conf` proxies `/` to `streamlit:8501` whereas root `nginx.conf` proxies `/` to `frontend:3000`.
  - `setup.sh` calls removed `requirements.txt` and trains models via `models.py`.
  - `smoke_prod.ps1` expects `GET /health` to return `{ status: "healthy" }` (Node backend returns `{ ok: true }`).

## 7. API & Socket Client Usage Audit

| Module | Imported By Active App? | Status |
|---|---|---|
| `frontend/src/services/api.ts` | YES (`AuthContext`, `LandingPage`, `LoginPage`, `AdminDashboard`, `PredictTab`, `HistoryTab`, `ScenariosTab`, `MarketSizingTab`, `RiskRegisterTab`, `RoadmapTab`, `CompetitiveTab`, `FinancialDetailTab`, `ExecutiveSummaryTab`) | **Primary active client** (has 8 TS type-cast errors) |
| `frontend/src/lib/safeApi.ts` | YES (indirectly via `services/api.ts`) | **Active helper** (has 1 TS error at line 68) |
| `frontend/src/utils/api.ts` | NO — only by disconnected `smiles/`, `gnn/`, `chembl/`, `therapeutic/`, `database/` components | **Duplicate / unused in active routes** |
| `frontend/src/services/socket.ts` | YES (`AppDashboard.tsx:8`, `LiveMetricsHeader.tsx`) | **Active import, disabled at runtime** unless `VITE_SOCKET_URL` is set |
| `frontend/src/hooks/useSocket.ts` | NO — only by disconnected `financial/`, `risk/` components | **Duplicate / unused in active routes** |
| `frontend/src/hooks/useWebSocket.ts` | NO | **Unused** |
| `frontend/src/hooks/usePrediction.ts` | NO | **Unused** |
| `frontend/src/hooks/useMarketData.ts` | NO | **Unused** |
| `frontend/src/hooks/useInsights.ts` | Only `components/AIInsightsPanel.tsx` | **Disconnected** |
| `frontend/src/hooks/useAdminData.ts` | NO | **Unused** |
| `frontend/src/store/index.ts` | YES (`AppDashboard`, `Sidebar`, `PredictTab`, `CompareTab`, `ScenariosTab`, `services/socket`) | **Primary active store** |
| `frontend/src/store/predictionStore.ts` | NO — only disconnected `components/prediction/*` | **Duplicate / unused** |
| `frontend/src/store/financialStore.ts` | NO — only disconnected `components/financial/*`, `components/risk/*` | **Duplicate / unused** |

## 8. Planned Supabase Target Architecture (Next Stages)

1. **Auth**: Replace custom JWT + Google verify endpoints with Supabase Auth (`@supabase/supabase-js` single client, email/password + Google OAuth provider + MFA). Remove hardcoded `role: 'admin'`; store roles in `profiles`/`user_roles` with RLS enforced.
2. **Database**: Consolidate Alembic + `init.sql` + `node-backend` tables (`profiles`, `predictions`, `scenarios`, `audit_logs`, `contact_submissions`, `model_versions`, `drift_alerts`, `active_learning_queue`, `feature_flags`, `approvals`, `market_benchmarks`, `risk_register`, `roadmap_milestones`, `strategy_options`) with strict Row-Level Security.
3. **Storage**: Supabase Storage buckets for exported reports and approved datasets (private buckets, signed URLs).
4. **Trusted Server Operations**: Server-side Edge Functions or authenticated Express routes verifying Supabase JWTs for contact notifications, admin role changes, approvals, and deterministic/server-run model scoring (clearly labeled — no invented metrics).
5. **Cleanup**: Retire `node-backend/src/mockData.js`, remove `SKIP_AUTH_FOR_TESTS`, fix all 17 TS errors, fix `node-backend/test/api.test.js` contract mismatch, and delete or archive clearly disconnected legacy entry points only after user sign-off.
