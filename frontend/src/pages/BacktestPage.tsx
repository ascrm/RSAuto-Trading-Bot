import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useForm, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { LogicalRange, MouseEventParams, Time } from "lightweight-charts";
import {
  AlertTriangle,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Rocket,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  cancelBacktest,
  deleteBacktestHistory,
  fetchBacktestDetail,
  fetchBacktestHistory,
  fetchBacktestStrategies,
  fetchOptimizerMeta,
  fetchStrategyProfiles,
  runBacktest,
  syncS2Archive,
} from "@/api/endpoints";
import {
  ApplyPresetModal,
  type ApplyPresetPayload,
} from "@/components/backtest/ApplyPresetModal";
import { BacktestAiPanel } from "@/components/backtest/BacktestAiPanel";
import {
  BacktestConfigSidebar,
  type S1Timeframe,
  type S2Timeframe,
} from "@/components/backtest/BacktestConfigSidebar";
import { BacktestHistoryPanel } from "@/components/backtest/BacktestHistoryPanel";
import { BacktestMultiEvalPanel } from "@/components/backtest/BacktestMultiEvalPanel";
import {
  RISK_FIELD_KEYS,
  S1_ALL_SNAKE_KEYS,
  S1_CORE_PARAM_KEYS,
  S1_FIELD_KEYS,
  S2_ALL_SNAKE_KEYS,
  S2_CORE_PARAM_KEYS,
  S2_FIELD_KEYS,
  backtestFormSchema,
  buildDefaultBacktestFormValues,
  buildDefaultRiskFormPatch,
  buildDefaultS1FormPatch,
  buildDefaultS2FormPatch,
  calcS1WarmupBars,
  extractS1Params,
  extractS2Params,
  type BacktestFormValues,
} from "@/components/backtest/BacktestParamsSections";
import { BacktestPresetsPanel } from "@/components/backtest/BacktestPresetsPanel";
import {
  BacktestResultWorkspace,
  DEFAULT_BT_INDICATORS,
  type BacktestBottomTab,
} from "@/components/backtest/BacktestResultWorkspace";
import {
  getBacktestStrategyName,
  normalizeBacktestStrategyId,
  resolveS2SubFlags,
  type BacktestStrategyId,
  type S1RangeMode,
  type S2RangeMode,
} from "@/components/backtest/strategyMeta";
import type { KLineChartHandle, KLineIndicatorsState } from "@/components/charts/KLineChart";
import type {
  SyncedEquityChartHandle,
  SyncedEquityReplayState,
} from "@/components/charts/SyncedEquityChart";
import { ConfirmActionDialog } from "@/components/ui/confirm-action-dialog";
import { Button } from "@/components/ui/button";
import { PanelEdgeHandle } from "@/components/ui/resize-handle";
import { Tooltip } from "@/components/ui/tooltip";
import { useResizableSidebars } from "@/hooks/useResizableSidebars";
import { eventBus } from "@/services/eventBus";
import {
  useBacktestStore,
  type BacktestRightTab,
} from "@/stores/useBacktestStore";
import { useWatchlistStore } from "@/stores/useWatchlistStore";
import type { ParamActionProposal } from "@/types/agent";
import type {
  BacktestConfig,
  BacktestHistoryItem,
  BacktestProgress,
} from "@/types/backtest";
import type { KLineInterval, MarketType } from "@/types/market";
import type { StrategyProfile } from "@/types/optimizer";
import { cn } from "@/utils/cn";
import { INTERVAL_MS_MAP } from "@/utils/constants";
import {
  formatFullTime,
  formatPct,
  normalizeBinanceSymbol,
} from "@/utils/format";
import { toDec } from "@/utils/math";
import {
  mapSnakeS1ToBacktestParams,
  mapSnakeS2ToBacktestParams,
  resolveTargetFuturesSymbol,
} from "@/utils/optimizerToBacktest";

const S1_RANGE_DAYS: Record<"7d" | "30d" | "90d", number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

const LEFT_BOUNDS = { defaultWidth: 320, minWidth: 250, maxWidth: 460 };
const RIGHT_BOUNDS = { defaultWidth: 380, minWidth: 300, maxWidth: 560 };
const MIN_CENTER_WIDTH = 440;
const NARROW_BREAKPOINT = 1080;

function resolveActiveDays(
  values: BacktestFormValues,
  s1RangeMode: S1RangeMode,
  s2RangeMode: S2RangeMode
): number {
  const isS2 = values.strategy === "s2_oi_funding";
  const calcCustom = () => {
    if (!values.startDate || !values.endDate) return isS2 ? 14 : 30;
    const s = new Date(`${values.startDate}T00:00:00`).getTime();
    const e = new Date(`${values.endDate}T23:59:59.999`).getTime();
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return isS2 ? 14 : 30;
    return Math.max(2, Math.min(isS2 ? 180 : 365, Math.ceil((e - s) / 86_400_000)));
  };
  if (isS2) {
    return s2RangeMode === "custom" ? calcCustom() : Number(s2RangeMode) || values.days || 14;
  }
  if (s1RangeMode === "7d" || s1RangeMode === "30d" || s1RangeMode === "90d") {
    return S1_RANGE_DAYS[s1RangeMode];
  }
  if (s1RangeMode === "custom") return calcCustom();
  const stepMs = INTERVAL_MS_MAP[values.timeframe] || 3_600_000;
  return Math.max(7, Math.min(365, Math.round((values.limit * stepMs) / 86_400_000)));
}

function toS1RangeModeFromDays(days: number): S1RangeMode {
  if (days <= 10) return "7d";
  if (days <= 45) return "30d";
  return "90d";
}

