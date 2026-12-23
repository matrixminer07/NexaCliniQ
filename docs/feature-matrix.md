# NexaClinIQ Feature Matrix & Baseline Trace

> Read-only audit generated before any Supabase migration or runtime code fixes.
> Status definitions:
> - **working**: wired end-to-end against an active handler in the current single-port runtime (note: currently in-memory only — not Supabase-persisted)
> - **hardcoded**: renders static constants/local formulas instead of database/server data
> - **disconnected**: component/page/client exists in repo but is not routed or imported by the active app
> - **duplicate**: redundant implementation alongside an active equivalent
> - **unverified**: code exists but requires live services/credentials or unrun checks to confirm
> - **externally blocked**: cannot run in this container (missing runtime/credentials/external service or untrusted artifact)

## 1. Active Frontend Trace (`main.tsx` → `App.tsx` → `AppDashboard.tsx`)

Entry chain: `frontend/src/main.tsx` (`ConfigProvider` → optional `GoogleOAuthProvider` → `AuthProvider` → `BrowserRouter` → `App`) → `frontend/src/App.tsx`.

### Public & Auth Routes

| Route / UI | Action / Control | Handler & Client | Data Source | Persistence | Auth | Failure State | Current Status | Test |
|---|---|---|---|---|---|---|---|---|
| `/` & `/intro` (`LandingPage`) | Nav anchor links (`#hero`, `#services`, `#about`, `#process`, `#pricing`, `#faq`) | Native hash links | Static copy | None | Public | N/A | working | none |
| `/` (`LandingPage`) | Strategy filter buttons (`setStrategyFilter`) | React local state | Static JSX data | None | Public | N/A | hardcoded | none |
| `/` (`LandingPage`) | FAQ toggle button (`showAllFaqs`) | React local state | Static JSX data | None | Public | N/A | hardcoded | none |
| `/` (`LandingPage`) | Contact / newsletter form (`onContactSubmit`) | `api.nexusContact` → `POST /api/contact` (`nodeClient`) | Express `node-backend` (`inMemoryContacts` or `nexus_contacts`) | In-memory (lost on restart; DB absent) | Public | Displays error / 400 if fields missing; email skipped if Resend/SendGrid unset | working (in-memory only) | `node-backend/test/api.test.js` (2 pass, 2 FAIL in Turn 1 state) |
| `/` (`LandingPage`) | Footer social links (`LinkedIn`, `X`) | `href="#"` | Placeholder | None | Public | Dead link | disconnected | none |
| `/login` (`LoginPage`) | Google Sign-In button | `api.getGoogleOAuthState` + `api.loginWithGoogle` → `GET /api/auth/google/state`, `POST /api/auth/google/verify` | Express + `google-auth-library` | Stateless JWT | Public | Shows "Google sign-in is not configured" banner when `VITE_GOOGLE_CLIENT_ID` unset | externally blocked | `node-backend/test/api.test.js` (2 pass for `/api/auth/login` Google branch) |
| `/login` (`LoginPage`) | Email/password Sign In form | `api.loginWithEmail` → `POST /api/auth/login` (fallback `/api/v1/auth/login`) | Express `inMemoryUsers` / `app_users` | In-memory (lost on restart) | Public | Inline red error box; MFA step if `mfa_required` returned | working (in-memory; **no persistent DB**) | `api.test.js` email-login **FAILS** (Turn 1 default `dbAvailable=false`) |
| `/login` (`LoginPage`) | Email/password Sign Up form | `api.registerWithEmail` → `POST /api/auth/register` (fallback `/api/v1/auth/register`) | Express `inMemoryUsers` / `app_users` | In-memory (grants `role: 'admin'`!) | Public | Inline error on mismatch/409/weak password | working (in-memory; **privilege bug**) | `api.test.js` register **FAILS** (Turn 1 default `dbAvailable=false`) |
| `/login` (`LoginPage`) | "Forgot password?" link | `<a href="#">` (`api.forgotPassword` exists in `services/api.ts` but is never called!) | None | None | Public | Dead link | disconnected | none |
| `/login` (`LoginPage`) | MFA verification form | `api.verifyMfaLogin` → `POST /api/auth/mfa/verify` | **No route in Node backend** (only in legacy Flask `app.py`) | None | Pre-auth | 404 from Express | disconnected | none |
| Auth rehydration (`AuthContext.tsx`) | On mount token refresh + `/me` | `api.refreshAccessToken` → `POST /api/auth/refresh`, `api.me` → `GET /api/auth/me` | Express JWT + `sessionStorage`/`localStorage` | Browser storage | Bearer JWT | Clears session & redirects to `/login` on 401 | working | `api.test.js` verify passes |

