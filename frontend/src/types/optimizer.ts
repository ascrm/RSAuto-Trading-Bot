export type OptimizerSessionStatus =
  | "RUNNING"
  | "GATE_PASSED"
  | "GATE_FAILED"
  | "PROMOTED"
  | "HOLDOUT_FAILED"
  | "CANCELED"
  | "FAILED";

export interface OptimizerProgress {
  sessionId: string;
  status: OptimizerSessionStatus;
  roundIndex: number;
  maxRounds: number;
  progress: number;
  stage: string;
  bestScore?: number | null;
  bestTrialId?: string;
  ts?: number;
}

export interface OptimizerMetrics {
  totalReturnPct: number;
  annualizedReturnPct: number;
  calmarRatio?: number;
  sharpeRatio: number;
  sortinoRatio: number;
  maxDrawdownPct: number;
  winRatePct: number;
  payoffRatio?: number;
  profitFactor: number;
  expectancyR?: number;
  stdR?: number;
  tStat?: number;
  closedTrades: number;
  maxConsecutiveLosses: number;
  finalEquity?: number;
  initialUsdt?: number;
}

export interface OptimizerCostBreakdown {
  grossPnlUsdt: number;
  feeUsdt: number;
  feeShareOfGrossPct: number;
  slippageUsdt: number;
  fundingNetUsdt: number;
  netPnlUsdt: number;
  openUnrealizedPnlUsdt?: number;
  openPositionCount?: number;
}

export interface OptimizerHaltModeFold {
  foldIndex: number;
  isStartMs?: number;
  isEndMs?: number;
  oosStartMs?: number;
  oosEndMs?: number;
  isReturnPct?: number;
  oosReturnPct: number;
  oosMaxDdPct: number;
  oosTrades: number;
  oosProfitFactor: number;
  halted: boolean;
  triggeredHalt: boolean;
  haltedByPrevFold: boolean;
}

export interface OptimizerHaltModeSummary {
  label: string;
  totalReturnPct: number;
  annualizedReturnPct: number;
  maxDrawdownPct: number;
  maxSingleFoldDdPct?: number;
  profitFactor: number;
  winRatePct: number;
  expectancyR: number;
  tStat: number;
  closedTrades: number;
  positiveFoldRatio: number;
  haltedFoldIndices: number[];
  firstHaltedFoldIndex?: number | null;
  folds: OptimizerHaltModeFold[];
  oosMetrics?: OptimizerMetrics;
  costBreakdown?: OptimizerCostBreakdown;
  stress?: Omit<OptimizerStress, "haltModeComparison">;
  regimeAttribution?: OptimizerRegimeStat[];
  symbolBreakdown?: OptimizerSymbolStat[];
  equityCurve?: Array<{ ts: number; time: string; equity: number }>;
}

export interface OptimizerHaltModeComparison {
  crossFoldHalt: OptimizerHaltModeSummary;
  perFoldIndependent: OptimizerHaltModeSummary;
}

export interface OptimizerStress {
  doubleSlippageReturnPct: number;
  doubleSlippageProfitFactor: number;
  withoutTop5PctTradesReturnPct: number;
  withoutTop5PctProfitFactor: number;
  positiveFoldRatio?: number;
  positiveSymbolRatio?: number;
  maxSymbolProfitShare?: number;
  haltModeComparison?: OptimizerHaltModeComparison;
}

export interface OptimizerRegimeStat {
  regime: "UPTREND" | "DOWNTREND" | "SIDEWAYS" | string;
  trades: number;
  winRatePct: number;
  profitFactor: number;
  netPnlUsdt: number;
  lossSharePct: number;
  avgHoldHours: number;
  stopLossRatePct?: number;
}

export interface OptimizerSymbolStat {
  symbol: string;
  trades: number;
  winRatePct: number;
  netPnlUsdt: number;
  profitFactor: number;
  fundingNetUsdt: number;
  slippageUsdt: number;
  maxDrawdownUsdt: number;
}

export interface OptimizerNeighborhoodPoint {
  params: Record<string, number>;
  axis: string;
  tag: string;
  singleScore: number;
  oosReturnPct: number;
  oosMaxDdPct: number;
  closedTrades: number;
}

export interface OptimizerNeighborhood {
  centerScore?: number;
  neighborMeanScore?: number;
  neighborQ20Score?: number;
  neighborMinScore?: number;
  neighborPositiveRatio?: number;
  neighborProfitableRatio?: number;
  neighborDdPassRatio?: number;
  spikePenalty?: number;
  compositeScore?: number;
  paramSensitivity?: Record<string, { minus15Pct?: number; center?: number; plus15Pct?: number }>;
  points?: OptimizerNeighborhoodPoint[];
}

