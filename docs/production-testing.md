# NexaCliniQ — Production Testing & Verification Guide

**Document scope:** End-to-end operational guide for running unit, adapter, security, isolated browser (`MODE A`), and opt-in live production (`MODE B`) verification against NexaCliniQ. Every command, file path, test ID, and environment variable below is verified directly against `package.json`, `playwright.config.ts`, `tests/`, `frontend/src/adapters/config.ts`, `node-backend/src/`, and `.github/workflows/`.

---

## 1. Testing Architecture

NexaCliniQ uses a five-layer verification strategy so local regressions are caught deterministically without production secrets while live security, PostgreSQL arithmetic, and Supabase Storage boundaries are verified explicitly before release:

| Layer | Runner / Location | Scope | External Credentials Required? |
| :--- | :--- | :--- | :--- |
| **1. Static & Type Checks** | `npm run typecheck`, `npm run lint`, `npm run build` | TypeScript strictness, ESLint rules, Vite production bundle integrity (`frontend/`). | No |
| **2. Root Node Unit & Security Suites** | `npm test` (`tests/*.test.mjs`) | Adapter contracts (`9` tests), config key classification, auth redirect/client safety (`5` tests), financial NPV/rounding/Blob download security (`14` tests), feature wiring & product identity (`9` tests), landing intro & honest copy regression (`2` tests), Supabase migration & workflow assertions (`10` tests). | No |
| **3. Optional Node-Backend Suites** | `npm test --workspace=node-backend` | Express `/api/strategies`, `/api/analysis`, `/api/contact`, `/api/unsubscribe`, `emailService` `NexaCliniQ` branding, production `410`/`503` fail-closed guards, and Supabase Bearer JWT role verification (`20` tests). | No |
| **4. Isolated Browser Suite (`MODE A`)** | `npm run test:e2e` (`tests/e2e/isolated/*.spec.ts`) | Real Chromium desktop (`1440×900`) and mobile (`390×844`, touch) execution against the real Vite frontend with deterministic Playwright network interception (`TEST 01`–`TEST 19`, including both unconfigured port `4173` and configured optional-service port `4174`). **Does not verify live Supabase or PostgreSQL.** | No |
| **5. Opt-In Live Integration & DB Verification (`MODE B` + SQL)** | `npm run test:e2e:live` (`tests/e2e/live/live-regression.spec.ts` + `tests/e2e/fixtures/liveTestHelpers.ts`), `supabase-migrations.yml`, `supabase/tests/rls_and_constraints.sql` | Real Supabase Auth, real PostgreSQL `NUMERIC` NPV RPCs (all 4 reference cases), real RLS cross-user isolation with positive self-visibility control, and real private Storage Blob downloads from both screens (`LIVE-01`–`LIVE-04`). | **Yes** (`E2E_*` env vars; writes require `E2E_ALLOW_LIVE_WRITES=true`) |

> **CI note:** `.github/workflows/ci.yml` currently runs `npm ci`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm test && npm test --workspace=node-backend`, and `pytest backend`. Playwright (`npm run test:e2e`) is ready to run locally and is tracked as a `P1` follow-up to wire into `ci.yml`.

---

## 2. Local Development Prerequisites

- **Node.js:** `22.x` LTS (matches `.github/workflows/ci.yml` `node-version: '22'`).
- **npm:** Bundled with Node 22 (monorepo uses npm workspaces: `frontend`, `node-backend`).
- **OS / Browser:** Linux, macOS, or Windows capable of running headless Chromium via `@playwright/test`.
- **Optional for MODE B Live Testing:** Deployed frontend URL (e.g., Vercel preview/production URL) + two dedicated non-admin Supabase test accounts (plus an optional `admin` test account for manual admin console verification).

---

## 3. Dependency Installation & Verified Commands

Install exact lockfile dependencies from the repository root:

```bash
npm ci
```

### Verified Root `package.json` Command Reference

Every command below has been verified directly against `/package.json`:

| Command | Underlying Script | Purpose |
| :--- | :--- | :--- |
| `npm ci` | Clean install from `package-lock.json` | Installs root, `frontend`, and `node-backend` workspace dependencies deterministically. |
| `npm run typecheck` | `npm --workspace=frontend run typecheck` (`tsc --noEmit`) | Verifies TypeScript types across `frontend/`. |
| `npm run lint` | `npm --workspace=frontend run lint` (`eslint .`) | Runs ESLint across `frontend/`. |
| `npm run build` | `npm --workspace=frontend run build` (`vite build`) | Builds the production Vite bundle into `frontend/dist/`. |
| `npm test` | Runs `test:adapters`, `test:supabase`, `test:auth`, `test:financial`, `test:landing`, `test:npv-demo`, `test:wiring` | Executes all 7 root Node test files in `tests/`. |
| `npm test --workspace=node-backend` | `node --test` inside `node-backend/` | Executes `node-backend/test/api.test.js` and `production-guards.test.js`. |
| `npm run test:financial` | `node --test tests/financial-planning.test.mjs` | Runs the 14 financial NPV, revision, concurrency, CSV/JSON, and private Blob download regression tests. |
| `npm run test:wiring` | `node --test tests/feature-wiring.test.mjs` | Runs the 9 UI-to-adapter wiring, security, honest availability, and Phase 3 identity tests. |
| `npm run test:e2e` | `playwright test --project=chromium-desktop --project=chromium-mobile` | Runs `MODE A` isolated Chromium desktop + mobile browser tests (`TEST 01`–`TEST 19`). |
| `npm run test:e2e:live` | `PLAYWRIGHT_MODE=live playwright test --project=live-chromium` | Runs `MODE B` opt-in live tests (`LIVE-01`–`LIVE-04`) against `E2E_BASE_URL`. Skips safely if credentials are unset. |
| `npm run test:e2e:report` | `playwright show-report playwright-report` | Opens the generated HTML Playwright report from `playwright-report/`. |

---

## 4. Playwright Browser Installation & Portable Chromium Resolution

### Standard Local / CI Setup

On a standard developer workstation or GitHub Actions runner:

```bash
npx playwright install chromium
# On Linux CI runners without system libraries:
npx playwright install --with-deps chromium
```

### Known Container Permission Issue & Portable Fallback Strategy

During Phase 1 Task 3 execution inside a restricted Linux container, running `npx playwright install chromium` failed with:

```text
EACCES: permission denied, mkdir '/ms-playwright/__dirlock'
```

because the container image pre-installed a read-only Chromium binary under `/ms-playwright/` owned by root. To keep `playwright.config.ts` portable across developer machines, CI runners, and read-only containers without hardcoding a single environment, `resolveChromiumExecutablePath()` in `playwright.config.ts` (lines 17–30) resolves Chromium in this exact priority order:

1. **Explicit override:** `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` environment variable (if set).
2. **Playwright-managed browser:** `chromium.executablePath()` — if present on disk, Playwright launches its standard managed Chromium automatically (`executablePath: undefined`).
3. **Container fallback:** `/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell` — used only if the managed binary is absent and the container shell exists.

If running on a custom Linux host with system Chromium, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium` (or `/usr/bin/google-chrome`).

---

## 5. Isolated Browser Testing (`MODE A`)

Run the isolated browser regression suite with zero external credentials:

```bash
npm run test:e2e
npm run test:e2e:report
```

### How `MODE A` Works

- `playwright.config.ts` automatically starts the real Vite dev server on `http://127.0.0.1:4173` (override port via `PLAYWRIGHT_PORT`) injecting synthetic non-production `VITE_SUPABASE_URL` (`https://e2e-isolated.supabase.local`) and an unsigned synthetic anon-role JWT (`ISOLATED_SUPABASE_ANON_KEY`) so the real Supabase JS client initializes cleanly.
- `tests/e2e/fixtures/isolatedSupabaseHarness.ts` intercepts Supabase Auth, PostgREST, RPC, and Storage HTTP requests inside Playwright while exercising the **actual React components, routers, Zod validators, Web Crypto SHA-256 verification, and Blob downloads**.
- **What `MODE A` verifies:** Frontend routing, validation, state transitions, error recovery, duplicate-click guards, CSV formula neutralization, SHA-256 verification, same-origin Blob downloads (zero navigation / zero signed URLs), responsive layouts across 4 viewports, and landing video + reduced-motion behavior.
- **What `MODE A` does NOT verify:** Real Supabase Auth token issuance, real PostgreSQL `NUMERIC` RPC execution, real RLS SQL policy enforcement, real Supabase Storage bucket ACLs, real Vercel routing/CDN headers, or real SMTP email delivery. **Never cite `MODE A` passes as live production verification.**

### Latest Verified Local Execution Baseline (Phase 6D)

Local non-mutating verification covers (skipped tests are **not** counted as passes; live tests are **not** executed):

