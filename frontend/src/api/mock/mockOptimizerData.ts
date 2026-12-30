import { eventBus } from "@/services/eventBus";
import type {
  CreateOptimizerSessionRequest,
  DriftStatus,
  OptimizerMetaResponse,
  OptimizerSessionDetail,
  OptimizerSessionSummary,
  StrategyProfile,
  UnsealHoldoutResponse,
} from "@/types/optimizer";

const now = Date.now();
const day = 86_400_000;

const MOCK_TRIAL_BASE = {
  sessionId: "opt_demo_20261227_s1",
  roundIndex: 2,
  trialKind: "SEARCH",
  parentTrialId: "",
  params: {
    dc_entry_period: 24,
    adx_threshold: 22,
    init_sl_atr_mult: 2.25,
    trailing_atr_mult: 3.0,
  },
  isMetrics: {
    totalReturnPct: 38.4,
    annualizedReturnPct: 31.2,
    calmarRatio: 2.29,
    sharpeRatio: 1.54,
    sortinoRatio: 2.11,
    maxDrawdownPct: 13.6,
    winRatePct: 39.2,
    payoffRatio: 2.16,
    profitFactor: 1.41,
    expectancyR: 0.24,
    stdR: 1.15,
    tStat: 3.72,
    closedTrades: 318,
    maxConsecutiveLosses: 7,
  },
  oosMetrics: {
    totalReturnPct: 22.4,
    annualizedReturnPct: 19.1,
    calmarRatio: 1.38,
    sharpeRatio: 1.15,
    sortinoRatio: 1.68,
    maxDrawdownPct: 13.8,
    winRatePct: 37.8,
    payoffRatio: 2.05,
    profitFactor: 1.25,
    expectancyR: 0.17,
    stdR: 1.18,
    tStat: 1.75,
    closedTrades: 148,
    maxConsecutiveLosses: 8,
    initialUsdt: 500,
    finalEquity: 612,
  },
  costBreakdown: {
    grossPnlUsdt: 218.5,
    feeUsdt: 54.2,
    slippageUsdt: 43.6,
    fundingUsdt: -8.7,
    netPnlUsdt: 112.0,
  },
  stress: {
    doubleSlippageReturnPct: 13.6,
    doubleSlippageProfitFactor: 1.14,
    withoutTop5PctTradesReturnPct: 7.8,
    withoutTop5PctProfitFactor: 1.09,
    positiveFoldRatio: 0.75,
    positiveSymbolRatio: 0.7,
    maxSymbolProfitShare: 0.28,
  },
  regimeAttribution: {
    UPTREND: { trades: 52, winRatePct: 46.2, profitFactor: 1.72, netPnl: 142.3 },
    DOWNTREND: { trades: 41, winRatePct: 41.5, profitFactor: 1.48, netPnl: 86.1 },
    SIDEWAYS: { trades: 55, winRatePct: 27.3, profitFactor: 0.61, netPnl: -116.4 },
  },
  symbolBreakdown: {
    SOLUSDT: { trades: 18, winRatePct: 44.4, netPnl: 38.4, profitFactor: 1.61 },
    ETHUSDT: { trades: 16, winRatePct: 43.8, netPnl: 31.2, profitFactor: 1.54 },
    SUIUSDT: { trades: 15, winRatePct: 40.0, netPnl: 24.5, profitFactor: 1.41 },
    BNBUSDT: { trades: 14, winRatePct: 42.9, netPnl: 19.6, profitFactor: 1.38 },
    AVAXUSDT: { trades: 16, winRatePct: 37.5, netPnl: 14.3, profitFactor: 1.24 },
    LINKUSDT: { trades: 14, winRatePct: 35.7, netPnl: 9.8, profitFactor: 1.18 },
    XRPUSDT: { trades: 17, winRatePct: 35.3, netPnl: 3.2, profitFactor: 1.07 },
    AAVEUSDT: { trades: 10, winRatePct: 30.0, netPnl: -1.8, profitFactor: 0.94 },
    ADAUSDT: { trades: 9, winRatePct: 33.3, netPnl: -4.7, profitFactor: 0.89 },
    DOGEUSDT: { trades: 19, winRatePct: 26.3, netPnl: -22.5, profitFactor: 0.76 },
  },
  neighborhood: {
    centerScore: 0.642,
    neighborMeanScore: 0.561,
    neighborQ20Score: 0.452,
    neighborMinScore: 0.412,
    neighborPositiveRatio: 0.917,
    spikePenalty: 0.041,
    compositeScore: 0.531,
    paramSensitivity: {
      dc_entry_period: { minus15Pct: 0.58, center: 0.642, plus15Pct: 0.60 },
      adx_threshold: { minus15Pct: 0.44, center: 0.642, plus15Pct: 0.62 },
      init_sl_atr_mult: { minus15Pct: 0.51, center: 0.642, plus15Pct: 0.61 },
      trailing_atr_mult: { minus15Pct: 0.56, center: 0.642, plus15Pct: 0.59 },
    },
    points: [
      { params: { dc_entry_period: 20, adx_threshold: 22, init_sl_atr_mult: 2.25, trailing_atr_mult: 3.0 }, axis: "dc_entry_period", tag: "minus15Pct", singleScore: 0.58, oosReturnPct: 19.2, oosMaxDdPct: 14.5 },
      { params: { dc_entry_period: 28, adx_threshold: 22, init_sl_atr_mult: 2.25, trailing_atr_mult: 3.0 }, axis: "dc_entry_period", tag: "plus15Pct", singleScore: 0.60, oosReturnPct: 20.5, oosMaxDdPct: 13.1 },
      { params: { dc_entry_period: 24, adx_threshold: 18, init_sl_atr_mult: 2.25, trailing_atr_mult: 3.0 }, axis: "adx_threshold", tag: "minus15Pct", singleScore: 0.44, oosReturnPct: 14.1, oosMaxDdPct: 16.4 },
      { params: { dc_entry_period: 24, adx_threshold: 26, init_sl_atr_mult: 2.25, trailing_atr_mult: 3.0 }, axis: "adx_threshold", tag: "plus15Pct", singleScore: 0.62, oosReturnPct: 21.3, oosMaxDdPct: 12.6 },
      { params: { dc_entry_period: 24, adx_threshold: 22, init_sl_atr_mult: 2.0, trailing_atr_mult: 3.0 }, axis: "init_sl_atr_mult", tag: "minus15Pct", singleScore: 0.51, oosReturnPct: 17.8, oosMaxDdPct: 15.1 },
      { params: { dc_entry_period: 24, adx_threshold: 22, init_sl_atr_mult: 2.5, trailing_atr_mult: 3.0 }, axis: "init_sl_atr_mult", tag: "plus15Pct", singleScore: 0.61, oosReturnPct: 21.0, oosMaxDdPct: 12.9 },
      { params: { dc_entry_period: 24, adx_threshold: 22, init_sl_atr_mult: 2.25, trailing_atr_mult: 2.5 }, axis: "trailing_atr_mult", tag: "minus15Pct", singleScore: 0.56, oosReturnPct: 18.6, oosMaxDdPct: 13.9 },
      { params: { dc_entry_period: 24, adx_threshold: 22, init_sl_atr_mult: 2.25, trailing_atr_mult: 3.5 }, axis: "trailing_atr_mult", tag: "plus15Pct", singleScore: 0.59, oosReturnPct: 20.1, oosMaxDdPct: 14.2 },
      { params: { dc_entry_period: 20, adx_threshold: 20, init_sl_atr_mult: 2.0, trailing_atr_mult: 2.5 }, axis: "diagonal", tag: "diag", singleScore: 0.45, oosReturnPct: 15.2, oosMaxDdPct: 16.0 },
      { params: { dc_entry_period: 28, adx_threshold: 24, init_sl_atr_mult: 2.5, trailing_atr_mult: 3.5 }, axis: "diagonal", tag: "diag", singleScore: 0.57, oosReturnPct: 19.4, oosMaxDdPct: 13.0 },
      { params: { dc_entry_period: 22, adx_threshold: 26, init_sl_atr_mult: 2.5, trailing_atr_mult: 2.75 }, axis: "diagonal", tag: "diag", singleScore: 0.54, oosReturnPct: 18.0, oosMaxDdPct: 13.5 },
      { params: { dc_entry_period: 26, adx_threshold: 20, init_sl_atr_mult: 2.0, trailing_atr_mult: 3.25 }, axis: "diagonal", tag: "diag", singleScore: 0.49, oosReturnPct: 16.1, oosMaxDdPct: 15.2 },
    ],
  },
  equityCurve: Array.from({ length: 48 }, (_, i) => {
    const wave = Math.sin(i * 0.42) * 14 + Math.cos(i * 0.19) * 8;
    const eq = 500 + i * 2.35 + wave;
    return {
      ts: now - (120 - i * 2) * day,
      time: new Date(now - (120 - i * 2) * day).toISOString().slice(0, 16).replace("T", " "),
      equity: Number(eq.toFixed(2)),
    };
  }),
  singleScore: 0.642,
  plateauScore: 0.561,
  compositeScore: 0.531,
  passedHardGate: true,
  rejectReasons: [],
  createdAtTs: now - 3600_000,
};

