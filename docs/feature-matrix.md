# NexaCliniQ Feature Matrix — Before & After Audit with Evidence

> **Status Notice — Full Feature Parity Not Yet Achieved**
> Several required features depend on separate Python ML hosting, live Supabase credentials, OAuth/SMTP provider setup, or independent scientific validation. Every such row is explicitly marked **pending** or **externally blocked** below. No synthetic, heuristic, or LLM-simulated predictions are presented as validated outputs.

Status definitions:
- **wired (code-verified)**: connected to real Supabase schema/RLS or hardened Express routes and verified by static/unit checks (live DB execution still blocked where no live Supabase project is configured)
- **reference only**: clearly labeled illustrative example company content, strictly separated from user analytics
- **honest availability (pending)**: UI preserves source references and documents limitations/provenance; active submit controls are removed until separate Python hosting and validation exist
- **removed / disabled**: unused legacy polling, dead mock invocation, or unverified connection removed
- **pending / externally blocked**: requires live Supabase instance, email provider, Google OAuth setup, or separate Python hosting/validation

---

## 1. Public & Auth Routes

| Route / UI | Before (Baseline Audit) | After (Current Implementation) | Persistence / Auth | Evidence & Test | Status |
|---|---|---|---|---|---|
| `/` & `/intro` (`LandingPage`) | Working nav links; intro video + particles; static strategy/FAQ | Preserved exact hero video (`/videos/intro-hero-landscape-v2.mp4`), tsParticles (`40`, `0.9`, `60`), Framer Motion entrance, scroll chevron, navbar, and `useReducedMotion()` support | Public, static marketing copy | `tests/landing-intro.test.mjs`, `tests/feature-wiring.test.mjs` | **wired (code-verified)** |
| `/` (`LandingPage`) Newsletter / Contact | `POST /api/contact` returned generic `"Message received"` regardless of email delivery; no email format/length validation | Validates email format & field bounds; accepts `requestType: 'contact' \| 'newsletter'`; explicitly distinguishes stored request (`requestStored`) from email provider acceptance (`providerAccepted`, `emailDelivery: provider_accepted \| skipped_unconfigured \| provider_rejected \| failed`) | Express `node-backend` (`nexus_contacts` or dev memory); Supabase schema `public.contact_subscriptions` (admin SELECT only) added in `000006` | `node-backend/test/api.test.js`, `tests/feature-wiring.test.mjs` | **wired (live SMTP & live DB pending)** |
| `GET /api/unsubscribe` | Idempotent unsubscribe HTML response when token valid | Retained idempotent unsubscribe behavior (`COALESCE(unsubscribed_at, CURRENT_TIMESTAMP)`), PII-safe 400/404/200 HTML states | Express `node-backend` | `node-backend/test/api.test.js` (3 unsubscribe tests) | **wired (code-verified)** |
| `/` Footer social links | Dead `href="#"` placeholders | Unchanged placeholder links | None | None | **pending** |
| `/login` (`LoginPage`) Google & Email Auth | Express in-memory auth granting `role: 'admin'` on signup; legacy `GoogleOAuthProvider`; dead forgot-password link | Replaced by single Supabase client + `AuthContext` (`get_my_role()` RPC in `000004`); sign up, email verification, resend, sign in, Google via Supabase when configured, forgot/reset password, logout, profile editing; legacy auth paths removed from release path | Supabase Auth + `app_private.user_roles` | `tests/auth-flows.test.mjs`, `tests/supabase-migrations.test.mjs` | **wired (live Supabase/OAuth/SMTP blocked)** |
| `/login` MFA verification | Called nonexistent Express `/api/auth/mfa/verify` | Legacy Flask MFA endpoints remain pending separate Python hosting or Supabase MFA configuration | Pending | None | **pending / externally blocked** |

---

## 2. Protected Workspace Routes (`/app`, `/dashboard` → `AppDashboard.tsx`)

