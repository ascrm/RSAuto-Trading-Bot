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
  closedTrades?: number;
  winTrades?: number;
  lossTrades?: number;
  maxConsecutiveLosses?: number;
  foldCount?: number;
  finalEquity?: number;
  initialUsdt?: number;
}

export interface OptimizerCostBreakdown {
  grossPnlUsdt: number;
  feeUsdt: number;
  slippageUsdt: number;
  fundingUsdt: number;
  netPnlUsdt: number;
  openUnrealizedPnlUsdt?: number;
  openPositionCount?: number;
}

export interface OptimizerHaltModeFold {
  foldIndex: number;
  oosReturnPct: number;
  oosMaxDdPct: number;
  oosTrades: number;
  oosProfitFactor: number;
  halted: boolean;
  triggeredHalt?: boolean;
  haltedByPrevFold?: boolean;
}

export interface OptimizerHaltModeSummary {
  label?: string;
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
  droppedTopTrades?: number;
  positiveFoldRatio?: number;
  positiveSymbolRatio?: number;
  activeSymbolRatio?: number;
  tradedSymbolCount?: number;
  totalSymbolCount?: number;
  positiveSymbolCount?: number;
  maxSymbolProfitShare?: number;
  halted?: boolean;
  haltModeComparison?: OptimizerHaltModeComparison;
}

export interface OptimizerAttributionStat {
  trades: number;
  winRatePct: number;
  netPnl: number;
  profitFactor: number;
}

export interface OptimizerNeighborhoodPoint {
  params: Record<string, number>;
  axis: string;
  tag: string;
  singleScore: number;
  oosReturnPct: number;
  oosMaxDdPct: number;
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
  regimeAttribution: Record<string, OptimizerAttributionStat>;
  symbolBreakdown: Record<string, OptimizerAttributionStat>;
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
  tradeId: string;
  sessionId?: string;
  trialId?: string;
  split?: string;
  foldIndex?: number;
  symbol: string;
  side: string;
  regime: string;
  entryTs: number;
  exitTs: number;
  holdHours: number;
  entryPrice: number;
  exitPrice: number;
  qty: number;
  notional: number;
  feeUsdt: number;
  slippageUsdt: number;
  fundingUsdt: number;
  grossPnl: number;
  netPnl: number;
  rMultiple: number;
  entryAtrPct: number;
  entryAdx: number;
  stretchAtr: number;
  entryReason: string;
  exitReason: string;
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

export interface GateResult {
  passed?: boolean;
  hardGatePassed?: boolean;
  neighborPositiveRatio?: number;
  neighborMeanScore?: number;
  compositeScore?: number;
  rejectReasons?: string[];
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

export interface SessionRiskOverride {
  riskPerTradePct?: number;
  maxConcurrentPositions?: number;
}

export interface S1FixedParamsOverride {
  dc_exit_period?: number;
  max_stretch_atr?: number;
  breakeven_r?: number;
  vol_multiplier?: number;
}

export interface SessionOverrideDiffItem {
  param: string;
  label: string;
  group: "risk" | "strategy" | string;
  defaultVal: number;
  value: number;
  unit?: string;
}

export interface SessionOverrideSpec {
  group: "risk" | "strategy" | string;
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
  isInt: boolean;
  default?: number;
  allowedZero?: boolean;
  nonzeroMin?: number;
}

export interface ProfileRecommendedRisk {
  riskPerTradePct?: number;
  maxConcurrentPositions?: number;
  leverage?: number;
  maxNotionalEquityRatio?: number;
  maxDrawdownPct?: number;
}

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
  strategies?: string[];
  timeframes?: string[];
  sampler?: string;
  dualHaltModes?: string[];
  minOosTStat?: number;
  minOosTStatByTimeframe?: Record<string, number>;
  plateauNeighbors?: number;
  holdoutRatio?: number;
  maxHoldoutOverlap?: number;
  hardGateCount?: number;
  promotionGateCount?: number;
}

export interface OptimizerMetaResponse {
  mode?: string;
  strategy: string;
  supportedTimeframes?: string[];
  tunableParamSpecs: Record<string, SearchSpaceParamSpec>;
  sessionOverrideSpecs?: Record<string, SessionOverrideSpec>;
  promotionGateRules?: Record<string, number>;
  lockedRiskInvariants: Record<string, string | number>;
  optimizerCapabilities?: OptimizerCapabilities;
  strategiesEnabled?: Record<string, boolean>;
  runtimeRiskConfig?: Record<string, number>;
  activeS1ProfileId: string;
  activeS1ProfileStatus: string;
  activeS1Params: Record<string, number>;
  defaultS1Params?: Record<string, number>;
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
  enableShort: boolean;
  initialUsdt: number;
  searchSpaceOverride?: SearchSpaceOverride;
  riskOverride?: SessionRiskOverride;
  fixedParamsOverride?: S1FixedParamsOverride;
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
  recommendedRisk?: ProfileRecommendedRisk;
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
    tradeCount?: number;
    avgSlippageRate?: number;
    consecLosses?: number;
    pf15?: number | null;
    pf20?: number | null;
    pageHinkley?: number;
    stratDdPct?: number;
    avgR?: number;
    tStat?: number | null;
  };
  baseline: {
    expectancyR?: number;
    stdR?: number;
    maxConsecutiveLosses?: number;
    assumedSlippageRate?: number;
    profitFactor?: number;
  };
  l2StreakLosses?: number;
  resetAtTs?: number;
  updatedAtTs: number;
}
