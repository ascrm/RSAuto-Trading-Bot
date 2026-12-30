export interface ProfileRecommendedRisk {
  riskPerTradePct?: number;
  maxConcurrentPositions?: number;
  leverage?: number;
  maxNotionalEquityRatio?: number;
  maxDrawdownPct?: number;
}

export interface OptimizerMetaResponse {
  mode?: string;
  strategiesEnabled?: Record<string, boolean>;
  runtimeRiskConfig?: Record<string, number>;
  activeS1ProfileId: string;
  activeS1ProfileStatus: string;
  activeS1Params: Record<string, number>;
  defaultS1Params?: Record<string, number>;
  activeS2ProfileId?: string;
  activeS2ProfileStatus?: string;
  activeS2Params?: Record<string, number>;
  defaultS2Params?: Record<string, number>;
  defaultPool: string[];
}

export interface ApplyDirectProfileRequest {
  strategy: string;
  timeframe: string;
  name?: string;
  params: Record<string, number>;
  source: string;
  sessionId?: string;
  trialId?: string;
  note?: string;
  metrics?: Record<string, unknown>;
  recommendedRisk?: Record<string, unknown>;
  syncRiskToAccount?: boolean;
  riskSettings?: Record<string, unknown>;
  activateNow?: boolean;
  confirmLive?: boolean;
}

export interface ApplyDirectProfileResponse {
  profile: StrategyProfile;
  engineSynced: boolean;
  syncWarning: string;
  mode: string;
  activated: boolean;
}

export interface StrategyProfileMetrics {
  totalReturnPct?: number;
  maxDrawdownPct?: number;
  winRatePct?: number;
  profitFactor?: number;
  tradeCount?: number;
  closedTrades?: number;
  [key: string]: unknown;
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
    name?: string;
    source?: string;
    note?: string;
    recommendedRisk?: ProfileRecommendedRisk;
    metrics: StrategyProfileMetrics;
    stress: Record<string, unknown>;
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
