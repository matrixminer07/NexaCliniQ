// In-memory computation and static reference payloads ported from backend/services/*.py
// and frontend fallback schemas so the single-process Node server serves valid responses
// without requiring Python/Flask or an external PostgreSQL database.

function clamp(value, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value))
}

function getVerdict(probability) {
  if (probability >= 0.7) return 'PASS'
  if (probability >= 0.4) return 'CAUTION'
  return 'FAIL'
}

function getVerdictColor(probability) {
  if (probability >= 0.7) return '#16A34A'
  if (probability >= 0.4) return '#D97706'
  return '#DC2626'
}

function normalizeFeatures(input = {}) {
  const num = (val, fallback) => {
    const parsed = Number(val)
    return Number.isFinite(parsed) ? clamp(parsed, 0, 1) : fallback
  }
  return {
    toxicity: num(input.toxicity, 0.28),
    bioavailability: num(input.bioavailability, 0.68),
    solubility: num(input.solubility, 0.62),
    binding: num(input.binding, 0.74),
    molecular_weight: num(input.molecular_weight, 0.48),
  }
}

function computePrediction(input = {}) {
  const features = normalizeFeatures(input)
  const rawScore =
    0.05 +
    features.bioavailability * 0.3 +
    features.binding * 0.3 +
    features.solubility * 0.2 -
    features.toxicity * 0.4 +
    features.molecular_weight * 0.05

  const successProbability = clamp(Number(rawScore.toFixed(4)))
  const verdict = getVerdict(successProbability)
  const spread = clamp(0.08 + (1 - successProbability) * 0.06, 0.05, 0.14)

  const contributions = [
    { feature: 'toxicity', value: features.toxicity, shap: Number((-0.4 * features.toxicity).toFixed(3)), direction: 'negative' },
    { feature: 'bioavailability', value: features.bioavailability, shap: Number((0.3 * features.bioavailability).toFixed(3)), direction: 'positive' },
    { feature: 'solubility', value: features.solubility, shap: Number((0.2 * features.solubility).toFixed(3)), direction: 'positive' },
    { feature: 'binding', value: features.binding, shap: Number((0.3 * features.binding).toFixed(3)), direction: 'positive' },
    {
      feature: 'molecular_weight',
      value: features.molecular_weight,
      shap: Number((0.05 * (features.molecular_weight - 0.5)).toFixed(3)),
      direction: features.molecular_weight >= 0.5 ? 'positive' : 'negative',
    },
  ]

  const topContributor = contributions.reduce(
    (best, current) => (Math.abs(current.shap) > Math.abs(best.shap) ? current : best),
    contributions[0]
  )

  const mwDaltons = 150 + features.molecular_weight * 450
  const logpEstimate = Number((features.binding * 2 - features.toxicity * 1.5 + 0.5).toFixed(2))
  const lipinskiPass = mwDaltons < 500 && features.solubility >= 0.25
  const hergRisk = features.toxicity > 0.7 || successProbability < 0.35

  const warnings = [
    ...(features.toxicity > 0.7 ? ['High toxicity risk detected'] : []),
    ...(features.bioavailability < 0.4 ? ['Low bioavailability (absorption) risk'] : []),
    ...(features.solubility < 0.35 ? ['Low solubility may limit formulation options'] : []),
  ]

  return {
    features,
    response: {
      success_probability: successProbability,
      verdict: {
        verdict,
        color: getVerdictColor(successProbability),
        score: Number((successProbability * 100).toFixed(1)),
      },
      confidence_interval: {
        p10: clamp(successProbability - spread),
        p50: successProbability,
        p90: clamp(successProbability + spread),
        std: Number((spread / 1.28).toFixed(3)),
      },
      shap_breakdown: {
        base_value: 0.35,
        final_prediction: successProbability,
        contributions,
        top_driver: topContributor.feature.replace(/_/g, ' '),
        top_direction: topContributor.direction,
      },
      phase_probabilities: {
        phase1: Number(clamp(successProbability * 0.72 + 0.08).toFixed(3)),
        phase2: Number(clamp(successProbability * 0.6 + 0.05).toFixed(3)),
        phase3: Number(clamp(successProbability * 0.48 + 0.03).toFixed(3)),
        overall_pos: Number((successProbability * 100).toFixed(1)),
      },
      admet: {
        mw_daltons: Number(mwDaltons.toFixed(1)),
        logp_estimate: logpEstimate,
        tpsa_estimate: Number((40 + (1 - features.solubility) * 80).toFixed(1)),
        bbb_likely: features.bioavailability >= 0.55 && features.toxicity < 0.6,
        herg_risk: hergRisk,
        lipinski_pass: lipinskiPass,
        drug_likeness: successProbability >= 0.7 ? 'High' : successProbability >= 0.4 ? 'Moderate' : 'Low',
        drug_likeness_score: Number((successProbability * 10).toFixed(1)),
        admet_warnings: warnings,
      },
      warnings,
    },
  }
}