function toS2RangeModeFromDays(days: number): S2RangeMode {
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

export function BacktestPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const watchlist = useWatchlistStore((s) => s.items);
  const watchlistHydrated = useWatchlistStore((s) => s.hydrated);

  const result = useBacktestStore((s) => s.result);
  const selectedTradeKey = useBacktestStore((s) => s.selectedTradeKey);
  const selectedTradeTs = useBacktestStore((s) => s.selectedTradeTs);
  const lastConfig = useBacktestStore((s) => s.lastConfig);
  const advancedOpen = useBacktestStore((s) => s.advancedOpen);
  const strategyParamsOpen = useBacktestStore((s) => s.strategyParamsOpen);
  const panelCollapsed = useBacktestStore((s) => s.panelCollapsed);
  const rightPanelOpen = useBacktestStore((s) => s.rightPanelOpen);
  const rightPanelTab = useBacktestStore((s) => s.rightPanelTab);
  const unlockedS1Params = useBacktestStore((s) => s.unlockedS1Params);
  const unlockedS2Params = useBacktestStore((s) => s.unlockedS2Params);
  const multiEvalResult = useBacktestStore((s) => s.multiEvalResult);
  const s1RangeMode = useBacktestStore((s) => s.s1RangeMode);
  const s2RangeMode = useBacktestStore((s) => s.s2RangeMode);
  const storedStartDate = useBacktestStore((s) => s.startDate);
  const storedEndDate = useBacktestStore((s) => s.endDate);
  const pendingApply = useBacktestStore((s) => s.pendingApply);

  const setResult = useBacktestStore((s) => s.setResult);
  const clearResult = useBacktestStore((s) => s.clearResult);
  const setSelectedTrade = useBacktestStore((s) => s.setSelectedTrade);
  const setLastConfig = useBacktestStore((s) => s.setLastConfig);
  const setFormDraft = useBacktestStore((s) => s.setFormDraft);
  const setAdvancedOpen = useBacktestStore((s) => s.setAdvancedOpen);
  const setStrategyParamsOpen = useBacktestStore((s) => s.setStrategyParamsOpen);
  const setPanelCollapsed = useBacktestStore((s) => s.setPanelCollapsed);
  const setRightPanelOpen = useBacktestStore((s) => s.setRightPanelOpen);
  const setRightPanelTab = useBacktestStore((s) => s.setRightPanelTab);
  const toggleParamUnlock = useBacktestStore((s) => s.toggleParamUnlock);
  const setUnlockedParams = useBacktestStore((s) => s.setUnlockedParams);
  const setRangeDraft = useBacktestStore((s) => s.setRangeDraft);
  const clearPendingApply = useBacktestStore((s) => s.clearPendingApply);

  const [pendingDeleteItem, setPendingDeleteItem] = useState<BacktestHistoryItem | null>(null);
  const [deletingHistory, setDeletingHistory] = useState(false);
  const [applyPresetPayload, setApplyPresetPayload] = useState<ApplyPresetPayload | null>(null);
  const [bottomTab, setBottomTab] = useState<BacktestBottomTab>("trades");
  const [isRunning, setIsRunning] = useState(false);
  const [syncingArchive, setSyncingArchive] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<BacktestProgress | null>(null);
  const [indicators, setIndicators] = useState<KLineIndicatorsState>(DEFAULT_BT_INDICATORS);

  const [klineHandle, setKlineHandle] = useState<KLineChartHandle | null>(null);
  const [equityHandle, setEquityHandle] = useState<SyncedEquityChartHandle | null>(null);
  const [replayState, setReplayState] = useState<SyncedEquityReplayState>({
    replaying: false,
    pct: 0,
    canReplay: false,
  });

  const syncingRangeRef = useRef(false);
  const syncingCrosshairRef = useRef(false);
  const isReplayingRef = useRef(false);
  const lastHandledApplyNonceRef = useRef<number | null>(null);

  const handleAutoCollapseLeft = useCallback(() => {
    setPanelCollapsed(true);
  }, [setPanelCollapsed]);

  const {
    containerRef,
    containerWidth,
    resizingSide,
    effectiveLeftWidth,
    effectiveRightWidth,
    startResize,
    resetPanelWidth,
  } = useResizableSidebars({
    leftOpen: !panelCollapsed,
    rightOpen: rightPanelOpen,
    onAutoCollapseLeft: handleAutoCollapseLeft,
    leftStorageKey: "quant_bt_left_width",
    rightStorageKey: "quant_bt_right_width",
    leftBounds: LEFT_BOUNDS,
    rightBounds: RIGHT_BOUNDS,
    minCenterWidth: MIN_CENTER_WIDTH,
    narrowBreakpoint: NARROW_BREAKPOINT,
  });

  const handleReplayStateChange = useCallback((next: SyncedEquityReplayState) => {
    isReplayingRef.current = next.replaying;
    setReplayState(next);
  }, []);

  const strategiesQuery = useQuery({
    queryKey: ["backtest-strategies"],
    queryFn: fetchBacktestStrategies,
  });

  const historyQuery = useQuery({
    queryKey: ["backtest-history"],
    queryFn: fetchBacktestHistory,
  });

  const profilesQuery = useQuery({
    queryKey: ["optimizer-profiles"],
    queryFn: fetchStrategyProfiles,
    staleTime: 30_000,
  });

  const optMetaQuery = useQuery({
    queryKey: ["optimizer-meta"],
    queryFn: fetchOptimizerMeta,
    staleTime: 60_000,
  });
  const runtimeMode = String(optMetaQuery.data?.mode ?? "PAPER").toUpperCase();
  const isLiveMode = runtimeMode === "LIVE";

  const initialFormDefaults = useMemo<BacktestFormValues>(() => {
    const draft = useBacktestStore.getState().formDraft ?? {};
    const merged: BacktestFormValues = {
      ...buildDefaultBacktestFormValues(lastConfig, storedStartDate, storedEndDate),
      ...draft,
    };
    return {
      ...merged,
      days: Math.min(180, Math.max(2, Math.round(Number(merged.days) || 7))),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const form = useForm<BacktestFormValues>({
    resolver: zodResolver(backtestFormSchema),
    defaultValues: initialFormDefaults,
  });

  useEffect(() => {
    const subscription = form.watch(() => {
      setFormDraft(form.getValues());
    });
    return () => subscription.unsubscribe();
  }, [form, setFormDraft]);

  const allValues = form.watch();
  const watchStrategy = allValues.strategy;
  const watchSymbol = allValues.symbol;
  const watchMarket = allValues.market;
  const watchStartDate = allValues.startDate ?? "";
  const isS2 = watchStrategy === "s2_oi_funding";
  const isSpot = !isS2 && watchMarket === "spot";
  const unlockedParams = isS2 ? unlockedS2Params : unlockedS1Params;
  const allSnakeKeys = isS2 ? S2_ALL_SNAKE_KEYS : S1_ALL_SNAKE_KEYS;

  const activeDays = useMemo(
    () => resolveActiveDays(allValues, s1RangeMode, s2RangeMode),
    [allValues, s1RangeMode, s2RangeMode]
  );

  const handleToggleParamLock = useCallback(
    (key: string) => {
      toggleParamUnlock(isS2 ? "s2" : "s1", key);
    },
    [isS2, toggleParamUnlock]
  );

  const handleApplyLockPreset = useCallback(
    (preset: "core" | "all" | "none") => {
      const target = isS2 ? "s2" : "s1";
      if (preset === "core") {
        setUnlockedParams(target, isS2 ? S2_CORE_PARAM_KEYS : S1_CORE_PARAM_KEYS);
      } else if (preset === "all") {
        setUnlockedParams(target, isS2 ? S2_ALL_SNAKE_KEYS : S1_ALL_SNAKE_KEYS);
      } else {
        setUnlockedParams(target, []);
      }
    },
    [isS2, setUnlockedParams]
  );

  const syncArchiveDays = useMemo<number | null>(() => {
    if (!isS2) return null;
    if (s2RangeMode !== "custom") {
      const presetDays = Number(s2RangeMode);
      return presetDays > 28 ? presetDays : null;
    }
    if (!watchStartDate) return null;
    const startMs = new Date(`${watchStartDate}T00:00:00`).getTime();
    if (!Number.isFinite(startMs)) return null;
    const ageDays = Math.ceil((Date.now() - startMs) / 86_400_000);
    if (ageDays <= 29) return null;
    return Math.min(180, Math.max(7, ageDays + 1));
  }, [isS2, s2RangeMode, watchStartDate]);

  const handleSyncS2Archive = useCallback(
    async (days: number) => {
      if (!watchSymbol) {
        toast.error("请先选择永续合约币种");
        return;
      }
      setSyncingArchive(true);
      try {
        const res = await syncS2Archive(watchSymbol, days);
        toast.success(
          `已同步 ${res.symbol} 近 ${res.days} 天归档：OI +${res.oiRowsAdded} 条，买卖比 +${res.ratioRowsAdded} 条`
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "同步历史归档失败");
      } finally {
        setSyncingArchive(false);
      }
    },
    [watchSymbol]
  );

  const s1TimeframeOptions = useMemo<S1Timeframe[]>(() => {
    const allowed: S1Timeframe[] = ["15m", "1h", "4h", "1d"];
    const schema = strategiesQuery.data?.find((s) => s.id === "s1_donchian")?.paramsSchema;
    const tfParam = schema?.find((p) => p.key === "timeframe");
    const parsed = Array.isArray(tfParam?.options)
      ? tfParam.options
          .map((opt) => String(opt))
          .filter((opt): opt is S1Timeframe => allowed.includes(opt as S1Timeframe))
      : [];
    return parsed.length > 0 ? parsed : ["15m", "1h", "4h", "1d"];
  }, [strategiesQuery.data]);

  const s2TimeframeOptions = useMemo<S2Timeframe[]>(() => {
    const allowed: S2Timeframe[] = ["5m", "15m", "1h", "4h"];
    const schema = strategiesQuery.data?.find((s) => s.id === "s2_oi_funding")?.paramsSchema;
    const tfParam = schema?.find((p) => p.key === "timeframe");
    const parsed = Array.isArray(tfParam?.options)
      ? tfParam.options
          .map((opt) => String(opt))
          .filter((opt): opt is S2Timeframe => allowed.includes(opt as S2Timeframe))
      : [];
    return parsed.length > 0 ? parsed : ["5m", "15m", "1h", "4h"];
  }, [strategiesQuery.data]);

  const eligibleWatchlist = useMemo(
    () => (isS2 ? watchlist.filter((i) => i.market === "futures") : watchlist),
    [watchlist, isS2]
  );
  const hasEligibleSymbol = eligibleWatchlist.length > 0;

  useEffect(() => {
    if (!watchlistHydrated || pendingApply) return;
    const normSym = normalizeBinanceSymbol(watchSymbol);
    const currentValid = eligibleWatchlist.some(
      (i) => normalizeBinanceSymbol(i.symbol) === normSym && i.market === watchMarket
    );
    if (currentValid) return;

    const fallback = eligibleWatchlist[0];
    if (fallback) {
      form.setValue("symbol", normalizeBinanceSymbol(fallback.symbol), { shouldValidate: true });
      form.setValue("market", fallback.market, { shouldValidate: true });
      if (normSym) {
        toast.info(
          isS2
            ? `主力资金异动仅支持永续合约，已切换至 ${fallback.symbol}`
            : `原选币种已不在自选池中，已切换至 ${fallback.symbol}`
        );
      }
    } else if (normSym) {
      form.setValue("symbol", "", { shouldValidate: false });
    }
  }, [watchlistHydrated, eligibleWatchlist, isS2, watchSymbol, watchMarket, form, pendingApply]);

  useEffect(() => {
    const curTf = form.getValues("timeframe");
    const validOptions: string[] = isS2 ? s2TimeframeOptions : s1TimeframeOptions;
    if (!validOptions.includes(curTf)) {
      form.setValue(
        "timeframe",
        isS2
          ? s2TimeframeOptions.includes("15m")
            ? "15m"
            : s2TimeframeOptions[0]
          : s1TimeframeOptions.includes("1h")
            ? "1h"
            : s1TimeframeOptions[0]
      );
    }
  }, [isS2, form, s1TimeframeOptions, s2TimeframeOptions]);

  useEffect(() => {
    return eventBus.on("backtest:progress", (evt) => {
      setProgress(evt);
      if (evt.status === "RUNNING") {
        setActiveJobId(evt.jobId);
      }
    });
  }, []);

  const eqBySec = useMemo(() => {
    const map = new Map<number, number>();
    if (!result?.equityCurve) return map;
    for (const pt of result.equityCurve) {
      map.set(Math.floor(pt.ts / 1000), pt.equity);
    }
    return map;
  }, [result?.equityCurve]);

  const klineCloseBySec = useMemo(() => {
    const map = new Map<number, number>();
    if (!result?.klines) return map;
    for (const bar of result.klines) {
      map.set(Math.floor(bar.ts / 1000), bar.close);
    }
    return map;
  }, [result?.klines]);

  useEffect(() => {
    if (!klineHandle || !equityHandle) return;
    const kChart = klineHandle.chart;
    const eChart = equityHandle.chart;

    const syncRange = (src: typeof kChart, dst: typeof kChart) => {
      if (syncingRangeRef.current || isReplayingRef.current) return;
      const range = src.timeScale().getVisibleRange();
      if (!range) return;
      syncingRangeRef.current = true;
      try {
        dst.timeScale().setVisibleRange(range);
      } catch {
        // 忽略时间范围暂无交集时的瞬态异常
      } finally {
        syncingRangeRef.current = false;
      }
    };

    const onKRange = (_r: LogicalRange | null) => syncRange(kChart, eChart);
    const onERange = (_r: LogicalRange | null) => syncRange(eChart, kChart);

    const onKCrosshair = (param: MouseEventParams<Time>) => {
      if (syncingCrosshairRef.current) return;
      syncingCrosshairRef.current = true;
      try {
        if (!param.time) {
          eChart.clearCrosshairPosition();
        } else {
          const val = eqBySec.get(Number(param.time));
          if (val !== undefined) {
            eChart.setCrosshairPosition(val, param.time, equityHandle.equitySeries);
          }
        }
      } catch {
        // 忽略无效时间点
      } finally {
        syncingCrosshairRef.current = false;
      }
    };

    const onECrosshair = (param: MouseEventParams<Time>) => {
      if (syncingCrosshairRef.current) return;
      syncingCrosshairRef.current = true;
      try {
        if (!param.time) {
          kChart.clearCrosshairPosition();
        } else {
          const close = klineCloseBySec.get(Number(param.time));
          if (close !== undefined) {
            kChart.setCrosshairPosition(close, param.time, klineHandle.candleSeries);
          }
        }
      } catch {
        // 忽略无效时间点
      } finally {
        syncingCrosshairRef.current = false;
      }
    };

    kChart.timeScale().subscribeVisibleLogicalRangeChange(onKRange);
    eChart.timeScale().subscribeVisibleLogicalRangeChange(onERange);
    kChart.subscribeCrosshairMove(onKCrosshair);
    eChart.subscribeCrosshairMove(onECrosshair);

    return () => {
      kChart.timeScale().unsubscribeVisibleLogicalRangeChange(onKRange);
      eChart.timeScale().unsubscribeVisibleLogicalRangeChange(onERange);
      kChart.subscribeCrosshairMove(onKCrosshair);
      eChart.subscribeCrosshairMove(onECrosshair);
    };
  }, [klineHandle, equityHandle, eqBySec, klineCloseBySec]);

  const executeBacktest = useCallback(
    async (
      values: BacktestFormValues,
      rangeOverride?: { s1RangeMode?: S1RangeMode; s2RangeMode?: S2RangeMode }
    ) => {
      const effS1Mode = rangeOverride?.s1RangeMode ?? s1RangeMode;
      const effS2Mode = rangeOverride?.s2RangeMode ?? s2RangeMode;
      const effectiveMarket: MarketType =
        values.strategy === "s2_oi_funding" ? "futures" : values.market;
      const isSpotSubmit = effectiveMarket === "spot";
      const normSym = normalizeBinanceSymbol(values.symbol);
      const inWatchlist = useWatchlistStore
        .getState()
        .items.some(
          (item) =>
            normalizeBinanceSymbol(item.symbol) === normSym &&
            item.market === effectiveMarket
        );
      if (!inWatchlist) {
        toast.error("所选币种不在自选列表中，请先前往盘面添加自选");
        return;
      }

      const effectiveTf: KLineInterval = values.timeframe;
      let limit = values.limit;
      let startTs: number | undefined;
      let endTs: number | undefined;

      if (values.strategy === "s1_donchian") {
        if (effS1Mode === "7d" || effS1Mode === "30d" || effS1Mode === "90d") {
          const rangeDays = S1_RANGE_DAYS[effS1Mode];
          const warmupBars = calcS1WarmupBars(values);
          limit = Math.min(
            5000,
            Math.max(
              220,
              Math.ceil((rangeDays * 86_400_000) / INTERVAL_MS_MAP[effectiveTf]) + warmupBars
            )
          );
        } else if (effS1Mode === "custom") {
          if (!values.startDate || !values.endDate) {
            toast.error("请选择完整的自定义起止日期");
            return;
          }
          startTs = new Date(`${values.startDate}T00:00:00`).getTime();
          endTs = new Date(`${values.endDate}T23:59:59.999`).getTime();
          if (!Number.isFinite(startTs) || !Number.isFinite(endTs) || startTs >= endTs) {
            toast.error("开始日期必须早于结束日期");
            return;
          }
          limit = 720;
        }
      } else if (effS2Mode === "custom") {
        if (!values.startDate || !values.endDate) {
          toast.error("请选择完整的自定义起止日期");
          return;
        }
        startTs = new Date(`${values.startDate}T00:00:00`).getTime();
        endTs = new Date(`${values.endDate}T23:59:59.999`).getTime();
        if (!Number.isFinite(startTs) || !Number.isFinite(endTs) || startTs >= endTs) {
          toast.error("开始日期必须早于结束日期");
          return;
        }
      }

      setIsRunning(true);
      setSelectedTrade(null, null);
      setProgress({ jobId: "pending", progress: 5, stage: "正在提交回测任务", status: "RUNNING" });
      const payload = {
        strategy: values.strategy,
        symbol: normSym,
        market: effectiveMarket,
        timeframe: effectiveTf,
        limit,
        days: resolveActiveDays(values, effS1Mode, effS2Mode),
        initialUsdt: values.initialUsdt,
        feeRate: toDec(values.feeRatePct).div(100).toNumber(),
        slippageRate: toDec(values.slippageRatePct).div(100).toNumber(),
        leverage: isSpotSubmit ? 1 : values.leverage,
        riskPerTradePct: values.riskPerTradePct,
        maxNotionalEquityRatio: isSpotSubmit
          ? Math.min(values.maxNotionalEquityRatio, 1.0)
          : values.maxNotionalEquityRatio,
        enableDrawdownGuard: values.enableDrawdownGuard,
        dailyMaxLossPct: values.dailyMaxLossPct,
        maxDrawdownPct: values.maxDrawdownPct,
        shortFundingBlockPct: values.shortFundingBlockPct,
        enableShort: isSpotSubmit ? false : values.enableShort,
        enable2a: values.enable2a,
        enable2b: values.enable2b,
        ...(values.strategy === "s2_oi_funding"
          ? { s2Params: extractS2Params(values) }
          : { s1Params: extractS1Params(values) }),
        startTs,
        endTs,
      };
      setLastConfig(payload);
      setRangeDraft({
        s1RangeMode: effS1Mode,
        s2RangeMode: effS2Mode,
        startDate: values.startDate ?? "",
        endDate: values.endDate ?? "",
      });

      try {
        const res = await runBacktest(payload);
        setResult(res);
        setBottomTab("trades");
        setActiveJobId(null);
        setProgress({ jobId: res.jobId, progress: 100, stage: "回测完成", status: res.status });
        void queryClient.invalidateQueries({ queryKey: ["backtest-history"] });
        toast.success(
          `回测完成：${res.metrics.tradeCount} 笔成交，总收益 ${formatPct(res.metrics.totalReturnPct)}`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : "回测失败";
        toast.error(msg);
        setProgress({ jobId: "", progress: 0, stage: msg, status: "FAILED" });
      } finally {
        setIsRunning(false);
      }
    },
    [
      queryClient,
      s1RangeMode,
      s2RangeMode,
      setLastConfig,
      setRangeDraft,
      setResult,
      setSelectedTrade,
    ]
  );

  useEffect(() => {
    if (!pendingApply) return;
    if (lastHandledApplyNonceRef.current === pendingApply.nonce) return;
    lastHandledApplyNonceRef.current = pendingApply.nonce;

    const req = pendingApply;
    clearPendingApply();

    const isS2Apply = req.config.strategy === "s2_oi_funding";
    const nextValues = buildDefaultBacktestFormValues(
      req.config,
      req.startDate,
      req.endDate
    );
    form.reset(nextValues);
    setFormDraft(nextValues);
    setLastConfig(req.config);
    setRangeDraft({
      s1RangeMode: req.s1RangeMode,
      s2RangeMode: req.s2RangeMode ?? "14",
      startDate: req.startDate,
      endDate: req.endDate,
    });
    setStrategyParamsOpen(true);

    toast.info(
      req.autoRun
        ? `已载入 ${req.config.symbol ?? ""} 参数并开始回测`
        : `已载入 ${req.config.symbol ?? ""} 参数`
    );

    if (req.autoRun) {
      void executeBacktest(nextValues, {
        s1RangeMode: req.s1RangeMode,
        s2RangeMode: isS2Apply ? (req.s2RangeMode ?? "14") : undefined,
      });
    }
  }, [
    pendingApply,
    clearPendingApply,
    form,
    setFormDraft,
    setLastConfig,
    setRangeDraft,
    setStrategyParamsOpen,
    executeBacktest,
  ]);

  const onInvalid = (errors: FieldErrors<BacktestFormValues>) => {
    const keys = Object.keys(errors) as Array<keyof BacktestFormValues>;
    const firstKey = keys[0];
    if (!firstKey) return;
    if (keys.some((k) => RISK_FIELD_KEYS.includes(k))) {
      setAdvancedOpen(true);
    }
    if (keys.some((k) => S1_FIELD_KEYS.includes(k) || S2_FIELD_KEYS.includes(k))) {
      setStrategyParamsOpen(true);
    }
    const msg = errors[firstKey]?.message;
    toast.error(typeof msg === "string" ? msg : "回测参数校验未通过，请检查标红字段");
    window.requestAnimationFrame(() => {
      form.setFocus(firstKey);
    });
  };

  const handleSubmit = form.handleSubmit(
    (values) => executeBacktest(values),
    onInvalid
  );

  const handleResetRisk = useCallback(() => {
    const patch = buildDefaultRiskFormPatch(null);
    for (const [k, v] of Object.entries(patch)) {
      form.setValue(k as keyof BacktestFormValues, v as never, { shouldValidate: true });
    }
    setFormDraft(form.getValues());
    toast.info("已恢复默认仓位与风控参数");
  }, [form, setFormDraft]);

  const handleResetStrategy = useCallback(() => {
    const patch = isS2 ? buildDefaultS2FormPatch() : buildDefaultS1FormPatch();
    for (const [k, v] of Object.entries(patch)) {
      form.setValue(k as keyof BacktestFormValues, v as never, { shouldValidate: true });
    }
    setFormDraft(form.getValues());
    toast.info(isS2 ? "已恢复主力资金异动默认参数" : "已恢复顺势突破追踪默认参数");
  }, [form, isS2, setFormDraft]);

  const handleResetAll = useCallback(() => {
    const riskPatch = buildDefaultRiskFormPatch(null);
    const stratPatch = isS2 ? buildDefaultS2FormPatch() : buildDefaultS1FormPatch();
    for (const [k, v] of Object.entries({ ...riskPatch, ...stratPatch })) {
      form.setValue(k as keyof BacktestFormValues, v as never, { shouldValidate: true });
    }
    setFormDraft(form.getValues());
    toast.info("已恢复当前策略全部默认参数");
  }, [form, isS2, setFormDraft]);

  const handleCancel = async () => {
    if (!activeJobId || activeJobId === "pending") return;
    try {
      await cancelBacktest(activeJobId);
      toast.info("已发送取消回测指令");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "取消失败");
    }
  };

  const handleLoadHistory = useCallback(
    async (runId: string) => {
      try {
        const detail = await fetchBacktestDetail(runId);
        setResult(detail);
        setBottomTab("trades");
        setSelectedTrade(null, null);
        toast.success(`已加载历史回测 #${runId.slice(0, 8)}`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "加载历史失败");
      }
    },
    [setResult, setSelectedTrade]
  );

  const buildCurrentBacktestConfig = useCallback((): Partial<BacktestConfig> => {
    const vals = form.getValues();
    const strat = vals.strategy === "s2_oi_funding" ? "s2_oi_funding" : "s1_donchian";
    const effMarket: MarketType = strat === "s2_oi_funding" ? "futures" : vals.market;
    const isSpotCur = effMarket === "spot";
    return {
      strategy: strat,
      symbol: normalizeBinanceSymbol(vals.symbol),
      market: effMarket,
      timeframe: vals.timeframe,
      days: resolveActiveDays(vals, s1RangeMode, s2RangeMode),
      initialUsdt: vals.initialUsdt,
      feeRate: toDec(vals.feeRatePct).div(100).toNumber(),
      slippageRate: toDec(vals.slippageRatePct).div(100).toNumber(),
      leverage: isSpotCur ? 1 : vals.leverage,
      riskPerTradePct: vals.riskPerTradePct,
      maxNotionalEquityRatio: isSpotCur
        ? Math.min(vals.maxNotionalEquityRatio, 1.0)
        : vals.maxNotionalEquityRatio,
      enableDrawdownGuard: vals.enableDrawdownGuard,
      dailyMaxLossPct: vals.dailyMaxLossPct,
      maxDrawdownPct: vals.maxDrawdownPct,
      shortFundingBlockPct: vals.shortFundingBlockPct,
      enableShort: isSpotCur ? false : vals.enableShort,
      enable2a: vals.enable2a,
      enable2b: vals.enable2b,
      ...(strat === "s2_oi_funding"
        ? { s2Params: extractS2Params(vals) }
        : { s1Params: extractS1Params(vals) }),
    };
  }, [form, s1RangeMode, s2RangeMode]);

  const handleOpenHeaderApplyModal = () => {
    const vals = form.getValues();
    const strat: "s1_donchian" | "s2_oi_funding" =
      vals.strategy === "s2_oi_funding" ? "s2_oi_funding" : "s1_donchian";
    const params =
      strat === "s2_oi_funding" ? extractS2Params(vals) : extractS1Params(vals);
    const shortCoin = normalizeBinanceSymbol(vals.symbol).replace("USDT", "") || "策略";
    setApplyPresetPayload({
      strategy: strat,
      timeframe: vals.timeframe,
      symbol: normalizeBinanceSymbol(vals.symbol),
      suggestedName: `${shortCoin}-${vals.timeframe}-${strat === "s2_oi_funding" ? "资金异动" : "顺势调优"}`,
      source: "backtest_direct",
      note: `${vals.symbol} ${vals.timeframe} 工作台方案`,
      params: params as unknown as Record<string, number>,
      metrics: result?.metrics
        ? (result.metrics as unknown as Record<string, unknown>)
        : undefined,
      riskSettings: {
        leverage: vals.leverage,
        riskPerTradePct: vals.riskPerTradePct,
        maxNotionalEquityRatio: vals.maxNotionalEquityRatio,
        dailyMaxLossPct: vals.dailyMaxLossPct,
        maxDrawdownPct: vals.maxDrawdownPct,
        enableShort: vals.enableShort,
        enable2a: vals.enable2a,
        enable2b: vals.enable2b,
      },
    });
  };

  const handleOpenActionApplyModal = useCallback(
    (action: ParamActionProposal) => {
      const vals = form.getValues();
      const strat: "s1_donchian" | "s2_oi_funding" =
        action.strategy === "s2_oi_funding" ? "s2_oi_funding" : "s1_donchian";
      const ro = action.riskOverrides ?? {};
      setApplyPresetPayload({
        strategy: strat,
        timeframe: action.timeframe || vals.timeframe,
        symbol: action.symbol,
        suggestedName: action.title,
        source: "agent_tuned",
        note: action.rationale || action.title,
        params: action.params,
        metrics: action.metrics ? { ...action.metrics } : undefined,
        riskSettings: {
          leverage: typeof ro.leverage === "number" ? ro.leverage : vals.leverage,
          riskPerTradePct:
            typeof ro.riskPerTradePct === "number"
              ? ro.riskPerTradePct
              : vals.riskPerTradePct,
          maxNotionalEquityRatio: vals.maxNotionalEquityRatio,
          dailyMaxLossPct: vals.dailyMaxLossPct,
          maxDrawdownPct:
            typeof ro.maxDrawdownPct === "number"
              ? ro.maxDrawdownPct
              : vals.maxDrawdownPct,
          enableShort: action.enableShort ?? vals.enableShort,
          enable2a: action.enable2a ?? vals.enable2a,
          enable2b: action.enable2b ?? vals.enable2b,
        },
      });
    },
    [form]
  );

  const handlePreviewActionInChart = useCallback(
    (action: ParamActionProposal) => {
      const cur = form.getValues();
      const isS2Act = action.strategy === "s2_oi_funding";
      const targetStrat: BacktestStrategyId = isS2Act ? "s2_oi_funding" : "s1_donchian";
      const effMarket: MarketType = isS2Act
        ? "futures"
        : action.market === "spot"
          ? "spot"
          : "futures";
      const resolved =
        effMarket === "futures"
          ? resolveTargetFuturesSymbol([action.symbol], action.symbol)
          : { symbol: normalizeBinanceSymbol(action.symbol), autoAdded: false };
      if (resolved.autoAdded) {
        toast.info(`已将 ${resolved.symbol} 加入默认永续自选`);
      }

      const tfRaw = action.timeframe;
      const nextTf: BacktestFormValues["timeframe"] = isS2Act
        ? tfRaw === "5m" || tfRaw === "15m" || tfRaw === "1h" || tfRaw === "4h"
          ? tfRaw
          : "15m"
        : tfRaw === "15m" || tfRaw === "1h" || tfRaw === "4h" || tfRaw === "1d"
          ? tfRaw
          : "1h";

      const ro = action.riskOverrides ?? {};
      const nextCfg: Partial<BacktestConfig> = {
        ...buildCurrentBacktestConfig(),
        strategy: targetStrat,
        symbol: resolved.symbol,
        market: effMarket,
        timeframe: nextTf,
        days: Math.min(180, Math.max(2, Math.round(Number(action.days || cur.days) || 7))),
        enableShort: action.enableShort ?? cur.enableShort,
        enable2a: action.enable2a ?? cur.enable2a,
        enable2b: action.enable2b ?? cur.enable2b,
        leverage: typeof ro.leverage === "number" ? ro.leverage : cur.leverage,
        riskPerTradePct:
          typeof ro.riskPerTradePct === "number"
            ? ro.riskPerTradePct
            : cur.riskPerTradePct,
        maxDrawdownPct:
          typeof ro.maxDrawdownPct === "number"
            ? ro.maxDrawdownPct
            : cur.maxDrawdownPct,
        ...(isS2Act
          ? {
              s2Params: {
                ...extractS2Params(cur),
                ...mapSnakeS2ToBacktestParams(action.params),
              },
            }
          : {
              s1Params: {
                ...extractS1Params(cur),
                ...mapSnakeS1ToBacktestParams(action.params),
              },
            }),
      };

      const nextValues = buildDefaultBacktestFormValues(nextCfg, "", "");
      const nextS1Mode = toS1RangeModeFromDays(action.days || 30);
      const nextS2Mode = toS2RangeModeFromDays(action.days || 14);
      form.reset(nextValues);
      setFormDraft(nextValues);
      setRangeDraft({
        s1RangeMode: nextS1Mode,
        s2RangeMode: nextS2Mode,
        startDate: "",
        endDate: "",
      });
      setStrategyParamsOpen(true);
      toast.info(`正在主图预览「${action.title}」…`);
      void executeBacktest(nextValues, {
        s1RangeMode: nextS1Mode,
        s2RangeMode: nextS2Mode,
      });
    },
    [
      buildCurrentBacktestConfig,
      executeBacktest,
      form,
      setFormDraft,
      setRangeDraft,
      setStrategyParamsOpen,
    ]
  );

  const handlePreviewProfileInChart = useCallback(
    (profile: StrategyProfile) => {
      const cur = form.getValues();
      const isS2Prof = profile.strategy.startsWith("s2");
      const targetStrat: BacktestStrategyId = isS2Prof ? "s2_oi_funding" : "s1_donchian";
      const tfRaw = profile.oosBaseline?.timeframe;
      const nextTf: BacktestFormValues["timeframe"] = isS2Prof
        ? tfRaw === "5m" || tfRaw === "15m" || tfRaw === "1h" || tfRaw === "4h"
          ? tfRaw
          : "15m"
        : tfRaw === "15m" || tfRaw === "1h" || tfRaw === "4h" || tfRaw === "1d"
          ? tfRaw
          : "1h";
      const curSym = normalizeBinanceSymbol(cur.symbol);
      const targetSym =
        curSym ||
        normalizeBinanceSymbol(
          watchlist.find((i) => i.market === "futures")?.symbol ?? "ETHUSDT"
        );
      const nextCfg: Partial<BacktestConfig> = {
        ...buildCurrentBacktestConfig(),
        strategy: targetStrat,
        symbol: targetSym,
        market: "futures",
        timeframe: nextTf,
        ...(isS2Prof
          ? {
              s2Params: {
                ...extractS2Params(cur),
                ...mapSnakeS2ToBacktestParams(profile.params),
              },
            }
          : {
              s1Params: {
                ...extractS1Params(cur),
                ...mapSnakeS1ToBacktestParams(profile.params),
              },
            }),
      };
      const nextValues = buildDefaultBacktestFormValues(nextCfg, "", "");
      form.reset(nextValues);
      setFormDraft(nextValues);
      setStrategyParamsOpen(true);
      const title =
        profile.holdoutSummary?.name?.trim() ||
        profile.holdoutSummary?.note?.trim() ||
        profile.profileId.slice(-6);
      toast.info(`正在主图预览方案「${title}」…`);
      void executeBacktest(nextValues);
    },
    [
      buildCurrentBacktestConfig,
      executeBacktest,
      form,
      setFormDraft,
      setStrategyParamsOpen,
      watchlist,
    ]
  );

  const handleSelectMultiSymbol = useCallback(
    (sym: string) => {
      const resolved = resolveTargetFuturesSymbol([sym], sym);
      if (resolved.autoAdded) {
        toast.info(`已将 ${resolved.symbol} 加入默认永续自选`);
      }
      form.setValue("symbol", resolved.symbol, { shouldValidate: true });
      form.setValue("market", "futures", { shouldValidate: true });
      const nextValues = form.getValues();
      setFormDraft(nextValues);
      void executeBacktest(nextValues);
    },
    [executeBacktest, form, setFormDraft]
  );

  const handleConfirmDeleteHistory = async () => {
    if (!pendingDeleteItem) return;
    const runId = pendingDeleteItem.runId;
    setDeletingHistory(true);
    try {
      await deleteBacktestHistory(runId);
      if (result?.runId === runId) {
        clearResult();
      }
      setPendingDeleteItem(null);
      queryClient.removeQueries({ queryKey: ["backtest-detail", runId] });
      void queryClient.invalidateQueries({ queryKey: ["backtest-history"] });
      toast.info(`已删除历史回测 #${runId.slice(0, 8)}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "删除历史回测失败");
    } finally {
      setDeletingHistory(false);
    }
  };

  const handlePrefillConfig = useCallback(
    (item: BacktestHistoryItem) => {
      const strat: BacktestStrategyId = normalizeBacktestStrategyId(item.strategy);
      const cfg = item.config ?? {};
      const subFlags = resolveS2SubFlags(item.strategy, cfg);
      const targetMarket: MarketType =
        strat === "s2_oi_funding" ? "futures" : (cfg.market ?? item.market ?? "futures");
      const targetSym = normalizeBinanceSymbol(cfg.symbol ?? item.symbol);

      const wlItems = useWatchlistStore.getState().items;
      const eligible =
        strat === "s2_oi_funding" ? wlItems.filter((i) => i.market === "futures") : wlItems;
      const exists = eligible.some(
        (i) => normalizeBinanceSymbol(i.symbol) === targetSym && i.market === targetMarket
      );
      const chosen = exists ? { symbol: targetSym, market: targetMarket } : eligible[0];

      const tfRaw = cfg.timeframe ?? item.timeframe;
      const tf: BacktestFormValues["timeframe"] =
        strat === "s2_oi_funding"
          ? tfRaw === "5m" || tfRaw === "15m" || tfRaw === "1h" || tfRaw === "4h"
            ? tfRaw
            : "15m"
          : tfRaw === "15m" || tfRaw === "1h" || tfRaw === "4h" || tfRaw === "1d"
            ? tfRaw
            : "1h";

      const nextValues = buildDefaultBacktestFormValues(
        {
          ...cfg,
          strategy: strat,
          symbol: chosen ? normalizeBinanceSymbol(chosen.symbol) : "",
          market: chosen ? chosen.market : targetMarket,
          timeframe: tf,
          enable2a: subFlags.enable2a,
          enable2b: subFlags.enable2b,
        },
        "",
        ""
      );
      form.reset(nextValues);
      setFormDraft(nextValues);

      const nextS2Mode: S2RangeMode =
        cfg.days === 3 ||
        cfg.days === 7 ||
        cfg.days === 14 ||
        cfg.days === 28 ||
        cfg.days === 60 ||
        cfg.days === 90 ||
        cfg.days === 180
          ? (String(cfg.days) as S2RangeMode)
          : cfg.days && cfg.days >= 2 && cfg.days <= 180
            ? "custom"
            : "7";
      if (strat === "s1_donchian") {
        setRangeDraft({ s1RangeMode: "limit", startDate: "", endDate: "" });
      } else {
        setRangeDraft({ s2RangeMode: nextS2Mode, startDate: "", endDate: "" });
      }
      setLastConfig({
        strategy: strat,
        symbol: nextValues.symbol,
        market: nextValues.market,
        timeframe: nextValues.timeframe,
        limit: nextValues.limit,
        days: nextValues.days,
        initialUsdt: nextValues.initialUsdt,
        feeRate: toDec(nextValues.feeRatePct).div(100).toNumber(),
        slippageRate: toDec(nextValues.slippageRatePct).div(100).toNumber(),
        leverage: nextValues.leverage,
        riskPerTradePct: nextValues.riskPerTradePct,
        maxNotionalEquityRatio: nextValues.maxNotionalEquityRatio,
        enableDrawdownGuard: nextValues.enableDrawdownGuard,
        dailyMaxLossPct: nextValues.dailyMaxLossPct,
        maxDrawdownPct: nextValues.maxDrawdownPct,
        shortFundingBlockPct: nextValues.shortFundingBlockPct,
        enableShort: nextValues.enableShort,
        enable2a: nextValues.enable2a,
        enable2b: nextValues.enable2b,
        ...(strat === "s2_oi_funding"
          ? { s2Params: extractS2Params(nextValues) }
          : { s1Params: extractS1Params(nextValues) }),
      });
      if (panelCollapsed) {
        setPanelCollapsed(false);
      }
      if (exists || !chosen) {
        toast.success(`已回填 ${item.symbol} 参数至左侧表单`);
      } else {
        toast.info(`${targetSym} 已不在自选池，已回填其余参数并切换至 ${chosen.symbol}`);
      }
    },
    [form, panelCollapsed, setFormDraft, setLastConfig, setPanelCollapsed, setRangeDraft]
  );

  const handleResetView = useCallback(() => {
    klineHandle?.chart.timeScale().fitContent();
    equityHandle?.chart.timeScale().fitContent();
  }, [klineHandle, equityHandle]);

  const workbenchContext = useMemo<Record<string, unknown>>(() => {
    const splitEnabled = activeDays >= 10;
    const trainDays = splitEnabled
      ? Math.max(6, Math.floor((activeDays * 60) / 100))
      : activeDays;
    const examDays = splitEnabled ? activeDays - trainDays : 0;
    const splitCutoffMs = splitEnabled
      ? Date.now() - examDays * 86_400_000
      : Number.POSITIVE_INFINITY;
    const worstLosses = result?.trades
      ? result.trades
          .filter(
            (t) =>
              typeof t.pnl === "number" &&
              t.pnl < 0 &&
              t.ts <= splitCutoffMs
          )
          .sort((a, b) => (a.pnl ?? 0) - (b.pnl ?? 0))
          .slice(0, 5)
          .map((t) => ({
            time: t.time,
            side: t.side,
            pnl: t.pnl,
            reason: t.reason,
          }))
      : [];

    const ctx: Record<string, unknown> = {
      strategy: allValues.strategy,
      symbol: normalizeBinanceSymbol(allValues.symbol),
      market: isS2 ? "futures" : allValues.market,
      timeframe: allValues.timeframe,
      days: activeDays,
      initialUsdt: allValues.initialUsdt,
      enableShort: isSpot ? false : allValues.enableShort,
      enable2a: allValues.enable2a,
      enable2b: allValues.enable2b,
      riskParams: {
        leverage: isSpot ? 1 : allValues.leverage,
        riskPerTradePct: allValues.riskPerTradePct,
        maxNotionalEquityRatio: allValues.maxNotionalEquityRatio,
        feeRate: toDec(allValues.feeRatePct).div(100).toNumber(),
        slippageRate: toDec(allValues.slippageRatePct).div(100).toNumber(),
        maxDrawdownPct: allValues.maxDrawdownPct,
        enableDrawdownGuard: allValues.enableDrawdownGuard,
      },
      currentParams: isS2 ? extractS2Params(allValues) : extractS1Params(allValues),
      unlockedParams,
    };

    if (result?.metrics) {
      ctx.latestResult = {
        totalReturnPct: result.metrics.totalReturnPct,
        buyAndHoldPct: result.metrics.buyAndHoldPct,
        maxDrawdownPct: result.metrics.maxDrawdownPct,
        winRatePct: result.metrics.winRatePct,
        profitFactor: result.metrics.profitFactor,
        tradeCount: result.metrics.tradeCount,
        totalFees: result.metrics.totalFees,
        slippageLoss: result.metrics.slippageLoss,
        worstLosses,
      };
    }
    return ctx;
  }, [allValues, activeDays, isS2, isSpot, result, unlockedParams]);

  const unlockedCount = useMemo(() => {
    const s = new Set(unlockedParams);
    return allSnakeKeys.filter((k) => s.has(k)).length;
  }, [allSnakeKeys, unlockedParams]);

  const contextSummary = `${normalizeBinanceSymbol(allValues.symbol) || "--"} · ${allValues.timeframe} · ${activeDays}d${activeDays >= 10 ? " · 六四验卷" : ""} · AI 可调 ${unlockedCount}/${allSnakeKeys.length}`;

  const defaultMultiSymbols = useMemo(() => {
    const cur = normalizeBinanceSymbol(allValues.symbol);
    const futures = watchlist
      .filter((i) => i.market === "futures")
      .map((i) => normalizeBinanceSymbol(i.symbol))
      .filter((s) => s.endsWith("USDT"));
    const merged = Array.from(new Set([cur, ...futures].filter((s) => s.endsWith("USDT"))));
    return merged.slice(0, 8);
  }, [allValues.symbol, watchlist]);

  const metrics = result?.metrics;
  const headerRangeLabel = useMemo(() => {
    if (!result || !metrics) return "";
    const firstTs = result.klines[0]?.ts;
    const lastTs = result.klines[result.klines.length - 1]?.ts;
    if (firstTs && lastTs) {
      return `${formatFullTime(firstTs).slice(0, 16)} ~ ${formatFullTime(lastTs).slice(0, 16)}`;
    }
    return `${metrics.startTime} ~ ${metrics.endTime}`;
  }, [result, metrics]);

  const resultStrategyId = String(result?.config.strategy ?? "s1_donchian");
  const resultMarket: MarketType =
    result?.config.market === "spot" ? "spot" : "futures";
  const chartSymbol = normalizeBinanceSymbol(
    (result?.config.symbol as string | undefined) ?? form.getValues("symbol")
  );
  const chartInterval = ((result?.config.timeframe as KLineInterval | undefined) ??
    form.getValues("timeframe")) as KLineInterval;
  const historyItems = historyQuery.data ?? [];
  const profileItems = profilesQuery.data ?? [];
  const multiEvalCount = multiEvalResult?.items.length ?? 0;
  const recentThree = historyItems.slice(0, 3);

  const rightTabs: Array<{ id: BacktestRightTab; label: string; count?: number }> = [
    { id: "ai", label: "AI 调参" },
    { id: "multi", label: "验算", count: multiEvalCount > 0 ? multiEvalCount : undefined },
    { id: "history", label: "历史", count: historyItems.length },
    { id: "presets", label: "方案", count: profileItems.length },
  ];

  return (
    <div
      ref={containerRef}
      className="flex h-full min-h-0 overflow-hidden bg-canvas"
    >
      {/* 左侧可拖拽参数栏 */}
      <div
        aria-hidden={panelCollapsed}
        inert={panelCollapsed}
        style={{ width: panelCollapsed ? 0 : effectiveLeftWidth }}
        className={cn(
          "relative flex h-full shrink-0 overflow-hidden bg-panel",
          !panelCollapsed
            ? "border-r border-line opacity-100"
            : "pointer-events-none border-r-0 opacity-0",
          resizingSide === null && "transition-[width,opacity] duration-200 ease-out"
        )}
      >
        <BacktestConfigSidebar
          width={effectiveLeftWidth}
          control={form.control}
          errors={form.formState.errors}
          setValue={form.setValue}
          allValues={allValues}
          isS2={isS2}
          isSpot={isSpot}
          isRunning={isRunning}
          hasEligibleSymbol={hasEligibleSymbol}
          activeJobId={activeJobId}
          progress={progress}
          syncingArchive={syncingArchive}
          syncArchiveDays={syncArchiveDays}
          s1TimeframeOptions={s1TimeframeOptions}
          s2TimeframeOptions={s2TimeframeOptions}
          s1RangeMode={s1RangeMode}
          s2RangeMode={s2RangeMode}
          strategiesError={strategiesQuery.isError}
          advancedOpen={advancedOpen}
          strategyParamsOpen={strategyParamsOpen}
          unlockedParams={unlockedParams}
          onToggleParamLock={handleToggleParamLock}
          onApplyLockPreset={handleApplyLockPreset}
          onRetryStrategies={() => void strategiesQuery.refetch()}
          onCollapse={() => setPanelCollapsed(true)}
          onSubmit={handleSubmit}
          onCancel={() => void handleCancel()}
          onResetAll={handleResetAll}
          onResetRisk={handleResetRisk}
          onResetStrategy={handleResetStrategy}
          onToggleRisk={() => setAdvancedOpen(!advancedOpen)}
          onToggleStrategy={() => setStrategyParamsOpen(!strategyParamsOpen)}
          onSyncS2Archive={(days) => void handleSyncS2Archive(days)}
          onSetRangeDraft={setRangeDraft}
          onGoAddWatchlist={() => navigate("/terminal?picker=open")}
        />
      </div>

      {!panelCollapsed ? (
        <PanelEdgeHandle
          side="left"
          active={resizingSide === "left"}
          ariaLabel="调整左侧参数栏宽度"
          onPointerDown={(e) => startResize("left", e)}
          onDoubleClick={() => resetPanelWidth("left")}
        />
      ) : null}

      {/* 中间主复盘区 */}
      <main
        style={{ minWidth: MIN_CENTER_WIDTH }}
        className="flex min-w-0 flex-1 flex-col overflow-hidden"
      >
        <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-line bg-panel px-3.5">
          <div className="flex min-w-0 items-center gap-2">
            {panelCollapsed ? (
              <Tooltip content="展开参数栏">
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label="展开参数栏"
                  onClick={() => {
                    if (containerWidth > 0 && containerWidth < NARROW_BREAKPOINT) {
                      setRightPanelOpen(false);
                    }
                    setPanelCollapsed(false);
                  }}
                >
                  <PanelLeftOpen className="h-4 w-4" />
                </Button>
              </Tooltip>
            ) : null}

            {result && metrics ? (
              <div className="flex min-w-0 items-center gap-2 text-xs">
                <span className="shrink-0 font-mono text-sm font-semibold text-ink">
                  {chartSymbol}
                </span>
                <span
                  className={cn(
                    "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium",
                    resultMarket === "futures"
                      ? "bg-accent/15 text-accent-soft"
                      : "bg-elevated text-muted"
                  )}
                >
                  {resultMarket === "futures" ? "永续" : "现货"}
                </span>
                <span className="text-muted">·</span>
                <span className="shrink-0 text-ink">
                  {getBacktestStrategyName(resultStrategyId)}
                </span>
                <span className="text-muted">·</span>
                <span className="num shrink-0 text-ink">{chartInterval}</span>
                <span className="num hidden truncate text-muted lg:inline">
                  {headerRangeLabel} ({metrics.barCount} 根)
                </span>
                {result.note ? (
                  <Tooltip content={result.note} maxWidth={340}>
                    <span className="inline-flex shrink-0 items-center text-warn">
                      <AlertTriangle className="h-3.5 w-3.5" />
                    </span>
                  </Tooltip>
                ) : null}
              </div>
            ) : (
              <span className="text-sm font-semibold text-ink">回测调优</span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <Tooltip
              content={
                isLiveMode
                  ? "保存并启用当前参数到实盘（需确认）"
                  : "保存命名方案并启用到模拟盘"
              }
            >
              <Button
                type="button"
                size="xs"
                variant={isLiveMode ? "warn" : "default"}
                onClick={handleOpenHeaderApplyModal}
              >
                <Rocket className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">
                  {isLiveMode ? "启用到实盘" : "启用到模拟盘"}
                </span>
              </Button>
            </Tooltip>

            <Tooltip content={rightPanelOpen ? "收起右侧面板" : "展开右侧面板"}>
              <button
                type="button"
                onClick={() => {
                  if (!rightPanelOpen && containerWidth > 0 && containerWidth < NARROW_BREAKPOINT) {
                    setPanelCollapsed(true);
                  }
                  setRightPanelOpen(!rightPanelOpen);
                }}
                aria-label={rightPanelOpen ? "收起右侧面板" : "展开右侧面板"}
                className={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1 rounded-md border px-2 text-xs transition-colors",
                  rightPanelOpen
                    ? "border-accent/50 bg-accent/15 text-accent-soft"
                    : "border-line bg-elevated/60 text-ink hover:border-line-strong"
                )}
              >
                {rightPanelOpen ? (
                  <PanelRightClose className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <PanelRightOpen className="h-3.5 w-3.5 shrink-0" />
                )}
              </button>
            </Tooltip>
          </div>
        </header>

        <BacktestResultWorkspace
          result={result}
          recentThree={recentThree}
          hasEligibleSymbol={hasEligibleSymbol}
          isRunning={isRunning}
          chartSymbol={chartSymbol}
          resultMarket={resultMarket}
          chartInterval={chartInterval}
          indicators={indicators}
          bottomTab={bottomTab}
          selectedTradeKey={selectedTradeKey}
          selectedTradeTs={selectedTradeTs}
          replayState={replayState}
          equityHandle={equityHandle}
          onStartSubmit={() => void handleSubmit()}
          onLoadHistory={(runId) => void handleLoadHistory(runId)}
          onSetIndicators={setIndicators}
          onSetBottomTab={setBottomTab}
          onResetView={handleResetView}
          onClearSelectedTrade={() => setSelectedTrade(null, null)}
          onSelectTrade={(key, ts) => {
            if (isReplayingRef.current) {
              equityHandle?.skipReplay();
            }
            const stepMs = INTERVAL_MS_MAP[chartInterval];
            setSelectedTrade(key, ts);
            klineHandle?.focusRange(ts, ts, stepMs);
            equityHandle?.focusRange(ts, ts, stepMs);
          }}
          onKlineReady={setKlineHandle}
          onEquityReady={setEquityHandle}
          onReplayStateChange={handleReplayStateChange}
        />
      </main>

      {rightPanelOpen ? (
        <PanelEdgeHandle
          side="right"
          active={resizingSide === "right"}
          ariaLabel="调整右侧面板宽度"
          onPointerDown={(e) => startResize("right", e)}
          onDoubleClick={() => resetPanelWidth("right")}
        />
      ) : null}

      {/* 右侧可拖拽四标签面板：AI 调参 / 验算 / 历史 / 方案 */}
      <div
        aria-hidden={!rightPanelOpen}
        inert={!rightPanelOpen}
        style={{ width: rightPanelOpen ? effectiveRightWidth : 0 }}
        className={cn(
          "relative flex h-full shrink-0 overflow-hidden bg-panel",
          rightPanelOpen
            ? "border-l border-line opacity-100"
            : "pointer-events-none border-l-0 opacity-0",
          resizingSide === null && "transition-[width,opacity] duration-200 ease-out"
        )}
      >
        <div
          style={{ width: effectiveRightWidth }}
          className="flex h-full shrink-0 flex-col overflow-hidden"
        >
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-1.5">
            <div className="flex items-center gap-0.5">
              {rightTabs.map((tab) => {
                const active = rightPanelTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setRightPanelTab(tab.id)}
                    className={cn(
                      "inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors",
                      active
                        ? "bg-accent/15 text-accent-soft"
                        : "text-muted hover:bg-hover/60 hover:text-ink"
                    )}
                  >
                    <span>{tab.label}</span>
                    {tab.count !== undefined ? (
                      <span className="num rounded bg-control/80 px-1 py-0 text-[10px] text-muted">
                        {tab.count}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            <Tooltip content="收起面板">
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                onClick={() => setRightPanelOpen(false)}
                aria-label="收起面板"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </Tooltip>
          </div>

          <div className="min-h-0 flex-1 overflow-hidden">
            {rightPanelTab === "ai" ? (
              <BacktestAiPanel
                workbenchContext={workbenchContext}
                contextSummary={contextSummary}
                runtimeMode={runtimeMode}
                runtimeRiskConfig={optMetaQuery.data?.runtimeRiskConfig}
                onPreviewInChart={handlePreviewActionInChart}
                onOpenApplyModal={handleOpenActionApplyModal}
              />
            ) : rightPanelTab === "multi" ? (
              <BacktestMultiEvalPanel
                baseConfig={buildCurrentBacktestConfig()}
                days={activeDays}
                activeSymbol={chartSymbol}
                isChartRunning={isRunning}
                defaultSymbols={defaultMultiSymbols}
                onSelectSymbol={handleSelectMultiSymbol}
              />
            ) : rightPanelTab === "history" ? (
              <BacktestHistoryPanel
                hideHeader
                items={historyItems}
                activeRunId={result?.runId ?? null}
                isLoading={historyQuery.isLoading}
                isError={historyQuery.isError}
                onClose={() => setRightPanelOpen(false)}
                onRetry={() => void historyQuery.refetch()}
                onSelectRun={(runId) => void handleLoadHistory(runId)}
                onPrefillConfig={handlePrefillConfig}
                onRequestDelete={(item) => setPendingDeleteItem(item)}
              />
            ) : (
              <BacktestPresetsPanel
                runtimeMode={runtimeMode}
                onPreviewProfile={handlePreviewProfileInChart}
              />
            )}
          </div>
        </div>
      </div>

      <ApplyPresetModal
        open={applyPresetPayload !== null}
        onOpenChange={(o) => !o && setApplyPresetPayload(null)}
        payload={applyPresetPayload}
        runtimeMode={runtimeMode}
      />

      <ConfirmActionDialog
        open={pendingDeleteItem !== null}
        onOpenChange={(o) => !o && setPendingDeleteItem(null)}
        tone="danger"
        title="确认删除历史回测记录？"
        description="删除后该条回测结果与成交明细将被永久清除且不可恢复。"
        summary={
          pendingDeleteItem ? (
            <div className="space-y-1 text-xs">
              <div className="font-mono font-medium text-ink">
                {pendingDeleteItem.symbol} · {pendingDeleteItem.timeframe}
              </div>
              <div className="num text-[11px] text-muted">
                {getBacktestStrategyName(pendingDeleteItem.strategy)} ·{" "}
                {formatPct(pendingDeleteItem.metrics.totalReturnPct)} ·{" "}
                {pendingDeleteItem.metrics.tradeCount} 笔
              </div>
            </div>
          ) : undefined
        }
        confirmText="确认删除"
        loading={deletingHistory}
        onConfirm={() => void handleConfirmDeleteHistory()}
      />
    </div>
  );
}