let mockDetail: OptimizerSessionDetail = {
  sessionId: "opt_demo_20261227_s1",
  strategy: "s1_donchian",
  timeframe: "1h",
  symbols: ["ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT", "SUIUSDT", "AVAXUSDT", "LINKUSDT", "AAVEUSDT", "ADAUSDT"],
  status: "GATE_PASSED",
  config: {
    lookbackMonths: 12,
    maxRounds: 4,
    trialsPerRound: 24,
    isDays: 90,
    oosDays: 30,
    minOosTrades: 80,
    initialUsdt: 500,
  },
  datasetFingerprint: "7e4a9b2f1c8d304e915b6a0c2d8f4419a7e2b1c5d6f0a8b3c4d5e6f7a8b9c0d1",
  devStartMs: now - 360 * day,
  devEndMs: now - 72 * day,
  holdoutEndMs: now,
  currentRound: 2,
  maxRounds: 4,
  bestTrialId: "opt_demo_r2_t018",
  bestScore: 0.531,
  gateResult: {
    passed: true,
    hardGatePassed: true,
    neighborPositiveRatio: 0.917,
    neighborMeanScore: 0.561,
    compositeScore: 0.531,
    rejectReasons: [],
  },
  promotedProfileId: "",
  errorMessage: "",
  createdAtTs: now - 7200_000,
  updatedAtTs: now - 3600_000,
  rounds: [
    {
      roundIndex: 0,
      searchSpace: {
        dc_entry_period: { label: "突破入场周期", min: 12, max: 48, step: 2, hardMin: 12, hardMax: 48 },
        adx_threshold: { label: "ADX 过滤阈值", min: 14, max: 32, step: 2, hardMin: 14, hardMax: 32 },
        init_sl_atr_mult: { label: "初始止损 ATR 倍数", min: 1.5, max: 3.5, step: 0.25, hardMin: 1.5, hardMax: 3.5 },
        trailing_atr_mult: { label: "追踪止盈 ATR 倍数", min: 1.8, max: 4.5, step: 0.25, hardMin: 1.8, hardMax: 4.5 },
      },
      bestTrialId: "opt_demo_r0_base",
      bestScore: 0.312,
      oosReturnPct: 9.4,
      oosMaxDdPct: 16.5,
      plateauScore: 0.33,
      summary: "评估 25 组参数（含默认基线）并完成 Top-5 高原检验",
      createdAtTs: now - 6800_000,
    },
    {
      roundIndex: 1,
      searchSpace: {
        dc_entry_period: { label: "突破入场周期", min: 16, max: 36, step: 2, hardMin: 12, hardMax: 48 },
        adx_threshold: { label: "ADX 过滤阈值", min: 18, max: 30, step: 2, hardMin: 14, hardMax: 32 },
        init_sl_atr_mult: { label: "初始止损 ATR 倍数", min: 1.75, max: 3.0, step: 0.25, hardMin: 1.5, hardMax: 3.5 },
        trailing_atr_mult: { label: "追踪止盈 ATR 倍数", min: 2.0, max: 4.0, step: 0.25, hardMin: 1.8, hardMax: 4.5 },
      },
      bestTrialId: "opt_demo_r1_t011",
      bestScore: 0.468,
      oosReturnPct: 18.2,
      oosMaxDdPct: 14.4,
      plateauScore: 0.495,
      summary: "第 2 轮 WFA 候选采样并完成 Top-5 高原检验",
      createdAtTs: now - 5200_000,
    },
    {
      roundIndex: 2,
      searchSpace: {
        dc_entry_period: { label: "突破入场周期", min: 20, max: 30, step: 2, hardMin: 12, hardMax: 48 },
        adx_threshold: { label: "ADX 过滤阈值", min: 20, max: 28, step: 2, hardMin: 14, hardMax: 32 },
        init_sl_atr_mult: { label: "初始止损 ATR 倍数", min: 2.0, max: 2.75, step: 0.25, hardMin: 1.5, hardMax: 3.5 },
        trailing_atr_mult: { label: "追踪止盈 ATR 倍数", min: 2.5, max: 3.5, step: 0.25, hardMin: 1.8, hardMax: 4.5 },
      },
      bestTrialId: "opt_demo_r2_t018",
      bestScore: 0.531,
      oosReturnPct: 22.4,
      oosMaxDdPct: 13.8,
      plateauScore: 0.561,
      summary: "高原稳健性收敛，进入准入门禁评审",
      createdAtTs: now - 3600_000,
    },
  ],
  trials: [
    { ...MOCK_TRIAL_BASE, trialId: "opt_demo_r2_t018" },
    {
      ...MOCK_TRIAL_BASE,
      trialId: "opt_demo_r1_t011",
      roundIndex: 1,
      params: { dc_entry_period: 22, adx_threshold: 20, init_sl_atr_mult: 2.0, trailing_atr_mult: 2.75 },
      singleScore: 0.552,
      plateauScore: 0.495,
      compositeScore: 0.468,
    },
    {
      ...MOCK_TRIAL_BASE,
      trialId: "opt_demo_r0_base",
      roundIndex: 0,
      trialKind: "BASELINE",
      params: { dc_entry_period: 20, adx_threshold: 20, init_sl_atr_mult: 2.0, trailing_atr_mult: 2.5 },
      singleScore: 0.402,
      plateauScore: 0.33,
      compositeScore: 0.312,
    },
  ],
  bestTrial: { ...MOCK_TRIAL_BASE, trialId: "opt_demo_r2_t018" },
  wfaFolds: [
    { foldIndex: 0, isStartMs: now - 340 * day, isEndMs: now - 250 * day, oosStartMs: now - 250 * day, oosEndMs: now - 220 * day, isReturnPct: 9.8, oosReturnPct: 5.4, oosMaxDdPct: 6.2, oosTrades: 36, oosProfitFactor: 1.38 },
    { foldIndex: 1, isStartMs: now - 310 * day, isEndMs: now - 220 * day, oosStartMs: now - 220 * day, oosEndMs: now - 190 * day, isReturnPct: 11.2, oosReturnPct: -2.1, oosMaxDdPct: 9.4, oosTrades: 39, oosProfitFactor: 0.89 },
    { foldIndex: 2, isStartMs: now - 280 * day, isEndMs: now - 190 * day, oosStartMs: now - 190 * day, oosEndMs: now - 160 * day, isReturnPct: 8.6, oosReturnPct: 9.2, oosMaxDdPct: 5.5, oosTrades: 34, oosProfitFactor: 1.62 },
    { foldIndex: 3, isStartMs: now - 250 * day, isEndMs: now - 160 * day, oosStartMs: now - 160 * day, oosEndMs: now - 130 * day, isReturnPct: 10.4, oosReturnPct: 8.7, oosMaxDdPct: 7.1, oosTrades: 39, oosProfitFactor: 1.44 },
  ],
  worstTrades: [
    { tradeId: "opt_demo_r2_t018_oos_f1_0014", symbol: "DOGEUSDT", side: "LONG", regime: "SIDEWAYS", entryTs: now - 208 * day, exitTs: now - 208 * day + 2 * 3600_000, holdHours: 2.0, entryPrice: 0.1642, exitPrice: 0.1591, qty: 2400, notional: 394, feeUsdt: 0.39, slippageUsdt: 0.78, fundingUsdt: -0.04, grossPnl: -12.24, netPnl: -12.67, rMultiple: -1.12, entryAtrPct: 1.82, entryAdx: 22.4, stretchAtr: 3.1, entryReason: "突破DC24高点且ADX=22.4放量", exitReason: "触发止损" },
    { tradeId: "opt_demo_r2_t018_oos_f1_0029", symbol: "ADAUSDT", side: "SHORT", regime: "SIDEWAYS", entryTs: now - 198 * day, exitTs: now - 198 * day + 3 * 3600_000, holdHours: 3.0, entryPrice: 0.621, exitPrice: 0.638, qty: 610, notional: 378, feeUsdt: 0.38, slippageUsdt: 0.75, fundingUsdt: -0.06, grossPnl: -10.37, netPnl: -10.81, rMultiple: -1.04, entryAtrPct: 1.66, entryAdx: 22.1, stretchAtr: 2.8, entryReason: "跌破DC24低点且ADX=22.1放量", exitReason: "触发止损" },
  ],
  bestTrades: [
    { tradeId: "opt_demo_r2_t018_oos_f2_0008", symbol: "SOLUSDT", side: "LONG", regime: "UPTREND", entryTs: now - 182 * day, exitTs: now - 182 * day + 38 * 3600_000, holdHours: 38.0, entryPrice: 142.5, exitPrice: 158.9, qty: 2.6, notional: 370.5, feeUsdt: 0.37, slippageUsdt: 0.59, fundingUsdt: -0.18, grossPnl: 42.64, netPnl: 41.5, rMultiple: 3.46, entryAtrPct: 2.15, entryAdx: 31.2, stretchAtr: 1.2, entryReason: "突破DC24高点且ADX=31.2放量", exitReason: "追踪止盈" },
    { tradeId: "opt_demo_r2_t018_oos_f3_0017", symbol: "ETHUSDT", side: "SHORT", regime: "DOWNTREND", entryTs: now - 146 * day, exitTs: now - 146 * day + 26 * 3600_000, holdHours: 26.0, entryPrice: 3180.0, exitPrice: 2945.0, qty: 0.12, notional: 381.6, feeUsdt: 0.38, slippageUsdt: 0.61, fundingUsdt: 0.14, grossPnl: 28.2, netPnl: 27.35, rMultiple: 2.58, entryAtrPct: 1.94, entryAdx: 28.7, stretchAtr: 1.1, entryReason: "跌破DC24低点且ADX=28.7放量", exitReason: "追踪止盈" },
  ],
  holdoutAudit: {
    datasetFingerprint: "7e4a9b2f1c8d304e915b6a0c2d8f4419a7e2b1c5d6f0a8b3c4d5e6f7a8b9c0d1",
    sessionId: "opt_demo_20261227_s1",
    strategy: "s1_donchian",
    symbols: ["ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT", "SUIUSDT", "AVAXUSDT", "LINKUSDT", "AAVEUSDT", "ADAUSDT"],
    devEndMs: now - 72 * day,
    holdoutEndMs: now,
    status: "SEALED",
    candidateTrialId: "",
    candidateParams: {},
    holdoutMetrics: {},
    holdoutStress: {},
    holdoutEquity: [],
    passed: false,
    rejectReasons: [],
    createdAtTs: now - 7200_000,
    unsealedAtTs: null,
  },
};

