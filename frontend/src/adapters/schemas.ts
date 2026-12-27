import { z } from 'zod'

export const verdictLabelSchema = z.enum(['PASS', 'CAUTION', 'FAIL'])

export const verdictSchema = z.object({
  verdict: verdictLabelSchema,
  color: z.string(),
  score: z.number(),
})

export const confidenceBandSchema = z.object({
  p10: z.number(),
  p50: z.number(),
  p90: z.number(),
  std: z.number(),
})

export const featureKeySchema = z.enum([
  'toxicity',
  'bioavailability',
  'solubility',
  'binding',
  'molecular_weight',
])

export const shapContributionSchema = z.object({
  feature: featureKeySchema,
  value: z.number(),
  shap: z.number(),
  direction: z.enum(['positive', 'negative']),
})

export const shapBreakdownSchema = z.object({
  base_value: z.number(),
  final_prediction: z.number(),
  contributions: z.array(shapContributionSchema),
  top_driver: z.string(),
  top_direction: z.enum(['positive', 'negative']),
})

export const admetProfileSchema = z.object({
  mw_daltons: z.number(),
  logp_estimate: z.number(),
  tpsa_estimate: z.number().optional(),
  bbb_likely: z.boolean().optional(),
  herg_risk: z.boolean(),
  lipinski_pass: z.boolean(),
  drug_likeness: z.string(),
  drug_likeness_score: z.number().optional(),
  admet_warnings: z.array(z.string()).optional(),
})

export const predictionResponseSchema = z.object({
  success_probability: z.number().min(0).max(1),
  verdict: verdictSchema,
  confidence_interval: confidenceBandSchema,
  shap_breakdown: shapBreakdownSchema,
  phase_probabilities: z.record(z.string(), z.number()),
  admet: admetProfileSchema,
  warnings: z.array(z.string()),
  model_name: z.string().optional(),
})

export const counterfactualChangeSchema = z.object({
  feature: featureKeySchema,
  current: z.number(),
  suggested: z.number(),
  delta: z.number(),
  direction: z.enum(['increase', 'decrease']),
})

export const counterfactualResponseSchema = z.object({
  reachable: z.boolean().optional(),
  already_above_target: z.boolean().optional(),
  target_prob: z.number().optional(),
  achieved_prob: z.number().optional(),
  changes_required: z.array(counterfactualChangeSchema).optional(),
  recommendation: z.string().optional(),
})

export const historyRecordSchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  toxicity: z.number(),
  bioavailability: z.number(),
  solubility: z.number(),
  binding: z.number(),
  molecular_weight: z.number(),
  probability: z.number(),
  verdict: verdictLabelSchema,
  warnings: z.array(z.string()),
  tags: z.array(z.string()),
  notes: z.string(),
  compound_name: z.string(),
  shap_breakdown: shapBreakdownSchema.nullable().optional(),
})

export const historyListSchema = z.array(historyRecordSchema)

export const scenarioSchema = z.object({
  id: z.string(),
  name: z.string(),
  created_at: z.string().optional(),
  inputs: z.object({
    toxicity: z.number().optional(),
    bioavailability: z.number().optional(),
    solubility: z.number().optional(),
    binding: z.number().optional(),
    molecular_weight: z.number().optional(),
  }),
  outputs: z.record(z.string(), z.unknown()).optional(),
  tags: z.array(z.string()).optional(),
})

export const scenariosListSchema = z.array(scenarioSchema)

export const strategyOptionSchema = z.object({
  id: z.string(),
  name: z.string(),
  summary: z.string(),
  timeline_years: z.number(),
  capex_musd: z.number(),
  expected_npv_musd: z.number(),
  scientific_opportunity: z.string(),
  execution_risk: z.string(),
  regulatory_risk: z.string(),
  talent_complexity: z.string(),
  score: z.object({
    scientific_feasibility: z.number(),
    financial_sustainability: z.number(),
    market_competitiveness: z.number(),
    healthcare_impact: z.number(),
  }),
  key_risks: z.array(z.string()),
})

export const strategyOptionsResponseSchema = z.object({
  recommended: z.string(),
  recommendation_summary: z.string(),
  options: z.array(strategyOptionSchema),
})

export const strategyFeedOptionSchema = z.object({
  id: z.string(),
  name: z.string(),
  summary: z.string(),
  timeline: z.string(),
  focus: z.string(),
  confidence_pct: z.number().min(0).max(100).optional(),
})

export const strategyFeedSchema = z.object({
  options: z.array(strategyFeedOptionSchema),
})

export const analysisResponseSchema = z.object({
  betterOption: z.string(),
  rationale: z.string(),
  riskNote: z.string(),
})

