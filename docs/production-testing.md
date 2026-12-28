# NexaCliniQ — Production Testing & Verification Guide

**Document scope:** End-to-end operational guide for running unit, adapter, security, isolated browser (`MODE A`), and opt-in live production (`MODE B`) verification against NexaCliniQ. Every command, file path, test ID, and environment variable below is verified directly against `package.json`, `playwright.config.ts`, `tests/`, `frontend/src/adapters/config.ts`, `node-backend/src/`, and `.github/workflows/`.

---

## 1. Testing Architecture

NexaCliniQ uses a five-layer verification strategy so local regressions are caught deterministically without production secrets while live security, PostgreSQL arithmetic, and Supabase Storage boundaries are verified explicitly before release:

| Layer | Runner / Location | Scope | External Credentials Required? |
| :--- | :--- | :--- | :--- |
| **1. Static & Type Checks** | `npm run typecheck`, `npm run lint`, `npm run build` | TypeScript strictness, ESLint rules, Vite production bundle integrity (`frontend/`). | No |
| **2. Root Node Unit & Security Suites** | `npm test` (`tests/*.test.mjs`) | Adapter contracts, config key classification, auth redirect/client safety, financial NPV/rounding/Blob download security (`14` tests), feature wiring (`8` tests), landing intro regression, Supabase migration & workflow assertions. | No |
| **3. Optional Node-Backend Suites** | `npm test --workspace=node-backend` | Express `/api/strategies`, `/api/analysis`, `/api/contact`, `/api/unsubscribe`, production `410`/`503` fail-closed guards, and Supabase Bearer JWT role verification. | No |
| **4. Isolated Browser Suite (`MODE A`)** | `npm run test:e2e` (`tests/e2e/isolated/*.spec.ts`) | Real Chromium desktop (`1440×900`) and mobile (`390×844`, touch) execution against the real Vite frontend with deterministic Playwright network interception (`TEST 01`–`TEST 16`). **Does not verify live Supabase or PostgreSQL.** | No |
| **5. Opt-In Live Integration & DB Verification (`MODE B` + SQL)** | `npm run test:e2e:live` (`tests/e2e/live/live-regression.spec.ts`), `supabase-migrations.yml`, `supabase/tests/rls_and_constraints.sql` | Real Supabase Auth, real PostgreSQL `NUMERIC` NPV RPCs, real RLS cross-user isolation, and real private Storage Blob downloads (`LIVE-01`–`LIVE-03`). | **Yes** (`E2E_*` env vars; writes require `E2E_ALLOW_LIVE_WRITES=true`) |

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
| `npm test` | Runs `test:adapters`, `test:supabase`, `test:auth`, `test:financial`, `test:landing`, `test:wiring` | Executes all 6 root Node test files in `tests/`. |
| `npm test --workspace=node-backend` | `node --test` inside `node-backend/` | Executes `node-backend/test/api.test.js` and `production-guards.test.js`. |
| `npm run test:financial` | `node --test tests/financial-planning.test.mjs` | Runs the 14 financial NPV, revision, concurrency, CSV/JSON, and private Blob download regression tests. |
| `npm run test:wiring` | `node --test tests/feature-wiring.test.mjs` | Runs the 8 UI-to-adapter wiring, security, and honest availability tests. |
| `npm run test:e2e` | `playwright test --project=chromium-desktop --project=chromium-mobile` | Runs `MODE A` isolated Chromium desktop + mobile browser tests (`TEST 01`–`TEST 16`). |
| `npm run test:e2e:live` | `PLAYWRIGHT_MODE=live playwright test --project=live-chromium` | Runs `MODE B` opt-in live tests (`LIVE-01`–`LIVE-03`) against `E2E_BASE_URL`. Skips safely if credentials are unset. |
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

### Latest Verified Phase 1 Execution Results (Task 5 Clean-Install Run)

Following `npm ci` at the repository root (zero failures), the complete local verification suite executed and passed:

- `npm run typecheck`, `npm run lint`, `npm run build`: **all passed (exit 0)**.
- `npm test`: **46 passed, 0 failed, 0 skipped** (`test:adapters`: 8, `test:supabase`: 10, `test:auth`: 5, `test:financial`: 14, `test:landing`: 1, `test:wiring`: 8).
- `npm test --workspace=node-backend`: **19 passed, 0 failed, 0 skipped** (`api.test.js`: 16, `production-guards.test.js`: 3).
- `npm run test:e2e`: **21 browser tests passed, 0 failed, 3 intentionally skipped** (`chromium-desktop` ran 19 tests across `TEST 01`–`TEST 16`, including 4 viewport iterations of `TEST 15` and rapid out-of-order scenario-opening verification in `TEST 10`; `chromium-mobile` ran 2 tests — `TEST 15 (390x844)` and `TEST 16` — and intentionally skipped the 3 non-`390×844` breakpoints of `TEST 15` already verified on `chromium-desktop`).
- `PLAYWRIGHT_MODE=live npx --no-install playwright test --project=live-chromium --list`: **exit 0** (discovered 3 opt-in live tests `LIVE-01`, `LIVE-02`, `LIVE-03`; intentionally not executed during local verification).

### Complete `MODE A` Playwright Test Inventory (`TEST 01`–`TEST 16`)