function computeCounterfactual(input = {}) {
  const targetProb = clamp(Number(input.target_probability ?? 0.75), 0.1, 0.99)
  const { features, response } = computePrediction(input)
  if (response.success_probability >= targetProb) {
    return {
      reachable: true,
      already_above_target: true,
      target_prob: targetProb,
      achieved_prob: response.success_probability,
      changes_required: [],
      recommendation: 'Compound already meets or exceeds the target clinical success probability.',
    }
  }

  const gap = targetProb - response.success_probability
  const nextTox = clamp(Number((features.toxicity - Math.min(0.25, gap * 0.75)).toFixed(2)))
  const nextBio = clamp(Number((features.bioavailability + Math.min(0.2, gap * 0.5)).toFixed(2)))
  const nextBind = clamp(Number((features.binding + Math.min(0.2, gap * 0.5)).toFixed(2)))
  const changes = []
  if (nextTox < features.toxicity) {
    changes.push({ feature: 'toxicity', current: features.toxicity, suggested: nextTox, delta: Number((nextTox - features.toxicity).toFixed(2)), direction: 'decrease' })
  }
  if (nextBio > features.bioavailability) {
    changes.push({ feature: 'bioavailability', current: features.bioavailability, suggested: nextBio, delta: Number((nextBio - features.bioavailability).toFixed(2)), direction: 'increase' })
  }
  if (nextBind > features.binding) {
    changes.push({ feature: 'binding', current: features.binding, suggested: nextBind, delta: Number((nextBind - features.binding).toFixed(2)), direction: 'increase' })
  }

  const achieved = computePrediction({ ...features, toxicity: nextTox, bioavailability: nextBio, binding: nextBind }).response.success_probability

  return {
    reachable: achieved >= targetProb - 0.05,
    already_above_target: false,
    target_prob: targetProb,
    achieved_prob: achieved,
    changes_required: changes,
    recommendation:
      changes.length > 0
        ? `Prioritize reducing toxicity and improving bioavailability/binding to lift predicted probability toward ${(targetProb * 100).toFixed(0)}%.`
        : 'Compound is near the practical optimization frontier for the current feature set.',
  }
}

const TA_MULTIPLIERS = {
  oncology: 0.94,
  cns: 0.88,
  rare: 1.06,
  cardiology: 0.98,
  infectious: 1.04,
  metabolic: 1.01,
}

