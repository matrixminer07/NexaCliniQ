# NexaCliniQ Financial Planning Calculation Methods

All financial planning calculations executed for persisted scenarios run inside trusted PostgreSQL functions (`supabase/migrations/20261223000005_financial_npv_rpc.sql`) using **exact `NUMERIC` arithmetic**—never IEEE-754 floating point—and are committed atomically with inputs, method version, owner ID, and UTC timestamp in `public.scenario_revisions`.

## Supported Currencies & Rounding Precision

| Currency | Decimal Places | Rounding Rule |
| :--- | :---: | :--- |
| `USD`, `EUR`, `GBP`, `CHF`, `CAD`, `AUD`, `SGD`, `INR` | `2` | PostgreSQL `round(numeric, 2)` (half away from zero) |
| `JPY`, `KRW` | `0` | PostgreSQL `round(numeric, 0)` (half away from zero) |

Negative zero (`-0.00`) is normalized to exact `0`. Full unrounded `numeric` intermediate strings (`npv_exact`, `present_value_exact`) are preserved alongside rounded currency values for auditability.

## Method 1: Simple Annual NPV (`simple_annual_npv`, version `1.0.0`)

**Formula**
```text
r   = discount_rate_pct / 100
NPV = -initial_outlay + Σ_{t=1..N} [ CF_t / (1 + r)^t ]
PI  = [ Σ_{t=1..N} CF_t / (1 + r)^t ] / initial_outlay   (null when initial_outlay = 0)
```

**Iterative exact discounting**
Instead of calling floating-point `pow()`, the server computes `discount_factor_t = discount_factor_{t-1} * (1 + r)` in exact PostgreSQL `NUMERIC` arithmetic for each year `t = 1..N`.

**Reference check**
- `initial_outlay = 100`, `annual_cash_flows = [110]`, `discount_rate_pct = 10` (`r = 0.10`), `currency = USD`
- `PV_1 = 110 / 1.10 = 100`
- `NPV = -100 + 100 = 0.00` (exact zero to currency precision).

**Input validation (rejected server-side & client-side)**
- Non-finite values (`NaN`, `Infinity`, `-Infinity`) or non-numeric entries.
- `initial_outlay < 0` (must be entered as a non-negative cost occurring at `t = 0`).
- `discount_rate_pct <= -100` or `> 1000`.
- `annual_cash_flows` length outside `1..50` years.
- Unsupported currency codes.

**Limitations**
- Assumes end-of-year annual net cash flows at a constant nominal annual discount rate.
- Applies **no** implicit inflation, corporate tax, foreign-exchange conversion, or probability-of-success adjustment.

## Method 2: Legacy Ramp NPV (`legacy_ramp_npv`, version `legacy-1.0.0`)

Preserved strictly as a separately named method matching the legacy `node-backend/src/app.js` `POST /api/financial/npv` calculation so historical comparisons remain transparent.

**Formula**
```text
r      = discount_rate_pct / 100
ramp_y = min(1, y / 4)
CF_y   = peak_revenue * ramp_y * success_probability * 0.45
PV_y   = CF_y / (1 + r)^y
NPV    = -capex + Σ_{y=1..years} PV_y
rNPV   = NPV * 0.92
```

**Key differences vs. `simple_annual_npv`**
- Uses a fixed **4-year linear revenue ramp** (`min(1, y/4)`).
- Applies a fixed **0.45 cash-flow margin factor**.
- Reports a fixed **0.92 risk-haircut `rNPV`** alongside `NPV`.
- Requires **explicit** user inputs (`capex`, `peak_revenue`, `success_probability`, `discount_rate_pct`, `years`)—no hidden defaults are substituted on the server.

## Comparison Rules
- Scenarios calculated with different **currencies** or different **methods** display an explicit comparability warning in the comparison table; values are never silently converted or merged.