- `npm run typecheck`, `npm run lint`, `npm run build`: **all pass (exit 0)**.
- `npm test`: **56 passed, 0 failed, 0 skipped** (`test:adapters`: 9, `test:supabase`: 10, `test:auth`: 5, `test:financial`: 17, `test:landing`: 2, `test:npv-demo`: 3, `test:wiring`: 10).
- `npm test --workspace=node-backend`: **20 passed, 0 failed, 0 skipped** (`api.test.js`: 17, `production-guards.test.js`: 3).
- `node --test tests/production-verification-gate.test.mjs`: **6 passed, 0 failed, 0 skipped**.
- `npm run test:e2e`: **31 passed, 0 failed, 3 skipped** (`chromium-desktop` runs `TEST 01`–`TEST 21` plus `6C-01`–`6C-04`; `chromium-mobile` runs `TEST 15 (390x844)`, `TEST 16`, and `TEST 20`, and intentionally skips the 3 non-`390×844` breakpoints of `TEST 15` already verified on `chromium-desktop`).
- `E2E_ALLOW_LIVE_WRITES=false npm run test:e2e:live -- --list`: **exit 0** (discovers 4 opt-in live tests `LIVE-01`, `LIVE-02`, `LIVE-03`, `LIVE-04`; **not executed** until manually authorized via `.github/workflows/production-verification.yml` and the `production-qa` environment).

### 60-Second Credential-Free Walkthrough