let mockProfiles: StrategyProfile[] = [];
const mockSessionDetails = new Map<string, OptimizerSessionDetail>();
const mockTimers = new Map<string, number[]>();

const MOCK_ACTIVE_S1_PARAMS: Record<string, number> = {
  dc_entry_period: 20,
  dc_exit_period: 10,
  ema_period: 200,
  atr_period: 14,
  adx_period: 14,
  adx_threshold: 20,
  vol_ma_period: 20,
  vol_multiplier: 1.2,
  max_stretch_atr: 8.0,
  init_sl_atr_mult: 2.0,
  min_sl_pct: 1.5,
  max_sl_pct: 5.0,
  breakeven_r: 1.5,
  trailing_atr_mult: 2.5,
  cooldown_hours: 4,
};

const MOCK_LOCKED_RISK: Record<string, string | number> = {
  leverage: 3,
  marginType: "ISOLATED",
  maxRiskPerTradePct: 2.0,
  maxNotionalEquityRatio: 0.8,
  maxConcurrentPositions: 3,
  dailyMaxLossPct: 6.0,
  maxDrawdownPct: 20.0,
  minFeeRate: 0.0005,
  minSlippageRate: 0.001,
  shortFundingBlockRate: -0.002,
  executionModel: "NEXT_BAR_OPEN",
  warmupBars: 210,
};