function getStrategyOptions() {
  return {
    recommended: 'ai_platform',
    recommendation_summary:
      'Pursue the AI-Driven Drug Discovery Platform as the primary strategy, staged with strategic partnerships over 4 years to maximize risk-adjusted NPV ($980M, 28.5% IRR).',
    options: [
      {
        id: 'ai_platform',
        name: 'AI-Driven Drug Discovery Platform',
        summary: 'Re-architect the discovery pipeline around platform AI, adaptive trials, and model-driven prioritization.',
        timeline_years: 4,
        capex_musd: 230,
        expected_npv_musd: 980,
        scientific_opportunity: 'High',
        execution_risk: 'Moderate',
        regulatory_risk: 'Moderate',
        talent_complexity: 'High',
        score: {
          scientific_feasibility: 7.8,
          financial_sustainability: 8.4,
          market_competitiveness: 8.9,
          healthcare_impact: 8.1,
        },
        key_risks: [
          'Data quality and governance bottlenecks',
          'ML/cheminformatics talent competition',
          'FDA/EMA expectations for wet-lab validation',
        ],
      },
      {
        id: 'biologics_expansion',
        name: 'Biologics and Precision Therapeutics',
        summary: 'Balance AI acceleration with validated stage-gate controls and biologics manufacturing scale-up.',
        timeline_years: 6,
        capex_musd: 190,
        expected_npv_musd: 760,
        scientific_opportunity: 'High',
        execution_risk: 'Moderate',
        regulatory_risk: 'Moderate',
        talent_complexity: 'Moderate',
        score: {
          scientific_feasibility: 8.2,
          financial_sustainability: 7.2,
          market_competitiveness: 7.4,
          healthcare_impact: 8.6,
        },
        key_risks: [
          'GMP manufacturing scale-up delays',
          'Cold-chain logistics and pricing pressure',
        ],
      },
      {
        id: 'traditional_portfolio',
        name: 'Traditional Small-Molecule Portfolio',
        summary: 'Optimize incumbent small-molecule workflows with measured digital augmentation.',
        timeline_years: 7,
        capex_musd: 160,
        expected_npv_musd: 610,
        scientific_opportunity: 'Moderate',
        execution_risk: 'Low',
        regulatory_risk: 'Low',
        talent_complexity: 'Low',
        score: {
          scientific_feasibility: 8.6,
          financial_sustainability: 6.7,
          market_competitiveness: 6.2,
          healthcare_impact: 6.5,
        },
        key_risks: [
          'Generic erosion and patent cliffs',
          'AI-native competitors gaining market share',
        ],
      },
    ],
  }
}

function getMarketData() {
  return {
    global_pharma: {
      TAM_label: '$1.48T',
      SAM_label: '$310B',
      SOM_label: '$4.0B',
      cagr: 29.6,
    },
    therapeutic_breakdown: [
      { area: 'Oncology', share_pct: 38, size_bn: 237, growth_pct: 11.2, color: '#00C896' },
      { area: 'Immunology', share_pct: 18, size_bn: 112, growth_pct: 9.8, color: '#4DA6FF' },
      { area: 'CNS', share_pct: 14, size_bn: 87, growth_pct: 7.4, color: '#7F77DD' },
      { area: 'Cardiovascular', share_pct: 11, size_bn: 68, growth_pct: 6.1, color: '#F5A623' },
      { area: 'Rare Disease', share_pct: 9, size_bn: 56, growth_pct: 14.3, color: '#FF6B6B' },
      { area: 'Infectious', share_pct: 6, size_bn: 37, growth_pct: 8.9, color: '#9FE1CB' },
      { area: 'Metabolic', share_pct: 4, size_bn: 25, growth_pct: 12.7, color: '#FAC775' },
    ],
    top_players: [
      { name: 'Recursion', maturity: 7.8, ai_level: 9.2, valuation_bn: 2.3, ta: 'Platform' },
      { name: 'Schrodinger', maturity: 8.1, ai_level: 8.8, valuation_bn: 2.6, ta: 'Oncology' },
      { name: 'Insilico Medicine', maturity: 7.1, ai_level: 9.4, valuation_bn: 1.5, ta: 'Rare Disease' },
      { name: 'BenevolentAI', maturity: 6.6, ai_level: 8.4, valuation_bn: 0.7, ta: 'CNS' },
      { name: 'Exscientia', maturity: 7.4, ai_level: 8.9, valuation_bn: 1.2, ta: 'Oncology' },
      { name: 'Relay Therapeutics', maturity: 8.0, ai_level: 7.8, valuation_bn: 1.8, ta: 'Oncology' },
      { name: 'NexaCliniQ', maturity: 6.2, ai_level: 9.6, valuation_bn: 0.5, ta: 'Oncology' },
    ],
  }
}