| Test ID | Title | Mode | Spec File | Target Route / Tab | Preconditions / Seeded State | User Actions | Key Assertions | Faults / Edge Cases Covered | Live Parity Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **TEST 01** | Email authentication | `MODE A` | `tests/e2e/isolated/auth-and-access.spec.ts` | `/login` → `/app` | Fresh harness with `loginDelayMs: 200` | Submit empty form; submit wrong password; submit valid researcher credentials. | Required-field messages; `Signing in...` loading button; `Invalid email or password.` alert while staying on `/login`; valid login lands on `/app` showing `NexaCliniQ Workspace` & `Logout`. | Empty fields, invalid credentials, slow login loading state | Partial in `LIVE-01` (valid sign-in only; invalid creds & empty-form validation not in `LIVE-01`) |
| **TEST 02** | Cross-session persistence & isolation | `MODE A` | `tests/e2e/isolated/auth-and-access.spec.ts` | `/app` → `Saved Scenarios` | Seeded project + revision (`Cross-Session Zero Check`) for User 1 | Sign in Context 1; reload; open fresh tab in Context 1; open Context 2 as unauth then sign in User 2; expire all sessions & reload Context 1. | Session & saved scenario persist across reload and new tab; Context 2 redirects to `/login` when unauth and sees `No active scenarios yet` as User 2; expired session redirects Context 1 to `/login`. | Separate browser context isolation, server-side session expiration | Partial in `LIVE-01` (reload) & `LIVE-03` (User 2 Risk isolation); fresh tab & server-expired session not in live spec |
| **TEST 03** | Logout & back-navigation protection | `MODE A` | `tests/e2e/isolated/auth-and-access.spec.ts` | `/app` → `/login` | Seeded scenario (`Private Logout Verification Scenario`) | View scenario; click `Logout`; reload `/login`; visit `/app`; trigger `page.goBack()`. | Redirects to `/login`; scenario text absent; reload stays on `/login`; `/app` and browser back stay protected with zero data leakage. | Browser history back navigation after logout | Partial in `LIVE-01` (logout + `/app` redirect; `goBack()` not in `LIVE-01`) |
| **TEST 04** | Protected routes deny unauthenticated access | `MODE A` | `tests/e2e/isolated/auth-and-access.spec.ts` | `/app`, `/profile`, `/dashboard`, `/admin-site`, `/admin`, `/admin/analytics`, `/admin/controls` | Unauthenticated context | Navigate directly to all 7 protected paths. | Every path redirects to `/login`, renders `Welcome back`, and renders zero workspace/sidebar (`aside`) nodes. | All 7 protected routes including legacy admin redirects | Partial in `LIVE-01` (`/app` only) |
| **TEST 05** | Researcher access restrictions | `MODE A` | `tests/e2e/isolated/auth-and-access.spec.ts` | `/app`, `/admin-site`, `/admin`, `/admin/analytics`, `/admin/controls` | Authenticated `researcher` account | Check header; visit all 4 admin paths; click `Return to workspace`. | `Admin Console` button absent; all 4 paths render `Restricted area` + `Current role: researcher`, zero `Audit Events`, and return cleanly to `/app`. | Direct URL access to canonical & legacy admin routes | Partial in `LIVE-01` (`/admin-site` only) |
| **TEST 06** | Risk Register CRUD & persistence | `MODE A` | `tests/e2e/isolated/workspace-modules.spec.ts` | `/app` → `Risk register` | Empty risk register | Open form; submit whitespace title; submit with simulated DB error; retry; expand card; edit status/impact; reload; delete. | Empty state; validation alert; simulated save error alert; retry saves `Score 20/25 (P4×I5)`; edit updates to `Score 12/25 (P4×I3) · Mitigating`; persists after reload; delete restores empty state. | Whitespace title validation, transient DB save failure (`forceRiskSaveErrorOnce`) | Partial in `LIVE-02` (create, reload, delete; edit & validation not in `LIVE-02`) |
| **TEST 07** | Roadmap CRUD, filters & persistence | `MODE A` | `tests/e2e/isolated/workspace-modules.spec.ts` | `/app` → `Roadmap` | Empty roadmap | Open form; submit invalid hex color; create Y2 Q3 milestone (`$14.5M`); filter Year 1 & Year 2; edit to `Completed` / `Q4`; reload. | Empty state; hex color validation alert; `Y2 Q3` & `Budget: $14.5M` rendered; Year 1 empty filter vs Year 2 match; edit persists across reload. | Invalid hex color validation, year filter empty state | Partial in `LIVE-02` (create & delete; edit, validation & year filter not in `LIVE-02`) |
| **TEST 08** | Saved Comparisons A/B workflow | `MODE A` | `tests/e2e/isolated/workspace-modules.spec.ts` | `/app` → `Compare` | Empty comparisons | Save blank name; set Compound A (`0.20`) & B (`0.85`) toxicity sliders & save; reload; click `Load`; delete untitled card. | Blank name falls back to `Untitled Comparison`; 10 sliders render; reloaded `Load` restores `0.20` and `0.85`; delete removes card cleanly. | Blank-name fallback, slider state round-trip | **Gap:** Not yet covered in `LIVE-01`–`LIVE-03` |
| **TEST 09** | Financial Planning NPV cases, validation, revisions, concurrency & comparison | `MODE A` | `tests/e2e/isolated/financial-and-scenarios.spec.ts` | `/app` → `Financial Planning` | Clean harness | Create project; submit 3 invalid inputs; run 4 NPV reference cases (`$0.00`, `$10.00`, `$4.13`, `-$20.00`); create JPY negative-flow scenario with rapid double-click; save rev 2; trigger `40001` conflict & reload; compare USD vs JPY. | Zero RPC calls on invalid inputs; all 4 NPV cases match exact formatted outputs; double-click sends exactly 1 RPC; rev 2 commits; `CONCURRENT_EDIT` alert + `Reload latest revision` restores rev 2; mixed-currency comparison displays no-FX warning. | Negative outlay, `-100%` rate, `NaN` flow, rapid double-click, `40001` concurrent edit, mixed-currency no-FX comparison | Partial in `LIVE-02` (Case 3 `$4.13` only; Cases 1/2/4, JPY, invalid inputs, double-click, `40001`, comparison not in live spec) |
| **TEST 10** | Saved Scenarios Open, Revision 2 & Archive | `MODE A` | `tests/e2e/isolated/financial-and-scenarios.spec.ts` | `/app` → `Saved Scenarios` ↔ `Financial Planning` | 2 seeded active scenarios (`Orphan Asset Base`, `Orphan Asset Archive Target`) with distinct analyst notes | Click `Open` on Base (with `350ms` delayed notes fetch); immediately switch to Archive Target; verify no stale overwrite; reopen Base & commit `v2`; return to Saved Scenarios; archive Target; reload. | Rapid out-of-order open preserves Archive Target & its notes without stale overwrite; `Open` loads exact scenario into Financial Planning; `v2` displays `$10.00`; archived scenario disappears and stays hidden after reload. | Cross-tab scenario handoff (`pendingOpenScenarioId`), out-of-order async race (`openRequestSeqRef`), archive persistence | **Gap:** Not yet covered in `LIVE-01`–`LIVE-03` |
| **TEST 11** | History & Reports table, download & missing file | `MODE A` | `tests/e2e/isolated/financial-and-scenarios.spec.ts` | `/app` → `History & Reports` | Seeded `v1` (`$0.00`) + `v2` (`$10.00`), 1 valid CSV report, 1 report missing storage object | Inspect revision & report tables; download valid CSV; attempt download on missing storage object. | Both `v1` & `v2` immutable rows shown; SHA-256 prefix displayed; CSV downloads with `signedUrlRequests === 0`; missing object displays `could not be found in storage` alert. | Missing storage blob (`404`) handling | **Gap:** Not yet covered in `LIVE-01`–`LIVE-03` |
| **TEST 12** | Workspace Summary zeros, updates & template separation | `MODE A` | `tests/e2e/isolated/workspace-modules.spec.ts` | `/app` → `Workspace Summary`, `Risk register`, `Market sizing (Ref)` | Empty workspace, then seeded project/revision/report + UI-created high risk | Open empty Workspace Summary; seed data & create high-severity risk via UI; return to Summary; open `Market sizing (Ref)`. | Zero-state notice shown; counts update to `1` project, `1` scenario (`1 immutable revisions`), `1` report, `1` open risk (`1 high severity`); reference tab shows illustrative disclaimer. | Legitimate zero counts without demo injection | **Gap:** Not yet covered in `LIVE-01`–`LIVE-03` |
| **TEST 13** | CSV downloads (Financial Planning & History), formula safety & duplicate-click guard | `MODE A` | `tests/e2e/isolated/private-report-downloads.spec.ts` | `/app` → `Financial Planning`, `History & Reports` | Seeded Case 3 revision + CSV report | Add analyst note `=SUM(A1:A10)`; click `Export CSV report`; switch to `History & Reports`; click `Download` twice rapidly with `350ms` delay. | Valid `.csv` with `4.13` and neutralized `'=SUM(A1:A10)` (never raw leading formula); dashboard URL unchanged, `1` page open, `signedUrlRequests === 0`; rapid double-click triggers exactly `1` storage download & `1` file save. | Spreadsheet formula injection (`=SUM(...)`), rapid duplicate click during in-flight network delay | Partial in `LIVE-02` (Financial Planning CSV only; History tab CSV, formula neutralization, & duplicate-click guard not in live spec) |
| **TEST 14** | JSON downloads (Critical Task 1 regression) & integrity/auth faults | `MODE A` | `tests/e2e/isolated/private-report-downloads.spec.ts` | `/app` → `Financial Planning`, `History & Reports` | Seeded Case 3 revision + JSON report | Export JSON from Financial Planning; download JSON from History; inject corrupted bytes; inject `401` unauthorized response; retry valid download. | Valid JSON (`report_schema_version: '1.0.0'`, `npv: 4.13`); stays on `/app` (`1` tab, sidebar visible, body never renders raw JSON, `signedUrlRequests === 0`); tampered bytes & `401` block download with explicit alert; guard releases so retry succeeds. | SHA-256 byte tampering, `401` unauthorized download, post-failure guard release | Partial in `LIVE-02` (Financial Planning JSON only; History JSON & tamper/401 faults not in live spec) |
| **TEST 15** | Mobile & responsive layout (4 viewports) | `MODE A` | `tests/e2e/isolated/mobile-and-landing.spec.ts` | `/login`, `/app` (`Financial Planning`, `History & Reports`, `Risk register`) | Seeded scenario, JSON report, high-severity risk | Run across `375×812`, `390×844` (desktop & `chromium-mobile` touch), `768×1024`, `1440×900`; open mobile sidebar drawer on `< lg`; verify forms & download JSON report. | Zero horizontal page overflow (`scrollWidth <= innerWidth`) across every view; mobile drawer toggles cleanly; report download completes with `npv: 4.13`. | Small mobile (`375px`), touch emulation (`390px`), tablet (`768px`) | **Gap:** Not yet covered in `LIVE-01`–`LIVE-03` |
| **TEST 16** | Cinematic landing page & reduced-motion | `MODE A` | `tests/e2e/isolated/mobile-and-landing.spec.ts` | `/` → `#services`, `/login` | Clean harness | Load `/` at `1440×900`; request `/videos/intro-hero-landscape-v2.mp4`; click `Explore Strategy` & `Login`; test `390×844`; emulate `prefers-reduced-motion: reduce`. | Video `<source>` attached & returns HTTP `200`/`206`; zero horizontal overflow; hero CTAs unblocked; `#services` & `/login` work; reduced-motion pauses `<video>` and removes `.animate-bounce`. | `prefers-reduced-motion: reduce`, mobile landing overflow | **Gap:** Not yet covered in `LIVE-01`–`LIVE-03` |