const MOCK_TUNABLE_SPECS: OptimizerMetaResponse["tunableParamSpecs"] = {
  dc_entry_period: {
    label: "突破入场周期",
    isInt: true,
    min: 12,
    max: 48,
    step: 2,
    hardMin: 12,
    hardMax: 48,
    default: 20,
  },
  adx_threshold: {
    label: "ADX 过滤阈值",
    isInt: false,
    min: 14,
    max: 32,
    step: 2,
    hardMin: 14,
    hardMax: 32,
    default: 20,
  },
  init_sl_atr_mult: {
    label: "初始止损 ATR 倍数",
    isInt: false,
    min: 1.5,
    max: 3.5,
    step: 0.25,
    hardMin: 1.5,
    hardMax: 3.5,
    default: 2.0,
  },
  trailing_atr_mult: {
    label: "追踪止盈 ATR 倍数",
    isInt: false,
    min: 1.8,
    max: 4.5,
    step: 0.25,
    hardMin: 1.8,
    hardMax: 4.5,
    default: 2.5,
  },
};

function ensureMockStore(): void {
  if (!mockSessionDetails.has(mockDetail.sessionId)) {
    mockSessionDetails.set(mockDetail.sessionId, {
      ...mockDetail,
      activeS1Params: { ...MOCK_ACTIVE_S1_PARAMS },
      lockedRiskInvariants: { ...MOCK_LOCKED_RISK },
    });
  }
}