export interface OptimizerTrial {
  trialId: string;
  sessionId: string;
  roundIndex: number;
  trialKind: string;
  parentTrialId: string;
  params: Record<string, number>;
  isMetrics: OptimizerMetrics;
  oosMetrics: OptimizerMetrics;
  costBreakdown: OptimizerCostBreakdown;
  stress: OptimizerStress;
  regimeAttribution: OptimizerRegimeStat[];
  symbolBreakdown: OptimizerSymbolStat[];
  neighborhood: OptimizerNeighborhood;
  equityCurve: Array<{ ts: number; time: string; equity: number }>;
  singleScore: number | null;
  plateauScore: number | null;
  compositeScore: number | null;
  passedHardGate: boolean;
  rejectReasons: string[];
  createdAtTs: number;
}

export interface OptimizerWfaFold {
  foldIndex: number;
  isStartMs: number;
  isEndMs: number;
  oosStartMs: number;
  oosEndMs: number;
  isReturnPct: number;
  oosReturnPct: number;
  oosMaxDdPct: number;
  oosTrades: number;
  oosProfitFactor: number;
}

export interface OptimizerTrade {
  trade_id: string;
  symbol: string;
  side: string;
  regime: string;
  entry_ts: number;
  exit_ts: number;
  hold_hours: number;
  entry_price: number;
  exit_price: number;
  qty: number;
  notional: number;
  fee_usdt: number;
  slippage_usdt: number;
  funding_usdt: number;
  gross_pnl: number;
  net_pnl: number;
  r_multiple: number;
  entry_atr_pct: number;
  entry_adx: number;
  stretch_atr: number;
  entry_reason: string;
  exit_reason: string;
}

export interface OptimizerRound {
  roundIndex: number;
  searchSpace: Record<
    string,
    { label?: string; min: number; max: number; step: number; hardMin: number; hardMax: number }
  >;
  bestTrialId: string;
  bestScore: number | null;
  oosReturnPct: number | null;
  oosMaxDdPct: number | null;
  plateauScore: number | null;
  summary: string;
  createdAtTs: number;
}

export interface AiEvidenceRef {
  ref_id: string;
  ref_type: string;
  trial_id: string;
  trade_id?: string | null;
  metric_or_field: string;
  observed_value: number | string;
}

export interface AiLossAttribution {
  root_cause: string;
  affected_regime_or_symbol: string;
  loss_share_pct: number;
  supporting_evidence_ids: string[];
}

export interface AiSpaceAdjustment {
  param_name: string;
  new_min: number;
  new_max: number;
  hypothesis: string;
  supporting_evidence_ids: string[];
}

export interface OptimizerAiDecisionPayload {
  round_id: number;
  action: "REFINE_SEARCH_SPACE" | "STOP_AND_PROMOTE" | "STOP_NO_EDGE";
  diagnosis_summary: string;
  overfitting_risk_score: number;
  overfitting_signals: string[];
  loss_attribution: AiLossAttribution[];
  evidence_refs: AiEvidenceRef[];
  search_space_adjustment: AiSpaceAdjustment[];
  stop_reason?: string | null;
}

export interface OptimizerAiDecisionRecord {
  id: number;
  roundIndex: number;
  attempt: number;
  status: "PASSED" | "REJECTED" | "LLM_ERROR" | string;
  promptSummary: Record<string, unknown>;
  toolCalls: Array<{ tool: string; args: Record<string, unknown>; resultBytes: number }>;
  rawResponse: string;
  parsedDecision: Partial<OptimizerAiDecisionPayload>;
  validationErrors: string[];
  createdAtTs: number;
}

export interface GateCheckItem {
  name: string;
  passed: boolean;
  actual: string | number;
  threshold: string;
}

export interface GateResult {
  passed?: boolean;
  checks?: GateCheckItem[];
  rejectReasons?: string[];
  evaluatedTrialId?: string;
  compositeScore?: number;
  independentComparison?: Omit<GateResult, "independentComparison">;
}

export interface OptimizerHoldoutAudit {
  datasetFingerprint: string;
  sessionId: string;
  strategy: string;
  symbols: string[];
  devEndMs: number;
  holdoutEndMs: number;
  status: "SEALED" | "CONSUMED" | string;
  candidateTrialId: string;
  candidateParams: Record<string, number>;
  holdoutMetrics: Partial<OptimizerMetrics>;
  holdoutStress: Partial<OptimizerStress>;
  holdoutEquity: Array<{ ts: number; time: string; equity: number }>;
  passed: boolean;
  rejectReasons: string[];
  createdAtTs: number;
  unsealedAtTs: number | null;
}

export interface SearchSpaceRange {
  min: number;
  max: number;
}

export type SearchSpaceOverride = Record<string, SearchSpaceRange>;

export interface SearchSpaceParamSpec {
  label: string;
  isInt: boolean;
  min: number;
  max: number;
  step: number;
  hardMin: number;
  hardMax: number;
  default: number;
}

export interface SearchSpaceDiffItem {
  param: string;
  label: string;
  defaultMin: number;
  defaultMax: number;
  min: number;
  max: number;
  step: number;
  hardMin: number;
  hardMax: number;
}