---

## 6. Opt-In Live Integration Testing (`MODE B`)

Run `MODE B` only when deliberately verifying a deployed or staging environment connected to a real Supabase project:

```bash
export E2E_BASE_URL="https://your-deployed-frontend.vercel.app"
export E2E_TEST_EMAIL="researcher1@example.com"
export E2E_TEST_PASSWORD="your-test-password"

# Read-only auth/role check (LIVE-01 runs; LIVE-02 & LIVE-03 skip cleanly)
npm run test:e2e:live

# Full live write + two-user isolation check (LIVE-01, LIVE-02, LIVE-03)
export E2E_SECOND_USER_EMAIL="researcher2@example.com"
export E2E_SECOND_USER_PASSWORD="your-second-test-password"
export E2E_ALLOW_LIVE_WRITES="true"
npm run test:e2e:live
```

### Live Safety & Secret-Hygiene Guards (`playwright.config.ts` & `live-regression.spec.ts`)

- **Auto-skip by default:** If `E2E_BASE_URL`, `E2E_TEST_EMAIL`, or `E2E_TEST_PASSWORD` is missing, `LIVE-01`–`LIVE-03` skip cleanly with zero failures.
- **Explicit write opt-in:** `LIVE-02` and `LIVE-03` refuse to mutate live data unless `E2E_ALLOW_LIVE_WRITES=true`.
- **Zero artifact leakage:** In `PLAYWRIGHT_MODE=live`, `playwright.config.ts` disables traces (`trace: 'off'`), screenshots (`screenshot: 'off'`), and videos (`video: 'off'`) so real passwords, JWTs, or private report payloads are never written to disk, and forces `workers: 1` (`fullyParallel: false`).
- **Scoped cleanup:** Every temporary record created by `LIVE-02` or `LIVE-03` is tagged with a unique per-run hex prefix (`[E2E-<8-hex>]` or `[E2E-ISO-<8-hex>]`) and only that run's records are deleted/archived.