let mockProfileSeq = 1;
let mockActiveProfileId = "";
let mockActiveS1Params: Record<string, number> = { ...MOCK_ACTIVE_S1_PARAMS };
let mockDriftState: DriftStatus = {
  level: "NORMAL",
  riskScale: 1.0,
  strategy: "s1_donchian",
  mode: "PAPER",
  triggers: [],
  metrics: {
    tradeCount: 12,
    avgSlippageRate: 0.0009,
    consecLosses: 2,
    pf15: 1.32,
    pf20: 1.32,
    pageHinkley: 1.12,
    stratDdPct: 4.8,
    avgR: 0.19,
    tStat: 0.92,
  },
  baseline: {
    expectancyR: 0.17,
    stdR: 1.18,
    maxConsecutiveLosses: 8,
    assumedSlippageRate: 0.001,
    profitFactor: 1.25,
  },
  updatedAtTs: Date.now(),
};

export function getMockOptimizerMeta(): OptimizerMetaResponse {
  return {
    mode: "PAPER",
    strategy: "s1_donchian",
    supportedTimeframes: ["1h", "4h"],
    tunableParamSpecs: { ...MOCK_TUNABLE_SPECS },
    lockedRiskInvariants: { ...MOCK_LOCKED_RISK },
    optimizerCapabilities: {
      strategies: ["s1_donchian"],
      timeframes: ["1h", "4h"],
      sampler: "pure_rust_lhs_tpe",
      dualHaltModes: ["crossFoldHalt", "perFoldIndependent"],
      minOosTStat: 1.5,
      plateauNeighbors: 12,
      holdoutRatio: 0.2,
      maxHoldoutOverlap: 0.5,
      hardGateCount: 9,
      promotionGateCount: 12,
    },
    strategiesEnabled: {
      s1_donchian: true,
      s2a_squeeze_long: false,
      s2b_exhaustion_short: false,
    },
    runtimeRiskConfig: {
      leverage: 3,
      riskPerTradePct: 2.0,
      maxNotionalEquityRatio: 0.8,
      maxConcurrentPositions: 3,
      dailyMaxLossPct: 6.0,
      maxDrawdownPct: 20.0,
      feeRate: 0.0005,
      slippageRate: 0.001,
    },
    activeS1ProfileId: mockActiveProfileId,
    activeS1ProfileStatus: mockActiveProfileId ? "ACTIVE" : "DEFAULT",
    activeS1Params: { ...mockActiveS1Params },
    defaultS1Params: {
      ema_period: 200,
      dc_entry_period: 20,
      dc_exit_period: 0,
      atr_period: 14,
      adx_period: 14,
      adx_threshold: 20,
      vol_ma_period: 20,
      vol_multiplier: 1.2,
      max_stretch_atr: 8.0,
      init_sl_atr_mult: 2.0,
      min_sl_pct: 1.5,
      max_sl_pct: 8.0,
      breakeven_r: 1.5,
      trailing_atr_mult: 2.5,
      cooldown_hours: 4.0,
    },
    defaultPool: ["ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT", "SUIUSDT"],
  };
}