function getStrategyMarketSizing() {
  return {
    as_of: '2026-03-01',
    currency: 'USD',
    market: {
      tam_busd: 5.1,
      sam_busd: 0.42,
      som_busd: 0.21,
      cagr_pct: 11.3,
      horizon_year: 2035,
    },
    segments: [
      { segment: 'Internal Discovery Platforms', sam_busd: 2.3, share_pct: 45, growth_pct: 18, priority: 'High', rationale: 'Core AI/ML target discovery and lead optimization tool suites.' },
      { segment: 'CRO Services', sam_busd: 1.53, share_pct: 30, growth_pct: 15, priority: 'Medium', rationale: 'Wet-lab validation and automation execution partners.' },
      { segment: 'Bioinformatics Software', sam_busd: 0.77, share_pct: 15, growth_pct: 22, priority: 'High', rationale: 'High-margin analytics, molecular modeling, and data pipelines.' },
      { segment: 'Consulting & Advisory', sam_busd: 0.51, share_pct: 10, growth_pct: 12, priority: 'Low', rationale: 'Strategic deployment support and governance readiness.' },
    ],
    assumptions: [
      { name: 'AI Discovery CAGR (2025-2035)', value: '11.3%', sensitivity: 'High' },
      { name: 'Target 5-year SOM Capture', value: '3% - 7%', sensitivity: 'High' },
      { name: 'Annual Platform Churn', value: '8%', sensitivity: 'Medium' },
    ],
  }
}

function getRiskRegisterData() {
  return {
    updated_at: '2026-03-21T00:00:00Z',
    risks: [
      { id: 'REG-001', category: 'Regulatory', severity: 'high', title: 'FDA AI/ML framework uncertainty', description: 'FDA evolving guidance may extend AI compound approval by 18-24 months.', mitigation: 'Engage FDA pre-submission and build regulatory science team.', status: 'active', score: 16 },
      { id: 'TECH-001', category: 'Technical', severity: 'high', title: 'AI model data quality dependency', description: 'Synthetic-heavy training may not generalize to real libraries.', mitigation: 'Integrate ChEMBL scale data and deploy drift monitoring.', status: 'in_progress', score: 16 },
      { id: 'REG-002', category: 'Regulatory', severity: 'high', title: 'EU AI Act high-risk classification', description: 'EU controls require conformity assessment and complete audit trail.', mitigation: 'Implement Article 12-aligned audit and HITL controls.', status: 'monitoring', score: 15 },
      { id: 'FIN-001', category: 'Financial', severity: 'medium', title: 'R&D capital burn rate', description: 'High upfront spend can stress runway before meaningful revenue.', mitigation: 'Phase spend and accelerate platform licensing.', status: 'monitoring', score: 12 },
      { id: 'MKT-001', category: 'Market', severity: 'medium', title: 'Big pharma AI build-vs-buy', description: 'In-house AI investment by incumbents can reduce licensing demand.', mitigation: 'Focus on specialized indications and data moat.', status: 'monitoring', score: 12 },
      { id: 'OPS-001', category: 'Operational', severity: 'medium', title: 'ML talent acquisition gap', description: 'Competition for bio-ML talent stretches hiring cycle.', mitigation: 'Academic partnerships and remote-first hiring.', status: 'active', score: 12 },
      { id: 'TECH-002', category: 'Technical', severity: 'medium', title: 'AI model obsolescence', description: 'Rapid model evolution can age static architectures quickly.', mitigation: 'Maintain modular architecture and GNN migration track.', status: 'planned', score: 9 },
      { id: 'MKT-002', category: 'Market', severity: 'medium', title: 'Competitor IP landscape', description: 'AI-generated molecule IP boundaries remain contested.', mitigation: 'File provisionals early and monitor patent filings.', status: 'active', score: 9 },
      { id: 'FIN-002', category: 'Financial', severity: 'low', title: 'Licensing concentration risk', description: 'Revenue concentration in 2-3 partners increases downside risk.', mitigation: 'Expand partner base and minimum payment clauses.', status: 'planned', score: 8 },
      { id: 'OPS-002', category: 'Operational', severity: 'low', title: 'Cloud HPC cost overrun', description: 'GPU-heavy workloads can exceed forecast spend without controls.', mitigation: 'Introduce spend guardrails and committed use plans.', status: 'planned', score: 6 },
    ],
  }
}

