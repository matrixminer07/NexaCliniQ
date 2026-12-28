# NexaCliniQ — R&D Scenario Planner

NexaCliniQ is a pharmaceutical R&D financial scenario planning workspace built with React, Vite, TypeScript, and Supabase (PostgreSQL, Auth, and private Storage).

- **Live site:** [https://nexa-clini-q.vercel.app](https://nexa-clini-q.vercel.app)
- **Interactive example (no account required):** [https://nexa-clini-q.vercel.app/#example](https://nexa-clini-q.vercel.app/#example)
- **Author:** [Spandan Roy](https://spandanroy.dev)

> **Important scope notice:** NexaCliniQ is a research and software-engineering portfolio project. It does **not** provide clinical, regulatory, or investment advice. The predictive ML service is disabled (existing legacy model artifacts are quarantined and unvalidated), transactional email delivery is unconfigured on frontend-only deployments, and authenticated live production E2E checks (`LIVE-01`–`LIVE-04`) remain pending manual dispatch.

---

## Why NexaCliniQ?

Early-stage R&D teams often model program NPVs in spreadsheets where overwriting one cell silently erases prior assumptions, makes revision comparisons error-prone, and leaves exported reports unverified. NexaCliniQ keeps calculations explicit and auditable:

- Saved financial revisions use PostgreSQL `NUMERIC` arithmetic. The public one-year example calculates locally in integer cents using JavaScript `BigInt`.
- Every saved edit appends an **immutable revision** (`v1`, `v2`, ...) rather than overwriting history.
- Revisions can be compared side by side against a selectable baseline with explicit delta signs and mixed-currency/mixed-method guards.
- Exported CSV and JSON reports are stored in private owner-scoped Storage, checksummed with Web Crypto SHA-256, CSV formula-neutralized, and downloaded as verified same-origin Blobs.

---

## The `$110 → $121` Example

Keep initial outlay fixed at **$100.00 USD** and the annual discount rate fixed at **10%**:

| Scenario | Initial outlay | Discount rate | Year 1 inflow | Formula | NPV (USD) |
| :--- | :---: | :---: | :---: | :--- | :---: |
| **Baseline (v1)** | `$100.00` | `10%` | `$110.00` | `$110.00 ÷ 1.10 − $100.00` | **`$0.00`** |
| **Revised inflow (v2)** | `$100.00` | `10%` | `$121.00` | `$121.00 ÷ 1.10 − $100.00` | **`$10.00`** |

Increasing Year 1 inflow by **+$11.00** increases NPV by **+$10.00** (`$11.00 ÷ 1.10 = $10.00`). Reversing the baseline flips both signs (`-$11.00` inflow, `-$10.00` NPV).

**How to reproduce it:**
1. **No account required:** Open [`/#example`](https://nexa-clini-q.vercel.app/#example) (or run `npm run build` and preview locally), adjust the revised Year 1 inflow input or slider between `$110.00` and `$121.00`, and inspect the formula and delta readouts. All edits stay in memory on that page.
2. **Automated math verification:** Run `npm run test:npv-demo` (checks the public calculator exact arithmetic and bounds) and `npm run test:financial` (checks all 4 reference NPV cases and baseline reversal delta logic).

---

## Screenshots

Captured locally using Playwright against the isolated test harness (`docs/screenshots/`) with clearly labeled fictional data and no emails, tokens, keys, or browser chrome.

### Interactive Public Calculator (`/#example`, Desktop `1440×900`)
![Interactive public NPV calculator comparing $110 baseline and $121 revised inflow](docs/screenshots/public-npv-calculator.png)

### Signed-In Revision Comparison (`Financial Planning`, Desktop `1440×900`)
![Compare revisions panel showing Base Case 110 baseline, Upside Case 121 deltas, and Two-Year Plan missing year handling](docs/screenshots/revision-comparison.png)

### Interactive Calculator (Mobile `390×844`)
![Responsive mobile view of the Simple Annual NPV Comparison calculator card](docs/screenshots/mobile-npv-calculator.png)

---

## What You Can Save vs. What Stays Illustrative

| Area | Status | Notes |
| :--- | :--- | :--- |
| **Financial Planning** (`/app?tab=financial-planning`) | Saved to Supabase | Projects, Simple Annual & Legacy Ramp NPV revisions (`v1`, `v2`, ...), notes, tags, archive, side-by-side comparison (up to 4 revisions), verified CSV/JSON report export. |
| **Saved Scenarios** (`/app?tab=scenarios`) | Saved to Supabase | Paginated view over `scenario_latest_revision_v` (one card per active scenario), server-side search by name/description, retryable `Open` handoff into Financial Planning, and `Archive`. |
| **Risk Register** (`/app?tab=risk-register`) | Saved to Supabase | Private owner-scoped CRUD with computed `P×I` score, optional project association preserved across edits, and delete confirmation dialog. |
| **Roadmap** (`/app?tab=roadmap`) | Saved to Supabase | Private owner-scoped 5-year milestones with USD budget labels (`Budget (USD $M)`), year filters, optional project association preserved across edits, and delete confirmation dialog. |
| **History & Reports** (`/app?tab=history`) | Saved to Supabase | Paginated immutable revisions (`25`/page) and private report metadata (`25`/page) with `Load more`, SHA-256 verification, and Blob downloads. |
| **Compare compounds** (`/app?tab=compare`) | Saved to Supabase | User-entered Compound A/B slider profiles saved for side-by-side visual comparison (does **not** run ML inference). |
| **Public `/#example` calculator** | Illustrative only | In-memory one-year USD example. Zero network, storage, or account writes. |
| **Reference tabs (`(Reference)`)** | Illustrative only | Grouped under a collapsible disclosure in the sidebar; static example templates separated from user workspace records. |
| **Predict (Pending)** | Disabled | Honest availability page. No prediction calls are made; legacy `.joblib` artifacts are quarantined and unvalidated. |

---

## 60-Second Walkthrough (No Shared Credentials Required)

1. Open [https://nexa-clini-q.vercel.app](https://nexa-clini-q.vercel.app) (or your local server) and inspect the hero video (`prefers-reduced-motion` pauses playback automatically).
2. Scroll to **Illustrative example · USD** (`/#example`).
3. Change the revised Year 1 inflow from `$121.00` to `$110.00` (break-even `$0.00`), then to `$154.00` (`+$40.00` NPV), or drag/arrow-key the slider.
4. Click **Reset example** to restore `$121.00`.
5. Optionally review the worked logic in [`frontend/src/components/landing/NpvInteractiveExample.tsx`](frontend/src/components/landing/NpvInteractiveExample.tsx) and the isolated E2E suite in [`tests/e2e/isolated/`](tests/e2e/isolated/) without needing any Supabase account.

---

## Architecture Overview

```text
Browser (React 18 + Vite 6 + TypeScript + Tailwind)
  ├── Public routes: /, /intro, /login, /auth/callback, /auth/reset-password
  ├── Protected workspace (lazy-loaded): /app, /profile, /dashboard -> /app
  └── Admin console (lazy-loaded, RoleRoute): /admin-site (admin role only)
            │
            ▼  (Supabase JS client with public anon/publishable key only)
Supabase (Active Production Backend)
  ├── Auth: email/password, recovery/reset, optional Google OAuth flag
  ├── PostgreSQL: 19 RLS-enabled tables, 4 security_invoker views, NUMERIC NPV RPCs
  └── Storage: private `reports` bucket (SHA-256 verified Blob uploads & downloads)

Optional / Historical Services (Not Required for Core Workspace)
  ├── node-backend/  (Express companion API for optional landing feed/newsletter)
  └── backend/ & root *.py  (Legacy/experimental Flask + ML scripts; unhosted & disabled)
```

---

## Selected Implementation Decisions

- **Authoritative math in PostgreSQL:** Financial NPV runs in `public.calculate_npv_simple_annual` and `public.calculate_npv_legacy_ramp` with `NUMERIC` precision and half-away-from-zero currency rounding; UI validation rejects invalid inputs before calling RPCs.
- **Immutable append-only history & optimistic concurrency:** `scenario_revisions` blocks edits/deletes via database trigger. Saving uses an idempotency key and `p_expected_revision_number` (`SQLSTATE 40001` conflict alert with `Reload latest revision`).
- **Baseline-relative comparison safeguards:** `frontend/src/lib/revisionCompare.ts` compares up to 4 revisions, reverses signs cleanly when swapping baselines, never treats unmodeled years as `$0.00`, omits percentage change from zero, and withholds deltas across mismatched currencies or methods (no invented FX rates).
- **Private Blob report downloads:** `frontend/src/adapters/privateReportDownload.ts` verifies SHA-256 checksums on downloaded Blobs, uses same-origin `URL.createObjectURL()`, redacts signed URLs, guards duplicate clicks, and neutralizes CSV formula-injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`).
- **Route & tab code splitting:** Heavy workspace, admin, profile, auth, and chart routes/tabs are lazy-loaded via `React.lazy` with accessible loading and error recovery (`PageErrorBoundary`). Removing static `manualChunks` prevented `recharts` from being modulepreloaded on `/`.

---

## Local Setup & Environment Variables

### Prerequisites
- Node.js `22.x` LTS (matches `.github/workflows/ci.yml`) and npm
- Chromium (installed automatically via `npx playwright install chromium` for E2E tests)

### Install & Run Frontend
```bash
npm ci
```

For **basic sign-in and full workspace persistence**, copy `.env.example` values into `frontend/.env` with your own Supabase project:

| Variable | Required? | Purpose |
| :--- | :---: | :--- |
| `VITE_SUPABASE_URL` | Required for auth/workspace | Base HTTPS URL of your Supabase project. |
| `VITE_SUPABASE_ANON_KEY` | Required for auth/workspace | Public `sb_publishable_*` or legacy anon JWT key (**never** `sb_secret_*` or `service_role`; rejected by config validation). |
| `VITE_SUPABASE_GOOGLE_ENABLED` | Optional (default `false`) | Set to `"true"` only after configuring Google OAuth in Supabase Auth. |
| `VITE_NODE_API_URL` | Optional | Base URL for the optional `node-backend` companion API. Leave unset on frontend-only deploys to omit optional sections with zero failed fetches. |

> Never put `SUPABASE_SERVICE_ROLE_KEY`, database passwords, or email provider keys in any `VITE_*` variable.

### Workspace Scripts (`package.json`)

| Script | Command | Description |
| :--- | :--- | :--- |
| `npm run typecheck` | `tsc --noEmit` (`frontend/`) | Strict TypeScript check. |
| `npm run lint` | `eslint .` (`frontend/`) | ESLint check across `frontend/`. |
| `npm run build` | `vite build` (`frontend/`) | Production bundle into `frontend/dist/`. |
| `npm test` | Runs all 7 root Node test suites | Adapters, migrations, auth, financial math/compare/pagination, landing intro, NPV demo, and feature wiring. |
| `npm test --workspace=node-backend` | `node --test` (`node-backend/`) | Companion Express API, email branding, and production guard tests. |
| `npm run test:e2e` | Playwright (`chromium-desktop` + `chromium-mobile`) | Isolated `MODE A` browser suite using deterministic network interception (no live credentials required). |
| `npm run test:e2e:live` | Playwright (`live-chromium`) | Opt-in `MODE B` live suite (`LIVE-01`–`LIVE-04`); skips safely unless `E2E_*` variables are set. |
| `npm run test:e2e:report` | `playwright show-report` | Opens the generated HTML report. |

To run the production verification gate unit tests:
```bash
node --test tests/production-verification-gate.test.mjs
```

### Local Production Preview Bundle Measurement
Measured locally against `frontend/dist` served via `vite preview` (`1440×900`, fresh Chromium context per run, 3 runs, Node `zlib.gzipSync` level 9, media tracked separately):

| Metric (`/`) | Baseline | After Lazy Loading + Chunk Fix | Change |
| :--- | :---: | :---: | :---: |
| Initial JS files | `3` (incl. `charts`) | `1` | `-2` chunks |
| Initial JS (raw / gzip-9) | `1,754,039 B` / `509,223 B` | `1,172,937 B` / `339,651 B` | **`-33.1%` raw / `-33.3%` gzip-9** |
| Initial CSS (raw / gzip-9) | `130,952 B` / `23,337 B` | `131,097 B` / `23,357 B` | `+145 B` raw / `+20 B` gzip-9 |
| Non-media same-origin requests | `6` | `4` | `-2` requests |
| Median DCL / Load (loopback) | `265 ms` / `265 ms` | `268 ms` / `268 ms` | Flat on localhost |
| Intro hero video (separate) | `2,069,632 B` | `2,069,632 B` (identical SHA-256) | Unchanged |

*These are local `vite preview` measurements only — not Lighthouse scores or real-user telemetry.*

---

## Optional Node Backend & Historical Python Files

- **`node-backend/` (Optional):** Express companion service providing `/api/strategies`, `/api/analysis`, `/api/contact`, and `/api/unsubscribe`. Production mode requires `AUTH_JWT_SECRET`, `DATABASE_URL`, `SUPABASE_URL`, and `SUPABASE_ANON_KEY`, retires legacy auth endpoints (`410`), and fails closed (`503`) on mock/unconfigured routes. Email sending (`RESEND_API_KEY` or `SENDGRID_API_KEY`) is optional and **not** configured in frontend-only Vercel deployments.
- **`backend/` & root `*.py` (Historical / Disabled):** Legacy Flask, ChEMBL, SMILES, GNN, and scikit-learn prototype scripts retained in the repository for reference only. They are **not** deployed in production, existing `model.joblib` / `ensemble.joblib` artifacts are quarantined, and `PredictTab.tsx` makes zero prediction calls.

---

## Current Limitations & Pending Checks

- **Database schema gaps:** `report_metadata` has no `revision_id` FK column or server-side text search index (History & Reports text filter checks loaded rows only); `scenario_latest_revision_v` omits `project_name` (mapped client-side; server-side search matches `name` and `description`); `financial_revision_history_v` search excludes `project_name`; `listProjects`, `listRisks`, and `listMilestones` lack explicit pagination.
- **Pending live verification:** Authenticated production tests (`LIVE-01`–`LIVE-04`), real email confirmation (`/auth/callback`), password reset (`/auth/reset-password`), authorized admin console walkthrough (`/admin-site`), and mobile hardware checks remain pending manual execution via `.github/workflows/production-verification.yml` (`production-qa` environment).
- **Non-advice disclaimer:** All financial outputs depend strictly on user-entered assumptions and are not clinical, regulatory, or investment advice.

---

## Documentation

- [`docs/feature-matrix.md`](docs/feature-matrix.md) — Implementation and verification matrix (including Phases 6A–6D).
- [`docs/production-testing.md`](docs/production-testing.md) — Unit, isolated browser, and opt-in live verification guide.
- [`docs/environment-config.md`](docs/environment-config.md) — Environment variable reference.
- [`docs/financial-methods.md`](docs/financial-methods.md) — Exact NPV calculation rules and rounding specification.

---

## Attribution & License

Created and maintained by **Spandan Roy** ([spandanroy.dev](https://spandanroy.dev)). No separate `LICENSE` file is currently present in the repository root; retained for internal/research and portfolio demonstration use.