export function getMockOptimizerSessions(): OptimizerSessionSummary[] {
  ensureMockStore();
  return Array.from(mockSessionDetails.values())
    .sort((a, b) => b.createdAtTs - a.createdAtTs)
    .map((d) => {
      const {
        rounds: _r,
        trials: _t,
        bestTrial: _b,
        wfaFolds: _w,
        worstTrades: _wt,
        bestTrades: _bt,
        holdoutAudit: _h,
        config: _c,
        activeS1Params: _ap,
        lockedRiskInvariants: _lr,
        ...summary
      } = d;
      void _r; void _t; void _b; void _w; void _wt; void _bt; void _h; void _c; void _ap; void _lr;
      return summary;
    });
}

export function getMockOptimizerDetail(sessionId: string): OptimizerSessionDetail {
  ensureMockStore();
  return mockSessionDetails.get(sessionId) ?? mockSessionDetails.get(mockDetail.sessionId) ?? mockDetail;
}

export function cancelMockOptimizerSession(sessionId: string): { canceled: boolean } {
  const timers = mockTimers.get(sessionId);
  if (timers) {
    for (const tid of timers) window.clearTimeout(tid);
    mockTimers.delete(sessionId);
  }
  const existing = mockSessionDetails.get(sessionId);
  if (!existing || existing.status !== "RUNNING") return { canceled: false };
  mockSessionDetails.set(sessionId, {
    ...existing,
    status: "CANCELED",
    errorMessage: "用户手动取消",
    liveProgress: null,
    updatedAtTs: Date.now(),
  });
  eventBus.emit("optimizer:progress", {
    sessionId,
    status: "CANCELED",
    roundIndex: existing.currentRound,
    maxRounds: existing.maxRounds,
    progress: 0,
    stage: "已取消",
    ts: Date.now(),
  });
  return { canceled: true };
}