function getRoadmapData() {
  return {
    strategy: 'Strategy A - AI-Driven Drug Discovery Platform',
    total_budget_m: 500,
    phases: [
      { name: 'Foundation', years: 'Y1', color: '#4DA6FF', budget_m: 85 },
      { name: 'Validation', years: 'Y2', color: '#00C896', budget_m: 75 },
      { name: 'Expansion', years: 'Y3', color: '#7F77DD', budget_m: 115 },
      { name: 'Clinical Scale', years: 'Y4', color: '#F5A623', budget_m: 135 },
      { name: 'Harvest', years: 'Y5', color: '#00C896', budget_m: 90 },
    ],
    milestones: [
      { id: 'M01', year: 1, quarter: 'Q1', phase: 'Foundation', category: 'technology', title: 'AI platform v1.0 launch', description: 'Deploy target ID, lead generation and ADMET stack.', budget_m: 40, kpi: 'Prediction latency under 200ms' },
      { id: 'M02', year: 1, quarter: 'Q2', phase: 'Foundation', category: 'talent', title: 'Hire 80 ML scientists', description: 'Build team across chemistry, ML and regulatory science.', budget_m: 25, kpi: 'Team fully staffed' },
      { id: 'M03', year: 1, quarter: 'Q3', phase: 'Foundation', category: 'data', title: 'ChEMBL integration', description: 'Integrate 1M+ records and retrain core models.', budget_m: 15, kpi: 'AUC >= 0.88' },
      { id: 'M04', year: 1, quarter: 'Q4', phase: 'Foundation', category: 'commercial', title: 'First licensing deal', description: 'Sign first non-competing pharma partnership.', budget_m: 5, kpi: 'Deal signed' },
      { id: 'M05', year: 2, quarter: 'Q1', phase: 'Validation', category: 'pipeline', title: '3 IND candidates', description: 'Generate first three IND-ready candidates.', budget_m: 30, kpi: '3 candidates pass ADMET gate' },
      { id: 'M06', year: 2, quarter: 'Q2', phase: 'Validation', category: 'clinical', title: 'Phase 1 trial start', description: 'Initiate first AI-derived Phase 1 study.', budget_m: 40, kpi: 'First patient dosed' },
      { id: 'M07', year: 2, quarter: 'Q4', phase: 'Validation', category: 'commercial', title: 'Licensing deal #2', description: 'Onboard second enterprise partner.', budget_m: 5, kpi: '2 recurring partners' },
      { id: 'M08', year: 3, quarter: 'Q1', phase: 'Expansion', category: 'pipeline', title: 'Pipeline 8-12 programs', description: 'Scale across three therapeutic areas.', budget_m: 45, kpi: '8 active programs' },
      { id: 'M09', year: 3, quarter: 'Q2', phase: 'Expansion', category: 'financial', title: 'Break-even licensing', description: 'Licensing revenue covers platform OPEX.', budget_m: 10, kpi: 'Revenue >= OPEX' },
      { id: 'M10', year: 3, quarter: 'Q3', phase: 'Expansion', category: 'commercial', title: 'Strategic acquisition', description: 'Acquire data-rich AI biotech team.', budget_m: 60, kpi: 'Acquisition closed' },
      { id: 'M11', year: 4, quarter: 'Q1', phase: 'Clinical Scale', category: 'clinical', title: 'Phase 2 readout', description: 'Read out first efficacy results.', budget_m: 55, kpi: 'Endpoint achieved or adaptively expanded' },
      { id: 'M12', year: 4, quarter: 'Q3', phase: 'Clinical Scale', category: 'technology', title: 'GNN deployment', description: 'Upgrade to GNN core inference engine.', budget_m: 20, kpi: 'AUC >= 0.92' },
      { id: 'M13', year: 4, quarter: 'Q4', phase: 'Clinical Scale', category: 'financial', title: 'Platform ARR $80M', description: 'Reach 4+ active licensing partners.', budget_m: 0, kpi: 'ARR >= $80M' },
      { id: 'M14', year: 5, quarter: 'Q1', phase: 'Harvest', category: 'clinical', title: 'First NDA submission', description: 'Submit first NDA package with AI evidence.', budget_m: 30, kpi: 'NDA accepted for review' },
      { id: 'M15', year: 5, quarter: 'Q3', phase: 'Harvest', category: 'financial', title: 'Platform ARR $120M', description: 'Reach 6+ partner ecosystem scale.', budget_m: 0, kpi: 'ARR >= $120M' },
      { id: 'M16', year: 5, quarter: 'Q4', phase: 'Harvest', category: 'pipeline', title: '20-program pipeline', description: 'Operate 20 active programs and second NDA.', budget_m: 40, kpi: '20 active programs and 2 NDAs' },
    ],
  }
}

