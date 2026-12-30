import type { KLineBar, KLineInterval, MarketType, SignalMarker } from "./market";

export interface BacktestStrategyParam {
  key: string;
  label: string;
  type: "select" | "number" | "boolean";
  options?: Array<string | number>;
  min?: number;
  max?: number;
  default: string | number | boolean;
}

export interface BacktestStrategyTerm {
  term: string;
  desc: string;
}

export interface BacktestStrategyMeta {
  id: string;
  name: string;
  timeframe: string;
  markets: string[];
  summary: string;
  paramsSchema: BacktestStrategyParam[];
  terms: BacktestStrategyTerm[];
}

export interface S1BacktestParams {
  emaPeriod: number;
  dcEntryPeriod: number;
  dcExitPeriod: number;
  atrPeriod: number;
  adxPeriod: number;
  adxThreshold: number;
  volMaPeriod: number;
  volMultiplier: number;
  maxStretchAtr: number;
  initSlAtrMult: number;
  minSlPct: number;
  maxSlPct: number;
  breakevenR: number;
  trailingAtrMult: number;
  cooldownHours: number;
}

export interface S2BacktestParams {
  atrPeriod: number;
  minQuoteVolume24h: number;
  s2aOi15mMinPct: number;
  s2aOi1hMinPct: number;
  s2aGainMinPct: number;
  s2aGainMaxPct: number;
  s2aBreakoutLookback: number;
  s2aTakerRatioMin: number;
  s2aFundingMaxPct: number;
  s2aSlAtrMult: number;
  s2aMinSlPct: number;
  s2aMaxSlPct: number;
  s2aTrailingActPct: number;
  s2aTrailingCallbackPct: number;
  s2aOiExitDropPct: number;
  s2aOiExitMinProfitPct: number;
  s2aMaxHoldHours: number;
  s2aTimeStopMinProfitPct: number;
  s2bChange24hMinPct: number;
  s2bStallBars: number;
  s2bBreakLowLookback: number;
  s2bDropMinPct: number;
  s2bDropMaxPct: number;
  s2bOiDropMinPct: number;
  s2bTakerRatioMax: number;
  s2bFundingMinPct: number;
  s2bSlAtrMult: number;
  s2bMaxSlPct: number;
  s2bPartialR: number;
  s2bPartialRatioPct: number;
  s2bTrailingActPct: number;
  s2bTrailingCallbackPct: number;
  s2bMaxHoldHours: number;
  s2bTimeStopMinProfitPct: number;
  s2bCooldownHours: number;
}

export interface BacktestConfig {
  strategy: string;
  symbol: string;
  market: MarketType;
  timeframe: KLineInterval;
  limit: number;
  days: number;
  initialUsdt: number;
  feeRate?: number;
  slippageRate?: number;
  leverage?: number;
  riskPerTradePct?: number;
  maxNotionalEquityRatio?: number;
  enableDrawdownGuard?: boolean;
  dailyMaxLossPct?: number;
  maxDrawdownPct?: number;
  shortFundingBlockPct?: number;
  enableShort: boolean;
  enable2a: boolean;
  enable2b: boolean;
  s1Params?: Partial<S1BacktestParams>;
  s2Params?: Partial<S2BacktestParams>;
  startTs?: number;
  endTs?: number;
}

export interface BacktestMetrics {
  initialUsdt: number;
  finalEquity: number;
  totalReturnPct: number;
  annualizedReturnPct: number;
  buyAndHoldPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  winRatePct: number;
  profitFactor: number;
  maxConsecutiveLosses: number;
  tradeCount: number;
  closedTrades: number;
  winTrades: number;
  lossTrades: number;
  totalFees: number;
  slippageLoss: number;
  fundingPnl: number;
  barCount: number;
  startTime: string;
  endTime: string;
  oiPoints?: number | null;
  ratioPoints?: number | null;
}

export interface EquityPoint {
  ts: number;
  time: string;
  equity: number;
  benchmark?: number | null;
}

export interface DrawdownPoint {
  ts: number;
  time: string;
  drawdownPct: number;
}

export interface MonthlyReturn {
  month: string;
  returnPct: number;
}

export interface PnlBucket {
  range: string;
  count: number;
}

export interface HoldingPoint {
  hours: number;
  pnl: number;
  side: string;
}

export interface BacktestTradeRecord {
  ts: number;
  time: string;
  side: string;
  price: number;
  amount: number;
  cost: number;
  fee: number;
  pnl: number | null;
  reason: string;
}

export interface BacktestResult {
  runId: string;
  jobId: string;
  status: "RUNNING" | "DONE" | "CANCELED" | "FAILED";
  config: Partial<BacktestConfig>;
  metrics: BacktestMetrics;
  klines: KLineBar[];
  markers: SignalMarker[];
  equityCurve: EquityPoint[];
  drawdownCurve: DrawdownPoint[];
  monthlyReturns: MonthlyReturn[];
  pnlDistribution: PnlBucket[];
  holdingScatter: HoldingPoint[];
  trades: BacktestTradeRecord[];
  note: string;
  createdAtTs: number;
}

export interface BacktestHistoryItem {
  runId: string;
  strategy: string;
  symbol: string;
  market: MarketType;
  timeframe: KLineInterval;
  config: Partial<BacktestConfig>;
  metrics: BacktestMetrics;
  createdAtTs: number;
}

export interface BacktestProgress {
  jobId: string;
  progress: number;
  stage: string;
  status: "RUNNING" | "DONE" | "CANCELED" | "FAILED";
}

export interface SyncS2ArchiveResponse {
  symbol: string;
  days: number;
  oiRowsAdded: number;
  ratioRowsAdded: number;
}

export interface MultiSymbolBacktestRequest {
  strategy: string;
  symbols: string[];
  market: MarketType;
  timeframe: KLineInterval;
  days: number;
  initialUsdt: number;
  feeRate?: number;
  slippageRate?: number;
  leverage?: number;
  riskPerTradePct?: number;
  maxNotionalEquityRatio?: number;
  enableDrawdownGuard?: boolean;
  dailyMaxLossPct?: number;
  maxDrawdownPct?: number;
  shortFundingBlockPct?: number;
  enableShort: boolean;
  enable2a: boolean;
  enable2b: boolean;
  s1Params?: Partial<S1BacktestParams>;
  s2Params?: Partial<S2BacktestParams>;
}

export interface MultiSymbolBacktestItem {
  symbol: string;
  ok: boolean;
  error?: string;
  totalReturnPct?: number;
  buyAndHoldPct?: number;
  maxDrawdownPct?: number;
  winRatePct?: number;
  profitFactor?: number;
  tradeCount?: number;
  finalEquity?: number;
  totalFees?: number;
  slippageLoss?: number;
}

export interface MultiSymbolBacktestResponse {
  strategy: string;
  market: MarketType;
  timeframe: KLineInterval;
  days: number;
  initialUsdt: number;
  items: MultiSymbolBacktestItem[];
  summary: {
    symbolCount: number;
    profitableCount: number;
    avgReturnPct: number;
    avgMaxDrawdownPct: number;
    avgWinRatePct: number;
    totalTrades: number;
  };
}