### Individual Audit of `LIVE-01`, `LIVE-02`, and `LIVE-03`

| Live Test | Exact Verified Flows in `tests/e2e/live/live-regression.spec.ts` | Required Env Vars | Live Coverage Gaps (Requires Manual Check or Future Live Spec Expansion) |
| :--- | :--- | :--- | :--- |
| **LIVE-01** | 1. Real Supabase email/password sign-in via `/login` → `/app`.<br>2. Full browser reload persistence (`page.reload()` stays on `/app`).<br>3. Researcher admin denial on `/admin-site` (`Restricted area` heading, zero `Audit Events`).<br>4. `Logout` redirect to `/login`, then `/app` redirects back to `/login`. | `E2E_BASE_URL`, `E2E_TEST_EMAIL`, `E2E_TEST_PASSWORD` | Does **not** test invalid credentials/loading state (`TEST 01`), reopened-tab/expired-session handling (`TEST 02`), browser `goBack()` (`TEST 03`), all 7 protected paths (`/profile`, `/dashboard`, `/admin*` in `TEST 04`), email verification (`/auth/callback`), password reset (`/auth/reset-password`), or an authorized `admin` account entering `/admin-site`. |
| **LIVE-02** | 1. Risk Register create (`[E2E-<runId>]`), full reload persistence, and delete.<br>2. Roadmap milestone create (`[E2E-<runId>]`) and delete.<br>3. Financial Planning Case 3 NPV (`100`, `[60, 60]`, `10%` → live PostgreSQL RPC `$4.13`).<br>4. Live Financial Planning JSON export (`results.npv === 4.13`, stays on `/app`, `context.pages().length === 1`).<br>5. Live Financial Planning CSV export (contains `4.13`, stays on `/app`).<br>6. Archives only the run's created scenario. | Same as `LIVE-01` + `E2E_ALLOW_LIVE_WRITES=true` | Does **not** test Risk/Roadmap editing or validation (`TEST 06`/`07`), Saved Comparisons (`TEST 08`), NPV Cases 1 (`0.00`), 2 (`10.00`), and 4 (`-20.00`), JPY formatting, duplicate-submit guard, `40001` conflict, mixed-currency comparison (`TEST 09`), Saved Scenarios `Open` handoff (`TEST 10`), History & Reports CSV/JSON downloads or formula neutralization (`TEST 11`/`13`/`14`), Workspace Summary counts (`TEST 12`), mobile viewports (`TEST 15`), or landing video (`TEST 16`). |
| **LIVE-03** | 1. User 1 creates private Risk `[E2E-ISO-<runId>] Owner Only Risk` in Context 1.<br>2. User 2 signs into isolated Context 2, opens `Risk register`, and confirms zero visibility of User 1's risk.<br>3. User 1 deletes the temporary risk and both contexts close. | Same as `LIVE-02` + `E2E_SECOND_USER_EMAIL`, `E2E_SECOND_USER_PASSWORD` | Verifies cross-user isolation on `risk_register_items` only; does **not** yet exercise live browser cross-user isolation on Roadmap, Saved Comparisons, Financial Scenarios/Revisions, `report_metadata`, or direct Storage bucket path requests (covered at the SQL layer by `supabase/tests/rls_and_constraints.sql`). |