1. Open `/` (or [`https://nexa-clini-q.vercel.app`](https://nexa-clini-q.vercel.app)) and verify the hero renders cleanly (`prefers-reduced-motion` pauses the background video).
2. Jump to `/#example` (**Illustrative example · USD**).
3. Change revised Year 1 inflow from `$121.00` to `$110.00` (break-even `$0.00`), then back to `$121.00` (`+$10.00` NPV), or adjust using the slider and arrow keys.
4. Click **Reset example** to restore default values; confirm zero auth or account writes are required.

### Complete `MODE A` Playwright Test Inventory (`TEST 01`–`TEST 21` & `6C-01`–`6C-04`)

| Test ID | Title | Mode | Spec File | Target Route / Tab | Preconditions / Seeded State | User Actions | Key Assertions | Faults / Edge Cases Covered | Live Parity Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **TEST 01** | Email authentication | `MODE A` | `tests/e2e/isolated/auth-and-access.spec.ts` | `/login` → `/app` | Fresh harness with `loginDelayMs: 200` | Submit empty form; submit wrong password; submit valid researcher credentials. | Required-field messages; `Signing in...` loading button; `Invalid email or password.` alert while staying on `/login`; valid login lands on `/app` showing `NexaCliniQ Workspace` & `Logout`. | Empty fields, invalid credentials, slow login loading state | Covered in `LIVE-01` (valid sign-in; invalid-password retries intentionally omitted in live suite to avoid account rate-limiting) |
| **TEST 02** | Cross-session persistence & isolation | `MODE A` | `tests/e2e/isolated/auth-and-access.spec.ts` | `/app` → `Saved Scenarios` | Seeded project + revision (`Cross-Session Zero Check`) for User 1 | Sign in Context 1; reload; open fresh tab in Context 1; open Context 2 as unauth then sign in User 2; expire all sessions & reload Context 1. | Session & saved scenario persist across reload and new tab; Context 2 redirects to `/login` when unauth and sees `No active scenarios yet` as User 2; expired session redirects Context 1 to `/login`. | Separate browser context isolation, server-side session expiration | Covered in `LIVE-01` (reload + reopened tab `/app` & `/profile`) & `LIVE-03` (two-user isolated contexts with positive control); forced server-side token expiry remains isolated-only |
| **TEST 03** | Logout & back-navigation protection | `MODE A` | `tests/e2e/isolated/auth-and-access.spec.ts` | `/app` → `/login` | Seeded scenario (`Private Logout Verification Scenario`) | View scenario; click `Logout`; reload `/login`; visit `/app`; trigger `page.goBack()`. | Redirects to `/login`; scenario text absent; reload stays on `/login`; `/app` and browser back stay protected with zero data leakage. | Browser history back navigation after logout | Covered in `LIVE-01` (logout, reload `/login`, post-logout redirects on `/app`, `/profile`, `/admin-site`) |
| **TEST 04** | Protected routes deny unauthenticated access | `MODE A` | `tests/e2e/isolated/auth-and-access.spec.ts` | `/app`, `/dashboard`, `/profile`, `/admin`, `/admin-site`, `/admin/analytics`, `/admin/controls` | Unauthenticated context | Navigate directly to all 7 protected paths (note: `/app/dashboard` and `/financial` are not routes; Financial Planning opens inside `/app`). | Every path waits for final `/login` UI, renders visible sign-in form (`Welcome back`, `Work email`, `Password`, `Sign in to NexaCliniQ`), renders zero workspace/admin/profile content, and sets the exact decoded `next` query parameter. | All 7 protected routes including legacy admin & dashboard redirects | **Full parity in `LIVE-01`** (all 7 protected routes checked before login) |
| **TEST 05** | Researcher access restrictions | `MODE A` | `tests/e2e/isolated/auth-and-access.spec.ts` | `/dashboard` → `/app`, `/admin`, `/admin-site`, `/admin/analytics`, `/admin/controls` | Authenticated `researcher` account | Verify `/dashboard` resolves to `/app`; check header; visit all 4 admin paths; click `Return to workspace`. | `/dashboard` resolves to `/app`; `Admin Console` button absent; all 4 admin paths render `Restricted area` + `Current role: researcher`, zero `Audit Events`, and return cleanly to `/app`. | Direct URL access to canonical & legacy admin routes | **Full parity in `LIVE-01`** (`/dashboard` resolution, header check, all 4 admin routes denied, `Return to workspace`) |
| **TEST 06** | Risk Register CRUD & persistence | `MODE A` | `tests/e2e/isolated/workspace-modules.spec.ts` | `/app` → `Risk register` | Empty risk register | Open form; submit whitespace title; submit with simulated DB error; retry; expand card; edit status/impact; reload; delete. | Empty state; validation alert; simulated save error alert; retry saves `Score 20/25 (P4×I5)`; edit updates to `Score 12/25 (P4×I3) · Mitigating`; persists after reload; delete restores empty state. | Whitespace title validation, transient DB save failure (`forceRiskSaveErrorOnce`) | Covered in `LIVE-02` (create, reload persistence, strict unique-match delete); edit & validation remain isolated-only |
| **TEST 07** | Roadmap CRUD, filters & persistence | `MODE A` | `tests/e2e/isolated/workspace-modules.spec.ts` | `/app` → `Roadmap` | Empty roadmap | Open form; submit invalid hex color; create Y2 Q3 milestone (`$14.5M`); filter Year 1 & Year 2; edit to `Completed` / `Q4`; reload. | Empty state; hex color validation alert; `Y2 Q3` & `Budget: $14.5M` rendered; Year 1 empty filter vs Year 2 match; edit persists across reload. | Invalid hex color validation, year filter empty state | Covered in `LIVE-02` (create, reload persistence, strict unique-match delete); edit, validation & year filter remain isolated-only |
| **TEST 08** | Saved Comparisons A/B workflow | `MODE A` | `tests/e2e/isolated/workspace-modules.spec.ts` | `/app` → `Compare` | Empty comparisons | Save blank name; set Compound A (`0.20`) & B (`0.85`) toxicity sliders & save; reload; click `Load`; delete untitled card. | Blank name falls back to `Untitled Comparison`; 10 sliders render; reloaded `Load` restores `0.20` and `0.85`; delete removes card cleanly. | Blank-name fallback, slider state round-trip | **Gap:** Not yet in `LIVE-01`–`LIVE-04` (already confirmed in production manual verification) |
| **TEST 09** | Financial Planning NPV cases, validation, revisions, concurrency & comparison | `MODE A` | `tests/e2e/isolated/financial-and-scenarios.spec.ts` | `/app` → `Financial Planning` | Clean harness | Create project; submit 3 invalid inputs; run 4 NPV reference cases (`$0.00`, `$10.00`, `$4.13`, `-$20.00`); create JPY negative-flow scenario with rapid double-click; save rev 2; trigger `40001` conflict & reload; compare USD vs JPY. | Zero RPC calls on invalid inputs; all 4 NPV cases match exact formatted outputs; double-click sends exactly 1 RPC; rev 2 commits; `CONCURRENT_EDIT` alert + `Reload latest revision` restores rev 2; mixed-currency comparison displays no-FX warning. | Negative outlay, `-100%` rate, `NaN` flow, rapid double-click, `40001` concurrent edit, mixed-currency no-FX comparison | **All 4 NPV reference cases + revision v2 covered in `LIVE-04`** inside a dedicated run-scoped project; JPY, invalid inputs, double-click, `40001`, and comparison remain isolated-only |
| **TEST 10** | Saved Scenarios Open, Revision 2 & Archive | `MODE A` | `tests/e2e/isolated/financial-and-scenarios.spec.ts` | `/app` → `Saved Scenarios` ↔ `Financial Planning` | 2 seeded active scenarios (`Orphan Asset Base`, `Orphan Asset Archive Target`) with distinct analyst notes | Click `Open` on Base (with `350ms` delayed notes fetch); immediately switch to Archive Target; verify no stale overwrite; reopen Base & commit `v2`; return to Saved Scenarios; archive Target; reload. | Rapid out-of-order open preserves Archive Target & its notes without stale overwrite; `Open` loads exact scenario into Financial Planning; `v2` displays `$10.00`; archived scenario disappears and stays hidden after reload. | Cross-tab scenario handoff (`pendingOpenScenarioId`), out-of-order async race (`openRequestSeqRef`), archive persistence | **Covered in `LIVE-04`** (Saved Scenarios `Open` handoff for Case 1 `v2` and Case 3, plus strict scoped `Archive` cleanup); delayed async race fault remains isolated-only |
| **TEST 11** | History & Reports table, download & missing file | `MODE A` | `tests/e2e/isolated/financial-and-scenarios.spec.ts` | `/app` → `History & Reports` | Seeded `v1` (`$0.00`) + `v2` (`$10.00`), 1 valid CSV report, 1 report missing storage object | Inspect revision & report tables; download valid CSV; attempt download on missing storage object. | Both `v1` & `v2` immutable rows shown; SHA-256 prefix displayed; CSV downloads with `signedUrlRequests === 0`; missing object displays `could not be found in storage` alert. | Missing storage blob (`404`) handling | **Covered in `LIVE-04`** (immutable `v1`/`v2` rows + live CSV & JSON downloads from History & Reports); missing-blob `404` fault remains isolated-only |
| **TEST 12** | Workspace Summary zeros, updates & template separation | `MODE A` | `tests/e2e/isolated/workspace-modules.spec.ts` | `/app` → `Workspace Summary`, `Risk register`, `Market sizing (Ref)` | Empty workspace, then seeded project/revision/report + UI-created high risk | Open empty Workspace Summary; seed data & create high-severity risk via UI; return to Summary; open `Market sizing (Ref)`. | Zero-state notice shown; counts update to `1` project, `1` scenario (`1 immutable revisions`), `1` report, `1` open risk (`1 high severity`); reference tab shows illustrative disclaimer. | Legitimate zero counts without demo injection | **Gap:** Not yet in `LIVE-01`–`LIVE-04` (already confirmed in production manual verification) |
| **TEST 13** | CSV downloads (Financial Planning & History), formula safety & duplicate-click guard | `MODE A` | `tests/e2e/isolated/private-report-downloads.spec.ts` | `/app` → `Financial Planning`, `History & Reports` | Seeded Case 3 revision + CSV report | Add analyst note `=SUM(A1:A10)`; click `Export CSV report`; switch to `History & Reports`; click `Download` twice rapidly with `350ms` delay. | Valid `.csv` with `4.13` and neutralized `'=SUM(A1:A10)` (never raw leading formula); dashboard URL unchanged, `1` page open, `signedUrlRequests === 0`; rapid double-click triggers exactly `1` storage download & `1` file save. | Spreadsheet formula injection (`=SUM(...)`), rapid duplicate click during in-flight network delay | **Both Financial Planning & History CSV downloads covered in `LIVE-04`**; formula injection & rapid-delay double-click remain isolated-only |
| **TEST 14** | JSON downloads (Critical Task 1 regression) & integrity/auth faults | `MODE A` | `tests/e2e/isolated/private-report-downloads.spec.ts` | `/app` → `Financial Planning`, `History & Reports` | Seeded Case 3 revision + JSON report | Export JSON from Financial Planning; download JSON from History; inject corrupted bytes; inject `401` unauthorized response; retry valid download. | Valid JSON (`report_schema_version: '1.0.0'`, `npv: 4.13`); stays on `/app` (`1` tab, sidebar visible, body never renders raw JSON, `signedUrlRequests === 0`); tampered bytes & `401` block download with explicit alert; guard releases so retry succeeds. | SHA-256 byte tampering, `401` unauthorized download, post-failure guard release | **Both Financial Planning & History JSON downloads covered in `LIVE-04`**; SHA-256 tamper & `401` fault injection remain isolated-only |
| **TEST 15** | Mobile & responsive layout (4 viewports) | `MODE A` | `tests/e2e/isolated/mobile-and-landing.spec.ts` | `/login`, `/app` (`Financial Planning`, `History & Reports`, `Risk register`) | Seeded scenario, JSON report, high-severity risk | Run across `375×812`, `390×844` (desktop & `chromium-mobile` touch), `768×1024`, `1440×900`; open mobile sidebar drawer on `< lg`; verify forms & download JSON report. | Zero horizontal page overflow (`scrollWidth <= innerWidth`) across every view; mobile drawer toggles cleanly; report download completes with `npv: 4.13`. | Small mobile (`375px`), touch emulation (`390px`), tablet (`768px`) | **Gap:** Mobile spot-check remains manual |
| **TEST 16** | Cinematic landing page, honest copy, unconfigured optional-service omission, responsive nav & reduced-motion | `MODE A` | `tests/e2e/isolated/mobile-and-landing.spec.ts` | `/`, `/intro` → `#how-it-works`, `/login` | Clean harness on port `4173` (`VITE_NODE_API_URL=''`) | Load `/` and `/intro`; verify `/videos/intro-hero-landscape-v2.mp4`; audit forbidden claims, `href="#"`, and every hash target; verify worked USD example & creator credit; test keyboard `Tab`, `Open workspace`, `See how it works`, `Login`, mobile `Menu`/`Close` across `375×812`, `390×844`, `768×1024`, `1440×900`, and `prefers-reduced-motion: reduce`. | Video `<source>` attached & returns HTTP `200`/`206`; zero horizontal overflow across all 4 viewports; hero CTAs unblocked; `#reference-feed`, `#newsletter`, and `/api/strategies` / `/api/analysis` requests are completely omitted when unconfigured; zero forbidden claims or dead links; reduced-motion pauses `<video>` and removes `.animate-bounce` on `/` and `/intro`. | `prefers-reduced-motion: reduce`, unconfigured optional service, mobile nav drawer, 4 responsive viewports | **Gap:** Live landing spot-check remains manual |
| **TEST 17** | Live-helper pre-write role check, CRUD + edit isolation, 4 NPV cases, Case 1 v1/v2 full SHA-256 parity & safe cleanup | `MODE A` | `tests/e2e/isolated/live-helpers-regression.spec.ts` | `/app` (`Risk register`, `Roadmap`, `Financial Planning`, `Saved Scenarios`, `History & Reports`, `/profile`) | Seeded pre-existing user project, scenario, risk, and milestone + second clean empty account | Exercise `liveTestHelpers.ts` full Phase 2D workflow: researcher role check, risk & milestone create+edit, 4 NPV RPC receipts, Case 1 `v1`/`v2` reload check, formula-note CSV escaping, full 64-char SHA-256 parity between Financial Planning and History downloads, and post-reload cleanup verification. | All 4 NPV scenarios attach strictly to the dedicated run-scoped project (never pre-existing project); Case 1 `v2` CSV/JSON downloads match byte-for-byte & full SHA-256 across both screens with `'=SUM(1,2)` escaping; `finally` cleanup deletes/archives ONLY run-created items by captured ID while every pre-existing record remains active & untouched. | Populated account safety, empty account bootstrap, strict project-bar archive isolation, post-reload cleanup verification | Directly validates `LIVE-02` & `LIVE-04` helper logic deterministically |
| **TEST 18** | Live two-user isolation HTTP 200 list check, positive control, outage detection & ambiguous cleanup guard | `MODE A` | `tests/e2e/isolated/live-helpers-regression.spec.ts` | `/app` → `Risk register`, `/profile` (two browser contexts) | Two isolated researcher accounts | Verify both researcher roles; create User 1 private risk & User 2 positive-control risk; verify HTTP `200` `GET /rest/v1/risk_register_items` payload + UI; inject `500` GET failure on User 2; inject duplicate risk title on User 1; run cleanup + post-reload check. | Positive control succeeds on healthy HTTP `200` list load; `loadRiskRegisterWithVerifiedListResponse` throws on `500` outage (never mistaking error/loading for isolation); `cleanupTrackedRisk` refuses ambiguous duplicate delete; normal cleanup removes only tracked records and verifies absence after reload. | Simulated `500` outage during isolation check, duplicate-title cleanup refusal | Directly validates `LIVE-03` & cleanup safety guards deterministically |
| **TEST 19** | Configured optional landing service (healthy feed + newsletter status distinction + clean failure degradation) | `MODE A` | `tests/e2e/isolated/landing-optional-service.spec.ts` | `/` on port `4174` (`VITE_NODE_API_URL` configured) | Dedicated Vite server with `VITE_NODE_API_URL='https://e2e-node-api.local/api'` and Playwright route mock | Verify `#reference-feed`, `#newsletter`, and `Updates` nav link render when configured; submit invalid email, `skipped_unconfigured`, and `provider_accepted` newsletter responses; flip mock to HTTP `503` with raw `VITE_NODE_API_URL` fault text and reload. | Healthy feed renders `Hybrid Approach`; email validation & delivery status distinctions render accurately; `503` failure renders a single concise non-technical notice (`Optional reference content is temporarily unavailable.`) and concise newsletter fallback with zero duplicate boxes and zero `VITE_API_URL` / `VITE_NODE_API_URL` / raw server text exposure. | Configured optional service outage (`503`), invalid email, email delivery status differentiation | Isolated verification of optional companion-service modes |

---

## 6. Opt-In Live Integration Testing (`MODE B`)

Run `MODE B` only when deliberately verifying a deployed or staging environment connected to a real Supabase project:

```bash
export E2E_BASE_URL="https://nexa-clini-q.vercel.app"
export E2E_TEST_EMAIL="researcher1@example.com"
export E2E_TEST_PASSWORD="your-test-password"

# Read-only auth/session/role check (LIVE-01 runs; LIVE-02, LIVE-03, LIVE-04 skip cleanly)
npm run test:e2e:live

# Full opt-in live write + financial + two-user isolation suite (LIVE-01..LIVE-04)
export E2E_SECOND_USER_EMAIL="researcher2@example.com"
export E2E_SECOND_USER_PASSWORD="your-second-test-password"
export E2E_ALLOW_LIVE_WRITES="true"
npm run test:e2e:live
```

### Live Safety & Secret-Hygiene Guards (`playwright.config.ts`, `liveTestHelpers.ts` & `live-regression.spec.ts`)

- **Auto-skip by default:** If `E2E_BASE_URL`, `E2E_TEST_EMAIL`, or `E2E_TEST_PASSWORD` is missing, `LIVE-01`–`LIVE-04` skip cleanly with zero failures.
- **Explicit write opt-in:** `LIVE-02`, `LIVE-03`, and `LIVE-04` refuse to mutate live data unless `E2E_ALLOW_LIVE_WRITES=true`.
- **Zero artifact leakage & no localhost fallback:** In `PLAYWRIGHT_MODE=live`, `playwright.config.ts` disables traces (`trace: 'off'`), screenshots (`screenshot: 'off'`), videos (`video: 'off'`), saved auth state (`storageState: undefined`), and HTML failure attachments (`reporter: [['line']]`), refuses to fall back to `127.0.0.1` when `E2E_BASE_URL` is unset, verifies the exact approved origin before entering credentials, forces `workers: 1` (`fullyParallel: false`), and sets a `120s` per-test timeout for live WAN round trips.
- **Dedicated project isolation:** `LIVE-04` always creates and verifies selection of a unique run-scoped project (`[E2E-FIN-<10-hex>] Financial Verification Project`) via `createAndSelectDedicatedProject` and re-asserts `assertDedicatedProjectSelected` before every scenario save — supporting empty test accounts and guaranteeing zero scenarios ever attach to pre-existing user projects.
- **Strict `try/finally` unique-match cleanup:** Every temporary record is tagged with a unique 10-hex per-run prefix (`[E2E-WS-<hex>]`, `[E2E-ISO-U1-<hex>]`, `[E2E-ISO-U2-<hex>]`, `[E2E-FIN-<hex>]`) and tracked by `LiveRunScope` (recording created project ID, scenario names, revision IDs, and risk/milestone IDs when returned). Cleanup executes inside `try/finally`, locates leaf entity containers (never ancestor wrappers or broad `.first()`/`.last()` Delete/Archive selectors), and requires `count === 1` before deleting or archiving.

### Individual Audit of `LIVE-01`, `LIVE-02`, `LIVE-03`, and `LIVE-04`

| Live Test | Exact Verified Flows in `tests/e2e/live/live-regression.spec.ts` | Required Env Vars | Remaining Gaps (Manual Check or Future Expansion) |
| :--- | :--- | :--- | :--- |
| **LIVE-01** | 1. Unauthenticated protected-route redirects across all 7 deployed paths (`/app`, `/dashboard`, `/profile`, `/admin`, `/admin-site`, `/admin/analytics`, `/admin/controls`), requiring final `/login` UI, visible sign-in form, zero workspace/admin content, and exact decoded `next` parameter.<br>2. Exact approved-origin verification before entering credentials, followed by real Supabase email/password sign-in via `/login` → `/app`.<br>3. Full reload (`page.reload()`) session restoration after loading completes.<br>4. Same-session restoration in a second tab (`context.newPage()` → `/app` & `/profile` confirming same account email and `researcher` role).<br>5. Separate fresh browser context still requires login on `/app`.<br>6. Authenticated `/dashboard` resolves to `/app`.<br>7. Researcher access restrictions (`Admin Console` absent; all 4 admin paths render `Restricted area` + `Current role: researcher` with zero admin content; `Return to workspace` returns to `/app`).<br>8. `Logout` through UI, reload staying on `/login`, browser Back without protected data reappearing, and `/app` & `/profile` redirecting back to `/login` with decoded `next`. | `E2E_BASE_URL`, `E2E_TEST_EMAIL`, `E2E_TEST_PASSWORD` *(read-only; keep `E2E_ALLOW_LIVE_WRITES=false`)* | Email verification (`/auth/callback`), password reset (`/auth/reset-password`), invalid-password retry behavior (omitted to avoid live auth rate limits), and an authorized `admin` account entering `/admin-site`. |
| **LIVE-02** | 1. Verifies signed-in account holds strictly `researcher` role on approved origin before writes.<br>2. Risk Register create (`[E2E-WS-<12-hex>]`), capture UUID, assert exact saved fields before & after reload, edit (`Mitigating`, Impact `3`), verify edited fields after reload, confirm pre-existing items untouched.<br>3. Roadmap milestone create (`[E2E-WS-<12-hex>]`), capture UUID, assert saved fields before & after reload, edit (`Q4`, `Completed`), verify edited fields after reload.<br>4. `try/finally` deletes both tracked records verifying captured IDs in `DELETE` requests, then verifies absence after full reload. | Same as `LIVE-01` + `E2E_ALLOW_LIVE_WRITES=true` | Saved Comparisons (`TEST 08`) and Workspace Summary counts (`TEST 12`). |
| **LIVE-03** | 1. Validates User 1 and User 2 emails & identities are distinct and both hold strictly `researcher` role in two independent browser contexts.<br>2. User 1 creates private risk `[E2E-ISO-U1-<12-hex>]`; User 2 creates positive-control risk `[E2E-ISO-U2-<12-hex>]` (capturing both UUIDs).<br>3. Before reload AND after full reload in BOTH directions: waits for HTTP `200` `GET /rest/v1/risk_register_items` list response + unfiltered settled UI (`loadRiskRegisterWithVerifiedListResponse`), confirms each user sees its own risk (`count === 1` + ID in payload) and zero visibility of the other user's risk (`count === 0` + ID absent from payload).<br>4. `try/finally` deletes both tracked risks, verifies absence after reload, and closes both contexts. | Same as `LIVE-02` + `E2E_SECOND_USER_EMAIL`, `E2E_SECOND_USER_PASSWORD` | Exercises live browser cross-user isolation on `risk_register_items` only (does not by itself prove every other table, RPC, or Storage policy — full multi-table RLS remains verified in `supabase/tests/rls_and_constraints.sql`). |
| **LIVE-04** | 1. Verifies signed-in account holds strictly `researcher` role on approved origin before writes.<br>2. Creates and selects a dedicated run-scoped project `[E2E-FIN-<12-hex>] Financial Verification Project` (supports empty and populated accounts).<br>3. Runs all **4 mandatory NPV reference cases** (`$0.00`, `$10.00`, `$4.13`, `-$20.00`) through live PostgreSQL `save_financial_scenario_revision` RPC, asserting HTTP `200` server RPC result, currency, rounding, negative sign, and displayed UI amount.<br>4. Reopens Case 1 via `Saved Scenarios` → `Open`, confirms hydrated inputs (`100`, `[110]`, `10%`), changes inflow to `121`, commits immutable **revision 2** (`$10.00`, same `scenario_id`, distinct from Case 2), reloads, and verifies `v1` stays `$0.00` and `v2` is `$10.00` in **History & Reports**.<br>5. Reopens Case 1 (`v2`), adds harmless formula-prefix analyst note (`=SUM(1,2) safe csv probe`), exports **JSON** and **CSV** from **Financial Planning** (verifying 1 download event each, full JSON/CSV provenance, safe CSV escaping `'=SUM(1,2)...`, unchanged `/app` URL, no extra tab, no raw JSON navigation, and full 64-char SHA-256 digests).<br>6. Downloads the exact same `v2` **JSON** and **CSV** files from **History & Reports** and asserts full 64-char SHA-256 & byte-length equality with the Financial Planning exports (removing temp local downloads automatically).<br>7. `try/finally` archives all 4 run scenarios and the dedicated test project by exact captured IDs, then verifies absence after full reload. | Same as `LIVE-01` + `E2E_ALLOW_LIVE_WRITES=true` | JPY 0-decimal rounding, `40001` concurrent-edit conflict, mixed-currency comparison, and mobile/landing live checks remain covered in `MODE A` (`TEST 09`, `TEST 15`, `TEST 16`) or manual spot-check. |

### 6A. Manual GitHub Actions Production Verification (`.github/workflows/production-verification.yml`)

**Current Live Execution Status:** `NOT RUN` (workflow validated locally; awaits owner review, sync to `main`, and manual GitHub Actions execution).

To run authenticated live checks against `https://nexa-clini-q.vercel.app` without placing credentials into AI Studio, prompts, source code, or workflow inputs, use the manual **`NexaCliniQ Production Verification`** workflow (`.github/workflows/production-verification.yml`), enforced by `tests/e2e/live/productionVerificationGate.mjs` and `tests/e2e/live/safeLiveReporter.cjs`.

#### 1. One-Time GitHub Environment Setup (`production-qa`)

1. Open the GitHub repository → **Settings → Environments → New environment** and create **`production-qa`**.
2. Under **Deployment branches and tags**, select **Selected branches and tags** and add a rule restricting deployments strictly to **`main`**. (Optionally enable required reviewers.)
3. Under **Environment secrets** (inside `production-qa`), configure these four secrets using **two dedicated, confirmed `researcher` test accounts** — **never** customer accounts, admin accounts, `SUPABASE_SERVICE_ROLE_KEY`, database passwords, or management tokens:
   - `E2E_TEST_EMAIL` — Primary confirmed researcher test account email (**required for `auth` and `full`**)
   - `E2E_TEST_PASSWORD` — Primary confirmed researcher test account password (**required for `auth` and `full`**)
   - `E2E_SECOND_USER_EMAIL` — Second distinct confirmed researcher test account email (**required for `full` only**; must differ from `E2E_TEST_EMAIL` case-insensitively)
   - `E2E_SECOND_USER_PASSWORD` — Second researcher test account password (**required for `full` only**)
4. **Do NOT store `E2E_BASE_URL` or `E2E_ALLOW_LIVE_WRITES`** in GitHub environment secrets/variables, `.env`, `GITHUB_ENV`, or Vercel. The workflow hardcodes the sole approved origin (`https://nexa-clini-q.vercel.app`) and sets `E2E_ALLOW_LIVE_WRITES=false` on `LIVE-01` and `E2E_ALLOW_LIVE_WRITES=true` only on gated `LIVE-02`–`LIVE-04` steps during a confirmed `full` run.

#### 2. Pre-Dispatch Verification & Execution Order

1. **Review the commit on `main`:** Inspect the commit diff in GitHub **Commits** (`matrixminer07/NexaCliniQ` on `main`).
2. **Confirm CI is green:** Open **GitHub Actions → `CI`** and confirm the workflow succeeded on that exact `main` commit SHA.
3. **Confirm Vercel production source SHA:** Open the Vercel project dashboard for `https://nexa-clini-q.vercel.app` and verify the active Production deployment's Git source SHA matches the reviewed `main` commit SHA. *(A public browser smoke check confirms the expected hero and `/login` form on the approved origin, but cannot prove which Git SHA Vercel is serving.)*
4. **Run read-only `auth` verification first (`LIVE-01` only):**
   - Go to **GitHub Actions → `NexaCliniQ Production Verification` → Run workflow**.
   - Select **Branch: `main`**, **mode: `auth`**, and leave **`confirmation` blank**.
   - Only `E2E_TEST_EMAIL` and `E2E_TEST_PASSWORD` are used; `E2E_ALLOW_LIVE_WRITES` remains `"false"`.
   - Wait for the run to complete and inspect the redacted Job Summary confirming `LIVE-01` = `PASSED` (1 matching test in `live-chromium`, 1 attempt, 0 retries, exit code 0).
5. **Only after a real `PASSED` `auth` run, dispatch a separate `full` run (`LIVE-01` → `LIVE-02` → `LIVE-03` → `LIVE-04`):**
   - Go to **GitHub Actions → `NexaCliniQ Production Verification` → Run workflow**.
   - Select **Branch: `main`**, **mode: `full`**, and enter **`RUN-WRITE-TESTS`** exactly in **`confirmation`** (never enter a password or secret into `confirmation`).
   - `full` mode runs `LIVE-01` again with `E2E_ALLOW_LIVE_WRITES=false` first and requires a fresh `LIVE-01` pass in the same run before executing `LIVE-02`, `LIVE-03`, and `LIVE-04` sequentially with zero retries (`--workers=1 --retries=0`). Any failure, skip, timeout, retry, or malformed evidence stops subsequent steps immediately.
   - **Retained-data consequences:** On a passing `full` run, `try/finally` hard-deletes run-tagged risks/milestones and archives the 4 run scenarios and dedicated test project by captured IDs, then verifies absence after reload. By database design, archived `projects`, archived `scenarios`, `scenario_revisions`, `report_metadata`, private Storage files under `<owner_id>/financial/...`, and `audit_events` **remain retained** in production (never claim all production data was erased).
   - **Interrupted or failed `full` run follow-up:** If a `full` run fails or is cancelled mid-write, the summary marks cleanup as **`UNKNOWN`**. Sign in manually to the dedicated researcher test account(s), match the workflow run label (`gh-run-<id>-attempt-<n>`) timestamp, locate only records prefixed with `[E2E-WS-]`, `[E2E-ISO-U1-]`, `[E2E-ISO-U2-]`, or `[E2E-FIN-]`, delete matching test risks/milestones, and archive matching test scenarios/projects. Never bulk-delete or touch real user records.

#### 3. Flows Requiring Separate Manual Verification

Neither `auth` nor `full` mode covers the following production flows; verify them separately by hand on `https://nexa-clini-q.vercel.app`:

- **`/auth/callback`** — New-account email confirmation flow using a dedicated test inbox.
- **`/auth/reset-password`** — Password recovery email link and password update flow.
- **`/admin-site`** — Positive admin console verification using a separate authorized `admin` account (never stored in `production-qa`).

---

## 7. Environment Variable Configuration

### Complete Feature-to-Environment-Variable Mapping

#### A. Frontend & Backend Application Variables (14 Variables)

| Variable | Purpose | Required / Optional | Associated Feature(s) | Configuration Location | Browser-Safe vs. Server-Only | Behavior When Missing |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | Base HTTPS URL of the Supabase project (`https://<ref>.supabase.co`). | **Required** (for auth & workspace) | Auth, Profile, Financial Planning, Risk Register, Roadmap, Comparisons, History & Reports, Admin Console | Vercel Project Env Vars / `frontend/.env` | **Browser-safe** (public URL) | `isSupabaseConfigured` is `false`; auth/workspace adapters return typed `missing_config` error naming missing keys; landing page `/` still renders. |
| `VITE_SUPABASE_ANON_KEY` | Public Supabase API key (`sb_publishable_*` or legacy anon JWT). | **Required** (for auth & workspace) | Same as `VITE_SUPABASE_URL` | Vercel Project Env Vars / `frontend/.env` | **Browser-safe** (public key only; **never** secret/service role) | Same as above; if misconfigured with `sb_secret_*` or `service_role` JWT, `classifySupabasePublicKey()` actively rejects it and refuses to initialize Supabase. |
| `VITE_SUPABASE_GOOGLE_ENABLED` | Feature flag (`"true"` / `"false"`) enabling the "Continue with Google" button on `/login`. | Optional (default `false`) | Google OAuth sign-in | Vercel Project Env Vars / `frontend/.env` | **Browser-safe** | Defaults to `false`; Google OAuth button is cleanly hidden so users only see working email/password auth. |
| `VITE_NODE_API_URL` | Base HTTPS URL of optional hosted `node-backend` Express server. | Optional | Optional Landing Page reference feed (`#reference-feed`) & updates form (`#newsletter`), plus optional `(Ref)` API datasets (`MarketSizingTab`, `FinancialDetailTab`, `CompetitiveTab`) | Vercel Project Env Vars / `frontend/.env` | **Browser-safe** (public URL) | Defaults strictly to `null` when unset; Landing Page makes zero `/strategies` or `/analysis` fetches and omits `#reference-feed`, `#newsletter`, and `Updates` links cleanly (and localhost URLs are rejected in production builds). |
| `VITE_SOCKET_URL` | Legacy Socket.IO URL (retained in `.env.example` / `config.ts`). | Optional / Unused | Previously live telemetry (removed from `AppDashboard.tsx`) | `frontend/.env` (optional) | **Browser-safe** | No impact; unused by active workspace (`tests/feature-wiring.test.mjs` verifies Socket.IO live stats hook is removed). |
| `SUPABASE_URL` | Server-side Supabase project URL for `node-backend/src/supabaseAuth.js`. | Required **only if** hosting `node-backend` in production | Server-side Bearer JWT & `get_my_role()` verification on `/api/auth/*` & `/admin/*` | Node backend host env vars | Server-side (URL itself is non-secret, paired with server config) | `verifyBearerToken()` fails closed with HTTP `503 AUTH_UNAVAILABLE`. |
| `SUPABASE_ANON_KEY` | Server-side public Supabase key used by `node-backend/src/supabaseAuth.js` to call `auth.getUser()` and `get_my_role()` under caller's Bearer JWT. | Required **only if** hosting `node-backend` in production | Same as `SUPABASE_URL` | Node backend host env vars | Server-side (accepts `sb_publishable_*` or legacy anon JWT; rejects secret/service keys) | `verifyBearerToken()` fails closed with HTTP `503 AUTH_UNAVAILABLE`. |
| `SUPABASE_SERVICE_ROLE_KEY` | Privileged Supabase admin key (`sb_secret_*` or legacy `service_role` JWT) bypassing RLS. | Optional (only for trusted server/admin scripts, e.g., `assign_user_role()`) | Privileged role assignment (`readSupabaseAdminConfig`) | Trusted server / CI secret store **ONLY** | **STRICTLY SERVER-ONLY** (never `VITE_*`, never in browser or frontend bundle) | `readSupabaseAdminConfig()` reports `configured: false` with `missingKeys: ['SUPABASE_SERVICE_ROLE_KEY']` and fails closed. |
| `DATABASE_URL` | PostgreSQL connection string for `node-backend` (`nexus_contacts` / legacy `app_users`) or direct SQL verification. | Required **only if** hosting `node-backend` in production | `POST /api/contact`, `GET /api/unsubscribe`, `/health` on `node-backend` | Node backend host env vars (Note: `.github/workflows/supabase-migrations.yml` uses `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`, and `SUPABASE_POOLER_HOST`) | **STRICTLY SERVER-ONLY** | In production (`NODE_ENV=production`), `node-backend` `/health`, `/api/contact`, and `/api/unsubscribe` fail closed with `503 DATABASE_UNAVAILABLE`; in local dev, falls back to in-memory Map. |
| `AUTH_JWT_SECRET` | HS256 signing secret for `node-backend` dev/legacy JWT issuance. | Required **only if** starting `node-backend` with `NODE_ENV=production` | `node-backend/src/app.js` startup guard | Node backend host env vars | **STRICTLY SERVER-ONLY** | Production startup throws fatal `Error('AUTH_JWT_SECRET is required to start the backend')`; local dev generates an ephemeral 32-byte random hex key. |
| `RESEND_API_KEY` | Resend API key for transactional newsletter/contact emails (takes precedence over SendGrid if both set). | Optional | `node-backend/src/emailService.js` confirmation & team notification emails | Node backend host env vars | **STRICTLY SERVER-ONLY** | Falls back to `SENDGRID_API_KEY`; if neither is set, `/api/contact` still stores request (`201`) and returns `emailDelivery: 'skipped_unconfigured'`. |
| `SENDGRID_API_KEY` | SendGrid v3 Mail API key (fallback email provider if `RESEND_API_KEY` is unset). | Optional | `node-backend/src/emailService.js` | Node backend host env vars | **STRICTLY SERVER-ONLY** | If neither Resend nor SendGrid is configured, email delivery returns `skipped_unconfigured`. |
| `CONTACT_FROM_EMAIL` | Verified sender email address (`RESEND_FROM_EMAIL` / `SENDGRID_FROM_EMAIL` accepted as aliases). | Required for email sending | `node-backend/src/emailService.js` | Node backend host env vars | Server-side config | `emailService.configured` becomes `false`; emails are skipped (`skipped_unconfigured`). |
| `CONTACT_TEAM_EMAIL` | Internal team notification recipient email for incoming contact/newsletter requests. | Required for email sending | `node-backend/src/emailService.js` | Node backend host env vars | Server-side config | `emailService.configured` becomes `false`; emails are skipped (`skipped_unconfigured`). |

#### B. Playwright Live E2E Variables (6 Variables — Local Shell / CI Secrets Only)

| Variable | Purpose | Required / Optional | Associated Test(s) | Configuration Location | Browser-Safe vs. Server-Only | Behavior When Missing |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `E2E_BASE_URL` | Target HTTPS/HTTP base URL of deployed app under test (e.g. `https://nexa-clini-q.vercel.app`). | Required for `MODE B` | `LIVE-01`–`LIVE-04` | Local test shell / CI secret | Test runner only (never committed) | All `MODE B` live tests skip cleanly. |
| `E2E_TEST_EMAIL` | Primary non-admin Researcher test account email. | Required for `MODE B` | `LIVE-01`–`LIVE-04` | Local test shell / CI secret | Test runner secret | All `MODE B` live tests skip cleanly. |
| `E2E_TEST_PASSWORD` | Primary Researcher test account password. | Required for `MODE B` | `LIVE-01`–`LIVE-04` | Local test shell / CI secret | **Sensitive test secret** (never logged or committed) | All `MODE B` live tests skip cleanly. |
| `E2E_SECOND_USER_EMAIL` | Second independent Researcher account email (must differ from `E2E_TEST_EMAIL`). | Optional (required for `LIVE-03`) | `LIVE-03` | Local test shell / CI secret | Test runner secret | `LIVE-03` skips cleanly; `LIVE-01`, `LIVE-02`, `LIVE-04` still run. |
| `E2E_SECOND_USER_PASSWORD` | Second Researcher account password. | Optional (required for `LIVE-03`) | `LIVE-03` | Local test shell / CI secret | **Sensitive test secret** (never logged or committed) | `LIVE-03` skips cleanly. |
| `E2E_ALLOW_LIVE_WRITES` | Explicit safety opt-in (`"true"`) authorizing mutating live tests with scoped cleanup. | Optional (default disabled) | `LIVE-02`, `LIVE-03`, `LIVE-04` | Local test shell / CI env | Test runner control flag | `LIVE-02`–`LIVE-04` skip cleanly; only read-only `LIVE-01` runs. |

### Supabase Key Format Compatibility (`sb_publishable_*` vs. Legacy Anon JWT)

Both `frontend/src/adapters/config.ts` and `node-backend/src/supabaseAuth.js` run `classifySupabasePublicKey()`:
- **Accepted:** Modern Supabase publishable keys (`sb_publishable_*`, length ≥ 24) AND legacy anon JWT keys (`eyJ...` with `role: "anon"`). Publishable keys are transmitted exclusively in the `apikey` header (never as `Authorization: Bearer sb_publishable_*`).
- **Actively Rejected:** Secret keys (`sb_secret_*`) and legacy `service_role` JWTs are detected and rejected immediately with `sb_secret_key_rejected` / `service_role_jwt_rejected` so privileged keys can never be accidentally shipped in `VITE_SUPABASE_ANON_KEY`.

---

## 8. Test Account Requirements

Never hardcode credentials, tokens, or passwords in repository files, scripts, or screenshots. Provision dedicated test accounts in Supabase Auth:

1. **Primary Researcher (`E2E_TEST_EMAIL`):** Standard email/password account confirmed in Supabase Auth. Trigger `on_auth_user_created` automatically assigns `researcher` in `app_private.user_roles`.
2. **Secondary Researcher (`E2E_SECOND_USER_EMAIL`):** Independent confirmed email/password account with `researcher` role, used exclusively to verify zero cross-user data visibility (`LIVE-03` and manual isolation checks).
3. **Authorized Admin (manual / future admin live check):** Dedicated account promoted strictly via Supabase SQL Editor or trusted `service_role` script calling:
   ```sql
   SELECT public.assign_user_role('<admin-user-uuid>'::uuid, 'admin'::app_private.app_role);
   ```
   Never use the Admin account for `E2E_TEST_EMAIL`, because `LIVE-01` asserts that the primary test user is denied access to `/admin-site`.

---

## 9. Database & Storage Verification

Migrations `001`–`006` (`supabase/migrations/20261223000001_core_schema.sql` through `20261223000006_planning_crud_and_intake.sql`) have already been applied and verified in production. To re-verify schema integrity without modifying data:

1. **GitHub Actions Read-Only Audit (`.github/workflows/supabase-migrations.yml`):**
   - Trigger manually via `workflow_dispatch` on `main` with `operation: dry-run` (default), using GitHub Secrets `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`, and `SUPABASE_POOLER_HOST`.
   - Confirms: 15 public tables + 4 private/legacy tables (19 total, all 19 RLS-enabled, 0 `anon` table privileges), 4 `security_invoker=true` views (`project_summary_v`, `scenario_latest_revision_v`, `run_history_summary_v`, `financial_revision_history_v`), key RPCs (`get_my_role`, `save_financial_scenario_revision`, `calculate_npv_simple_annual`, `calculate_npv_legacy_ramp`, `archive_financial_scenario`, `duplicate_financial_scenario`, `assign_user_role`, `admin_workspace_overview`, `admin_list_profiles`), `on_auth_user_created` trigger, and private Storage bucket `reports` (`public = false`).
2. **Database RLS & Constraint Test Suite (`supabase/tests/rls_and_constraints.sql`):**
   - Run against a **non-production/staging** database to verify `anon`, Alice, Bob, `admin`, and `service_role` isolation, immutable `scenario_revisions` / `audit_events` triggers, and `profiles` immutable-column guard.

---

## 10. Authentication Verification Checklist

| Check | Automated Coverage | Live Verification Procedure |
| :--- | :--- | :--- |
| **Email/Password Signup & Confirmation** | `tests/auth-flows.test.mjs`, `tests/supabase-migrations.test.mjs` | Register a fresh test inbox on `/login?mode=register`, click confirmation email link to `/auth/callback`, verify redirect to `/app` and `researcher` role on `/profile`. |
| **Sign-In, Invalid Creds & Loading State** | `TEST 01`, `LIVE-01` | Submit wrong password (expect explicit alert, stay on `/login`), then valid credentials (expect `/app`). |
| **Cross-Session Reload & New Tab** | `TEST 02`, `LIVE-01` | Reload `/app` and open `/app` in a second tab in the same browser; verify session and saved records persist. |
| **Password Recovery & Reset** | `tests/auth-flows.test.mjs` (`vercel.json` rewrite) | Request reset on `/login?mode=forgot`, follow recovery link to `/auth/reset-password`, set new password, sign in with updated password. |
| **Logout & Protected Routes** | `TEST 03`, `TEST 04`, `LIVE-01` | Click `Logout`, verify redirect to `/login`, verify `/app`, `/profile`, `/dashboard`, and `/admin-site` all redirect to `/login`, and browser Back does not restore workspace data. |
| **Profile & Role Boundary** | `TEST 05`, `LIVE-01` | Visit `/profile`, update `display_name`/`organization`/`job_title`, reload to confirm persistence, confirm role is read-only `researcher`, and confirm `/admin-site` displays `Restricted area`. |

---

## 11. Financial Calculation Verification

Authoritative NPV calculations execute in PostgreSQL `NUMERIC` (`public.calculate_npv_simple_annual`, `public.save_financial_scenario_revision`) using **half-away-from-zero** rounding to currency decimal places (`2` decimals for `USD`/`EUR`/`GBP`/`INR`/`CHF`/`CAD`/`AUD`; `0` decimals for `JPY`).

### Four Mandatory NPV Reference Cases

| Case | Initial Outlay | Annual Cash Flows | Discount Rate | Exact Unrounded NPV | Expected Rounded NPV (`USD`) | Unit / Isolated Coverage | Live Coverage |
| :---: | :---: | :---: | :---: | :---: | :---: | :--- | :--- |
| **Case 1** | `100` | `[110]` | `10%` | `0.0000000000` | **`$0.00`** | `tests/financial-planning.test.mjs`, `TEST 09`, `TEST 17` | **`LIVE-04` automated** (pending authorized live run) |
| **Case 2** | `100` | `[121]` | `10%` | `10.0000000000` | **`$10.00`** | `tests/financial-planning.test.mjs`, `TEST 09`, `TEST 17` | **`LIVE-04` automated** (pending authorized live run) |
| **Case 3** | `100` | `[60, 60]` | `10%` | `4.1322314050` | **`$4.13`** | `tests/financial-planning.test.mjs`, `TEST 09`, `TEST 17` | **`LIVE-04` automated** (pending authorized live run) |
| **Case 4** | `100` | `[80]` | `0%` | `-20.0000000000` | **`-$20.00`** | `tests/financial-planning.test.mjs`, `TEST 09`, `TEST 17` | **`LIVE-04` automated** (pending authorized live run) |

### Additional Financial Invariants to Verify Live

- **Immutable revisions:** Editing a saved scenario commits `v2` while `History & Reports` retains both `v1` and `v2` unchanged.
- **Invalid inputs rejected client-side:** Negative initial outlay, discount rate `<= -100%`, non-finite values (`NaN`/`Infinity`), and `> 50` periods fail with an inline alert before calling the RPC.
- **Duplicate submit protection:** Rapid double-click on `Calculate & save scenario` disables the submit button (`aria-busy="true"`) and reuses the idempotency key so only one revision commits.
- **Optimistic concurrency (`40001`):** Editing an outdated revision from a second tab returns `CONCURRENT_EDIT` with a working `Reload latest revision` button.
- **Scenario comparison:** Selecting revisions with different currencies displays the explicit no-FX conversion warning; cap enforced at 4 revisions.

---

## 12. Cross-User Data Isolation Verification

1. **Automated (`LIVE-03`):** Signs two distinct Researcher accounts into two independent browser contexts, creates User 1's `[E2E-ISO-U1-<hex>]` risk and User 2's `[E2E-ISO-U2-<hex>]` positive-control risk, reloads both views, enforces verified authenticated load completion (`waitForRiskRegisterLoaded` — failing immediately on load errors or expired sessions), confirms each user sees its own positive-control record (`count === 1`), and asserts zero cross-user visibility (`count === 0`) symmetrically before deleting both temporary risks inside `try/finally`.
2. **Manual / Full-Module Production Check:** With User 1 and User 2 signed into two separate browser profiles (or regular + incognito):
   - Create a Roadmap milestone, Compound Comparison, Financial Scenario Revision, and Private Report under User 1.
   - Confirm User 2's `Workspace Summary`, `Risk register`, `Roadmap`, `Compare`, `Saved Scenarios`, `Financial Planning`, and `History & Reports` display zero User 1 records.
   - Attempt direct Storage API download of User 1's `<user1_uuid>/...` report path using User 2's session token — must be denied by Storage RLS (`403`/`404`).

---

## 13. Private Report Download Verification (Critical Task 1 Regression)

Verify both **CSV** and **JSON** exports from **both** screens (`Financial Planning` and `History & Reports`) on production:

1. **Financial Planning → Export JSON report:**
   - Browser downloads a `.json` file with sanitized filename (`<scenario>-rev<N>.json`).
   - Browser **stays on `/app`**, sidebar remains visible, zero extra tabs open, and the page never navigates to raw JSON text.
   - Browser DevTools Network tab confirms **zero** `/storage/v1/object/sign/` signed-URL requests and shows authenticated `/storage/v1/object/reports/...` Blob upload/download.
   - Downloaded JSON parses cleanly with `report_schema_version: "1.0.0"` and exact `results.npv`.
2. **Financial Planning → Export CSV report (with formula injection check):**
   - Add an analyst note containing `=SUM(A1:A10)`, click `Export CSV report`, and confirm the downloaded `.csv` contains `'=SUM(A1:A10)` (prefixed with a single quote) and exact `4.13` NPV.
3. **History & Reports → Download (CSV & JSON):**
   - Click `Download` on both saved reports; confirm status banner reports verified byte size and 12-character SHA-256 prefix, dashboard remains open, and rapid double-clicking triggers only one download.
4. **Fault verification (covered automatically in `TEST 11` & `TEST 14`):** Corrupted bytes (SHA-256 mismatch), missing storage objects (`404`), and expired/unauthorized sessions (`401`) block browser file saving, display a clean redacted alert (never exposing signed URLs or tokens), and release the download guard so subsequent valid retries succeed.

---

## 14. Mobile & Responsive Testing

- **Automated (`MODE A` `TEST 15`):** Tests `375×812`, `390×844` (both desktop engine and `chromium-mobile` with `hasTouch: true, isMobile: true`), `768×1024`, and `1440×900` across `/login`, mobile sidebar toggle drawer, `Financial Planning`, `History & Reports` (including clicking `Download` and verifying JSON payload), and `Risk register`, enforcing `document.documentElement.scrollWidth <= window.innerWidth`.
- **Live Spot-Check:** Open production URL on a real mobile device (or Chrome DevTools iPhone `390×844` emulation), confirm `/` hero video and `Login` CTA fit cleanly, sign in, toggle the mobile sidebar drawer, submit a financial scenario, and trigger a JSON download without layout clipping or navigation loss.

---

## 15. Landing Animation Regression Testing

- **Automated (`tests/landing-intro.test.mjs` + `MODE A` `TEST 16` & `TEST 19`):**
  - Verifies `<video>` element and `<source src="/videos/intro-hero-landscape-v2.mp4">` exist on `/` and `/intro`, serve HTTP `200` or `206`, and retain exact asset bytes (SHA-256 `815819db4e188cf1ee1ec08af89e0979e539ccfff9d0ebad8d3580a177ec0dbb`).
  - Verifies honest hero copy (`Plan your next R&D investment`) and primary/secondary CTAs (`Open workspace` → `/login`, `See how it works` → `#how-it-works`, header `Login` → `/login`) are visible, unobstructed, keyboard-focusable, and overflow-free across `375×812`, `390×844`, `768×1024`, and `1440×900`, with working mobile `Menu`/`Close` navigation.
  - Verifies zero `href="#"` links, zero artificial marketing claims, clean omission of unconfigured optional service sections (`TEST 16`), and clean degradation without raw env names or duplicates when `VITE_NODE_API_URL` is configured (`TEST 19`).
  - Emulates `prefers-reduced-motion: reduce` on `/` and `/intro` and confirms `<video>` is paused and `.animate-bounce` elements are removed.
- **Live Spot-Check:** Confirm Vercel serves `/videos/intro-hero-landscape-v2.mp4` with HTTP `200`/`206` and `video/mp4` MIME type, zero console/network errors when `VITE_NODE_API_URL` is unset, and reduced-motion pauses playback cleanly.

---

## 16. Test Record Cleanup & Immutable Retention Policy

- **Automated (`LIVE-02`, `LIVE-03`, `LIVE-04` via `runScopedCleanup` inside `try/finally`):**
  - **Hard-deleted:** Run-scoped Risks (`[E2E-WS-<hex>]`, `[E2E-ISO-U1-<hex>]`, `[E2E-ISO-U2-<hex>]`) and Roadmap milestones (`[E2E-WS-<hex>]`) are hard-deleted via their exact leaf card's `Delete` button ONLY when `count === 1` (ambiguous matches abort cleanup rather than touching unintended rows).
  - **Soft-archived (Active UI cleanup):** Run-scoped financial scenarios (`[E2E-FIN-<hex>] NPV Case 1..4`) are individually archived via their exact `<article>` card in `Saved Scenarios`, and the dedicated test project (`[E2E-FIN-<hex>] Financial Verification Project`) is archived via the `#fp-project` selector bar after confirming exact ID + name match.
- **Intentionally Retained Immutable Records (By Design):**
  - In accordance with NexaCliniQ's PostgreSQL immutability triggers (`trg_scenario_revisions_immutable`, `trg_audit_events_immutable`) and audit retention architecture, archived `projects`, archived `scenarios`, historical `scenario_revisions`, private `report_metadata` rows (plus their private Storage report objects under `<owner_id>/financial/...`), and `audit_events` created during `LIVE-04` **cannot be hard-deleted by a researcher user**.
  - Because `LIVE-04` uses a dedicated run-scoped test project and unique `[E2E-FIN-<hex>]` naming, these retained audit records remain clearly labeled, isolated from real user projects, and hidden from active `Financial Planning` / `Saved Scenarios` views once archived. Always run `LIVE-02`–`LIVE-04` using dedicated test accounts rather than executive/production user accounts.
- **Interrupted Live Run Recovery:** If a live run is killed externally before `finally` executes (e.g., `SIGKILL`), filter by `[E2E-` in `Risk register`, `Roadmap`, `Saved Scenarios`, and `Financial Planning`, delete orphaned test risks/milestones, and archive orphaned test scenarios and the `[E2E-FIN-...]` test project. Never delete or modify real user records.

---

## 17. Troubleshooting

| Symptom | Root Cause | Resolution |
| :--- | :--- | :--- |
| `EACCES: permission denied, mkdir '/ms-playwright/__dirlock'` during `npx playwright install chromium` | Read-only `/ms-playwright` directory in container environments. | Do not force reinstall into `/ms-playwright`; `playwright.config.ts` automatically falls back to `/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell`, or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to a writable/system Chromium binary. |
| App displays `missing_config` or refuses to boot Supabase client | `VITE_SUPABASE_URL` or `VITE_SUPABASE_ANON_KEY` missing, or `VITE_SUPABASE_ANON_KEY` contains `sb_secret_*` / `service_role` JWT. | Configure valid `VITE_SUPABASE_URL` and public `sb_publishable_*` (or legacy anon JWT) key in Vercel / `frontend/.env` and rebuild. |
| Email confirmation or password reset link lands on error/wrong origin | Production domain `/auth/callback` and `/auth/reset-password` not whitelisted in Supabase Auth. | Add exact production URLs to **Supabase Dashboard → Authentication → URL Configuration → Site URL & Redirect URLs**. |
| Signup or password reset returns HTTP `429` rate limit | Supabase default built-in SMTP allows limited emails per hour. | Wait for rate-limit window to reset or configure a custom SMTP provider in Supabase Auth settings. |
| Financial save shows `CONCURRENT_EDIT` (`40001`) | Another tab/session committed a newer revision for the same scenario. | Click `Reload latest revision`, review updated inputs, and re-submit. |
| Landing Page optional reference feed or updates form does not appear (or shows temporary notice) | `VITE_NODE_API_URL` is unset (expected on frontend-only Vercel deployments, where optional sections are omitted with zero fetches) or the configured `node-backend` is unreachable / missing `DATABASE_URL` (`503`). | Expected clean omission on frontend-only deploys; deploy `node-backend` with `VITE_NODE_API_URL`, `DATABASE_URL`, `AUTH_JWT_SECRET`, and email provider vars (or migrate intake to Supabase Edge Function) only if you want optional feed/updates enabled. |
| `npm run test:e2e:live` skips all 4 tests | Required `E2E_BASE_URL`, `E2E_TEST_EMAIL`, `E2E_TEST_PASSWORD` (and `E2E_ALLOW_LIVE_WRITES=true` for `LIVE-02`–`LIVE-04`, plus `E2E_SECOND_USER_EMAIL`/`E2E_SECOND_USER_PASSWORD` for `LIVE-03`) not exported in the shell. | Export required variables in your shell session before running `npm run test:e2e:live`. |

---

## 18. Release Acceptance Criteria

### Mandatory Release Criteria (Blocking Production Sign-Off)

1. **Build & Static Quality Green:** `npm ci`, `npm run typecheck`, `npm run lint`, and `npm run build` exit `0` with zero errors.
2. **All Unit & Security Suites Green:** `npm test` (all 7 root suites: 56/56, including 17/17 financial, 10/10 feature wiring, 9/9 adapters, 3/3 npv-demo, 2/2 landing), `npm test --workspace=node-backend` (20/20), and `node --test tests/production-verification-gate.test.mjs` (6/6) exit `0`.
3. **All Isolated Browser Regression Flows Green:** `npm run test:e2e` passes all `TEST 01`–`TEST 21` and `6C-01`–`6C-04` across `chromium-desktop` and `chromium-mobile` (`31` passed, `0` failed, `3` viewport-guarded skips not counted as passes).
4. **Live Supabase Schema & RLS Verified:** Migrations `001`–`006` applied; `supabase-migrations.yml` read-only audit confirms 19 RLS-enabled tables, 0 `anon` privileges, 4 `security_invoker` views, and private `reports` bucket (`public = false`).
5. **Live Production Auth & Access Control Verified:** `LIVE-01` passes against the production URL; email verification (`/auth/callback`) and password recovery/reset (`/auth/reset-password`) verified once on the production domain; researcher accounts strictly denied `/admin-site`.
6. **Live Workspace, Financial NPV & Task 1 Private Blob Downloads Verified:** `LIVE-02` and `LIVE-04` pass against production; all 4 NPV reference cases (`$0.00`, `$10.00`, `$4.13`, `-$20.00`) verified against live PostgreSQL RPC inside a dedicated test project; CSV and JSON exports from **both** `Financial Planning` and `History & Reports` save verified Blobs while keeping `/app` open with zero signed-URL navigation.
7. **Live Cross-User Isolation Verified:** `LIVE-03` passes with two distinct Researcher accounts and positive self-visibility controls; zero cross-user data leakage confirmed.
8. **Public Content Integrity & Zero Secret Exposure:** Phase 3 Landing Page cleanup, optional-service gating, metadata/login alignment, `NC-201` removal, and `NexaCliniQ` email defaults verified locally (spot-check `/` and `/intro` after deploy); zero secrets (`sb_secret_*`, `service_role`, passwords, tokens) present in client bundles, git history, or test logs.
9. **Honest Disabled State for Unhosted ML:** `PredictTab.tsx` and `AdminDashboard.tsx` (`ML Models (Pending)`) remain cleanly disabled with honest availability notices and zero quarantined `.joblib` artifacts loaded.

### Optional Future Enhancements (Non-Blocking for Core Platform Release)

- Wiring `npm run test:e2e` into `.github/workflows/ci.yml` (`P1`).
- Expanding `MODE B` live Playwright coverage to include Saved Comparisons, Workspace Summary, and authorized `admin` session checks (`P1`).
- Unifying public Contact & Newsletter intake with Supabase `public.contact_subscriptions` (`P1`).
- Removing legacy unrouted admin files (`AdminAnalyticsPage.tsx`, `AdminControlsPage.tsx`, `AdminDashboardPage.tsx`) and archiving stale `render.yaml` (`P2`).
- Enabling optional Google OAuth (`VITE_SUPABASE_GOOGLE_ENABLED=true`) and Supabase TOTP MFA UI (`P2`).
- Building and independently validating a leakage-free clinical-trial ML model behind an authenticated Python inference service wired to `public.record_verified_run()` (`P3`).