export interface OptimizerCapabilities {
  supportedStrategies?: string[];
  supportedTimeframes?: string[];
  s2SwitchesAffectOptimizer?: boolean;
  enableShortFalseMeansLongOnly?: boolean;
  defaultEmbargoDays?: number;
  embargoDaysRange?: [number, number] | number[];
  minOosTStat?: number;
  warmupBars?: number;
  capitalAllocationModel?: string;
  samplingDeterminism?: string;
  plateauFormula?: string;
}

export interface OptimizerMetaResponse {
  mode?: string;
  strategy: string;
  supportedTimeframes?: string[];
  tunableParamSpecs: Record<string, SearchSpaceParamSpec>;
  lockedRiskInvariants: Record<string, string | number>;
  optimizerCapabilities?: OptimizerCapabilities;
  strategiesEnabled?: Record<string, boolean>;
  runtimeRiskConfig?: Record<string, number>;
  activeS1ProfileId: string;
  activeS1ProfileStatus: string;
  activeS1Params: Record<string, number>;
  defaultPool: string[];
}

export interface OptimizerSessionSummary {
  sessionId: string;
  strategy: string;
  timeframe: string;
  symbols: string[];
  status: OptimizerSessionStatus;
  datasetFingerprint: string;
  devStartMs: number;
  devEndMs: number;
  holdoutEndMs: number;
  currentRound: number;
  maxRounds: number;
  bestTrialId: string;
  bestScore: number | null;
  gateResult: GateResult;
  promotedProfileId: string;
  errorMessage: string;
  liveProgress?: OptimizerProgress | null;
  createdAtTs: number;
  updatedAtTs: number;
}

export interface OptimizerSessionDetail extends OptimizerSessionSummary {
  config: Record<string, unknown>;
  rounds: OptimizerRound[];
  trials: OptimizerTrial[];
  bestTrial: OptimizerTrial | null;
  wfaFolds: OptimizerWfaFold[];
  worstTrades: OptimizerTrade[];
  bestTrades?: OptimizerTrade[];
  independentWorstTrades?: OptimizerTrade[];
  independentBestTrades?: OptimizerTrade[];
  aiDecisions: OptimizerAiDecisionRecord[];
  holdoutAudit: OptimizerHoldoutAudit | null;
  activeS1Params?: Record<string, number>;
  lockedRiskInvariants?: Record<string, string | number>;
}

export interface CreateOptimizerSessionRequest {
  strategy?: string;
  symbols: string[];
  timeframe?: string;
  lookbackMonths: number;
  maxRounds: number;
  trialsPerRound: number;
  isDays: number;
  oosDays: number;
  embargoDays?: number;
  minOosTrades: number;
  useAi: boolean;
  enableShort: boolean;
  initialUsdt: number;
  searchSpaceOverride?: SearchSpaceOverride;
  threadId?: string | null;
}

export interface UnsealHoldoutResponse {
  sessionId: string;
  passed: boolean;
  rejectReasons: string[];
  holdoutMetrics: Partial<OptimizerMetrics>;
  holdoutStress: Partial<OptimizerStress>;
  holdoutEquity: Array<{ ts: number; time: string; equity: number }>;
  profile: StrategyProfile | null;
}

export interface StrategyProfile {
  profileId: string;
  strategy: string;
  version: number;
  status: "CANDIDATE" | "ACTIVE" | "TAMPERED" | string;
  integrityOk?: boolean;
  sessionId: string;
  trialId: string;
  datasetFingerprint: string;
  params: Record<string, number>;
  oosBaseline: {
    timeframe?: string;
    expectancyR: number;
    stdR: number;
    profitFactor: number;
    winRatePct: number;
    maxConsecutiveLosses: number;
    oosMaxDrawdownPct: number;
    assumedSlippageRate: number;
  };
  holdoutSummary?: {
    metrics: Partial<OptimizerMetrics>;
    stress: Partial<OptimizerStress>;
  };
  sha256: string;
  createdAtTs: number;
  activatedAtTs: number | null;
}

export interface DriftStatus {
  level: "NORMAL" | "WARN" | "REDUCED_RISK" | "PAUSED" | string;
  riskScale: number;
  strategy: string;
  mode: string;
  triggers: string[];
  metrics: {
    sampleTrades?: number;
    rolling20WinRatePct?: number;
    rolling15Pf?: number | null;
    rolling20Pf?: number | null;
    rolling20AvgR?: number;
    consecutiveLosses?: number;
    avgSlippageRate?: number;
    pageHinkleyScore?: number;
    strategyDrawdownPct?: number;
    negativeExpPValue?: number | null;
    baselinePf?: number;
    baselineMaxConsecLosses?: number;
    baselineSlippageRate?: number;
  };
  baseline: Record<string, string | number>;
  l2StreakLosses?: number;
  resetAtTs?: number;
  updatedAtTs: number;
}
