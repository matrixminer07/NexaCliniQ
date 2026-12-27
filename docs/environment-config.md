# NexaCliniQ Environment Configuration Guide (Supabase Free Tier + Vercel)

This configuration separates **required browser-safe variables** for basic Supabase authentication from **optional backend, email, and privileged server variables**.

## 1. Strictly Required Variables per Feature

| Feature | Required Environment Variables | Scope | Notes |
|---|---|---|---|
| **Basic Supabase Auth & RLS Workspace** (sign up, verify email, resend, sign in, forgot/reset password, logout, profile editing, Financial Planning, Risk Register, Roadmap, Compare, History & Reports, Admin reads) | `VITE_SUPABASE_URL`<br>`VITE_SUPABASE_ANON_KEY` | Vercel / Frontend (`VITE_*`) | Accepts both modern `sb_publishable_*` keys and legacy anon JWT keys. Rejects `sb_secret_*` and `service_role` JWTs. Uses Supabase's built-in email service for initial testing. |
| **Google Sign-In (Supabase OAuth)** | `VITE_SUPABASE_URL`<br>`VITE_SUPABASE_ANON_KEY`<br>`VITE_SUPABASE_GOOGLE_ENABLED=true` | Vercel / Frontend (`VITE_*`) | Defaults to `false`. Also requires Google provider + callback URL configured in Supabase Auth dashboard. |
| **Separate Node Backend API** (landing strategy feed, `/api/contact`, `/api/unsubscribe`) | `VITE_NODE_API_URL` (frontend)<br>`DATABASE_URL`, `AUTH_JWT_SECRET` (backend prod)<br>`SUPABASE_URL`, `SUPABASE_ANON_KEY` (JWT verification) | Frontend + Node Server | Not required for basic auth. Left blank in frontend-only Vercel deployments; requests fail closed when unset. |
| **External Contact / Newsletter Email Delivery** | `RESEND_API_KEY` **or** `SENDGRID_API_KEY`<br>`CONTACT_FROM_EMAIL`, `CONTACT_TEAM_EMAIL` | Node Server only (**never `VITE_`**) | Not required for basic Supabase Auth. When unset, contact/newsletter requests explicitly report `skipped_unconfigured` instead of pretending email was sent. |
| **Privileged Server Operations** (role assignment via `assign_user_role`, verified runs, audit event writes) | `SUPABASE_URL`<br>`SUPABASE_SERVICE_ROLE_KEY` | Trusted Server / Edge Functions only (**never `VITE_`**) | Explicitly unavailable (`configured: false` / `503`) when missing. Never falls back to anon key. |
| **Realtime WebSocket Updates** | `VITE_SOCKET_URL` | Vercel / Frontend (`VITE_*`) | Disabled (`null`) when unset; unused `useSocketLiveStats` polling is already removed from the dashboard header. |
| **Predictive ML / Scientific Modules** | Separate Python hosting + validated artifacts | Pending External Service | Unavailable in this runtime; active submit controls are removed. |

## 2. Modern `sb_publishable_*` vs. Legacy Anon Keys

- **Supported**: Modern Supabase publishable keys starting with `sb_publishable_` AND legacy anon JWT keys.
- **Header handling**: `frontend/src/adapters/supabaseAdapter.ts` sends `sb_publishable_*` keys strictly in the `apikey` header (never as `Authorization: Bearer sb_publishable_*`), and attaches `Authorization: Bearer <user_jwt>` only when a verified signed-in session token is available.
- **Blocked by design**: Privileged keys starting with `sb_secret_` or JWTs containing `"role": "service_role"` are explicitly rejected by both `frontend/src/adapters/config.ts` and `node-backend/src/supabaseAuth.js`.

## 3. Supabase Free Tier Notes (Initial Testing)

- **Built-in email service**: Works out of the box for signup verification and password resets with zero `RESEND_API_KEY` or `SENDGRID_API_KEY` needed. Free Tier enforces low hourly email rate limits (fine for initial testing; configure custom SMTP in Supabase Auth later for production traffic).
- **Site URL & Redirect URLs**: Configure under **Supabase Dashboard → Authentication → URL Configuration**:
  - **Site URL**: `https://nexa-clini-q.vercel.app`
  - **Redirect URLs**:
    - `https://nexa-clini-q.vercel.app/auth/callback`
    - `https://nexa-clini-q.vercel.app/auth/reset-password`
- **No Node backend required on Vercel**: Leave `VITE_NODE_API_URL`, `VITE_SOCKET_URL`, `RESEND_API_KEY`, `SENDGRID_API_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` unset on Vercel when testing basic auth and all Supabase-backed workspace modules.
- **Automated Supabase Migrations (Browser-Only via GitHub Actions)**: Add `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, and `SUPABASE_DB_PASSWORD` under **GitHub Repository → Settings → Secrets and variables → Actions**, then run **Actions → Supabase Migrations** on `main` first with `operation: dry-run` and then with `operation: apply` and `confirm_apply: APPLY_PRODUCTION_MIGRATIONS`.
- **Existing deployment files preserved**: `vercel.json`, all migrations (`supabase/migrations/*`), and RLS policies remain unchanged.