---

## 7. Environment Variable Configuration

### Complete Feature-to-Environment-Variable Mapping

#### A. Frontend & Backend Application Variables (14 Variables)

| Variable | Purpose | Required / Optional | Associated Feature(s) | Configuration Location | Browser-Safe vs. Server-Only | Behavior When Missing |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `VITE_SUPABASE_URL` | Base HTTPS URL of the Supabase project (`https://<ref>.supabase.co`). | **Required** (for auth & workspace) | Auth, Profile, Financial Planning, Risk Register, Roadmap, Comparisons, History & Reports, Admin Console | Vercel Project Env Vars / `frontend/.env` | **Browser-safe** (public URL) | `isSupabaseConfigured` is `false`; auth/workspace adapters return typed `missing_config` error naming missing keys; landing page `/` still renders. |
| `VITE_SUPABASE_ANON_KEY` | Public Supabase API key (`sb_publishable_*` or legacy anon JWT). | **Required** (for auth & workspace) | Same as `VITE_SUPABASE_URL` | Vercel Project Env Vars / `frontend/.env` | **Browser-safe** (public key only; **never** secret/service role) | Same as above; if misconfigured with `sb_secret_*` or `service_role` JWT, `classifySupabasePublicKey()` actively rejects it and refuses to initialize Supabase. |
| `VITE_SUPABASE_GOOGLE_ENABLED` | Feature flag (`"true"` / `"false"`) enabling the "Continue with Google" button on `/login`. | Optional (default `false`) | Google OAuth sign-in | Vercel Project Env Vars / `frontend/.env` | **Browser-safe** | Defaults to `false`; Google OAuth button is cleanly hidden so users only see working email/password auth. |
| `VITE_NODE_API_URL` | Base HTTPS URL of optional hosted `node-backend` Express server. | Optional | Landing Page live strategy/analysis feeds, newsletter submit, optional `(Ref)` API datasets (`MarketSizingTab`, `FinancialDetailTab`, `CompetitiveTab`) | Vercel Project Env Vars / `frontend/.env` | **Browser-safe** (public URL) | Frontend-only Vercel deployments run cleanly; newsletter and optional Express feeds display honest unavailable notices (and localhost URLs are rejected in production builds). |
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
| `E2E_BASE_URL` | Target HTTPS/HTTP base URL of deployed app under test. | Required for `MODE B` | `LIVE-01`, `LIVE-02`, `LIVE-03` | Local test shell / CI secret | Test runner only (never committed) | All `MODE B` live tests skip cleanly. |
| `E2E_TEST_EMAIL` | Primary non-admin Researcher test account email. | Required for `MODE B` | `LIVE-01`, `LIVE-02`, `LIVE-03` | Local test shell / CI secret | Test runner secret | All `MODE B` live tests skip cleanly. |
| `E2E_TEST_PASSWORD` | Primary Researcher test account password. | Required for `MODE B` | `LIVE-01`, `LIVE-02`, `LIVE-03` | Local test shell / CI secret | **Sensitive test secret** (never logged or committed) | All `MODE B` live tests skip cleanly. |
| `E2E_SECOND_USER_EMAIL` | Second independent Researcher account email for RLS isolation verification. | Optional (required for `LIVE-03`) | `LIVE-03` | Local test shell / CI secret | Test runner secret | `LIVE-03` skips cleanly; `LIVE-01` & `LIVE-02` still run. |
| `E2E_SECOND_USER_PASSWORD` | Second Researcher account password. | Optional (required for `LIVE-03`) | `LIVE-03` | Local test shell / CI secret | **Sensitive test secret** (never logged or committed) | `LIVE-03` skips cleanly. |
| `E2E_ALLOW_LIVE_WRITES` | Explicit safety opt-in (`"true"`) authorizing mutating live tests with scoped cleanup. | Optional (default disabled) | `LIVE-02`, `LIVE-03` | Local test shell / CI env | Test runner control flag | `LIVE-02` & `LIVE-03` skip cleanly; only read-only `LIVE-01` runs. |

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
| **Case 1** | `100` | `[110]` | `10%` | `0.0000000000` | **`$0.00`** | `tests/financial-planning.test.mjs`, `TEST 09` | Manual / SQL check pending |
| **Case 2** | `100` | `[121]` | `10%` | `10.0000000000` | **`$10.00`** | `tests/financial-planning.test.mjs`, `TEST 09` | Manual / SQL check pending |
| **Case 3** | `100` | `[60, 60]` | `10%` | `4.1322314050` | **`$4.13`** | `tests/financial-planning.test.mjs`, `TEST 09` | **`LIVE-02` automated** |
| **Case 4** | `100` | `[80]` | `0%` | `-20.0000000000` | **`-$20.00`** | `tests/financial-planning.test.mjs`, `TEST 09` | Manual / SQL check pending |