function getFinancialDetailData() {
  return {
    by_option: {
      ai_platform: {
        option_id: 'ai_platform',
        option_name: 'AI Platform',
        total_capex_musd: 230,
        capex_breakdown: {
          platform_build: { year_1: 70, year_2: 45, year_3: 20, year_4: 5, category_total: 140, description: 'ML platform engineering, model registry, feature store, explainability tools' },
          data_and_compute: { year_1: 18, year_2: 16, year_3: 14, year_4: 8, category_total: 56, description: 'Data lakehouses, GPU clusters, simulation engines' },
          regulatory_and_ops: { year_1: 8, year_2: 10, year_3: 9, year_4: 7, category_total: 34, description: 'CRO integrations, GxP validation, regulatory tooling' },
        },
        opex_by_function: {
          research: { year_1_opex: 12, year_2_opex: 16, year_3_opex: 19, year_5_opex: 25, headcount_year1: 15, headcount_year5: 35, description: 'PhD ML engineers and computational chemists' },
          cloud_ops: { year_1_opex: 7, year_2_opex: 9, year_3_opex: 11, year_5_opex: 13, description: 'Cloud compute, storage, security operations' },
          commercial: { year_1_opex: 5, year_2_opex: 8, year_3_opex: 12, year_5_opex: 15, headcount_year1: 4, headcount_year5: 12, description: 'Enterprise licensing and partnerships' },
        },
        annual_cashflow: {
          y1: { capex: -96, opex: 24, revenue: 20, net_cashflow: -100 },
          y2: { capex: -71, opex: 33, revenue: 48, net_cashflow: -56 },
          y3: { capex: -43, opex: 42, revenue: 96, net_cashflow: 11 },
          y4: { capex: -20, opex: 48, revenue: 165, net_cashflow: 97 },
          y5: { capex: 0, opex: 53, revenue: 238, net_cashflow: 185 },
        },
        financial_outcomes_5yr: {
          cumulative_capex_musd: 230,
          cumulative_opex_musd: 200,
          cumulative_revenue_musd: 567,
          net_cumulative_cashflow_musd: 137,
          npv_at_10pct_discount_musd: 214,
          irr_pct: 28.5,
          payback_year: 3.2,
        },
        sensitivity_tornado: {
          base_npv_musd: 214,
          top_driver: 'Platform ARR growth',
          variables: {
            platform_arr_growth: { impact_range_musd: [165, 268], sensitivity_pct_per_10pct: 19 },
            clinical_timeline: { impact_range_musd: [182, 244], sensitivity_pct_per_10pct: 11 },
          },
        },
      },
      biologics_expansion: {
        option_id: 'biologics_expansion',
        option_name: 'Biologics Expansion',
        total_capex_musd: 190,
        capex_breakdown: {
          wet_lab_scale: { year_1: 52, year_2: 36, year_3: 18, year_4: 4, category_total: 110, description: 'Antibody engineering and cell line facilities' },
          manufacturing: { year_1: 22, year_2: 19, year_3: 13, year_4: 7, category_total: 61, description: 'GMP manufacturing and fill-finish capacity' },
          quality_systems: { year_1: 4, year_2: 5, year_3: 6, year_4: 4, category_total: 19, description: 'CMC studies and regulatory dossiers' },
        },
        opex_by_function: {
          research: { year_1_opex: 11, year_2_opex: 14, year_3_opex: 17, year_5_opex: 21, headcount_year1: 12, headcount_year5: 30, description: 'Biologics discovery and clinical ops' },
          operations: { year_1_opex: 8, year_2_opex: 10, year_3_opex: 12, year_5_opex: 14, headcount_year1: 25, headcount_year5: 50, description: 'QA/QC and supply chain' },
          commercial: { year_1_opex: 4, year_2_opex: 6, year_3_opex: 8, year_5_opex: 11, description: 'Market access and launch readiness' },
        },
        annual_cashflow: {
          y1: { capex: -78, opex: 23, revenue: 15, net_cashflow: -86 },
          y2: { capex: -60, opex: 30, revenue: 34, net_cashflow: -56 },
          y3: { capex: -37, opex: 37, revenue: 74, net_cashflow: 0 },
          y4: { capex: -15, opex: 43, revenue: 121, net_cashflow: 63 },
          y5: { capex: 0, opex: 46, revenue: 171, net_cashflow: 125 },
        },
        financial_outcomes_5yr: {
          cumulative_capex_musd: 190,
          cumulative_opex_musd: 179,
          cumulative_revenue_musd: 415,
          net_cumulative_cashflow_musd: 46,
          npv_at_10pct_discount_musd: 142,
          irr_pct: 19.2,
          payback_year: 4.0,
        },
      },
      traditional_portfolio: {
        option_id: 'traditional_portfolio',
        option_name: 'Traditional Portfolio',
        total_capex_musd: 160,
        capex_breakdown: {
          program_expansion: { year_1: 41, year_2: 31, year_3: 20, year_4: 8, category_total: 100, description: 'Chemistry labs and compound libraries' },
          trial_enablement: { year_1: 19, year_2: 14, year_3: 10, year_4: 6, category_total: 49, description: 'Pilot plant and clinical support' },
          governance: { year_1: 3, year_2: 3, year_3: 3, year_4: 2, category_total: 11, description: 'Formulation and packaging systems' },
        },
        opex_by_function: {
          research: { year_1_opex: 10, year_2_opex: 12, year_3_opex: 14, year_5_opex: 17, headcount_year1: 18, headcount_year5: 28, description: 'Medicinal and analytical chemistry' },
          operations: { year_1_opex: 7, year_2_opex: 8, year_3_opex: 10, year_5_opex: 12, headcount_year1: 6, headcount_year5: 12, description: 'DMPK and toxicology' },
          commercial: { year_1_opex: 3, year_2_opex: 5, year_3_opex: 7, year_5_opex: 8, description: 'Portfolio lifecycle management' },
        },
        annual_cashflow: {
          y1: { capex: -63, opex: 20, revenue: 12, net_cashflow: -71 },
          y2: { capex: -48, opex: 25, revenue: 24, net_cashflow: -49 },
          y3: { capex: -33, opex: 31, revenue: 49, net_cashflow: -15 },
          y4: { capex: -16, opex: 36, revenue: 81, net_cashflow: 29 },
          y5: { capex: 0, opex: 37, revenue: 116, net_cashflow: 79 },
        },
        financial_outcomes_5yr: {
          cumulative_capex_musd: 160,
          cumulative_opex_musd: 149,
          cumulative_revenue_musd: 282,
          net_cumulative_cashflow_musd: -27,
          npv_at_10pct_discount_musd: 96,
          irr_pct: 14.8,
          payback_year: 4.7,
        },
      },
    },
  }
}