| Tab / UI | Before (Baseline Audit) | After (Current Implementation) | Persistence / Auth | Evidence & Test | Status |
|---|---|---|---|---|---|
| Header (`AppDashboard`) | `useSocketLiveStats()` showing stale `Predictions —`, `Pass Rate —`, `Offline` pills | Removed `useSocketLiveStats()` and stale telemetry pills; `disconnectSharedSocket()` retained for sign-out cleanup; zero auto-connect when `VITE_SOCKET_URL` unset | Protected UI | `tests/feature-wiring.test.mjs` | **removed / disabled** |
| Header `Admin Console` & `Logout` | Role read from Express JWT | Reads verified role from `get_my_role()` RPC; clears private state on logout | Supabase Auth + protected role store | `tests/auth-flows.test.mjs` | **wired (code-verified)** |
| `financial-planning` (`FinancialPlanningTab`) | Did not exist | Full vertical slice: exact PostgreSQL `NUMERIC` NPV (`simple_annual_npv`, `100 / [110] / 10% = 0`), separate `legacy_ramp_npv`, atomic immutable revisions, idempotency keys, `40001` concurrency handling, notes/tags, comparison, filtered paginated history, SHA-256 verified private CSV/JSON reports | Supabase `projects`, `scenarios`, `scenario_revisions`, `notes`, `tags`, `report_metadata`, private `reports` bucket | `tests/financial-planning.test.mjs`, `supabase/migrations/20261223000005_financial_npv_rpc.sql`, `docs/financial-methods.md` | **wired (live Supabase execution pending)** |
| `executive-summary` (`ExecutiveSummaryTab` → Workspace Summary) | Express `mockData.js` seeded with fake `847`, `3.4yr`, `84%` and 5s fallback | Real RLS-scoped counts via `createPlanningWorkspaceAdapter().getWorkspaceSummary()` (projects, scenarios, revisions, reports, open/high risks, completed milestones, comparisons, verified runs). Zero fake numbers; explicitly omits unverified ML metrics | Supabase RLS count queries | `frontend/src/pages/ExecutiveSummaryTab.tsx`, `tests/feature-wiring.test.mjs` | **wired (live Supabase execution pending)** |
| `risk-register` (`RiskRegisterTab`) | Read-only Express `mockData.js` + `FALLBACK_RISKS` | Full owner-scoped Supabase CRUD (`listRisks`, `createRisk`, `updateRisk`, `deleteRisk`), inline form, severity & status filters, DB-computed `score = probability * impact`, formula-safe CSV export | `public.risk_register_items` (`000006`, RLS owner CRUD + admin SELECT) | `frontend/src/pages/RiskRegisterTab.tsx`, `tests/supabase-migrations.test.mjs`, `tests/feature-wiring.test.mjs` | **wired (live Supabase execution pending)** |
| `roadmap` (`RoadmapTab`) | Read-only Express `mockData.js` + inline fallback | Full owner-scoped Supabase CRUD (`listMilestones`, `createMilestone`, `updateMilestone`, `deleteMilestone`), dynamic phase rollups computed strictly from saved rows, Year `1–5` filter | `public.roadmap_milestones` (`000006`, RLS owner CRUD + admin SELECT) | `frontend/src/pages/RoadmapTab.tsx`, `tests/supabase-migrations.test.mjs`, `tests/feature-wiring.test.mjs` | **wired (live Supabase execution pending)** |
| `compare` (`CompareTab`) | Client-only Zustand sliders + Radar chart (lost on reload) | Preserves A/B sliders + Radar chart labeled as user-entered inputs (not ML prediction); adds persisted Supabase CRUD (`listComparisons`, `saveComparison`, `deleteComparison`) + Load saved profile | `public.compound_comparisons` (`000006`, RLS owner CRUD + admin SELECT) | `frontend/src/pages/CompareTab.tsx`, `tests/supabase-migrations.test.mjs`, `tests/feature-wiring.test.mjs` | **wired (live Supabase execution pending)** |
| `history` (`HistoryTab` → History & Reports) | Express `inMemoryHistory` demo rows (unauthenticated route) | Real Supabase `financialPlanning.listRevisions` + `planningWorkspace.listMyReports` with 60s owner-scoped private signed-URL downloads; explicitly notes legacy Python ML logs are pending | `public.scenario_revisions`, `public.report_metadata`, private `reports` bucket | `frontend/src/pages/HistoryTab.tsx`, `tests/feature-wiring.test.mjs` | **wired (live Supabase execution pending)** |
| `scenarios` (`ScenariosTab` → Saved Scenarios) | Disconnected from `Sidebar.tsx`; Express `inMemoryScenarios` | Exposed in `Sidebar.tsx` under `Records`; lists latest immutable revision per active Supabase scenario with Open in Financial Planning and Archive actions | `public.scenarios`, `public.scenario_revisions` | `frontend/src/components/Sidebar.tsx`, `frontend/src/pages/ScenariosTab.tsx`, `tests/feature-wiring.test.mjs` | **wired (live Supabase execution pending)** |
| `predict` (`PredictTab` → Predict (Pending)) | Active `Run Prediction` submit button hitting Express heuristic `mockData.js` & `localPrediction.ts` | **Honest availability page**: active submit control, `api.predict`, and `api.counterfactual` removed. Documents Python dependency, `model.joblib`/`ensemble.joblib` safety hold, `model_metadata.json` (`ChEMBL`, `n_train=126`, `n_test=32`, `trained_at=2026-03-21T07:43:30.564617`, unverified `1.00` metrics), and preserved source files | None (pending Python hosting) | `frontend/src/pages/PredictTab.tsx`, `tests/feature-wiring.test.mjs` | **honest availability (pending)** |
| `market-sizing` (`MarketSizingTab`) | Presented Express `mockData.js` as live market sizing | Explicitly labeled **Example company reference content**, separated from user analytics; formula-safe CSV export | Reference dataset | `frontend/src/pages/MarketSizingTab.tsx`, `tests/feature-wiring.test.mjs` | **reference only** |
| `financial-detail` (`FinancialDetailTab`) | Presented Express `mockData.js` as financial detail | Explicitly labeled **Example company financial template**, separated from persisted Financial Planning scenarios | Reference dataset | `frontend/src/pages/FinancialDetailTab.tsx`, `tests/feature-wiring.test.mjs` | **reference only** |
| `competition` (`CompetitiveTab`) | Disconnected Express `mockData.js` / static `novacuraData.ts` | Explicitly labeled **Example company reference content**, separated from user analytics | Reference dataset | `frontend/src/pages/CompetitiveTab.tsx`, `tests/feature-wiring.test.mjs` | **reference only** |
| `pipeline` (`PipelineTab`) | Static `8.9 yr` vs `5.5 yr` JSX bars | Explicitly labeled **illustrative reference assumptions**, not measured workspace outcomes or validated ML | Static reference | `frontend/src/pages/PipelineTab.tsx`, `tests/feature-wiring.test.mjs` | **reference only** |
| `strategy`, `regulatory`, `partnerships`, `financial` | Static `novacuraData.ts` templates | Labeled `(Ref)` in `Sidebar.tsx` with amber illustrative template banners, strictly separate from user analytics | Static reference | `tests/feature-wiring.test.mjs` | **reference only** |