### Protected Workspace Routes (`/app`, `/dashboard` → `AppDashboard.tsx`)

| Route / Tab | Action / Control | Handler & Client | Data Source | Persistence | Auth | Failure State | Current Status | Test |
|---|---|---|---|---|---|---|---|---|
| Header (`AppDashboard`) | `Admin Console` button | `navigate('/admin-site')` | Role check (`user?.role === 'admin'`) | None | Admin only | Hidden for non-admins | working | none |
| Header (`AppDashboard`) | `Logout` button | `AuthContext.logout()` → `POST /api/auth/logout` | Clears `sessionStorage`/`localStorage` | Browser storage | Bearer JWT | Always clears locally even if remote fails | working | none |
| Header (`AppDashboard`) | Live metrics badges (`Predictions`, `Accuracy`, `Live`) | `useSocketLiveStats()` (`services/socket.ts`) | Disabled unless `VITE_SOCKET_URL` set; reads static Zustand defaults | None | Protected | Shows stale defaults while labeled "Live" | hardcoded / disconnected | none |
| Sidebar tab `predict` (`PredictTab`) | Feature sliders/inputs + Submit form | `api.predict` → `POST /api/predict`; `api.counterfactual` → `POST /api/counterfactual` | Express `mockData.js` deterministic heuristic (also `localPreview` via `localPrediction.ts` before submit) | In-memory history array | Protected UI (**API route lacks `requireAuth` check!**) | Redirects on 401; in DEV silently falls back to `localPrediction.ts`; error text mentions port 5000 | hardcoded (heuristic, not trained ML) | none |
| Sidebar tab `compare` (`CompareTab`) | Compound A/B sliders, name, TA select, Radar chart | Zustand `useAppStore` only | Client memory | None (lost on reload) | Protected UI | Empty-state guard | working (client-only) | none |
| Sidebar tab `executive-summary` (`ExecutiveSummaryTab`) | Refresh button, KPI cards, line/bar charts | `api.executiveSummaryData()` → `GET /api/executive-summary` | Express `mockData.js` seeded at 847 + in-memory history; **client `FALLBACK_DATA` after 5s timer** | In-memory + hardcoded seed | Protected UI | Silently falls back to `FALLBACK_DATA` | hardcoded (seeded numbers) | none |
| Sidebar tab `market-sizing` (`MarketSizingTab`) | Refresh, Export CSV, Export PNG, Pie chart | `api.marketData()` → `GET /api/market-data` | Express `mockData.js`; client `FALLBACK` | Static | Protected UI | Falls back to `FALLBACK` with note | hardcoded | none |
| Sidebar tab `risk-register` (`RiskRegisterTab`) | Severity filters, expand row, Refresh, Export CSV | `api.riskRegisterData()` → `GET /api/risk-register` | Express `mockData.js`; client `FALLBACK_RISKS` | Static | Protected UI | Falls back to `FALLBACK_RISKS` | hardcoded | none |
| Sidebar tab `roadmap` (`RoadmapTab`) | Year filter buttons (`0..5`), timeline list | `api.roadmapData()` → `GET /api/roadmap` | Express `mockData.js`; client inline fallback | Static | Protected UI | Inline fallback data | hardcoded | none |
| Sidebar tab `regulatory` (`RegulatoryTab`) | Horizontal stage pipelines display | Static import `regulatoryPipelines` (`novacuraData.ts`) | Static TS constant | None | Protected UI | N/A | hardcoded | none |
| Sidebar tab `partnerships` (`PartnershipsTab`) | Category filter buttons (`All`, `AI/Tech`, `CRO`, `Pharma`, `Data`) | Static import `partners` (`novacuraData.ts`) | Static TS constant | None | Protected UI | N/A | hardcoded | none |
| Sidebar tab `strategy` (`StrategyTab`) | 3-option comparison table | Static import `strategyMetricRows` (`novacuraData.ts`) | Static TS constant | None | Protected UI | N/A | hardcoded | none |
| Sidebar tab `financial` (`FinancialTab`) | 3 allocation sliders ($500M constraint), Export CSV, Export PNG | Client `roiCalculator` (`novacuraData.ts`) | Client math | None | Protected UI | N/A | hardcoded (client formula) | none |
| Sidebar tab `financial-detail` (`FinancialDetailTab`) | Option tabs, capex/opex/cashflow tables | `api.financialDetail()` → `GET /api/strategy/financial-detail` | Express `mockData.js`; client `FALLBACK_FINANCIAL_DETAILS` | Static | Protected UI | Note: line 206 hides fallback tables when `error` is set | hardcoded | none |
| Sidebar tab `pipeline` (`PipelineTab`) | Static timeline bars (`8.9 years` vs `5.5 years`) | None | Static JSX | None | Protected UI | N/A | hardcoded | none |
| Sidebar tab `history` (`HistoryTab`) | Search input, Refresh button, predictions table | `api.history(50)` → `GET /api/history` | Express `inMemoryHistory` (seeded with 3 demo rows) | In-memory (lost on restart) | Protected UI (**API route lacks `requireAuth` check!**) | 6s timer shows empty message; 401 logs out | working (in-memory only) | none |
| Tab `scenarios` (`ScenariosTab`) | Refresh, Load into Predict, Delete | `api.scenarios()` → `GET /api/scenarios`, `api.deleteScenario(id)` → `DELETE /api/scenarios/:id` | Express `inMemoryScenarios` (seeded with 1 row) | In-memory | Protected UI (**API route lacks `requireAuth` check!**) | Delete silently ignores errors | **disconnected** (no link in `Sidebar.tsx`!) | none |
| Tab `competition` (`CompetitiveTab`) | Scatter bubble chart | `api.marketData()` → `GET /api/market-data` (fallback `marketBubbles`) | Express `mockData.js` / static `novacuraData.ts` | Static | Protected UI | Keeps fallback silently | **disconnected** (no link in `Sidebar.tsx`!) | none |

