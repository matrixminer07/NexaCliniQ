-- Migration: 20261223000005_financial_npv_rpc.sql
-- Purpose: Trusted PostgreSQL financial NPV calculation functions, atomic
--          immutable scenario revision saves with optimistic concurrency and
--          idempotency, scenario duplication/archiving, and an
--          ownership-respecting financial revision history view.
-- Rounding: Exact PostgreSQL NUMERIC arithmetic (never IEEE-754 float).
--           For simple_annual_npv, outlay=100, cash_flows=[110], rate=10%
--           yields EXACTLY 0 (0.00 in USD/EUR/GBP/etc., 0 in JPY).

BEGIN;

-- =============================================================================
-- 1. Currency precision helper (ISO 4217 supported subset)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.financial_currency_decimals(p_currency TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_code TEXT := upper(btrim(COALESCE(p_currency, '')));
BEGIN
  IF v_code IN ('USD', 'EUR', 'GBP', 'CHF', 'CAD', 'AUD', 'SGD', 'INR') THEN
    RETURN 2;
  ELSIF v_code IN ('JPY', 'KRW') THEN
    RETURN 0;
  END IF;
  RAISE EXCEPTION 'Unsupported currency code: %. Supported: USD, EUR, GBP, CHF, CAD, AUD, SGD, INR, JPY, KRW.', v_code
    USING ERRCODE = '22023';
END;
$$;

REVOKE ALL ON FUNCTION public.financial_currency_decimals(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.financial_currency_decimals(TEXT) TO authenticated, service_role;

-- =============================================================================
-- 2. Trusted Simple Annual NPV Calculator (Exact NUMERIC arithmetic)
--    Formula: NPV = -initial_outlay + SUM_{t=1..N}(cash_flows[t] / (1 + r)^t)
--    where r = discount_rate_pct / 100.
--    Rejects non-finite inputs, rates <= -100%, negative outlays, and empty/huge horizons.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.calculate_npv_simple_annual(
  p_currency           TEXT,
  p_initial_outlay     NUMERIC,
  p_annual_cash_flows  NUMERIC[],
  p_discount_rate_pct  NUMERIC
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_currency          TEXT := upper(btrim(COALESCE(p_currency, '')));
  v_decimals          INTEGER;
  v_rate              NUMERIC;
  v_one_plus_r        NUMERIC;
  v_discount_factor   NUMERIC := 1;
  v_cf                NUMERIC;
  v_pv                NUMERIC;
  v_total_undisc      NUMERIC := 0;
  v_total_pv_inflows  NUMERIC := 0;
  v_npv_exact         NUMERIC;
  v_npv_rounded       NUMERIC;
  v_pi                NUMERIC;
  v_schedule          JSONB := '[]'::jsonb;
  v_horizon           INTEGER;
  v_year              INTEGER;
BEGIN
  v_decimals := public.financial_currency_decimals(v_currency);

  IF p_initial_outlay IS NULL OR p_initial_outlay IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) THEN
    RAISE EXCEPTION 'initial_outlay must be a finite number' USING ERRCODE = '22023';
  END IF;
  IF p_initial_outlay < 0 THEN
    RAISE EXCEPTION 'initial_outlay must be non-negative (entered as positive cost at Year 0)' USING ERRCODE = '22023';
  END IF;

  IF p_discount_rate_pct IS NULL OR p_discount_rate_pct IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) THEN
    RAISE EXCEPTION 'discount_rate_pct must be a finite number' USING ERRCODE = '22023';
  END IF;
  IF p_discount_rate_pct <= -100 THEN
    RAISE EXCEPTION 'discount_rate_pct must be strictly greater than -100%%' USING ERRCODE = '22023';
  END IF;
  IF p_discount_rate_pct > 1000 THEN
    RAISE EXCEPTION 'discount_rate_pct exceeds supported upper bound (1000%%)' USING ERRCODE = '22023';
  END IF;

  v_horizon := COALESCE(array_length(p_annual_cash_flows, 1), 0);
  IF v_horizon < 1 OR v_horizon > 50 THEN
    RAISE EXCEPTION 'annual_cash_flows must contain between 1 and 50 annual entries' USING ERRCODE = '22023';
  END IF;

  v_rate := p_discount_rate_pct / 100.0;
  v_one_plus_r := 1.0 + v_rate;

  -- Year 0 row (initial outlay subtracted)
  v_schedule := v_schedule || jsonb_build_array(
    jsonb_build_object(
      'year', 0,
      'cash_flow', round(-p_initial_outlay, v_decimals),
      'cash_flow_exact', (-p_initial_outlay)::text,
      'discount_factor', 1,
      'present_value', round(-p_initial_outlay, v_decimals),
      'present_value_exact', (-p_initial_outlay)::text,
      'cumulative_pv', round(-p_initial_outlay, v_decimals)
    )
  );

  -- Exact iterative compounding for Years 1..N (avoids IEEE-754 float drift)
  FOR v_year IN 1..v_horizon LOOP
    v_cf := p_annual_cash_flows[v_year];
    IF v_cf IS NULL OR v_cf IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) THEN
      RAISE EXCEPTION 'cash flow for year % must be a finite number', v_year USING ERRCODE = '22023';
    END IF;

    v_discount_factor := v_discount_factor * v_one_plus_r;
    v_pv := v_cf / v_discount_factor;
    v_total_undisc := v_total_undisc + v_cf;
    v_total_pv_inflows := v_total_pv_inflows + v_pv;

    v_schedule := v_schedule || jsonb_build_array(
      jsonb_build_object(
        'year', v_year,
        'cash_flow', round(v_cf, v_decimals),
        'cash_flow_exact', v_cf::text,
        'discount_factor', round(v_discount_factor, 10),
        'present_value', round(v_pv, v_decimals),
        'present_value_exact', v_pv::text,
        'cumulative_pv', round(-p_initial_outlay + v_total_pv_inflows, v_decimals)
      )
    );
  END LOOP;

  v_npv_exact := -p_initial_outlay + v_total_pv_inflows;
  v_npv_rounded := round(v_npv_exact, v_decimals);
  -- Normalize negative zero (-0.00) to exact 0
  IF v_npv_rounded = 0 THEN
    v_npv_rounded := 0;
  END IF;

  IF p_initial_outlay > 0 THEN
    v_pi := round(v_total_pv_inflows / p_initial_outlay, 4);
  ELSE
    v_pi := NULL;
  END IF;

  RETURN jsonb_build_object(
    'method', 'simple_annual_npv',
    'method_version', '1.0.0',
    'formula', 'NPV = -initial_outlay + sum(CF_t / (1 + r)^t, t=1..N), r = discount_rate_pct / 100',
    'rounding_rule', format('PostgreSQL exact NUMERIC arithmetic; round half away from zero to %s decimal places (%s)', v_decimals, v_currency),
    'currency', v_currency,
    'currency_decimals', v_decimals,
    'horizon_years', v_horizon,
    'npv', v_npv_rounded,
    'npv_exact', v_npv_exact::text,
    'rnpv', NULL,
    'pv_inflows_total', round(v_total_pv_inflows, v_decimals),
    'total_undiscounted_cash_flows', round(v_total_undisc, v_decimals),
    'net_undiscounted_total', round(-p_initial_outlay + v_total_undisc, v_decimals),
    'profitability_index', v_pi,
    'schedule', v_schedule,
    'assumptions', jsonb_build_array(
      'End-of-year annual net cash flows discounted at a constant annual nominal rate.',
      'Initial outlay occurs at t = 0 and is entered as a non-negative amount subtracted from present value.',
      'No implicit inflation, tax, FX conversion, or risk-adjustment multipliers are applied.'
    ),
    'computed_at_utc', timezone('utc', now()),
    'computed_by', 'supabase_postgres_rpc'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.calculate_npv_simple_annual(TEXT, NUMERIC, NUMERIC[], NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calculate_npv_simple_annual(TEXT, NUMERIC, NUMERIC[], NUMERIC) TO authenticated, service_role;

-- =============================================================================
-- 3. Legacy Ramp NPV Calculator (preserved separately with explicit assumptions)
--    Matches legacy node-backend/src/app.js POST /api/financial/npv exactly:
--      ramp(y) = min(1, y / 4)
--      CF_y = peak_revenue * ramp(y) * success_probability * 0.45
--      PV_y = CF_y / (1 + r)^y
--      NPV = -capex + SUM(PV_y), rNPV = NPV * 0.92
--    Requires explicit user inputs — zero hidden default values.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.calculate_npv_legacy_ramp(
  p_currency            TEXT,
  p_capex               NUMERIC,
  p_peak_revenue        NUMERIC,
  p_success_probability NUMERIC,
  p_discount_rate_pct   NUMERIC,
  p_years               INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_currency          TEXT := upper(btrim(COALESCE(p_currency, '')));
  v_decimals          INTEGER;
  v_rate              NUMERIC;
  v_one_plus_r        NUMERIC;
  v_discount_factor   NUMERIC := 1;
  v_ramp              NUMERIC;
  v_cf                NUMERIC;
  v_pv                NUMERIC;
  v_total_undisc      NUMERIC := 0;
  v_total_pv_inflows  NUMERIC := 0;
  v_npv_exact         NUMERIC;
  v_npv_rounded       NUMERIC;
  v_rnpv_rounded      NUMERIC;
  v_schedule          JSONB := '[]'::jsonb;
  v_year              INTEGER;
BEGIN
  v_decimals := public.financial_currency_decimals(v_currency);

  IF p_capex IS NULL OR p_capex IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) OR p_capex < 0 THEN
    RAISE EXCEPTION 'capex must be a finite non-negative number' USING ERRCODE = '22023';
  END IF;
  IF p_peak_revenue IS NULL OR p_peak_revenue IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) OR p_peak_revenue < 0 THEN
    RAISE EXCEPTION 'peak_revenue must be a finite non-negative number' USING ERRCODE = '22023';
  END IF;
  IF p_success_probability IS NULL OR p_success_probability IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR p_success_probability < 0 OR p_success_probability > 1 THEN
    RAISE EXCEPTION 'success_probability must be a finite number between 0 and 1' USING ERRCODE = '22023';
  END IF;
  IF p_discount_rate_pct IS NULL OR p_discount_rate_pct IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR p_discount_rate_pct <= -100 OR p_discount_rate_pct > 1000 THEN
    RAISE EXCEPTION 'discount_rate_pct must be finite, > -100%%, and <= 1000%%' USING ERRCODE = '22023';
  END IF;
  IF p_years IS NULL OR p_years < 1 OR p_years > 50 THEN
    RAISE EXCEPTION 'years must be between 1 and 50' USING ERRCODE = '22023';
  END IF;

  v_rate := p_discount_rate_pct / 100.0;
  v_one_plus_r := 1.0 + v_rate;

  v_schedule := v_schedule || jsonb_build_array(
    jsonb_build_object(
      'year', 0,
      'cash_flow', round(-p_capex, v_decimals),
      'cash_flow_exact', (-p_capex)::text,
      'discount_factor', 1,
      'present_value', round(-p_capex, v_decimals),
      'present_value_exact', (-p_capex)::text,
      'cumulative_pv', round(-p_capex, v_decimals)
    )
  );

  FOR v_year IN 1..p_years LOOP
    v_ramp := LEAST(1.0, v_year::numeric / 4.0);
    v_cf := p_peak_revenue * v_ramp * p_success_probability * 0.45;
    v_discount_factor := v_discount_factor * v_one_plus_r;
    v_pv := v_cf / v_discount_factor;
    v_total_undisc := v_total_undisc + v_cf;
    v_total_pv_inflows := v_total_pv_inflows + v_pv;

    v_schedule := v_schedule || jsonb_build_array(
      jsonb_build_object(
        'year', v_year,
        'cash_flow', round(v_cf, v_decimals),
        'cash_flow_exact', v_cf::text,
        'discount_factor', round(v_discount_factor, 10),
        'present_value', round(v_pv, v_decimals),
        'present_value_exact', v_pv::text,
        'cumulative_pv', round(-p_capex + v_total_pv_inflows, v_decimals)
      )
    );
  END LOOP;

  v_npv_exact := -p_capex + v_total_pv_inflows;
  v_npv_rounded := round(v_npv_exact, v_decimals);
  IF v_npv_rounded = 0 THEN
    v_npv_rounded := 0;
  END IF;
  v_rnpv_rounded := round(v_npv_exact * 0.92, v_decimals);
  IF v_rnpv_rounded = 0 THEN
    v_rnpv_rounded := 0;
  END IF;

  RETURN jsonb_build_object(
    'method', 'legacy_ramp_npv',
    'method_version', 'legacy-1.0.0',
    'formula', 'ramp(y)=min(1,y/4); CF_y=peak_revenue*ramp(y)*p_success*0.45; NPV=-capex+sum(CF_y/(1+r)^y); rNPV=NPV*0.92',
    'rounding_rule', format('PostgreSQL exact NUMERIC arithmetic; round half away from zero to %s decimal places (%s)', v_decimals, v_currency),
    'currency', v_currency,
    'currency_decimals', v_decimals,
    'horizon_years', p_years,
    'npv', v_npv_rounded,
    'npv_exact', v_npv_exact::text,
    'rnpv', v_rnpv_rounded,
    'pv_inflows_total', round(v_total_pv_inflows, v_decimals),
    'total_undiscounted_cash_flows', round(v_total_undisc, v_decimals),
    'net_undiscounted_total', round(-p_capex + v_total_undisc, v_decimals),
    'profitability_index', CASE WHEN p_capex > 0 THEN round(v_total_pv_inflows / p_capex, 4) ELSE NULL END,
    'schedule', v_schedule,
    'assumptions', jsonb_build_array(
      'Legacy NexaCliniQ heuristic preserved for historical comparability only.',
      'Assumes 4-year linear revenue ramp, fixed 0.45 cash-flow margin factor, and fixed 0.92 rNPV risk haircut.',
      'Do not compare directly with simple_annual_npv without accounting for these structural differences.'
    ),
    'computed_at_utc', timezone('utc', now()),
    'computed_by', 'supabase_postgres_rpc'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.calculate_npv_legacy_ramp(TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calculate_npv_legacy_ramp(TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC, INTEGER) TO authenticated, service_role;

-- =============================================================================
-- 4. Atomic Trusted Calculation + Immutable Revision Save
--    Computes outputs server-side inside the same DB transaction, enforces
--    idempotency key replay, checks optimistic concurrency (p_expected_revision_num),
--    and persists inputs + server-calculated outputs + owner + UTC timestamp.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.save_financial_scenario_revision(
  p_project_id            UUID,
  p_scenario_id           UUID,
  p_name                  TEXT,
  p_description           TEXT,
  p_method                TEXT,
  p_inputs                JSONB,
  p_change_summary        TEXT DEFAULT '',
  p_expected_revision_num INTEGER DEFAULT NULL,
  p_idempotency_key       TEXT DEFAULT NULL
)
RETURNS TABLE (
  scenario_id     UUID,
  revision_id     UUID,
  revision_number INTEGER,
  owner_id        UUID,
  created_at      TIMESTAMPTZ,
  inputs          JSONB,
  outputs         JSONB,
  replayed        BOOLEAN
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid             UUID := auth.uid();
  v_idem_key        TEXT := NULLIF(btrim(COALESCE(p_idempotency_key, '')), '');
  v_clean_name      TEXT := btrim(COALESCE(p_name, ''));
  v_clean_method    TEXT := lower(btrim(COALESCE(p_method, '')));
  v_currency        TEXT;
  v_canonical_in    JSONB;
  v_outputs         JSONB;
  v_outlay          NUMERIC;
  v_rate_pct        NUMERIC;
  v_cash_flows      NUMERIC[];
  v_elem            JSONB;
  v_peak_rev        NUMERIC;
  v_prob            NUMERIC;
  v_years           INTEGER;
  v_scenario_id     UUID;
  v_rev_id          UUID;
  v_current_rev     INTEGER;
  v_next_rev        INTEGER;
  v_created_at      TIMESTAMPTZ;
  v_existing_row    RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF char_length(v_clean_name) < 1 OR char_length(v_clean_name) > 180 THEN
    RAISE EXCEPTION 'Scenario name must be between 1 and 180 characters' USING ERRCODE = '22023';
  END IF;

  IF p_inputs IS NULL OR jsonb_typeof(p_inputs) <> 'object' THEN
    RAISE EXCEPTION 'inputs must be a JSON object' USING ERRCODE = '22023';
  END IF;

  -- Idempotency replay check scoped strictly to authenticated owner
  IF v_idem_key IS NOT NULL THEN
    SELECT sr.scenario_id, sr.id, sr.revision_number, sr.owner_id, sr.created_at, sr.inputs, sr.outputs
      INTO v_existing_row
    FROM public.scenario_revisions sr
    WHERE sr.owner_id = v_uid
      AND sr.idempotency_key = v_idem_key
    LIMIT 1;

    IF FOUND THEN
      RETURN QUERY SELECT
        v_existing_row.scenario_id,
        v_existing_row.id,
        v_existing_row.revision_number,
        v_existing_row.owner_id,
        v_existing_row.created_at,
        v_existing_row.inputs,
        v_existing_row.outputs,
        true;
      RETURN;
    END IF;
  END IF;

  -- Enforce parent project ownership and active lifecycle state
  IF NOT EXISTS (
    SELECT 1
    FROM public.projects p
    WHERE p.id = p_project_id
      AND p.owner_id = v_uid
      AND p.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Target project not found, archived, or owned by another user'
      USING ERRCODE = '42501';
  END IF;

  -- Compute trusted server-side outputs strictly from validated inputs
  v_currency := upper(btrim(COALESCE(p_inputs ->> 'currency', '')));
  IF v_clean_method = 'simple_annual_npv' THEN
    IF NOT (p_inputs ? 'initial_outlay') OR jsonb_typeof(p_inputs -> 'initial_outlay') <> 'number' THEN
      RAISE EXCEPTION 'initial_outlay must be a finite JSON number' USING ERRCODE = '22023';
    END IF;
    IF NOT (p_inputs ? 'discount_rate_pct') OR jsonb_typeof(p_inputs -> 'discount_rate_pct') <> 'number' THEN
      RAISE EXCEPTION 'discount_rate_pct must be a finite JSON number' USING ERRCODE = '22023';
    END IF;
    IF NOT (p_inputs ? 'annual_cash_flows') OR jsonb_typeof(p_inputs -> 'annual_cash_flows') <> 'array' THEN
      RAISE EXCEPTION 'annual_cash_flows must be a JSON array of finite numbers' USING ERRCODE = '22023';
    END IF;

    v_outlay := (p_inputs ->> 'initial_outlay')::numeric;
    v_rate_pct := (p_inputs ->> 'discount_rate_pct')::numeric;
    v_cash_flows := ARRAY[]::numeric[];

    FOR v_elem IN SELECT value FROM jsonb_array_elements(p_inputs -> 'annual_cash_flows') LOOP
      IF jsonb_typeof(v_elem) <> 'number' THEN
        RAISE EXCEPTION 'Every entry in annual_cash_flows must be a finite JSON number' USING ERRCODE = '22023';
      END IF;
      v_cash_flows := array_append(v_cash_flows, (v_elem #>> '{}')::numeric);
    END LOOP;

    v_outputs := public.calculate_npv_simple_annual(v_currency, v_outlay, v_cash_flows, v_rate_pct);
    v_canonical_in := jsonb_build_object(
      'domain', 'financial_planning',
      'method', 'simple_annual_npv',
      'method_version', '1.0.0',
      'currency', v_currency,
      'initial_outlay', v_outlay,
      'annual_cash_flows', to_jsonb(v_cash_flows),
      'discount_rate_pct', v_rate_pct,
      'units', jsonb_build_object(
        'currency', v_currency,
        'cash_flow_interval', 'annual_end_of_year',
        'discount_rate', 'percent_per_year'
      )
    );
  ELSIF v_clean_method = 'legacy_ramp_npv' THEN
    IF NOT (p_inputs ? 'capex') OR jsonb_typeof(p_inputs -> 'capex') <> 'number' THEN
      RAISE EXCEPTION 'capex must be a finite JSON number' USING ERRCODE = '22023';
    END IF;
    IF NOT (p_inputs ? 'peak_revenue') OR jsonb_typeof(p_inputs -> 'peak_revenue') <> 'number' THEN
      RAISE EXCEPTION 'peak_revenue must be a finite JSON number' USING ERRCODE = '22023';
    END IF;
    IF NOT (p_inputs ? 'success_probability') OR jsonb_typeof(p_inputs -> 'success_probability') <> 'number' THEN
      RAISE EXCEPTION 'success_probability must be a finite JSON number' USING ERRCODE = '22023';
    END IF;
    IF NOT (p_inputs ? 'discount_rate_pct') OR jsonb_typeof(p_inputs -> 'discount_rate_pct') <> 'number' THEN
      RAISE EXCEPTION 'discount_rate_pct must be a finite JSON number' USING ERRCODE = '22023';
    END IF;
    IF NOT (p_inputs ? 'years') OR jsonb_typeof(p_inputs -> 'years') <> 'number' THEN
      RAISE EXCEPTION 'years must be an integer between 1 and 50' USING ERRCODE = '22023';
    END IF;

    v_outlay := (p_inputs ->> 'capex')::numeric;
    v_peak_rev := (p_inputs ->> 'peak_revenue')::numeric;
    v_prob := (p_inputs ->> 'success_probability')::numeric;
    v_rate_pct := (p_inputs ->> 'discount_rate_pct')::numeric;
    IF ((p_inputs ->> 'years')::numeric) <> trunc((p_inputs ->> 'years')::numeric) THEN
      RAISE EXCEPTION 'years must be a whole integer' USING ERRCODE = '22023';
    END IF;
    v_years := ((p_inputs ->> 'years')::numeric)::integer;

    v_outputs := public.calculate_npv_legacy_ramp(v_currency, v_outlay, v_peak_rev, v_prob, v_rate_pct, v_years);
    v_canonical_in := jsonb_build_object(
      'domain', 'financial_planning',
      'method', 'legacy_ramp_npv',
      'method_version', 'legacy-1.0.0',
      'currency', v_currency,
      'capex', v_outlay,
      'peak_revenue', v_peak_rev,
      'success_probability', v_prob,
      'discount_rate_pct', v_rate_pct,
      'years', v_years,
      'units', jsonb_build_object(
        'currency', v_currency,
        'cash_flow_interval', 'annual_end_of_year',
        'discount_rate', 'percent_per_year',
        'success_probability', 'ratio_0_to_1'
      )
    );
  ELSE
    RAISE EXCEPTION 'Unsupported financial calculation method: %. Allowed: simple_annual_npv, legacy_ramp_npv.', v_clean_method
      USING ERRCODE = '22023';
  END IF;

  -- Preserve duplicate lineage marker only if passed as valid UUID metadata
  IF (p_inputs ? 'duplicated_from_scenario_id') AND jsonb_typeof(p_inputs -> 'duplicated_from_scenario_id') = 'string' THEN
    v_canonical_in := v_canonical_in || jsonb_build_object(
      'duplicated_from_scenario_id', p_inputs -> 'duplicated_from_scenario_id',
      'duplicated_from_revision_num', p_inputs -> 'duplicated_from_revision_num'
    );
  END IF;

  -- Create or update scenario row under row-level lock with optimistic concurrency check
  IF p_scenario_id IS NULL THEN
    INSERT INTO public.scenarios (
      owner_id, project_id, name, description, current_revision_num, idempotency_key
    )
    VALUES (
      v_uid, p_project_id, v_clean_name, COALESCE(p_description, ''), 1, v_idem_key
    )
    RETURNING id, current_revision_num INTO v_scenario_id, v_next_rev;
  ELSE
    SELECT s.id, s.current_revision_num
      INTO v_scenario_id, v_current_rev
    FROM public.scenarios s
    WHERE s.id = p_scenario_id
      AND s.owner_id = v_uid
      AND s.project_id = p_project_id
      AND s.status = 'active'
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Scenario not found, archived, or owned by another user'
        USING ERRCODE = '42501';
    END IF;

    IF p_expected_revision_num IS NOT NULL AND v_current_rev <> p_expected_revision_num THEN
      RAISE EXCEPTION 'CONCURRENT_EDIT: Scenario was modified in another session (expected revision %, current revision %). Reload before saving.',
        p_expected_revision_num, v_current_rev
        USING ERRCODE = '40001';
    END IF;

    UPDATE public.scenarios s
       SET name = v_clean_name,
           description = COALESCE(p_description, s.description),
           current_revision_num = v_current_rev + 1
     WHERE s.id = v_scenario_id
       AND s.owner_id = v_uid
    RETURNING s.current_revision_num INTO v_next_rev;
  END IF;

  INSERT INTO public.scenario_revisions (
    scenario_id, owner_id, revision_number, inputs, outputs, change_summary, created_by, idempotency_key
  )
  VALUES (
    v_scenario_id,
    v_uid,
    v_next_rev,
    v_canonical_in,
    v_outputs,
    COALESCE(p_change_summary, ''),
    v_uid,
    v_idem_key
  )
  RETURNING id, public.scenario_revisions.created_at INTO v_rev_id, v_created_at;

  RETURN QUERY SELECT
    v_scenario_id,
    v_rev_id,
    v_next_rev,
    v_uid,
    v_created_at,
    v_canonical_in,
    v_outputs,
    false;
END;
$$;

REVOKE ALL ON FUNCTION public.save_financial_scenario_revision(UUID, UUID, TEXT, TEXT, TEXT, JSONB, TEXT, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_financial_scenario_revision(UUID, UUID, TEXT, TEXT, TEXT, JSONB, TEXT, INTEGER, TEXT) TO authenticated, service_role;

-- =============================================================================
-- 5. Duplicate & Archive Financial Scenario RPCs
-- =============================================================================
CREATE OR REPLACE FUNCTION public.duplicate_financial_scenario(
  p_source_scenario_id UUID,
  p_new_name           TEXT,
  p_source_revision_id UUID DEFAULT NULL,
  p_idempotency_key    TEXT DEFAULT NULL
)
RETURNS TABLE (
  scenario_id     UUID,
  revision_id     UUID,
  revision_number INTEGER,
  owner_id        UUID,
  created_at      TIMESTAMPTZ,
  inputs          JSONB,
  outputs         JSONB,
  replayed        BOOLEAN
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid      UUID := auth.uid();
  v_source   RECORD;
  v_rev      RECORD;
  v_method   TEXT;
  v_inputs   JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT s.id, s.project_id, s.name, s.description, s.current_revision_num
    INTO v_source
  FROM public.scenarios s
  WHERE s.id = p_source_scenario_id
    AND s.owner_id = v_uid
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Source scenario not found or owned by another user' USING ERRCODE = '42501';
  END IF;

  IF p_source_revision_id IS NOT NULL THEN
    SELECT sr.id, sr.revision_number, sr.inputs
      INTO v_rev
    FROM public.scenario_revisions sr
    WHERE sr.id = p_source_revision_id
      AND sr.scenario_id = v_source.id
      AND sr.owner_id = v_uid
    LIMIT 1;
  ELSE
    SELECT sr.id, sr.revision_number, sr.inputs
      INTO v_rev
    FROM public.scenario_revisions sr
    WHERE sr.scenario_id = v_source.id
      AND sr.owner_id = v_uid
      AND sr.revision_number = v_source.current_revision_num
    LIMIT 1;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Source revision not found' USING ERRCODE = 'P0002';
  END IF;

  v_method := COALESCE(v_rev.inputs ->> 'method', '');
  v_inputs := v_rev.inputs || jsonb_build_object(
    'duplicated_from_scenario_id', v_source.id::text,
    'duplicated_from_revision_num', v_rev.revision_number
  );

  RETURN QUERY
  SELECT * FROM public.save_financial_scenario_revision(
    v_source.project_id,
    NULL,
    COALESCE(NULLIF(btrim(p_new_name), ''), left(v_source.name || ' (Copy)', 180)),
    v_source.description,
    v_method,
    v_inputs,
    format('Duplicated from %s rev %s', v_source.name, v_rev.revision_number),
    NULL,
    p_idempotency_key
  );
END;
$$;

REVOKE ALL ON FUNCTION public.duplicate_financial_scenario(UUID, TEXT, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.duplicate_financial_scenario(UUID, TEXT, UUID, TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.archive_financial_scenario(p_scenario_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid     UUID := auth.uid();
  v_updated INTEGER;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  UPDATE public.scenarios
     SET status = 'archived',
         archived_at = timezone('utc', now()),
         archived_by = v_uid
   WHERE id = p_scenario_id
     AND owner_id = v_uid
     AND status = 'active';
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  RETURN v_updated > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.archive_financial_scenario(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_financial_scenario(UUID) TO authenticated, service_role;

-- =============================================================================
-- 6. Ownership-Respecting Financial Revision History View
-- =============================================================================
CREATE OR REPLACE VIEW public.financial_revision_history_v
WITH (security_invoker = true)
AS
SELECT
  sr.id AS revision_id,
  sr.scenario_id,
  s.project_id,
  p.name AS project_name,
  sr.owner_id,
  sr.created_by,
  s.name AS scenario_name,
  s.description AS scenario_description,
  s.status AS scenario_status,
  s.current_revision_num,
  sr.revision_number,
  sr.change_summary,
  sr.idempotency_key,
  sr.created_at,
  COALESCE(sr.inputs ->> 'method', '') AS method,
  COALESCE(sr.outputs ->> 'method_version', sr.inputs ->> 'method_version', '') AS method_version,
  COALESCE(sr.outputs ->> 'currency', sr.inputs ->> 'currency', '') AS currency,
  (sr.outputs ->> 'npv')::numeric AS npv,
  (sr.outputs ->> 'rnpv')::numeric AS rnpv,
  sr.inputs,
  sr.outputs
FROM public.scenario_revisions sr
JOIN public.scenarios s
  ON s.id = sr.scenario_id
 AND s.owner_id = sr.owner_id
JOIN public.projects p
  ON p.id = s.project_id
 AND p.owner_id = s.owner_id
WHERE sr.inputs ->> 'domain' = 'financial_planning';

REVOKE ALL ON TABLE public.financial_revision_history_v FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.financial_revision_history_v TO authenticated, service_role;

COMMIT;