export function deleteMockOptimizerSession(sessionId: string): { deleted: boolean; sessionId: string } {
  ensureMockStore();
  const existing = mockSessionDetails.get(sessionId);
  if (!existing) throw new Error(`未找到优化会话: ${sessionId}`);
  if (existing.status === "RUNNING") {
    throw new Error("优化任务正在运行中，请先取消任务后再删除");
  }
  const timers = mockTimers.get(sessionId);
  if (timers) {
    for (const tid of timers) window.clearTimeout(tid);
    mockTimers.delete(sessionId);
  }
  mockSessionDetails.delete(sessionId);
  return { deleted: true, sessionId };
}

export function createMockOptimizerSession(req: CreateOptimizerSessionRequest): { sessionId: string; status: string } {
  ensureMockStore();
  const createdTs = Date.now();
  const newId = `opt_mock_${new Date(createdTs).toISOString().replace(/\D/g, "").slice(0, 14)}`;
  const maxRounds = req.maxRounds || 3;
  const created: OptimizerSessionDetail = {
    ...mockDetail,
    sessionId: newId,
    timeframe: req.timeframe || "1h",
    symbols: req.symbols,
    maxRounds,
    currentRound: 0,
    status: "RUNNING",
    config: { ...req },
    createdAtTs: createdTs,
    updatedAtTs: createdTs,
    activeS1Params: { ...MOCK_ACTIVE_S1_PARAMS },
    lockedRiskInvariants: { ...MOCK_LOCKED_RISK },
    liveProgress: {
      sessionId: newId,
      status: "RUNNING",
      roundIndex: 0,
      maxRounds,
      progress: 8,
      stage: "Mock：正在同步历史 K 线与资金费率...",
      bestScore: null,
      ts: createdTs,
    },
    holdoutAudit: mockDetail.holdoutAudit
      ? { ...mockDetail.holdoutAudit, sessionId: newId, status: "SEALED", passed: false, unsealedAtTs: null }
      : null,
  };
  mockSessionDetails.set(newId, created);
  mockDetail = created;

  const steps: Array<{ delay: number; round: number; progress: number; stage: string; score: number | null }> = [
    { delay: 400, round: 0, progress: 22, stage: `第 1/${maxRounds} 轮 WFA 搜索与高原采样...`, score: 0.312 },
    { delay: 1400, round: 1, progress: 56, stage: `第 2/${maxRounds} 轮 WFA 候选评估与高原采样...`, score: 0.468 },
    { delay: 2400, round: Math.max(0, maxRounds - 1), progress: 84, stage: `第 ${maxRounds}/${maxRounds} 轮 Top-5 邻域稳健性评估...`, score: 0.531 },
  ];
  const timerIds: number[] = [];
  for (const st of steps) {
    const tid = window.setTimeout(() => {
      const cur = mockSessionDetails.get(newId);
      if (!cur || cur.status !== "RUNNING") return;
      const prog = {
        sessionId: newId,
        status: "RUNNING" as const,
        roundIndex: st.round,
        maxRounds,
        progress: st.progress,
        stage: st.stage,
        bestScore: st.score,
        bestTrialId: "opt_demo_r2_t018",
        ts: Date.now(),
      };
      mockSessionDetails.set(newId, { ...cur, currentRound: st.round, bestScore: st.score, liveProgress: prog, updatedAtTs: Date.now() });
      eventBus.emit("optimizer:progress", prog);
    }, st.delay);
    timerIds.push(tid);
  }
  const finishTid = window.setTimeout(() => {
    const cur = mockSessionDetails.get(newId);
    if (!cur || cur.status !== "RUNNING") return;
    mockTimers.delete(newId);
    mockSessionDetails.set(newId, {
      ...cur,
      status: "GATE_PASSED",
      currentRound: maxRounds,
      bestScore: 0.531,
      liveProgress: null,
      updatedAtTs: Date.now(),
    });
    eventBus.emit("optimizer:progress", {
      sessionId: newId,
      status: "GATE_PASSED",
      roundIndex: maxRounds,
      maxRounds,
      progress: 100,
      stage: "准入门禁通过，等待人工触发一次性盲测解封",
      bestScore: 0.531,
      bestTrialId: "opt_demo_r2_t018",
      ts: Date.now(),
    });
  }, 3400);
  timerIds.push(finishTid);
  mockTimers.set(newId, timerIds);

  return { sessionId: newId, status: "RUNNING" };
}

