import { useBacktestStore } from "@/stores/useBacktestStore";
import {
  DEFAULT_WATCHLIST_GROUP_ID,
  useWatchlistStore,
} from "@/stores/useWatchlistStore";
import type { ParamActionProposal } from "@/types/agent";
import type {
  BacktestConfig,
  S1BacktestParams,
  S2BacktestParams,
} from "@/types/backtest";
import type { S2RangeMode } from "@/components/backtest/strategyMeta";
import type { KLineInterval } from "@/types/market";
import { normalizeBinanceSymbol } from "@/utils/format";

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

export function mapSnakeS2ToBacktestParams(
  raw: Record<string, number | undefined>
): Partial<S2BacktestParams> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    const camel = k.replace(/_([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());
    out[camel] = v;
  }
  return out as Partial<S2BacktestParams>;
}

function normalizeS1Timeframe(raw: string | undefined): KLineInterval {
  if (raw === "15m" || raw === "1h" || raw === "4h" || raw === "1d") return raw;
  return "1h";
}

function normalizeS2Timeframe(raw: string | undefined): KLineInterval {
  if (raw === "5m" || raw === "15m" || raw === "1h" || raw === "4h") return raw;
  return "15m";
}

function toS2RangeMode(days: number | undefined): S2RangeMode {
  if (
    days === 3 ||
    days === 7 ||
    days === 14 ||
    days === 28 ||
    days === 60 ||
    days === 90 ||
    days === 180
  ) {
    return String(days) as S2RangeMode;
  }
  return "14";
}

function toFiniteNumber(val: unknown): number | undefined {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  return undefined;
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

export interface ApplyToBacktestResult {
  ok: boolean;
  symbol?: string;
  autoAdded?: boolean;
}

export function applyParamActionToBacktest(
  action: ParamActionProposal,
  runtimeRiskConfig?: Record<string, number>
): ApplyToBacktestResult {
  if (!action.params || Object.keys(action.params).length === 0) {
    return { ok: false };
  }
  const isS2 = action.strategy === "s2_oi_funding";
  const { symbol, autoAdded } = resolveTargetFuturesSymbol([action.symbol], action.symbol);
  const ro = (action.riskOverrides ?? {}) as Record<string, unknown>;
  const days = Math.max(3, Math.round(action.days || (isS2 ? 14 : 90)));

  const config: Partial<BacktestConfig> = {
    strategy: isS2 ? "s2_oi_funding" : "s1_donchian",
    symbol,
    market: isS2 ? "futures" : action.market === "spot" ? "spot" : "futures",
    timeframe: isS2
      ? normalizeS2Timeframe(action.timeframe)
      : normalizeS1Timeframe(action.timeframe),
    days,
    initialUsdt: 500,
    enableShort: action.enableShort !== false,
    enable2a: action.enable2a !== false,
    enable2b: action.enable2b !== false,
    leverage:
      toFiniteNumber(ro.leverage) ?? toFiniteNumber(runtimeRiskConfig?.leverage),
    riskPerTradePct:
      toFiniteNumber(ro.riskPerTradePct) ??
      toFiniteNumber(runtimeRiskConfig?.riskPerTradePct),
    maxDrawdownPct:
      toFiniteNumber(ro.maxDrawdownPct) ??
      toFiniteNumber(runtimeRiskConfig?.maxDrawdownPct),
    enableDrawdownGuard:
      typeof ro.enableDrawdownGuard === "boolean" ? ro.enableDrawdownGuard : true,
    s1Params: isS2 ? undefined : mapSnakeS1ToBacktestParams(action.params),
    s2Params: isS2 ? mapSnakeS2ToBacktestParams(action.params) : undefined,
  };

  useBacktestStore.getState().queueApplyAndRun({
    config,
    s1RangeMode: days <= 7 ? "7d" : days <= 30 ? "30d" : "90d",
    s2RangeMode: toS2RangeMode(days),
    startDate: "",
    endDate: "",
    autoRun: true,
    sourceLabel: action.title,
  });

  return { ok: true, symbol, autoAdded };
}