function getExecutiveSummaryData(history = []) {
  const baseTotal = 847 + history.length
  const basePass = 263 + history.filter((h) => h.verdict === 'PASS').length
  const baseCaution = 318 + history.filter((h) => h.verdict === 'CAUTION').length
  const baseFail = 266 + history.filter((h) => h.verdict === 'FAIL').length
  const avgProb =
    history.length > 0
      ? Number(((0.62 * 847 + history.reduce((sum, h) => sum + Number(h.probability || 0), 0)) / baseTotal).toFixed(3))
      : 0.62

  return {
    total_predictions: baseTotal,
    average_probability: avgProb,
    pass_rate: Number(((basePass / Math.max(baseTotal, 1)) * 100).toFixed(1)),
    verdict_breakdown: { PASS: basePass, CAUTION: baseCaution, FAIL: baseFail },
    daily_trend: [
      { date: 'Mon', count: 112, avg_prob: 0.58 },
      { date: 'Tue', count: 134, avg_prob: 0.61 },
      { date: 'Wed', count: 98, avg_prob: 0.64 },
      { date: 'Thu', count: 156, avg_prob: 0.59 },
      { date: 'Fri', count: 143, avg_prob: 0.67 },
      { date: 'Sat', count: 87, avg_prob: 0.63 },
      { date: 'Sun', count: 117 + history.length, avg_prob: avgProb },
    ],
    ai_advantage_years: 3.4,
    ai_cost_saving_pct: 68,
    compounds_in_pipeline: baseTotal,
    model_accuracy: 0.84,
  }
}