### Additional Financial Invariants to Verify Live

- **Immutable revisions:** Editing a saved scenario commits `v2` while `History & Reports` retains both `v1` and `v2` unchanged.
- **Invalid inputs rejected client-side:** Negative initial outlay, discount rate `<= -100%`, non-finite values (`NaN`/`Infinity`), and `> 50` periods fail with an inline alert before calling the RPC.
- **Duplicate submit protection:** Rapid double-click on `Calculate & save scenario` disables the submit button (`aria-busy="true"`) and reuses the idempotency key so only one revision commits.
- **Optimistic concurrency (`40001`):** Editing an outdated revision from a second tab returns `CONCURRENT_EDIT` with a working `Reload latest revision` button.
- **Scenario comparison:** Selecting revisions with different currencies displays the explicit no-FX conversion warning; cap enforced at 4 revisions.

---

## 12. Cross-User Data Isolation Verification

1. **Automated (`LIVE-03`):** Signs User 1 into Browser Context 1, creates `[E2E-ISO-<runId>] Owner Only Risk`, signs User 2 into Browser Context 2, and asserts User 2 sees zero matching rows in `Risk register`.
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

- **Automated (`tests/landing-intro.test.mjs` + `MODE A` `TEST 16`):**
  - Verifies `<video>` element and `<source src="/videos/intro-hero-landscape-v2.mp4">` exist and serve HTTP `200` or `206`.
  - Verifies hero CTAs (`Explore Strategy` → `#services`, `Login` → `/login`) are visible and unblocked by overlays on both `1440×900` and `390×844`.
  - Emulates `prefers-reduced-motion: reduce` and confirms `<video>` is paused and `.animate-bounce` elements are removed.
- **Live Spot-Check:** Confirm Vercel serves `/videos/intro-hero-landscape-v2.mp4` with HTTP `200`/`206` and `video/mp4` MIME type, and verify reduced-motion mode pauses playback cleanly.

---

## 16. Test Record Cleanup

- **Automated (`LIVE-02` & `LIVE-03`):**
  - Risks (`[E2E-<runId>]`, `[E2E-ISO-<runId>]`) and Roadmap milestones (`[E2E-<runId>]`) are hard-deleted via UI `Delete` before test exit.
  - Financial scenarios (`[E2E-<runId>] NPV Case 3`) are soft-archived via `Archive` (preserving database immutability constraints on `scenario_revisions` and `audit_events` while hiding them from active lists).
- **Interrupted Live Run Recovery:** If a live test aborts mid-run, filter by `[E2E-` in `Risk register`, `Roadmap`, and `Financial Planning`, delete orphaned test risks/milestones, and archive orphaned test scenarios. Never delete or modify real user records.

---

## 17. Troubleshooting