export const contactResponseSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  requestStored: z.boolean().optional(),
  providerAccepted: z.boolean().optional(),
  requestType: z.enum(['contact', 'newsletter']).optional(),
  emailStatus: z.enum(['sent', 'skipped', 'failed']).optional(),
  emailDelivery: z.enum(['provider_accepted', 'skipped_unconfigured', 'provider_rejected', 'failed']).optional(),
  persistence: z.string().optional(),
})

export const competitivePlayerSchema = z.object({
  name: z.string(),
  region: z.string(),
  platform: z.number(),
  translation: z.number(),
  focus: z.string(),
})

export const competitiveLandscapeSchema = z.object({
  positioning_axes: z.object({ x: z.string(), y: z.string() }),
  players: z.array(competitivePlayerSchema),
  regional_signal: z.array(
    z.object({
      region: z.string(),
      summary: z.string(),
    })
  ),
})

export const regulatoryMilestoneSchema = z.object({
  year: z.number(),
  agency: z.string(),
  milestone: z.string(),
  impact: z.string(),
})

export const regulatoryTimelineResponseSchema = z.object({
  timeline: z.array(regulatoryMilestoneSchema),
})

export const partnershipItemSchema = z.object({
  name: z.string(),
  type: z.string(),
  rationale: z.string(),
  priority: z.string(),
})

export const partnershipsResponseSchema = z.object({
  partners: z.array(partnershipItemSchema),
})

export const roadmapPhaseSchema = z.object({
  phase: z.string(),
  window: z.string(),
  focus: z.string(),
  outcomes: z.array(z.string()),
})

export const roadmapResponseSchema = z.object({
  roadmap: z.array(roadmapPhaseSchema),
})

export const marketSizingSegmentSchema = z.object({
  segment: z.string(),
  sam_busd: z.number(),
  share_pct: z.number(),
  growth_pct: z.number(),
  priority: z.enum(['High', 'Medium', 'Low']),
  rationale: z.string(),
})

export const marketSizingAssumptionSchema = z.object({
  name: z.string(),
  value: z.string(),
  sensitivity: z.enum(['High', 'Medium', 'Low']),
})

export const marketSizingResponseSchema = z.object({
  as_of: z.string(),
  currency: z.string(),
  market: z.object({
    tam_busd: z.number(),
    sam_busd: z.number(),
    som_busd: z.number(),
    cagr_pct: z.number(),
    horizon_year: z.number(),
  }),
  segments: z.array(marketSizingSegmentSchema),
  assumptions: z.array(marketSizingAssumptionSchema),
})

export const riskRegisterItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.enum(['Data', 'Regulatory', 'Execution', 'Financial', 'Partnership']),
  option_id: z.string(),
  probability: z.number(),
  impact: z.number(),
  score: z.number(),
  owner: z.string(),
  mitigation: z.string(),
  status: z.enum(['Open', 'Mitigating', 'Monitored', 'Closed']),
  due_quarter: z.string(),
})

export const riskRegisterResponseSchema = z.object({
  updated_at: z.string(),
  items: z.array(riskRegisterItemSchema),
})

export const executiveSummaryDataSchema = z.object({
  total_predictions: z.number(),
  average_probability: z.number(),
  pass_rate: z.number(),
  verdict_breakdown: z.object({
    PASS: z.number(),
    CAUTION: z.number(),
    FAIL: z.number(),
  }),
  daily_trend: z.array(
    z.object({
      date: z.string(),
      count: z.number(),
      avg_prob: z.number().optional(),
    })
  ),
  ai_advantage_years: z.number(),
  ai_cost_saving_pct: z.number(),
  compounds_in_pipeline: z.number(),
  model_accuracy: z.number(),
})

export const marketDataResponseSchema = z.object({
  global_pharma: z.object({
    TAM_label: z.string(),
    SAM_label: z.string(),
    SOM_label: z.string(),
    cagr: z.number(),
  }),
  therapeutic_breakdown: z.array(
    z.object({
      area: z.string(),
      share_pct: z.number(),
      size_bn: z.number(),
      growth_pct: z.number(),
      color: z.string().optional(),
    })
  ),
  top_players: z
    .array(
      z.object({
        name: z.string(),
        maturity: z.number(),
        ai_level: z.number(),
        valuation_bn: z.number(),
        ta: z.string(),
      })
    )
    .optional(),
})

export const riskRegisterDataRowSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: z.string(),
  severity: z.enum(['high', 'medium', 'low']),
  description: z.string(),
  mitigation: z.string(),
  status: z.string(),
  score: z.number(),
})