### Admin Route (`/admin-site` → `AdminDashboard.tsx`; `/admin`, `/admin/analytics`, `/admin/controls` redirect here)

| Section / Control | Handler & Client | Data Source | Persistence | Auth | Failure State | Current Status | Test |
|---|---|---|---|---|---|---|---|
| Overview & 30s polling | `api.adminAnalyticsStats`, `api.adminSystemHealth`, `api.adminAnalyticsModels` | Express in-memory (`requireAdmin`) | In-memory | Bearer JWT (`role=admin`) | Section-level error banner | working (in-memory; **8 TS type errors in `AdminDashboard.tsx`**) | none |
| Users table & role update | `api.adminListUsers`, `api.adminUpdateUserRole` | Express `inMemoryUsers` | In-memory | Bearer JWT (`role=admin`) | Toast error | working (in-memory) | none |
| Audit log table | `api.adminAuditLogs` | Express `inMemoryAuditLogs` ring buffer (max 200) | In-memory | Bearer JWT (`role=admin`) | Section-level error banner | working (in-memory) | none |
| Model versions & Rollback button | `api.adminControlsModels`, `api.adminControlsRollback` | Express `modelHistory` (2 static rows) | In-memory | Bearer JWT (`role=admin`) | Toast error | hardcoded (no real model deployment) | none |
| Unrouted admin pages | `AdminAnalyticsPage.tsx`, `AdminControlsPage.tsx`, `AdminDashboardPage.tsx` | Exist in `frontend/src/pages/` | N/A | N/A | Never rendered (`App.tsx` redirects to `/admin-site`) | duplicate / disconnected | none |

## 2. Disconnected Frontend Modules (Zero Active Imports)

| Folder / File | Referenced Client / Store | Notes |
|---|---|---|
| `frontend/src/components/chembl/*` | `utils/api.ts` | ChEMBL import UI — disconnected |
| `frontend/src/components/database/*` | `utils/api.ts` | Legacy DB history & model stats — disconnected |
| `frontend/src/components/financial/*` | `hooks/useSocket.ts`, `store/financialStore.ts` | NPVDashboard & MonteCarloHistogram — disconnected |
| `frontend/src/components/gnn/*` | `utils/api.ts` | `GNNPrediction.tsx` & duplicate `GNNPrediction_Fixed.tsx` — disconnected |
| `frontend/src/components/prediction/*` | `store/predictionStore.ts` | Duplicate prediction sliders/SHAP/gauge/waterfall — disconnected |
| `frontend/src/components/risk/*` | `hooks/useSocket.ts`, `store/financialStore.ts` | TornadoChart — disconnected |
| `frontend/src/components/smiles/*` | `utils/api.ts` | `SMILESInput.tsx` & duplicate `SMILESInput_Fixed.tsx` — disconnected |
| `frontend/src/components/therapeutic/*` | `utils/api.ts` | TherapeuticAreas & TAComparison — disconnected |
| `frontend/src/components/AIInsightsPanel.tsx` | `hooks/useInsights.ts` | Disconnected (no imports from pages) |
| `frontend/src/hooks/useWebSocket.ts`, `usePrediction.ts`, `useMarketData.ts`, `useAdminData.ts` | `safeApi.ts` / `services/api.ts` | Zero imports anywhere in repo |

## 3. Backend Route Groups & Services

