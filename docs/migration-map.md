# NexaCliniQ Migration Map

> Tracks standardization from legacy names (`NovaCura`, `pharma-nexus`, `NexaClinIQ`) to **NexaCliniQ**, adapter consolidation, removed dishonest fallbacks, and all deferred workflows. No user workflow has been silently deleted.

## 1. Brand & Package Standardization

| Area | Legacy Value | Standardized Value | Status |
|---|---|---|---|
| Root package (`package.json`) | `pharma-nexus` / missing description | `nexacliniq` with platform description and `test:adapters` / `test` scripts | updated |
| Frontend package (`frontend/package.json`) | legacy name/description | `nexacliniq-frontend` | updated |
| Node backend package (`node-backend/package.json`) | legacy name/description | `nexacliniq-node-backend` | updated |
| HTML `<title>` & metadata (`frontend/index.html`, `metadata.json`) | legacy branding / `NexaClinIQ` | `NexaCliniQ` | updated |
| DaisyUI theme (`frontend/tailwind.config.js`, `AppDashboard.tsx`, `AdminPanelLayout.tsx`) | `novacura` | `nexacliniq` | updated |
| PDF export download filename (`app.py:/export/pdf`) | `NovaCura_YYYYMMDD.pdf` | `NexaCliniQ_YYYYMMDD.pdf` | updated |
| Active UI copy (`LandingPage.tsx`, `RoadmapTab.tsx`, `CompetitiveTab.tsx`, `novacuraData.ts`) | `NovaCura` / `NexaClinIQ` | `NexaCliniQ` | updated |
| Data file name (`frontend/src/components/strategy/novacuraData.ts`) | `novacuraData.ts` | Retained filename temporarily to avoid unnecessary import churn; contents updated to `NexaCliniQ` | tracked for rename |

## 2. Route & Navigation Map

| Route / Tab | Component | Status / Migration Note |
|---|---|---|
| `/` and `/intro` | `LandingPage.tsx` | Active public route. Removed text-hash strategy confidence score; contact/analysis/strategies requests use typed adapter errors and cancel on unmount. |
| `/login` | `LoginPage.tsx` | Active auth route. Raw `console.error` calls removed. `Forgot password?` link remains deferred (not silently dropped — see Deferred section). |
| `/app` (and `/dashboard`) | `AppDashboard.tsx` | Active protected workspace. Removed 450ms simulated tab shimmer; metrics default to `null` (`—`) with honest socket status (`Offline` / `Connecting` / `Live`). |
| `/admin-site` (`/admin*` redirect here) | `AdminDashboard.tsx` | Active admin route. Synthetic `buildCalibrationPoints`, `queueSeed`, and `sessionRows` removed; optional stats typed accurately. |
| Tab `scenarios` | `ScenariosTab.tsx` | Implemented with explicit `LoadState` and real delete error reporting; still lacks a navigation link in `Sidebar.tsx` (tracked below). |
| Tab `competition` | `CompetitiveTab.tsx` | Implemented without silent fallback bubbles; still lacks a navigation link in `Sidebar.tsx` (tracked below). |

## 3. Consolidated Data Adapter Layer

| Legacy Client | New Destination | Notes |
|---|---|---|
| `frontend/src/services/api.ts` | Backed by `frontend/src/adapters/*` | Strict Zod payload validation, `cancel(requestKey)`, separated `supabaseAdapter`, removed DEV local prediction fallback and double casts. |
| `frontend/src/lib/safeApi.ts` | Delegates to `sharedApiClient` | Exports typed `safeGet`, `safePost`, `buildTypedHeaders` with no `undefined` header values and no raw browser console logging. |
| `frontend/src/utils/api.ts` | Delegates to `sharedApiClient` | Removed `localhost -> 127.0.0.1` rewrite and raw `console.error`. |
| `frontend/src/services/socket.ts` | Shared Socket.IO singleton | Exposes `SocketConnectionStatus` (`disabled | connecting | connected | disconnected`); removed hardcoded `847`/`31`/`3.4`. |
| `frontend/src/hooks/useSocket.ts` & `useWebSocket.ts` | Delegate to `services/socket.ts` | Removed duplicate `io(...)` connections and `console.log`. |

### Adapter Guarantees
- **Config validation (`adapters/config.ts`)**: Rejects invalid URLs, placeholder keys, and `localhost` / `127.0.0.1` / `[::1]` origins when `PROD` is true.
- **Timeouts & stale-request cancellation (`adapters/httpClient.ts`)**: Every call uses `AbortController` timeouts and optional `requestKey` cancellation so superseded calls abort cleanly.
- **Safe retries only**: Retries are strictly limited to `GET` and `HEAD`. `POST`, `PUT`, `PATCH`, and `DELETE` never retry automatically.
- **Schema validation**: Partial or malformed payloads fail with `AdapterError(kind: 'validation', code: 'INVALID_RESPONSE_SHAPE')` instead of defaulting missing fields.
- **Supabase isolation (`adapters/supabaseAdapter.ts`)**: Separated PostgREST operations returning `status: 'empty'` for legitimate zero-row arrays and `missing_config` errors when `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` are unset.

### Legacy Method Aliases Kept for Compatibility
| Alias in `services/api.ts` | Canonical Purpose |
|---|---|
| `nexusStrategies` | Public landing strategy feed (`GET /api/strategies`) |
| `nexusAnalysis` | Public landing analysis query (`GET /api/analysis`) |
| `nexusContact` | Public contact/newsletter submission (`POST /api/contact`) |