function getSeedHistory() {
  const now = Date.now()
  return [
    { name: 'NC-201 (EGFR)', tox: 0.22, bio: 0.78, sol: 0.72, bind: 0.84, mw: 0.45, offsetHours: 2 },
    { name: 'NC-304 (JAK2)', tox: 0.48, bio: 0.56, sol: 0.49, bind: 0.62, mw: 0.55, offsetHours: 8 },
    { name: 'NC-118 (BTK)', tox: 0.74, bio: 0.34, sol: 0.31, bind: 0.44, mw: 0.68, offsetHours: 20 },
  ].map((row, idx) => {
    const { features, response } = computePrediction({
      toxicity: row.tox,
      bioavailability: row.bio,
      solubility: row.sol,
      binding: row.bind,
      molecular_weight: row.mw,
    })
    return {
      id: `pred-seed-${idx + 1}`,
      timestamp: new Date(now - row.offsetHours * 3600 * 1000).toISOString(),
      ...features,
      probability: response.success_probability,
      verdict: response.verdict.verdict,
      warnings: response.warnings,
      tags: ['demo', 'chembl'],
      notes: 'Seeded research benchmark compound',
      compound_name: row.name,
      shap_breakdown: response.shap_breakdown,
    }
  })
}

module.exports = {
  TA_MULTIPLIERS,
  computePrediction,
  computeCounterfactual,
  getStrategyOptions,
  getMarketData,
  getStrategyMarketSizing,
  getRiskRegisterData,
  getRoadmapData,
  getFinancialDetailData,
  getExecutiveSummaryData,
  getSeedHistory,
}
