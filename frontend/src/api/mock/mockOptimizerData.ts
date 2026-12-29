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
    feeShareOfGrossPct: 24.8,
    slippageUsdt: 43.6,
    fundingNetUsdt: -8.7,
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
  regimeAttribution: [
    { regime: "UPTREND", trades: 52, winRatePct: 46.2, profitFactor: 1.72, netPnlUsdt: 142.3, lossSharePct: 18.4, avgHoldHours: 31.5, stopLossRatePct: 42.3 },
    { regime: "DOWNTREND", trades: 41, winRatePct: 41.5, profitFactor: 1.48, netPnlUsdt: 86.1, lossSharePct: 21.2, avgHoldHours: 24.8, stopLossRatePct: 48.8 },
    { regime: "SIDEWAYS", trades: 55, winRatePct: 27.3, profitFactor: 0.61, netPnlUsdt: -116.4, lossSharePct: 60.4, avgHoldHours: 7.2, stopLossRatePct: 74.5 },
  ],
  symbolBreakdown: [
    { symbol: "SOLUSDT", trades: 18, winRatePct: 44.4, netPnlUsdt: 38.4, profitFactor: 1.61, fundingNetUsdt: -1.4, slippageUsdt: 4.5, maxDrawdownUsdt: 22.1 },
    { symbol: "ETHUSDT", trades: 16, winRatePct: 43.8, netPnlUsdt: 31.2, profitFactor: 1.54, fundingNetUsdt: -1.2, slippageUsdt: 4.1, maxDrawdownUsdt: 18.7 },
    { symbol: "SUIUSDT", trades: 15, winRatePct: 40.0, netPnlUsdt: 24.5, profitFactor: 1.41, fundingNetUsdt: -0.9, slippageUsdt: 4.8, maxDrawdownUsdt: 26.4 },
    { symbol: "BNBUSDT", trades: 14, winRatePct: 42.9, netPnlUsdt: 19.6, profitFactor: 1.38, fundingNetUsdt: -0.8, slippageUsdt: 3.4, maxDrawdownUsdt: 16.0 },
    { symbol: "AVAXUSDT", trades: 16, winRatePct: 37.5, netPnlUsdt: 14.3, profitFactor: 1.24, fundingNetUsdt: -0.9, slippageUsdt: 4.9, maxDrawdownUsdt: 24.5 },
    { symbol: "LINKUSDT", trades: 14, winRatePct: 35.7, netPnlUsdt: 9.8, profitFactor: 1.18, fundingNetUsdt: -0.7, slippageUsdt: 3.9, maxDrawdownUsdt: 21.2 },
    { symbol: "XRPUSDT", trades: 17, winRatePct: 35.3, netPnlUsdt: 3.2, profitFactor: 1.07, fundingNetUsdt: -1.1, slippageUsdt: 4.4, maxDrawdownUsdt: 27.9 },
    { symbol: "AAVEUSDT", trades: 10, winRatePct: 30.0, netPnlUsdt: -1.8, profitFactor: 0.94, fundingNetUsdt: -0.4, slippageUsdt: 3.2, maxDrawdownUsdt: 19.5 },
    { symbol: "ADAUSDT", trades: 9, winRatePct: 33.3, netPnlUsdt: -4.7, profitFactor: 0.89, fundingNetUsdt: -0.5, slippageUsdt: 4.2, maxDrawdownUsdt: 25.0 },
    { symbol: "DOGEUSDT", trades: 19, winRatePct: 26.3, netPnlUsdt: -22.5, profitFactor: 0.76, fundingNetUsdt: -0.8, slippageUsdt: 6.2, maxDrawdownUsdt: 36.2 },
  ],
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
      { params: { dc_entry_period: 20, adx_threshold: 22, init_sl_atr_mult: 2.25, trailing_atr_mult: 3.0 }, axis: "dc_entry_period", tag: "minus15Pct", singleScore: 0.58, oosReturnPct: 19.2, oosMaxDdPct: 14.5, closedTrades: 164 },
      { params: { dc_entry_period: 28, adx_threshold: 22, init_sl_atr_mult: 2.25, trailing_atr_mult: 3.0 }, axis: "dc_entry_period", tag: "plus15Pct", singleScore: 0.60, oosReturnPct: 20.5, oosMaxDdPct: 13.1, closedTrades: 132 },
      { params: { dc_entry_period: 24, adx_threshold: 18, init_sl_atr_mult: 2.25, trailing_atr_mult: 3.0 }, axis: "adx_threshold", tag: "minus15Pct", singleScore: 0.44, oosReturnPct: 14.1, oosMaxDdPct: 16.4, closedTrades: 189 },
      { params: { dc_entry_period: 24, adx_threshold: 26, init_sl_atr_mult: 2.25, trailing_atr_mult: 3.0 }, axis: "adx_threshold", tag: "plus15Pct", singleScore: 0.62, oosReturnPct: 21.3, oosMaxDdPct: 12.6, closedTrades: 118 },
      { params: { dc_entry_period: 24, adx_threshold: 22, init_sl_atr_mult: 2.0, trailing_atr_mult: 3.0 }, axis: "init_sl_atr_mult", tag: "minus15Pct", singleScore: 0.51, oosReturnPct: 17.8, oosMaxDdPct: 15.1, closedTrades: 155 },
      { params: { dc_entry_period: 24, adx_threshold: 22, init_sl_atr_mult: 2.5, trailing_atr_mult: 3.0 }, axis: "init_sl_atr_mult", tag: "plus15Pct", singleScore: 0.61, oosReturnPct: 21.0, oosMaxDdPct: 12.9, closedTrades: 142 },
      { params: { dc_entry_period: 24, adx_threshold: 22, init_sl_atr_mult: 2.25, trailing_atr_mult: 2.5 }, axis: "trailing_atr_mult", tag: "minus15Pct", singleScore: 0.56, oosReturnPct: 18.6, oosMaxDdPct: 13.9, closedTrades: 152 },
      { params: { dc_entry_period: 24, adx_threshold: 22, init_sl_atr_mult: 2.25, trailing_atr_mult: 3.5 }, axis: "trailing_atr_mult", tag: "plus15Pct", singleScore: 0.59, oosReturnPct: 20.1, oosMaxDdPct: 14.2, closedTrades: 141 },
      { params: { dc_entry_period: 20, adx_threshold: 20, init_sl_atr_mult: 2.0, trailing_atr_mult: 2.5 }, axis: "diagonal", tag: "diag", singleScore: 0.45, oosReturnPct: 15.2, oosMaxDdPct: 16.0, closedTrades: 176 },
      { params: { dc_entry_period: 28, adx_threshold: 24, init_sl_atr_mult: 2.5, trailing_atr_mult: 3.5 }, axis: "diagonal", tag: "diag", singleScore: 0.57, oosReturnPct: 19.4, oosMaxDdPct: 13.0, closedTrades: 124 },
      { params: { dc_entry_period: 22, adx_threshold: 26, init_sl_atr_mult: 2.5, trailing_atr_mult: 2.75 }, axis: "diagonal", tag: "diag", singleScore: 0.54, oosReturnPct: 18.0, oosMaxDdPct: 13.5, closedTrades: 129 },
      { params: { dc_entry_period: 26, adx_threshold: 20, init_sl_atr_mult: 2.0, trailing_atr_mult: 3.25 }, axis: "diagonal", tag: "diag", singleScore: 0.49, oosReturnPct: 16.1, oosMaxDdPct: 15.2, closedTrades: 151 },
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
    useAi: true,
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
    evaluatedTrialId: "opt_demo_r2_t018",
    compositeScore: 0.531,
    rejectReasons: [],
    checks: [
      { name: "OOS 最小成交笔数", passed: true, actual: 148, threshold: ">= 80" },
      { name: "OOS 期望 t 检验", passed: true, actual: "t=1.75", threshold: ">= 1.50" },
      { name: "OOS 最大回撤红线", passed: true, actual: "13.80%", threshold: "<= 18.0%" },
      { name: "盈利 Fold 占比", passed: true, actual: "75.0%", threshold: ">= 60%" },
      { name: "正收益币种占比", passed: true, actual: "70.0%", threshold: ">= 60%" },
      { name: "单币最大盈利占比", passed: true, actual: "28.0%", threshold: "<= 40%" },
      { name: "2x 滑点压力测试", passed: true, actual: "+13.60% / PF 1.14", threshold: "> 0% 且 PF >= 1.05" },
      { name: "剔除前5%暴利单", passed: true, actual: "+7.80% / PF 1.09", threshold: "> 0% 且 PF >= 1.05" },
      { name: "WFA 样本外效率比", passed: true, actual: "0.61", threshold: ">= 0.45" },
      { name: "参数高原正期望占比", passed: true, actual: "91.7%", threshold: ">= 80%" },
      { name: "邻域高原均值效用", passed: true, actual: "0.561", threshold: "> 0.000" },
      { name: "最终高原综合分", passed: true, actual: "0.531", threshold: "> 0.150" },
    ],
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
      summary: "AI 诊断横盘假突破后收缩 ADX 下限并完成 Top-5 高原检验",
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
    { trade_id: "opt_demo_r2_t018_oos_f1_0014", symbol: "DOGEUSDT", side: "LONG", regime: "SIDEWAYS", entry_ts: now - 208 * day, exit_ts: now - 208 * day + 2 * 3600_000, hold_hours: 2.0, entry_price: 0.1642, exit_price: 0.1591, qty: 2400, notional: 394, fee_usdt: 0.39, slippage_usdt: 0.78, funding_usdt: -0.04, gross_pnl: -12.24, net_pnl: -12.67, r_multiple: -1.12, entry_atr_pct: 1.82, entry_adx: 22.4, stretch_atr: 3.1, entry_reason: "突破DC24高点且ADX=22.4放量", exit_reason: "触发止损" },
    { trade_id: "opt_demo_r2_t018_oos_f1_0029", symbol: "ADAUSDT", side: "SHORT", regime: "SIDEWAYS", entry_ts: now - 198 * day, exit_ts: now - 198 * day + 3 * 3600_000, hold_hours: 3.0, entry_price: 0.621, exit_price: 0.638, qty: 610, notional: 378, fee_usdt: 0.38, slippage_usdt: 0.75, funding_usdt: -0.06, gross_pnl: -10.37, net_pnl: -10.81, r_multiple: -1.04, entry_atr_pct: 1.66, entry_adx: 22.1, stretch_atr: 2.8, entry_reason: "跌破DC24低点且ADX=22.1放量", exit_reason: "触发止损" },
  ],
  bestTrades: [
    { trade_id: "opt_demo_r2_t018_oos_f2_0008", symbol: "SOLUSDT", side: "LONG", regime: "UPTREND", entry_ts: now - 182 * day, exit_ts: now - 182 * day + 38 * 3600_000, hold_hours: 38.0, entry_price: 142.5, exit_price: 158.9, qty: 2.6, notional: 370.5, fee_usdt: 0.37, slippage_usdt: 0.59, funding_usdt: -0.18, gross_pnl: 42.64, net_pnl: 41.5, r_multiple: 3.46, entry_atr_pct: 2.15, entry_adx: 31.2, stretch_atr: 1.2, entry_reason: "突破DC24高点且ADX=31.2放量", exit_reason: "追踪止盈" },
    { trade_id: "opt_demo_r2_t018_oos_f3_0017", symbol: "ETHUSDT", side: "SHORT", regime: "DOWNTREND", entry_ts: now - 146 * day, exit_ts: now - 146 * day + 26 * 3600_000, hold_hours: 26.0, entry_price: 3180.0, exit_price: 2945.0, qty: 0.12, notional: 381.6, fee_usdt: 0.38, slippage_usdt: 0.61, funding_usdt: 0.14, gross_pnl: 28.2, net_pnl: 27.35, r_multiple: 2.58, entry_atr_pct: 1.94, entry_adx: 28.7, stretch_atr: 1.1, entry_reason: "跌破DC24低点且ADX=28.7放量", exit_reason: "追踪止盈" },
  ],
  aiDecisions: [
    {
      id: 1,
      roundIndex: 0,
      attempt: 1,
      status: "PASSED",
      promptSummary: { roundIndex: 0, bestTrialId: "opt_demo_r0_base" },
      toolCalls: [
        { tool: "get_regime_breakdown", args: { trial_id: "opt_demo_r0_base", split: "oos" }, resultBytes: 512 },
        { tool: "get_worst_trades", args: { trial_id: "opt_demo_r0_base", limit: 10, regime: "SIDEWAYS" }, resultBytes: 2140 },
      ],
      rawResponse: "{}",
      parsedDecision: {
        round_id: 0,
        action: "REFINE_SEARCH_SPACE",
        diagnosis_summary: "根据首轮 OOS 归因，横盘震荡阶段贡献了超过 60% 的总亏损，低 ADX 假突破导致连续 2~3 小时内止损。建议在白名单内上移 adx_threshold 下限并适度拓宽止损倍数。",
        overfitting_risk_score: 0.32,
        overfitting_signals: ["IS/OOS 夏普比差值偏大，需提高震荡过滤", "DOGEUSDT 单币滑点占比高于池内均值"],
        loss_attribution: [
          { root_cause: "SIDEWAYS 横盘阶段低质量突破频繁触发止损", affected_regime_or_symbol: "SIDEWAYS", loss_share_pct: 60.4, supporting_evidence_ids: ["E1", "E2"] },
        ],
        evidence_refs: [
          { ref_id: "E1", ref_type: "REGIME_STAT", trial_id: "opt_demo_r0_base", metric_or_field: "SIDEWAYS.lossSharePct", observed_value: 60.4 },
          { ref_id: "E2", ref_type: "OOS_METRIC", trial_id: "opt_demo_r0_base", metric_or_field: "maxDrawdownPct", observed_value: 16.5 },
        ],
        search_space_adjustment: [
          { param_name: "adx_threshold", new_min: 18, new_max: 30, hypothesis: "剔除 ADX<18 的低波动假突破区间，降低横盘磨损", supporting_evidence_ids: ["E1"] },
          { param_name: "dc_entry_period", new_min: 16, new_max: 36, hypothesis: "适度过滤过短周期毛刺信号同时保留趋势捕捉能力", supporting_evidence_ids: ["E1", "E2"] },
        ],
      },
      validationErrors: [],
      createdAtTs: now - 6600_000,
    },
    {
      id: 2,
      roundIndex: 1,
      attempt: 1,
      status: "REJECTED",
      promptSummary: { roundIndex: 1, bestTrialId: "opt_demo_r1_t011" },
      toolCalls: [],
      rawResponse: "{}",
      parsedDecision: {},
      validationErrors: ["证据 E1 引用的 trade_id='fake_999' 不存在于 OOS 账本（疑似幻觉）"],
      createdAtTs: now - 5100_000,
    },
    {
      id: 3,
      roundIndex: 1,
      attempt: 2,
      status: "PASSED",
      promptSummary: { roundIndex: 1, bestTrialId: "opt_demo_r1_t011" },
      toolCalls: [
        { tool: "get_param_neighborhood", args: { trial_id: "opt_demo_r1_t011", param_x: "adx_threshold" }, resultBytes: 880 },
      ],
      rawResponse: "{}",
      parsedDecision: {
        round_id: 1,
        action: "REFINE_SEARCH_SPACE",
        diagnosis_summary: "参数邻域显示 adx_threshold 处于 [20, 28] 区域最为平坦，init_sl_atr_mult 下调 15% 后得分明显滑落，建议围绕高原中心继续收窄搜索。",
        overfitting_risk_score: 0.24,
        overfitting_signals: ["邻域正期望达标率 >90%，无显著孤岛尖峰"],
        loss_attribution: [
          { root_cause: "初始止损过紧导致趋势启动前被插针扫出", affected_regime_or_symbol: "DOGEUSDT", loss_share_pct: 22.5, supporting_evidence_ids: ["E1", "E2"] },
        ],
        evidence_refs: [
          { ref_id: "E1", ref_type: "NEIGHBORHOOD", trial_id: "opt_demo_r1_t011", metric_or_field: "neighborPositiveRatio", observed_value: 0.917 },
          { ref_id: "E2", ref_type: "STRESS_TEST", trial_id: "opt_demo_r1_t011", metric_or_field: "doubleSlippageReturnPct", observed_value: 13.6 },
        ],
        search_space_adjustment: [
          { param_name: "adx_threshold", new_min: 20, new_max: 28, hypothesis: "围绕邻域平坦高地收窄阈值区间寻找稳定中心", supporting_evidence_ids: ["E1"] },
          { param_name: "init_sl_atr_mult", new_min: 2.0, new_max: 2.75, hypothesis: "避免过窄止损在 2x 滑点下被噪声扫损", supporting_evidence_ids: ["E1", "E2"] },
        ],
      },
      validationErrors: [],
      createdAtTs: now - 5050_000,
    },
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
  marginMode: "ISOLATED",
  riskPerTradePct: 2.0,
  maxNotionalEquityRatio: 0.8,
  maxConcurrentPositions: 3,
  dailyMaxLossPct: 6.0,
  maxDrawdownPct: 20.0,
  feeRate: 0.0005,
  minFeeRate: 0.0005,
  slippageRate: 0.001,
  minSlippageRate: 0.001,
  shortFundingBlockRate: -0.002,
  executionModel: "NEXT_BAR_OPEN",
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
    sampleTrades: 12,
    rolling20WinRatePct: 41.7,
    rolling15Pf: 1.32,
    rolling20Pf: 1.32,
    rolling20AvgR: 0.19,
    consecutiveLosses: 2,
    avgSlippageRate: 0.0009,
    pageHinkleyScore: 1.12,
    strategyDrawdownPct: 4.8,
    negativeExpPValue: 0.68,
    baselinePf: 1.25,
    baselineMaxConsecLosses: 8,
    baselineSlippageRate: 0.001,
  },
  baseline: { expectancyR: 0.17, profitFactor: 1.25, maxConsecutiveLosses: 8, assumedSlippageRate: 0.001 },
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
      supportedStrategies: ["s1_donchian"],
      supportedTimeframes: ["1h", "4h"],
      s2SwitchesAffectOptimizer: false,
      enableShortFalseMeansLongOnly: true,
      defaultEmbargoDays: 0,
      embargoDaysRange: [0, 14],
      minOosTStat: 1.5,
      warmupBars: 210,
      capitalAllocationModel:
        "多币种共享保证金池 + 以损定仓(2%风险/笔, 上限80%净值名义, 最多3并发仓, 同K线按ADX14降序排队)",
      samplingDeterminism: "优先 Optuna TPE，无则确定性网格/LHS；每轮与邻域种子固定可复现",
      plateauFormula:
        "J = 0.30*center + 0.45*neighborMean + 0.25*neighborQ20 - 0.50*max(0, center - neighborMean)",
    },
    strategiesEnabled: {
      s1_donchian: true,
      s1_enable_short: true,
      s2a_squeeze_long: false,
      s2b_exhaustion_short: false,
    },
    runtimeRiskConfig: {
      paper_initial_usdt: 500,
      leverage: 3,
      risk_per_trade_pct: 2.0,
      max_notional_equity_ratio: 0.8,
      max_concurrent_positions: 3,
      daily_max_loss_pct: 6.0,
      max_drawdown_pct: 20.0,
      fee_rate: 0.0005,
      slippage_rate: 0.001,
    },
    activeS1ProfileId: mockActiveProfileId,
    activeS1ProfileStatus: mockActiveProfileId ? "ACTIVE" : "DEFAULT",
    activeS1Params: { ...mockActiveS1Params },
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
        aiDecisions: _a,
        holdoutAudit: _h,
        config: _c,
        activeS1Params: _ap,
        lockedRiskInvariants: _lr,
        ...summary
      } = d;
      void _r; void _t; void _b; void _w; void _wt; void _bt; void _a; void _h; void _c; void _ap; void _lr;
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
    { delay: 1400, round: 1, progress: 56, stage: `第 2/${maxRounds} 轮 AI 证据诊断与收缩空间...`, score: 0.468 },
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