---

## 3. Admin Route (`/admin-site` → `AdminDashboard.tsx`)

| Section / Control | Before (Baseline Audit) | After (Current Implementation) | Persistence / Auth | Evidence & Test | Status |
|---|---|---|---|---|---|
| Overview, Users & Roles, Audit Events, Contact & Subscriptions | 30s `setInterval` polling against Express in-memory routes; 8 TS errors; fake/empty session & rollback controls | Replaced with explicit-refresh authorized Supabase RPCs (`admin_workspace_overview()`, `admin_list_profiles()`), `public.audit_events` SELECT, and `public.contact_subscriptions` SELECT (showing `email_status` & unsubscribe state). Fail-closed `role !== 'admin'` guard. No `setInterval` polling | Supabase RLS + `app_private.is_admin()` (`SECURITY DEFINER`, `SET search_path = ''`) | `frontend/src/pages/AdminDashboard.tsx`, `supabase/migrations/20261223000006_planning_crud_and_intake.sql`, `tests/supabase-migrations.test.mjs`, `tests/feature-wiring.test.mjs` | **wired (live Supabase execution pending)** |
| ML Models, Retrain, Drift, Calibration, Rollback | Static Express rows + mock toast actions | Explicitly marked **Pending** in dedicated tab; no active retrain/rollback controls; cites unverified `model_metadata.json` and quarantined `*.joblib` artifacts | Pending Python ML hosting | `frontend/src/pages/AdminDashboard.tsx` | **honest availability (pending)** |
| Unrouted admin pages (`AdminAnalyticsPage`, `AdminControlsPage`, `AdminDashboardPage`) | Duplicate / unrouted files in `frontend/src/pages/` | Left unrouted (`App.tsx` redirects legacy admin URLs to `/admin-site`) | N/A | `frontend/src/App.tsx` | **duplicate (unused)** |