| Service / File | Routes | Persistence / Deps | Status |
|---|---|---|---|
| `node-backend/src/app.js` (`/health`, `/api/strategies`, `/api/analysis`, `/api/contact`, `/api/unsubscribe`) | 5 original routes | Optional `pg` (`nexus_contacts`), optional Resend/SendGrid | working when DB injected; **5 tests fail** due to Turn 1 `dbAvailable=false` default |
| `node-backend/src/app.js` (Auth + Turn 1 mock routes) | `/api/auth/*`, `/api/v1/auth/*`, `/api/predict*`, `/api/counterfactual`, `/api/history`, `/api/stats`, `/api/scenarios*`, `/api/financial/*`, `/api/strategy/*`, `/admin/*` | In-memory `Map`/arrays + `mockData.js` | temporary mock/in-memory (replace with Supabase) |
| Root `app.py` | ~120+ Flask routes (incl. `/api/v1/*`, `/admin/*`, `/auth/mfa/*`, `/predict*`, `/data/*`, `/jobs/*`) | Python/Flask/SocketIO/Celery/Redis/Postgres/`*.joblib` | externally blocked (no `pip3`/Redis/Postgres; untrusted `*.joblib`) |
| Root `api.py`, `api_52332.py`, `app_52332.py` | Alternate Flask entry points (`debug=True`, open CORS) | Python/Flask | duplicate / externally blocked |
| `backend/api.py`, `backend/api_52332.py` | Alternate Flask APIs (`SKIP_AUTH_FOR_TESTS` bypass in `backend/api.py:385`) | Python/Flask | duplicate / externally blocked |
| `backend/blueprints/auth.py` | 10 routes | All `501 Not implemented` | disconnected (stub) |
| `backend/blueprints/finance.py` | 6 routes | All `501 Not implemented` | disconnected (stub) |
| `backend/blueprints/governance.py` | 7 routes | All `501 Not implemented` | disconnected (stub) |
| `backend/blueprints/history.py` | 7 routes | All `501 Not implemented` | disconnected (stub) |
| `backend/blueprints/integrations.py` | 14 routes | All `501 Not implemented` | disconnected (stub) |
| `backend/blueprints/strategy.py` | 17 routes | All `501 Not implemented` | disconnected (stub) |
| `backend/blueprints/prediction.py`, `predictions_v1.py`, `predictions_v2.py`, `similarity_v2.py`, `analytics_v2.py` | 14 routes | Python ML / vector store | externally blocked |
| `alembic/versions/20260329_001_postgres_consolidation.py` | 9 tables | Missing `alembic.ini` & `env.py` | unverified (drift vs `database/init.sql`) |
| `database/init.sql` | 9 tables (`sessions` instead of `role`/`mfa_*`) | PostgreSQL | unverified (drift vs Alembic & `node-backend`) |
| `.github/workflows/ci.yml` | Backend pytest + Frontend lint/typecheck/build | Requires Postgres, Redis, removed `backend/requirements.txt` | externally blocked / failing on `typecheck` |
| `render.yaml`, `docker-compose.yml`, `docker/*`, `nginx.conf`, `deploy.sh`, `run.sh`, `setup.sh`, `smoke_prod.ps1` | Legacy multi-service deployment | Out of sync (references Streamlit for Flask `app.py`, port 3000 Grafana collision, removed root `requirements.txt`, `{status:'healthy'}` mismatch) | unverified / externally blocked |

## 4. Baseline Verification Results (Read-Only Stage)

| Check | Command | Exit Code | Actual Result |
|---|---|---|---|
| Frontend lint | `npm run lint` | `0` | **PASS with warnings**: 0 errors, 2 warnings (`CompetitiveTab.tsx:77`, `FinancialDetailTab.tsx:194`) |
| Frontend typecheck | `npm run typecheck` | `2` | **FAIL**: 17 TS errors (`safeApi.ts:68`, `AdminDashboard.tsx` x8, `services/api.ts` x8) |
| Frontend production build | `npm run build` | `0` | **PASS** (from Turn 1, unchanged runtime code): Vite built 4,483 modules to `frontend/dist/` in 14.10s |
| Node backend isolated tests | `npm test --workspace=node-backend` | `1` | **FAIL**: 9 passed, 5 failed out of 14 (Turn 1 changed `createApp` default `dbAvailable` from `true` to `false`) |
| Python backend tests | `pytest backend` | N/A | **SKIPPED**: no `pip3`/Python deps installed, root `requirements*.txt` removed, and importing backend modules may load untrusted `*.joblib` artifacts |
| Live DB / Supabase / Google OAuth / Email | N/A | N/A | **SKIPPED**: no Supabase project, credentials, or production connection permitted in this stage |