| Symptom | Root Cause | Resolution |
| :--- | :--- | :--- |
| `EACCES: permission denied, mkdir '/ms-playwright/__dirlock'` during `npx playwright install chromium` | Read-only `/ms-playwright` directory in container environments. | Do not force reinstall into `/ms-playwright`; `playwright.config.ts` automatically falls back to `/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell`, or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to a writable/system Chromium binary. |
| App displays `missing_config` or refuses to boot Supabase client | `VITE_SUPABASE_URL` or `VITE_SUPABASE_ANON_KEY` missing, or `VITE_SUPABASE_ANON_KEY` contains `sb_secret_*` / `service_role` JWT. | Configure valid `VITE_SUPABASE_URL` and public `sb_publishable_*` (or legacy anon JWT) key in Vercel / `frontend/.env` and rebuild. |
| Email confirmation or password reset link lands on error/wrong origin | Production domain `/auth/callback` and `/auth/reset-password` not whitelisted in Supabase Auth. | Add exact production URLs to **Supabase Dashboard → Authentication → URL Configuration → Site URL & Redirect URLs**. |
| Signup or password reset returns HTTP `429` rate limit | Supabase default built-in SMTP allows limited emails per hour. | Wait for rate-limit window to reset or configure a custom SMTP provider in Supabase Auth settings. |
| Financial save shows `CONCURRENT_EDIT` (`40001`) | Another tab/session committed a newer revision for the same scenario. | Click `Reload latest revision`, review updated inputs, and re-submit. |
| Landing Page "Live Strategy Options" or Newsletter shows unavailable notice | `VITE_NODE_API_URL` is unset (expected on frontend-only Vercel deployments) or `node-backend` is missing `DATABASE_URL` in production (`503`). | Expected fail-closed behavior on frontend-only deploys; deploy `node-backend` with `DATABASE_URL` + `AUTH_JWT_SECRET` + email provider vars (or migrate intake to Supabase Edge Function) to enable. |
| `npm run test:e2e:live` skips all 3 tests | Required `E2E_BASE_URL`, `E2E_TEST_EMAIL`, `E2E_TEST_PASSWORD` (and `E2E_ALLOW_LIVE_WRITES=true` for `LIVE-02`/`03`) not exported in the shell. | Export required variables in your shell session before running `npm run test:e2e:live`. |

---

## 18. Release Acceptance Criteria

### Mandatory Release Criteria (Blocking Production Sign-Off)

1. **Build & Static Quality Green:** `npm ci`, `npm run typecheck`, `npm run lint`, and `npm run build` exit `0` with zero errors.
2. **All Unit & Security Suites Green:** `npm test` (all 6 root suites, including 14/14 financial and 8/8 feature wiring) and `npm test --workspace=node-backend` exit `0`.
3. **All Isolated Browser Regression Flows Green:** `npm run test:e2e` passes all `TEST 01`–`TEST 16` across `chromium-desktop` and `chromium-mobile` with `0` failures.
4. **Live Supabase Schema & RLS Verified:** Migrations `001`–`006` applied; `supabase-migrations.yml` read-only audit confirms 19 RLS-enabled tables, 0 `anon` privileges, 4 `security_invoker` views, and private `reports` bucket (`public = false`).
5. **Live Production Auth & Access Control Verified:** `LIVE-01` passes against the production URL; email verification (`/auth/callback`) and password recovery/reset (`/auth/reset-password`) verified once on the production domain; researcher accounts strictly denied `/admin-site`.
6. **Live Financial NPV & Task 1 Private Blob Downloads Verified:** `LIVE-02` passes against production; all 4 NPV reference cases (`$0.00`, `$10.00`, `$4.13`, `-$20.00`) verified against live PostgreSQL RPC; CSV and JSON exports from **both** `Financial Planning` and `History & Reports` save verified Blobs while keeping `/app` open with zero signed-URL navigation.
7. **Live Cross-User Isolation Verified:** `LIVE-03` passes with two independent Researcher accounts; zero cross-user data leakage confirmed.
8. **Public Content Integrity & Zero Secret Exposure:** Unlabeled synthetic KPIs, fake testimonials, and dead `Choose Plan` / `href="#"` links on `LandingPage.tsx` remediated (P0); zero secrets (`sb_secret_*`, `service_role`, passwords, tokens) present in client bundles, git history, or test logs.
9. **Honest Disabled State for Unhosted ML:** `PredictTab.tsx` and `AdminDashboard.tsx` (`ML Models (Pending)`) remain cleanly disabled with honest availability notices and zero quarantined `.joblib` artifacts loaded.

### Optional Future Enhancements (Non-Blocking for Core Platform Release)

- Wiring `npm run test:e2e` into `.github/workflows/ci.yml` (`P1`).
- Expanding `MODE B` live Playwright coverage to include Saved Comparisons, all 4 NPV cases, History tab downloads, Workspace Summary, and authorized `admin` session checks (`P1`).
- Unifying public Contact & Newsletter intake with Supabase `public.contact_subscriptions` and updating legacy `PharmaNexus` email template branding (`P1`).
- Removing legacy unrouted admin files (`AdminAnalyticsPage.tsx`, `AdminControlsPage.tsx`, `AdminDashboardPage.tsx`) and archiving stale `render.yaml` (`P2`).
- Enabling optional Google OAuth (`VITE_SUPABASE_GOOGLE_ENABLED=true`) and Supabase TOTP MFA UI (`P2`).
- Building and independently validating a leakage-free clinical-trial ML model behind an authenticated Python inference service wired to `public.record_verified_run()` (`P3`).
