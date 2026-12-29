import { StrategyId, StrategyName, getStrategyDisplayName } from "@/constants/strategies";
import type { S1BacktestParams, S2BacktestParams } from "@/types/backtest";

export type BacktestStrategyId = "s1_donchian" | "s2_oi_funding";

export type S1RangeMode = "7d" | "30d" | "90d" | "custom" | "limit";
export type S2RangeMode = "3" | "7" | "14" | "28" | "60" | "90" | "180" | "custom";

export const DEFAULT_RISK_PARAMS = {
  initialUsdt: 500,
  feeRatePct: 0.05,
  slippageRatePct: 0.08,
  leverage: 3,
  riskPerTradePct: 2.0,
  maxNotionalEquityRatio: 0.8,
  enableDrawdownGuard: true,
  dailyMaxLossPct: 6.0,
  maxDrawdownPct: 20.0,
  shortFundingBlockPct: -0.2,
} as const;

export const DEFAULT_S1_PARAMS: S1BacktestParams = {
  emaPeriod: 200,
  dcEntryPeriod: 20,
  dcExitPeriod: 10,
  atrPeriod: 14,
  adxPeriod: 14,
  adxThreshold: 20,
  volMaPeriod: 20,
  volMultiplier: 1.2,
  maxStretchAtr: 8.0,
  initSlAtrMult: 2.0,
  minSlPct: 1.5,
  maxSlPct: 5.0,
  breakevenR: 1.5,
  trailingAtrMult: 2.5,
  cooldownHours: 4.0,
};

export const DEFAULT_S2_PARAMS: S2BacktestParams = {
  atrPeriod: 14,
  minQuoteVolume24h: 30_000_000,
  s2aOi15mMinPct: 5.0,
  s2aOi1hMinPct: 10.0,
  s2aGainMinPct: 1.5,
  s2aGainMaxPct: 5.0,
  s2aBreakoutLookback: 12,
  s2aTakerRatioMin: 1.3,
  s2aFundingMaxPct: 0.01,
  s2aSlAtrMult: 1.5,
  s2aMinSlPct: 1.2,
  s2aMaxSlPct: 3.5,
  s2aTrailingActPct: 3.0,
  s2aTrailingCallbackPct: 1.8,
  s2aOiExitDropPct: 4.0,
  s2aOiExitMinProfitPct: 1.0,
  s2aMaxHoldHours: 4.0,
  s2aTimeStopMinProfitPct: 0.5,
  s2bChange24hMinPct: 25.0,
  s2bStallBars: 2,
  s2bBreakLowLookback: 4,
  s2bDropMinPct: 3.0,
  s2bDropMaxPct: 8.0,
  s2bOiDropMinPct: 3.0,
  s2bTakerRatioMax: 0.8,
  s2bFundingMinPct: -0.1,
  s2bSlAtrMult: 2.0,
  s2bMaxSlPct: 4.0,
  s2bPartialR: 2.0,
  s2bPartialRatioPct: 50.0,
  s2bTrailingActPct: 6.0,
  s2bTrailingCallbackPct: 2.5,
  s2bMaxHoldHours: 12.0,
  s2bTimeStopMinProfitPct: 1.0,
  s2bCooldownHours: 12.0,
};

export function mergeS1Params(raw?: Partial<S1BacktestParams>): S1BacktestParams {
  return {
    ...DEFAULT_S1_PARAMS,
    ...(raw ?? {}),
  };
}

export function mergeS2Params(raw?: Partial<S2BacktestParams>): S2BacktestParams {
  return {
    ...DEFAULT_S2_PARAMS,
    ...(raw ?? {}),
  };
}

export interface BacktestStrategyDisplayMeta {
  name: string;
  shortName: string;
  subtitle: string;
}

export const BACKTEST_STRATEGY_META: Record<BacktestStrategyId, BacktestStrategyDisplayMeta> = {
  s1_donchian: {
    name: StrategyName.S1_TREND_BREAKOUT,
    shortName: StrategyName.S1_TREND_BREAKOUT,
    subtitle: "放量突破前高/低，移动止盈吃单边趋势",
  },
  s2_oi_funding: {
    name: StrategyName.S2_CAPITAL_FLOW,
    shortName: StrategyName.S2_CAPITAL_FLOW,
    subtitle: "持仓量与资金费率共振，抓轧空与撤退",
  },
};

export function normalizeBacktestStrategyId(
  raw: string | null | undefined
): BacktestStrategyId {
  switch (raw) {
    case "s2_oi_funding":
    case "s2_both":
    case "s2a_squeeze_long":
    case "s2b_exhaustion_short":
      return "s2_oi_funding";
    default:
      return "s1_donchian";
  }
}

export function resolveS2SubFlags(
  raw: string | null | undefined,
  cfg?: { enable2a?: boolean; enable2b?: boolean }
): { enable2a: boolean; enable2b: boolean } {
  switch (raw) {
    case "s2a_squeeze_long":
      return { enable2a: true, enable2b: false };
    case "s2b_exhaustion_short":
      return { enable2a: false, enable2b: true };
    case "s2_both":
      return { enable2a: true, enable2b: true };
    default:
      return {
        enable2a: cfg?.enable2a ?? true,
        enable2b: cfg?.enable2b ?? true,
      };
  }
}

export function getBacktestStrategyName(id: string, fallback?: string): string {
  if (!id) return fallback || "未知策略";
  if (
    id === StrategyId.S1_TREND_BREAKOUT ||
    id === StrategyId.S2_CAPITAL_FLOW ||
    id === StrategyId.S2_BOTH ||
    id === StrategyId.S2A_SQUEEZE_LONG ||
    id === StrategyId.S2B_EXHAUSTION_SHORT
  ) {
    return getStrategyDisplayName(id, fallback);
  }
  return fallback || id;
}