export const riskRegisterDataResponseSchema = z.object({
  risks: z.array(riskRegisterDataRowSchema),
})

export const roadmapDataPhaseSchema = z.object({
  name: z.string(),
  years: z.string(),
  color: z.string(),
  budget_m: z.number(),
})

export const roadmapDataMilestoneSchema = z.object({
  id: z.string(),
  year: z.number(),
  quarter: z.string(),
  phase: z.string(),
  category: z.string(),
  title: z.string(),
  description: z.string(),
  budget_m: z.number(),
  kpi: z.string(),
})

export const roadmapDataResponseSchema = z.object({
  strategy: z.string().optional(),
  total_budget_m: z.number().optional(),
  phases: z.array(roadmapDataPhaseSchema),
  milestones: z.array(roadmapDataMilestoneSchema),
})

export const capexDetailSchema = z.object({
  year_1: z.number().optional(),
  year_2: z.number().optional(),
  year_3: z.number().optional(),
  year_4: z.number().optional(),
  category_total: z.number().optional(),
  description: z.string().optional(),
})

export const opexFunctionSchema = z.object({
  headcount_year1: z.number().optional(),
  headcount_year5: z.number().optional(),
  salary_burden_per_person_musd: z.number().optional(),
  description: z.string().optional(),
  year_1_opex: z.number().optional(),
  year_2_opex: z.number().optional(),
  year_3_opex: z.number().optional(),
  year_5_opex: z.number().optional(),
})

export const cashflowYearSchema = z.object({
  capex: z.number(),
  opex: z.number(),
  revenue: z.number(),
  net_cashflow: z.number(),
})

export const financialOutcomeSchema = z.object({
  cumulative_capex_musd: z.number(),
  cumulative_opex_musd: z.number(),
  cumulative_revenue_musd: z.number(),
  net_cumulative_cashflow_musd: z.number(),
  npv_at_10pct_discount_musd: z.number(),
  irr_pct: z.number(),
  payback_year: z.number(),
})

export const sensitivityVariableSchema = z.object({
  impact_range_musd: z.tuple([z.number(), z.number()]).optional(),
  sensitivity_pct_per_10pct: z.number().optional(),
})

export const financialDetailSchema = z.object({
  option_id: z.string(),
  option_name: z.string(),
  total_capex_musd: z.number(),
  capex_breakdown: z.record(z.string(), capexDetailSchema),
  opex_by_function: z.record(z.string(), opexFunctionSchema),
  annual_cashflow: z.record(z.string(), cashflowYearSchema),
  financial_outcomes_5yr: financialOutcomeSchema,
  sensitivity_tornado: z
    .object({
      base_npv_musd: z.number(),
      variables: z.record(z.string(), sensitivityVariableSchema),
      top_driver: z.string(),
    })
    .optional(),
})

export const financialDetailResponseSchema = z.object({
  by_option: z.record(z.string(), financialDetailSchema),
})

export const adminAnalyticsStatsSchema = z.object({
  total_predictions: z.number(),
  average_probability: z.number(),
  pass_rate: z.number(),
  verdict_breakdown: z.record(z.string(), z.number()),
  daily_volume_7d: z.array(z.object({ date: z.string(), count: z.number() })),
  predictions_today: z.number().optional(),
  predictions_yesterday: z.number().optional(),
  model_auc: z.number().optional(),
  active_sessions: z.number().optional(),
  model_version: z.string().optional(),
  features_monitored: z.number().optional(),
  database_type: z.string().optional(),
  total_users: z.number().optional(),
  audit_events_24h: z.number().optional(),
  audit_anomalies_24h: z.number().optional(),
  drift_alert_count_30d: z.number().optional(),
  latest_model: z.record(z.string(), z.unknown()).nullable().optional(),
})

export type ExecutiveSummaryData = z.infer<typeof executiveSummaryDataSchema>
export type MarketDataResponse = z.infer<typeof marketDataResponseSchema>
export type RiskRegisterDataRow = z.infer<typeof riskRegisterDataRowSchema>
export type RiskRegisterDataResponse = z.infer<typeof riskRegisterDataResponseSchema>
export type RoadmapDataResponse = z.infer<typeof roadmapDataResponseSchema>
export type FinancialDetail = z.infer<typeof financialDetailSchema>
export type FinancialDetailResponse = z.infer<typeof financialDetailResponseSchema>
export type StrategyFeedOption = z.infer<typeof strategyFeedOptionSchema>
export type AnalysisResponse = z.infer<typeof analysisResponseSchema>
export type AdminAnalyticsStats = z.infer<typeof adminAnalyticsStatsSchema>