export function unsealMockHoldout(sessionId?: string): UnsealHoldoutResponse {
  ensureMockStore();
  const target = (sessionId ? mockSessionDetails.get(sessionId) : undefined) ?? mockDetail;
  const hoMetrics = { totalReturnPct: 8.6, annualizedReturnPct: 21.4, maxDrawdownPct: 9.2, profitFactor: 1.29, sharpeRatio: 1.18, winRatePct: 38.9, closedTrades: 42 };
  const hoStress = { doubleSlippageReturnPct: 4.8, doubleSlippageProfitFactor: 1.13, withoutTop5PctTradesReturnPct: 2.9, withoutTop5PctProfitFactor: 1.07 };
  const profile: StrategyProfile = {
    profileId: `s1_donchian_${Date.now()}_demo${String(mockProfileSeq++).padStart(2, "0")}`,
    strategy: "s1_donchian",
    version: 1,
    status: "CANDIDATE",
    integrityOk: true,
    sessionId: target.sessionId,
    trialId: target.bestTrialId,
    datasetFingerprint: target.datasetFingerprint,
    params: { dc_entry_period: 24, adx_threshold: 22, init_sl_atr_mult: 2.25, trailing_atr_mult: 3.0, ema_period: 200 },
    oosBaseline: { expectancyR: 0.17, stdR: 1.18, profitFactor: 1.25, winRatePct: 37.8, maxConsecutiveLosses: 8, oosMaxDrawdownPct: 13.8, assumedSlippageRate: 0.001 },
    holdoutSummary: { metrics: hoMetrics, stress: hoStress },
    sha256: "b2c4e6f8a0d1928374655647382910abcdef1234567890abcdef1234567890ab",
    createdAtTs: Date.now(),
    activatedAtTs: null,
  };
  mockProfiles = [profile, ...mockProfiles];
  const updated: OptimizerSessionDetail = {
    ...target,
    status: "PROMOTED",
    promotedProfileId: profile.profileId,
    holdoutAudit: target.holdoutAudit
      ? {
          ...target.holdoutAudit,
          status: "CONSUMED",
          passed: true,
          candidateTrialId: target.bestTrialId,
          candidateParams: target.bestTrial?.params ?? {},
          holdoutMetrics: hoMetrics,
          holdoutStress: hoStress,
          unsealedAtTs: Date.now(),
        }
      : null,
  };
  mockSessionDetails.set(updated.sessionId, updated);
  if (mockDetail.sessionId === updated.sessionId) {
    mockDetail = updated;
  }
  return {
    sessionId: updated.sessionId,
    passed: true,
    rejectReasons: [],
    holdoutMetrics: hoMetrics,
    holdoutStress: hoStress,
    holdoutEquity: updated.bestTrial?.equityCurve ?? [],
    profile,
  };
}

export function getMockStrategyProfiles(): StrategyProfile[] {
  return mockProfiles.map((p) => ({ ...p }));
}

export function activateMockStrategyProfile(
  profileId: string
): { profile: StrategyProfile; engineSynced: boolean; syncWarning: string } {
  const found = mockProfiles.find((p) => p.profileId === profileId);
  if (!found) throw new Error("未找到 Mock 参数包");
  const activatedAtTs = Date.now();
  mockProfiles = mockProfiles.map((p) => {
    if (p.profileId === profileId) {
      return { ...p, status: "ACTIVE", activatedAtTs };
    }
    if (p.status === "ACTIVE") {
      return { ...p, status: "CANDIDATE" };
    }
    return p;
  });
  mockActiveProfileId = profileId;
  mockActiveS1Params = { ...found.params };
  const activated: StrategyProfile = { ...found, status: "ACTIVE", activatedAtTs };
  return { profile: activated, engineSynced: true, syncWarning: "" };
}

export function getMockDriftStatus(): DriftStatus {
  return {
    ...mockDriftState,
    triggers: [...mockDriftState.triggers],
    metrics: { ...mockDriftState.metrics },
    baseline: { ...mockDriftState.baseline },
  };
}

export function resetMockDriftStatus(): DriftStatus {
  mockDriftState = {
    ...mockDriftState,
    level: "NORMAL",
    riskScale: 1.0,
    triggers: [],
    updatedAtTs: Date.now(),
  };
  return getMockDriftStatus();
}