---

## 4. Disconnected Scientific & Legacy Modules (All Pending Separate Python Hosting)

| Module / Path | Dependency & Provenance | Validation Status | Current Status |
|---|---|---|---|
| `frontend/src/components/chembl/*` | ChEMBL importer UI (`utils/api.ts`) | Unverified external API dependency | **pending / disconnected** |
| `frontend/src/components/gnn/*` (`GNNPrediction.tsx`, `GNNPrediction_Fixed.tsx`) | Requires Python PyTorch/GNN service | Unverified | **pending / disconnected** |
| `frontend/src/components/smiles/*` (`SMILESInput.tsx`, `SMILESInput_Fixed.tsx`) | Requires Python RDKit service | Unverified | **pending / disconnected** |
| `frontend/src/components/therapeutic/*` | Legacy API (`utils/api.ts`) | Unverified | **pending / disconnected** |
| `frontend/src/components/prediction/*`, `database/*`, `risk/TornadoChart`, `financial/NPVDashboard`, `AIInsightsPanel.tsx` | Legacy stores & `useSocket.ts` | Replaced in active UI or disconnected | **pending / disconnected** |
| Root `app.py`, `api.py`, `api_52332.py`, `app_52332.py` | Flask, SocketIO, Celery, Redis, Postgres, untrusted `*.joblib` | Quarantined; not executed in Node container | **externally blocked (Python hosting required)** |
| `backend/api.py`, `backend/api_52332.py` | Contains `SKIP_AUTH_FOR_TESTS` bypass — **must not deploy as-is** | Quarantined | **externally blocked / quarantined** |
| `backend/blueprints/{auth,finance,governance,history,integrations,strategy}.py` | Stub `501 Not implemented` blueprints | Not implemented | **pending** |
| `backend/blueprints/{prediction,predictions_v1,predictions_v2,similarity_v2,analytics_v2}.py` | Python ML / vector store | Unverified | **externally blocked (Python hosting required)** |
| `model.joblib`, `ensemble.joblib`, `model_metadata.json` | ChEMBL declared (`n_train=126`, `n_test=32`, `trained_at=2026-03-21T07:43:30.564617`), reports `1.0` across all metrics | **Unverified** — requires independent holdout validation; binary joblib intentionally NOT loaded | **externally blocked / unverified** |

---

## 5. Deployment, Migrations & Verification Status

| Check | Before | After | Status |
|---|---|---|---|
| `npm run typecheck` | Exit `2` (17 TS errors) | Run in final verification gate below | Pending final run |
| `npm run lint` | Exit `0` (2 warnings) | Run in final verification gate below | Pending final run |
| `npm run build` | Exit `0` | Run in final verification gate below | Pending final run |
| `npm test` (adapters, supabase, auth, financial, landing, wiring) | No tests existed | Covers 6 migrations (`000001`–`000006`), auth flows, NPV math/idempotency, landing intro, and feature wiring | Pending final run |
| `npm test --workspace=node-backend` | Exit `1` (9 pass, 5 fail) | Includes contact validation + `provider_accepted` / `skipped_unconfigured` / `provider_rejected` tests | Pending final run |
| Live Supabase RLS execution (`supabase/tests/rls_and_constraints.sql`) | Not run | No live Supabase credentials / `psql` / `supabase` CLI in container | **externally blocked (live env required)** |
| Live SMTP / Resend / SendGrid email delivery | Not run | No email provider credentials configured in container | **externally blocked (provider setup required)** |
| Python backend `pytest` & ML validation | Skipped | No Python ML deps / hosting; untrusted `*.joblib` not loaded | **externally blocked (Python hosting required)** |
| CSV Export Formula Safety | Unescaped leading `=`, `+`, `-`, `@` | Escaped in `frontend/src/utils/export.ts` | **wired (code-verified)** |