## 4. Removed Dishonest Fallbacks, Timers & Unsafe Error Handlers

| File | Removed Behavior | Replacement |
|---|---|---|
| `frontend/src/pages/LandingPage.tsx` | Text-hash `getStrategyConfidence` badge | Removed fabricated confidence score; shows explicit error states for strategy/analysis loads. |
| `frontend/src/pages/ExecutiveSummaryTab.tsx` | `FALLBACK_DATA`, field substitutes, 5s fallback timer | Explicit `LoadState` via `DataStateBanner`; legitimate zeros preserved. |
| `frontend/src/pages/MarketSizingTab.tsx` | `FALLBACK` business figures | Explicit unavailable/error banner and export error handling. |
| `frontend/src/pages/RiskRegisterTab.tsx` | `FALLBACK_RISKS` | Explicit `LoadState`; legitimate zero rows render empty state. |
| `frontend/src/pages/RoadmapTab.tsx` | Inline fallback roadmap | Explicit `LoadState` with `NexaCliniQ` branding. |
| `frontend/src/pages/FinancialDetailTab.tsx` | `FALLBACK_FINANCIAL_DETAILS` & hardcoded tab labels | Explicit `LoadState` driven by server payload. |
| `frontend/src/pages/CompetitiveTab.tsx` | Silent `marketBubbles` fallback | Explicit `LoadState` for competitive scatter data. |
| `frontend/src/pages/HistoryTab.tsx` | Misleading 6s timeout pretending history is empty | Explicit `LoadState` (`loading`, `empty`, `stale`, `unauthorized`, `error`, `success`). |
| `frontend/src/pages/ScenariosTab.tsx` | Silently ignoring delete failures | Surfaces typed error on failed delete. |
| `frontend/src/pages/PredictTab.tsx` | `localPreview` presented as prediction & `"port 5000"` copy | Explicit server-backed prediction flow and honest error copy. |
| `frontend/src/AppDashboard.tsx` | 450ms simulated tab shimmer & static metric defaults | Immediate tab transition; `—` when live stats are `null`. |
| `frontend/src/pages/AdminDashboard.tsx` | Synthetic `buildCalibrationPoints`, `queueSeed`, `sessionRows` | Renders real API fields only; guards optional metrics and `user?.email`. |
| `frontend/src/pages/StrategyTab.tsx`, `RegulatoryTab.tsx`, `PartnershipsTab.tsx`, `FinancialTab.tsx` | Unlabeled static numbers | Labeled as illustrative planning templates / assumption calculators; CSV/PNG exports throw typed errors when empty. |
| `frontend/src/utils/export.ts` | Silent no-op CSV/PNG exports | `buildCsvContent` and `exportChartAsPng` throw typed `AdapterError` (`EXPORT_EMPTY`, `EXPORT_CHART_MISSING`, `EXPORT_CANVAS_UNAVAILABLE`, `EXPORT_PNG_FAILED`). |
| `frontend/src/store/index.ts` | Seeded `totalAnalysed`, `passRate`, `yearsSaved` | Default to `null` until real data arrives. |
| `app.py` | Silent `ImportError` stubs returning `0`/`[]`/`{}`/`"scenario_id"`/`b""`, raw `str(e)` leaks, empty PDF success | Raises `ServiceUnavailableError` returning HTTP `503` JSON (`{ error, code: "SERVICE_UNAVAILABLE", service }`); rejects empty PDF output; hides raw exceptions. |

## 5. Deferred Features & Unconnected Modules (Tracked, Not Silently Removed)

| Area / Module | Current State | Follow-Up Stage |
|---|---|---|
| Supabase Auth, DB tables, RLS, Storage & Edge Functions | Env vars not provisioned yet; `supabaseAdapter` reports `missing_config` | Next stage once Supabase project credentials are supplied. Do **not** add Firebase or a second login system. |
| `LoginPage.tsx` `"Forgot password?"` link | Dead anchor (`api.forgotPassword` unused) | Wire to Supabase Auth password reset once Supabase is configured. |
| `LoginPage.tsx` MFA verify flow | Express lacks `/api/auth/mfa/verify` (Flask-only) | Migrate to Supabase Auth MFA in auth stage. |
| `Sidebar.tsx` links for `scenarios` and `competition` tabs | Pages exist and work in `AppDashboard`, no sidebar links | Decide placement and expose in workspace navigation. |
| Disconnected component folders (`chembl/`, `database/`, `financial/`, `gnn/`, `prediction/`, `risk/`, `smiles/`, `therapeutic/`, `AIInsightsPanel.tsx`) | Zero active imports | Audit each workflow for migration to typed adapters or archival approval. |
| Unrouted admin pages (`AdminAnalyticsPage.tsx`, `AdminControlsPage.tsx`, `AdminDashboardPage.tsx`) | Superseded by `AdminDashboard.tsx` | Consolidate or archive after admin parity review. |
| Legacy `node-backend/test/api.test.js` default `dbAvailable=false` | 9 pass / 5 fail in baseline | Reconcile test fixtures when transitioning routes off in-memory Express storage to Supabase. |
| Alternate Python entry points (`api.py`, `api_52332.py`, `app_52332.py`, `backend/api*.py`) and `*.joblib` artifacts | Externally blocked / untrusted serialized models | Do not execute or load `.joblib`; isolate in dedicated ML service review. |
