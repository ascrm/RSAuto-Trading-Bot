import { useBacktestStore } from "@/stores/useBacktestStore";
import {
  DEFAULT_WATCHLIST_GROUP_ID,
  useWatchlistStore,
} from "@/stores/useWatchlistStore";
import type {
  BacktestConfig,
  S1BacktestParams,
} from "@/types/backtest";
import type { KLineInterval } from "@/types/market";
import type {
  OptimizerSessionDetail,
  StrategyProfile,
} from "@/types/optimizer";
import { normalizeBinanceSymbol } from "@/utils/format";

export function formatYmd(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function mapSnakeS1ToBacktestParams(
  raw: Record<string, number | undefined>
): Partial<S1BacktestParams> {
  const out: Partial<S1BacktestParams> = {};
  const setIfFinite = <K extends keyof S1BacktestParams>(
    key: K,
    val: number | undefined
  ) => {
    if (typeof val === "number" && Number.isFinite(val)) {
      out[key] = val;
    }
  };
  setIfFinite("emaPeriod", raw.ema_period);
  setIfFinite("dcEntryPeriod", raw.dc_entry_period);
  setIfFinite("dcExitPeriod", raw.dc_exit_period);
  setIfFinite("atrPeriod", raw.atr_period);
  setIfFinite("adxPeriod", raw.adx_period);
  setIfFinite("adxThreshold", raw.adx_threshold);
  setIfFinite("volMaPeriod", raw.vol_ma_period);
  setIfFinite("volMultiplier", raw.vol_multiplier);
  setIfFinite("maxStretchAtr", raw.max_stretch_atr);
  setIfFinite("initSlAtrMult", raw.init_sl_atr_mult);
  setIfFinite("minSlPct", raw.min_sl_pct);
  setIfFinite("maxSlPct", raw.max_sl_pct);
  setIfFinite("breakevenR", raw.breakeven_r);
  setIfFinite("trailingAtrMult", raw.trailing_atr_mult);
  setIfFinite("cooldownHours", raw.cooldown_hours);
  return out;
}

export function resolveTargetFuturesSymbol(
  candidates: string[],
  preferredSymbol?: string
): { symbol: string; autoAdded: boolean } {
  const wl = useWatchlistStore.getState();
  const futuresWatchlist = new Set(
    wl.items
      .filter((i) => i.market === "futures")
      .map((i) => normalizeBinanceSymbol(i.symbol))
  );

  const normalizedPreferred = preferredSymbol
    ? normalizeBinanceSymbol(preferredSymbol)
    : "";
  const normalizedCandidates = candidates
    .map((s) => normalizeBinanceSymbol(s))
    .filter(Boolean);

  let chosen = normalizedPreferred;
  if (!chosen) {
    chosen =
      normalizedCandidates.find((s) => futuresWatchlist.has(s)) ||
      normalizedCandidates[0] ||
      "ETHUSDT";
  }

  if (futuresWatchlist.has(chosen)) {
    return { symbol: chosen, autoAdded: false };
  }
  const added = wl.addSymbolToGroup(DEFAULT_WATCHLIST_GROUP_ID, chosen, "futures");
  return { symbol: chosen, autoAdded: added };
}

function normalizeS1Timeframe(raw: string | undefined): KLineInterval {
  if (raw === "15m" || raw === "1h" || raw === "4h" || raw === "1d") return raw;
  return "1h";
}

function toFiniteNumber(val: unknown): number | undefined {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  return undefined;
}

function normalizeShortFundingPct(val: unknown): number | undefined {
  const num = toFiniteNumber(val);
  if (num === undefined) return undefined;
  return Math.abs(num) < 0.1 ? Number((num * 100).toFixed(4)) : num;
}

export interface ApplyToBacktestResult {
  ok: boolean;
  symbol?: string;
  autoAdded?: boolean;
}

export function applyOptimizerSessionToBacktest(
  detail: OptimizerSessionDetail,
  runtimeRiskConfig?: Record<string, number>,
  preferredSymbol?: string
): ApplyToBacktestResult {
  if (!detail.bestTrial?.params) {
    return { ok: false };
  }

  const cfg = (detail.config ?? {}) as Record<string, unknown>;
  const baseS1 = (cfg.baseS1Params ?? {}) as Record<string, number | undefined>;
  const fixedOv = (cfg.fixedParamsOverride ?? {}) as Record<string, number | undefined>;
  const mergedSnake: Record<string, number | undefined> = {
    ...(detail.activeS1Params ?? {}),
    ...baseS1,
    ...fixedOv,
    ...detail.bestTrial.params,
  };
  const s1Params = mapSnakeS1ToBacktestParams(mergedSnake);

  const riskOv = (cfg.riskOverride ?? {}) as Record<string, unknown>;
  const locked = (cfg.lockedRisk ?? detail.lockedRiskInvariants ?? {}) as Record<
    string,
    unknown
  >;

  const rankedSymbols: string[] = [];
  const breakdown = detail.bestTrial.symbolBreakdown;
  if (breakdown && Object.keys(breakdown).length > 0) {
    const sorted = Object.entries(breakdown).sort((a, b) => {
      const activeDiff = (b[1].trades > 0 ? 1 : 0) - (a[1].trades > 0 ? 1 : 0);
      if (activeDiff !== 0) return activeDiff;
      return b[1].netPnl - a[1].netPnl;
    });
    for (const [sym] of sorted) rankedSymbols.push(sym);
  }
  for (const sym of detail.symbols ?? []) {
    if (!rankedSymbols.includes(sym)) rankedSymbols.push(sym);
  }

  const { symbol, autoAdded } = resolveTargetFuturesSymbol(rankedSymbols, preferredSymbol);

  const endMs =
    detail.holdoutAudit?.status === "CONSUMED" && detail.holdoutEndMs > detail.devStartMs
      ? detail.holdoutEndMs
      : detail.devEndMs;
  const hasValidRange = detail.devStartMs > 0 && endMs > detail.devStartMs;

  const config: Partial<BacktestConfig> = {
    strategy: "s1_donchian",
    symbol,
    market: "futures",
    timeframe: normalizeS1Timeframe(detail.timeframe),
    initialUsdt: toFiniteNumber(cfg.initialUsdt) ?? 500,
    enableShort: cfg.enableShort !== false,
    leverage:
      toFiniteNumber(runtimeRiskConfig?.leverage) ??
      toFiniteNumber(locked.leverage),
    riskPerTradePct:
      toFiniteNumber(riskOv.riskPerTradePct) ??
      toFiniteNumber(runtimeRiskConfig?.riskPerTradePct),
    maxNotionalEquityRatio:
      toFiniteNumber(runtimeRiskConfig?.maxNotionalEquityRatio) ??
      toFiniteNumber(locked.maxNotionalEquityRatio),
    feeRate:
      toFiniteNumber(runtimeRiskConfig?.feeRate) ??
      toFiniteNumber(locked.minFeeRate),
    slippageRate:
      toFiniteNumber(runtimeRiskConfig?.slippageRate) ??
      toFiniteNumber(locked.minSlippageRate),
    dailyMaxLossPct:
      toFiniteNumber(runtimeRiskConfig?.dailyMaxLossPct) ??
      toFiniteNumber(locked.dailyMaxLossPct),
    maxDrawdownPct:
      toFiniteNumber(runtimeRiskConfig?.maxDrawdownPct) ??
      toFiniteNumber(locked.maxDrawdownPct),
    shortFundingBlockPct: normalizeShortFundingPct(locked.shortFundingBlockRate),
    enableDrawdownGuard: true,
    s1Params,
  };

  useBacktestStore.getState().queueApplyAndRun({
    config,
    s1RangeMode: hasValidRange ? "custom" : "90d",
    startDate: hasValidRange ? formatYmd(detail.devStartMs) : "",
    endDate: hasValidRange ? formatYmd(endMs) : "",
    autoRun: true,
    sourceLabel: detail.sessionId,
  });

  return { ok: true, symbol, autoAdded };
}

export function applyProfileToBacktest(
  profile: StrategyProfile,
  runtimeRiskConfig?: Record<string, number>,
  defaultPool?: string[],
  preferredSymbol?: string
): ApplyToBacktestResult {
  if (!profile.params || Object.keys(profile.params).length === 0) {
    return { ok: false };
  }

  const s1Params = mapSnakeS1ToBacktestParams(profile.params);
  const rec = profile.recommendedRisk;
  const { symbol, autoAdded } = resolveTargetFuturesSymbol(
    defaultPool ?? ["ETHUSDT"],
    preferredSymbol
  );

  const config: Partial<BacktestConfig> = {
    strategy: "s1_donchian",
    symbol,
    market: "futures",
    timeframe: normalizeS1Timeframe(profile.oosBaseline?.timeframe),
    initialUsdt: 500,
    enableShort: true,
    leverage:
      toFiniteNumber(rec?.leverage) ?? toFiniteNumber(runtimeRiskConfig?.leverage),
    riskPerTradePct:
      toFiniteNumber(rec?.riskPerTradePct) ??
      toFiniteNumber(runtimeRiskConfig?.riskPerTradePct),
    maxNotionalEquityRatio:
      toFiniteNumber(rec?.maxNotionalEquityRatio) ??
      toFiniteNumber(runtimeRiskConfig?.maxNotionalEquityRatio),
    maxDrawdownPct:
      toFiniteNumber(rec?.maxDrawdownPct) ??
      toFiniteNumber(runtimeRiskConfig?.maxDrawdownPct),
    dailyMaxLossPct: toFiniteNumber(runtimeRiskConfig?.dailyMaxLossPct),
    feeRate: toFiniteNumber(runtimeRiskConfig?.feeRate),
    slippageRate:
      toFiniteNumber(profile.oosBaseline?.assumedSlippageRate) ??
      toFiniteNumber(runtimeRiskConfig?.slippageRate),
    enableDrawdownGuard: true,
    s1Params,
  };

  useBacktestStore.getState().queueApplyAndRun({
    config,
    s1RangeMode: "90d",
    startDate: "",
    endDate: "",
    autoRun: true,
    sourceLabel: profile.profileId,
  });

  return { ok: true, symbol, autoAdded };
}
