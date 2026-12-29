import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Controller, useForm, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import type { LogicalRange, MouseEventParams, Time } from "lightweight-charts";
import {
  AlertTriangle,
  BarChart3,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Maximize2,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  BacktestParamsSections,
  RISK_FIELD_KEYS,
  S1_FIELD_KEYS,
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
import { BacktestHistoryDrawer } from "@/components/backtest/BacktestHistoryDrawer";
import {
  BACKTEST_STRATEGY_META,
  getBacktestStrategyName,
  normalizeBacktestStrategyId,
  resolveS2SubFlags,
  type BacktestStrategyId,
  type S1RangeMode,
  type S2RangeMode,
} from "@/components/backtest/strategyMeta";
import {
  cancelBacktest,
  fetchBacktestDetail,
  fetchBacktestHistory,
  fetchBacktestStrategies,
  runBacktest,
  syncS2Archive,
} from "@/api/endpoints";
import {
  BacktestCharts,
  type BacktestDiagnosticTab,
} from "@/components/charts/BacktestCharts";
import {
  KLineChart,
  type KLineChartHandle,
  type KLineIndicatorsState,
} from "@/components/charts/KLineChart";
import {
  SyncedEquityChart,
  type SyncedEquityChartHandle,
  type SyncedEquityReplayState,
} from "@/components/charts/SyncedEquityChart";
import { WatchlistSymbolSelect } from "@/components/market/WatchlistSymbolSelect";
import { VirtualDataTable } from "@/components/tables/VirtualDataTable";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DateRangePicker } from "@/components/ui/date-picker";
import { NumberInput } from "@/components/ui/number-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { eventBus } from "@/services/eventBus";
import { useBacktestStore } from "@/stores/useBacktestStore";
import { useWatchlistStore } from "@/stores/useWatchlistStore";
import type {
  BacktestHistoryItem,
  BacktestProgress,
  BacktestTradeRecord,
} from "@/types/backtest";
import type { KLineInterval, MarketType } from "@/types/market";
import { cn } from "@/utils/cn";
import { INTERVAL_MS_MAP } from "@/utils/constants";
import {
  formatFullTime,
  formatOrderSide,
  formatPct,
  formatPrice,
  formatQty,
  formatSignedUsdt,
  formatTime,
  formatUsdt,
  normalizeBinanceSymbol,
  pnlColorClass,
} from "@/utils/format";
import { toDec } from "@/utils/math";

type BottomTab = "trades" | BacktestDiagnosticTab;
type S1Timeframe = "15m" | "1h" | "4h" | "1d";
type S2Timeframe = "5m" | "15m" | "1h" | "4h";

const DEFAULT_BT_INDICATORS: KLineIndicatorsState = {
  ma: false,
  ema200: true,
  boll: false,
  dc20: true,
  volume: false,
  macd: false,
  showMarkers: true,
  showPriceLines: false,
};

const INDICATOR_OPTIONS: Array<{
  title: string;
  items: Array<{ key: keyof KLineIndicatorsState; label: string }>;
}> = [
  {
    title: "主图叠加",
    items: [
      { key: "ema200", label: "EMA200" },
      { key: "dc20", label: "DC20" },
      { key: "ma", label: "MA" },
      { key: "boll", label: "BOLL" },
    ],
  },
  {
    title: "副图指标",
    items: [
      { key: "volume", label: "VOL" },
      { key: "macd", label: "MACD" },
    ],
  },
  {
    title: "交易图层",
    items: [{ key: "showMarkers", label: "买卖点" }],
  },
];

const S1_RANGE_DAYS: Record<"7d" | "30d" | "90d", number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

function tradeRowKey(row: BacktestTradeRecord, index: number): string {
  return `${row.ts}-${row.side}-${row.price}-${row.amount}-${index}`;
}

function KpiCard({
  label,
  value,
  sub,
  valueClassName,
  title,
}: {
  label: string;
  value: string;
  sub: string;
  valueClassName?: string;
  title?: string;
}) {
  return (
    <div
      title={title}
      className="flex flex-col justify-start rounded-md border border-line/70 bg-panel px-2.5 py-2.5"
    >
      <span className="truncate text-[11px] text-muted">{label}</span>
      <span
        className={cn(
          "num mt-1 whitespace-nowrap text-[18px] font-semibold leading-tight text-ink",
          valueClassName
        )}
      >
        {value}
      </span>
      <span title={sub} className="num mt-1 truncate text-[10.5px] text-muted">
        {sub}
      </span>
    </div>
  );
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
  const s1RangeMode = useBacktestStore((s) => s.s1RangeMode);
  const s2RangeMode = useBacktestStore((s) => s.s2RangeMode);
  const storedStartDate = useBacktestStore((s) => s.startDate);
  const storedEndDate = useBacktestStore((s) => s.endDate);

  const setResult = useBacktestStore((s) => s.setResult);
  const setSelectedTrade = useBacktestStore((s) => s.setSelectedTrade);
  const setLastConfig = useBacktestStore((s) => s.setLastConfig);
  const setFormDraft = useBacktestStore((s) => s.setFormDraft);
  const setAdvancedOpen = useBacktestStore((s) => s.setAdvancedOpen);
  const setStrategyParamsOpen = useBacktestStore((s) => s.setStrategyParamsOpen);
  const setPanelCollapsed = useBacktestStore((s) => s.setPanelCollapsed);
  const setRangeDraft = useBacktestStore((s) => s.setRangeDraft);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [bottomTab, setBottomTab] = useState<BottomTab>("trades");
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

  const form = useForm<BacktestFormValues>({
    resolver: zodResolver(backtestFormSchema),
    defaultValues: {
      ...buildDefaultBacktestFormValues(
        lastConfig,
        storedStartDate,
        storedEndDate
      ),
      ...(useBacktestStore.getState().formDraft ?? {}),
    },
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
  const watchEndDate = allValues.endDate ?? "";

  const isS2 = watchStrategy === "s2_oi_funding";
  const isSpot = !isS2 && watchMarket === "spot";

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

  // 自选水合完成后再做合规回退，避免首屏误切币种
  useEffect(() => {
    if (!watchlistHydrated) return;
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
  }, [watchlistHydrated, eligibleWatchlist, isS2, watchSymbol, watchMarket, form]);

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

  // K 线图与净值/回撤图双向严格同步（缩放、拖拽与十字光标联动，带防递归锁）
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
      kChart.unsubscribeCrosshairMove(onKCrosshair);
      eChart.unsubscribeCrosshairMove(onECrosshair);
    };
  }, [klineHandle, equityHandle, eqBySec, klineCloseBySec]);

  const enabledIndicatorCount = useMemo(
    () =>
      INDICATOR_OPTIONS.reduce(
        (acc, g) => acc + g.items.filter((i) => indicators[i.key]).length,
        0
      ),
    [indicators]
  );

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

  const handleSubmit = form.handleSubmit(async (values) => {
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
      if (s1RangeMode === "7d" || s1RangeMode === "30d" || s1RangeMode === "90d") {
        const rangeDays = S1_RANGE_DAYS[s1RangeMode];
        const warmupBars = calcS1WarmupBars(values);
        limit = Math.min(
          5000,
          Math.max(220, Math.ceil((rangeDays * 86_400_000) / INTERVAL_MS_MAP[effectiveTf]) + warmupBars)
        );
      } else if (s1RangeMode === "custom") {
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
    } else if (s2RangeMode === "custom") {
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
      days: values.days,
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
      s1RangeMode,
      s2RangeMode,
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
  }, onInvalid);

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

  const handlePrefillConfig = useCallback(
    (item: BacktestHistoryItem) => {
      const strat: BacktestStrategyId = normalizeBacktestStrategyId(item.strategy);
      const cfg = item.config ?? {};
      const subFlags = resolveS2SubFlags(item.strategy, cfg);
      const targetMarket: MarketType =
        strat === "s2_oi_funding" ? "futures" : (cfg.market ?? item.market ?? "futures");
      const targetSym = normalizeBinanceSymbol(cfg.symbol ?? item.symbol);

      const wlItems = useWatchlistStore.getState().items;
      const eligible = strat === "s2_oi_funding" ? wlItems.filter((i) => i.market === "futures") : wlItems;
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
      setHistoryOpen(false);
      if (exists || !chosen) {
        toast.success(`已回填 ${item.symbol} 参数至左侧表单`);
      } else {
        toast.info(`${targetSym} 已不在自选池，已回填其余参数并切换至 ${chosen.symbol}`);
      }
    },
    [form, setFormDraft, setLastConfig, setRangeDraft]
  );

  const handleResetView = useCallback(() => {
    klineHandle?.chart.timeScale().fitContent();
    equityHandle?.chart.timeScale().fitContent();
  }, [klineHandle, equityHandle]);

  const tradeColumns = useMemo<ColumnDef<BacktestTradeRecord, unknown>[]>(
    () => [
      {
        accessorKey: "ts",
        header: "时间",
        size: 124,
        cell: ({ row }) => (
          <span className="num text-muted">{formatTime(row.original.ts, true)}</span>
        ),
      },
      {
        accessorKey: "side",
        header: "方向",
        size: 76,
        cell: ({ row }) => {
          const info = formatOrderSide(row.original.side);
          return <Badge variant={info.variant}>{info.label}</Badge>;
        },
      },
      {
        accessorKey: "price",
        header: "成交价",
        meta: { align: "right" },
        cell: ({ row }) => <span className="num">{formatPrice(row.original.price)}</span>,
      },
      {
        accessorKey: "amount",
        header: "数量",
        meta: { align: "right" },
        cell: ({ row }) => <span className="num">{formatQty(row.original.amount)}</span>,
      },
      {
        accessorKey: "cost",
        header: "成交额",
        meta: { align: "right" },
        cell: ({ row }) => <span className="num">{formatUsdt(row.original.cost)}</span>,
      },
      {
        accessorKey: "fee",
        header: "手续费",
        meta: { align: "right" },
        cell: ({ row }) => <span className="num text-muted">{formatUsdt(row.original.fee, 4)}</span>,
      },
      {
        accessorKey: "pnl",
        header: "净盈亏",
        meta: { align: "right" },
        cell: ({ row }) =>
          row.original.pnl === null ? (
            <span className="text-muted">--</span>
          ) : (
            <span className={cn("num font-medium", pnlColorClass(row.original.pnl))}>
              {formatSignedUsdt(row.original.pnl)}
            </span>
          ),
      },
      {
        accessorKey: "reason",
        header: "原因",
        cell: ({ row }) => (
          <span className="block max-w-[200px] truncate text-muted" title={row.original.reason}>
            {row.original.reason || "--"}
          </span>
        ),
      },
    ],
    []
  );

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
  const errors = form.formState.errors;
  const historyItems = historyQuery.data ?? [];
  const recentThree = historyItems.slice(0, 3);
  const totalFriction = metrics ? metrics.totalFees + metrics.slippageLoss : 0;

  return (
    <div className="flex h-full min-h-0 overflow-hidden bg-canvas">
      {/* 左侧参数配置栏 */}
      <aside
        className={cn(
          "flex shrink-0 flex-col border-r border-line bg-panel transition-[width] duration-150",
          panelCollapsed ? "w-10" : "w-[320px]"
        )}
      >
        <div
          className={cn(
            "flex h-11 shrink-0 items-center border-b border-line",
            panelCollapsed ? "justify-center" : "justify-between px-3.5"
          )}
        >
          {!panelCollapsed ? (
            <span className="text-sm font-semibold text-ink">回测配置</span>
          ) : null}
          <div className="flex items-center gap-0.5">
            {!panelCollapsed ? (
              <Button
                type="button"
                size="icon"
                variant="ghost"
                disabled={isRunning}
                onClick={handleResetAll}
                title="恢复当前策略全部默认参数"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
            ) : null}
            <Button
              size="icon"
              variant="ghost"
              onClick={() => setPanelCollapsed(!panelCollapsed)}
              title={panelCollapsed ? "展开参数栏" : "收起参数栏"}
            >
              {panelCollapsed ? (
                <ChevronRight className="h-4 w-4" />
              ) : (
                <ChevronLeft className="h-4 w-4" />
              )}
            </Button>
          </div>
        </div>

        {panelCollapsed ? (
          <div className="mt-auto flex flex-col items-center p-1.5">
            <Button
              size="icon"
              disabled={!hasEligibleSymbol || isRunning}
              loading={isRunning}
              onClick={() => void handleSubmit()}
              title="使用当前参数开始回测"
            >
              {!isRunning ? <Play className="h-3.5 w-3.5" /> : null}
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
            <div className="flex-1 space-y-4 overflow-y-auto px-3.5 py-3.5">
              {strategiesQuery.isError ? (
                <div className="flex items-center justify-between gap-2 rounded-md border border-down/40 bg-down/10 px-2.5 py-2 text-xs text-down">
                  <span className="flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    策略元数据加载失败
                  </span>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => void strategiesQuery.refetch()}
                  >
                    重试
                  </Button>
                </div>
              ) : null}

              {/* 交易策略 */}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted">交易策略</label>
                <Controller
                  control={form.control}
                  name="strategy"
                  render={({ field }) => (
                    <Select
                      disabled={isRunning}
                      value={field.value}
                      onValueChange={(v) => {
                        const nextStrat = v as BacktestStrategyId;
                        if (nextStrat !== field.value) {
                          field.onChange(nextStrat);
                          form.setValue(
                            "timeframe",
                            nextStrat === "s2_oi_funding" ? "15m" : "1h",
                            { shouldValidate: true }
                          );
                        }
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue>{BACKTEST_STRATEGY_META[field.value].name}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {(["s1_donchian", "s2_oi_funding"] as BacktestStrategyId[]).map(
                          (id) => (
                            <SelectItem key={id} value={id} className="py-2">
                              <div className="flex flex-col gap-0.5">
                                <span className="text-[13px] font-medium text-ink">
                                  {BACKTEST_STRATEGY_META[id].name}
                                </span>
                                <span className="text-[11px] text-muted">
                                  {BACKTEST_STRATEGY_META[id].subtitle}
                                </span>
                              </div>
                            </SelectItem>
                          )
                        )}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>

              {/* 自选币种 */}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted">自选币种</label>
                <WatchlistSymbolSelect
                  value={watchSymbol}
                  market={watchMarket}
                  futuresOnly={isS2}
                  disabled={isRunning}
                  error={errors.symbol?.message}
                  onChange={(sym, mkt) => {
                    form.setValue("symbol", sym, { shouldValidate: true });
                    form.setValue("market", mkt, { shouldValidate: true });
                  }}
                  onGoAddWatchlist={() => navigate("/terminal?picker=open")}
                />
                {errors.symbol?.message ? (
                  <p className="text-[11px] text-down">{errors.symbol.message}</p>
                ) : null}
              </div>

              {/* 周期与范围 */}
              {isS2 ? (
                <div className="space-y-2">
                  <label className="text-xs font-medium text-muted">周期与范围</label>
                  <div className="grid grid-cols-[2fr_3fr] gap-2">
                    <Controller
                      control={form.control}
                      name="timeframe"
                      render={({ field }) => (
                        <Select
                          disabled={isRunning}
                          value={field.value}
                          onValueChange={(v) => field.onChange(v)}
                        >
                          <SelectTrigger size="sm" className="font-mono">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {s2TimeframeOptions.map((tf) => (
                              <SelectItem key={tf} value={tf} className="font-mono">
                                {tf}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    />
                    <Select
                      disabled={isRunning}
                      value={s2RangeMode}
                      onValueChange={(v) => {
                        const nextMode = v as S2RangeMode;
                        setRangeDraft({ s2RangeMode: nextMode });
                        if (nextMode !== "custom") {
                          form.setValue("days", Number(nextMode));
                        }
                      }}
                    >
                      <SelectTrigger size="sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="3">近 3 天</SelectItem>
                        <SelectItem value="7">近 7 天</SelectItem>
                        <SelectItem value="14">近 14 天</SelectItem>
                        <SelectItem value="28">近 28 天</SelectItem>
                        <SelectItem value="60">近 60 天</SelectItem>
                        <SelectItem value="90">近 90 天</SelectItem>
                        <SelectItem value="180">近 180 天</SelectItem>
                        <SelectItem value="custom">自定义日期</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {s2RangeMode === "custom" ? (
                    <div className="space-y-1">
                      <DateRangePicker
                        size="sm"
                        disabled={isRunning}
                        placeholder="选择起止日期"
                        value={{ start: watchStartDate, end: watchEndDate }}
                        onChange={(next) => {
                          form.setValue("startDate", next.start);
                          form.setValue("endDate", next.end);
                          setRangeDraft({ startDate: next.start, endDate: next.end });
                        }}
                      />
                    </div>
                  ) : null}
                  {syncArchiveDays !== null ? (
                    <div className="space-y-1.5 rounded-md border border-line/70 bg-canvas/50 p-2">
                      <p className="text-[10px] leading-snug text-muted">
                        超过 30 天的 5m OI/买卖比需同步 Binance Vision 历史归档
                      </p>
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        className="w-full"
                        loading={syncingArchive}
                        disabled={!watchSymbol || isRunning}
                        onClick={() => void handleSyncS2Archive(syncArchiveDays)}
                      >
                        {!syncingArchive ? <RefreshCw className="h-3 w-3" /> : null}
                        同步近 {syncArchiveDays} 天历史归档
                      </Button>
                    </div>
                  ) : null}
                  {errors.timeframe?.message ? (
                    <p className="text-[11px] text-down">{errors.timeframe.message}</p>
                  ) : null}
                  {errors.days?.message ? (
                    <p className="text-[11px] text-down">{errors.days.message}</p>
                  ) : null}
                </div>
              ) : (
                <div className="space-y-2">
                  <label className="text-xs font-medium text-muted">周期与范围</label>
                  <div className="grid grid-cols-[2fr_3fr] gap-2">
                    <Controller
                      control={form.control}
                      name="timeframe"
                      render={({ field }) => (
                        <Select
                          disabled={isRunning}
                          value={field.value}
                          onValueChange={(v) => field.onChange(v)}
                        >
                          <SelectTrigger size="sm" className="font-mono">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {s1TimeframeOptions.map((tf) => (
                              <SelectItem key={tf} value={tf} className="font-mono">
                                {tf}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    />
                    <Select
                      disabled={isRunning}
                      value={s1RangeMode}
                      onValueChange={(v) =>
                        setRangeDraft({ s1RangeMode: v as S1RangeMode })
                      }
                    >
                      <SelectTrigger size="sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="7d">近 7 天</SelectItem>
                        <SelectItem value="30d">近 30 天</SelectItem>
                        <SelectItem value="90d">近 90 天</SelectItem>
                        <SelectItem value="custom">自定义日期</SelectItem>
                        <SelectItem value="limit">按 K 线根数</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {s1RangeMode === "custom" ? (
                    <DateRangePicker
                      size="sm"
                      disabled={isRunning}
                      placeholder="选择起止日期"
                      value={{ start: watchStartDate, end: watchEndDate }}
                      onChange={(next) => {
                        form.setValue("startDate", next.start);
                        form.setValue("endDate", next.end);
                        setRangeDraft({ startDate: next.start, endDate: next.end });
                      }}
                    />
                  ) : null}

                  {s1RangeMode === "limit" ? (
                    <div className="space-y-1">
                      <Controller
                        control={form.control}
                        name="limit"
                        render={({ field }) => (
                          <NumberInput
                            size="sm"
                            integer
                            stepper
                            unit="根"
                            min={220}
                            max={5000}
                            step={10}
                            disabled={isRunning}
                            value={field.value}
                            onValueChange={field.onChange}
                            onBlur={field.onBlur}
                            name={field.name}
                            invalid={Boolean(errors.limit)}
                          />
                        )}
                      />
                      {errors.limit?.message ? (
                        <p className="text-[11px] text-down">{errors.limit.message}</p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )}

              <BacktestParamsSections
                control={form.control}
                errors={errors}
                values={allValues}
                isS2={isS2}
                isSpot={isSpot}
                isRunning={isRunning}
                riskOpen={advancedOpen}
                strategyOpen={strategyParamsOpen}
                onToggleRisk={() => setAdvancedOpen(!advancedOpen)}
                onToggleStrategy={() => setStrategyParamsOpen(!strategyParamsOpen)}
                onResetRisk={handleResetRisk}
                onResetStrategy={handleResetStrategy}
              />
            </div>

            {/* 底部固定执行区 */}
            <div className="mt-auto shrink-0 space-y-2 border-t border-line/70 p-3">
              {progress && (isRunning || progress.status === "FAILED") ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span
                      className={cn(
                        "truncate",
                        progress.status === "FAILED" ? "text-down" : "text-muted"
                      )}
                    >
                      {progress.stage}
                    </span>
                    <span className="num shrink-0 text-ink">
                      {Math.round(progress.progress)}%
                    </span>
                  </div>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-elevated">
                    <div
                      className={cn(
                        "h-full transition-all duration-150",
                        progress.status === "FAILED" ? "bg-down" : "bg-accent"
                      )}
                      style={{ width: `${Math.min(100, Math.max(0, progress.progress))}%` }}
                    />
                  </div>
                </div>
              ) : null}

              <div className="flex gap-2">
                <Button
                  type="submit"
                  className="flex-1"
                  disabled={!hasEligibleSymbol}
                  loading={isRunning}
                >
                  {!isRunning ? <Play className="h-3.5 w-3.5" /> : null}
                  {isRunning ? "回测计算中…" : "开始回测"}
                </Button>
                {isRunning && activeJobId && activeJobId !== "pending" ? (
                  <Button
                    type="button"
                    variant="danger"
                    size="icon"
                    onClick={handleCancel}
                    title="取消回测"
                  >
                    <Square className="h-3.5 w-3.5" />
                  </Button>
                ) : null}
              </div>
            </div>
          </form>
        )}
      </aside>

      {/* 右侧主复盘区 */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* 44px 顶部结果头栏 */}
        <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-line bg-panel px-3.5">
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
                <span
                  title={result.note}
                  className="inline-flex shrink-0 items-center text-warn"
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                </span>
              ) : null}
            </div>
          ) : (
            <span className="text-sm font-semibold text-ink">策略回测与复盘</span>
          )}

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setHistoryOpen(true)}
            className="shrink-0"
          >
            <Clock className="h-3.5 w-3.5" />
            <span>
              历史 (<span className="num">{historyItems.length}</span>)
            </span>
          </Button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {!result ? (
            <div className="flex h-full min-h-[420px] flex-col items-center justify-center gap-4 rounded-lg border border-dashed border-line bg-panel/40 p-8 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-elevated text-muted">
                <BarChart3 className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <p className="text-base font-medium text-ink">准备就绪，等待回测</p>
                <p className="text-xs text-muted">
                  在左侧选定策略与自选币种后点击开始回测
                </p>
              </div>
              <Button
                type="button"
                disabled={!hasEligibleSymbol || isRunning}
                loading={isRunning}
                onClick={() => void handleSubmit()}
              >
                {!isRunning ? <Play className="h-3.5 w-3.5" /> : null}
                立即使用当前参数回测
              </Button>

              {recentThree.length > 0 ? (
                <div className="mt-4 w-full max-w-2xl space-y-2 text-left">
                  <div className="text-[11px] font-medium text-muted">最近回测</div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {recentThree.map((item) => (
                      <button
                        key={item.runId}
                        type="button"
                        onClick={() => void handleLoadHistory(item.runId)}
                        className="flex flex-col gap-1 rounded-md border border-line/70 bg-panel px-3 py-2.5 text-left transition-colors hover:border-line-strong hover:bg-hover/60"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono text-xs font-medium text-ink">
                            {item.symbol}
                          </span>
                          <span
                            className={cn(
                              "num shrink-0 text-xs font-semibold",
                              pnlColorClass(item.metrics.totalReturnPct)
                            )}
                          >
                            {formatPct(item.metrics.totalReturnPct)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-muted">
                          <span className="truncate">
                            {getBacktestStrategyName(item.strategy)} · {item.timeframe}
                          </span>
                          <span className="num shrink-0">{item.metrics.tradeCount} 笔</span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              {/* 单行 5 格核心 KPI 条 */}
              {metrics ? (
                <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
                  <KpiCard
                    label="总收益率"
                    value={formatPct(metrics.totalReturnPct)}
                    sub={`期末 ${formatUsdt(metrics.finalEquity)} · 基准 ${formatPct(metrics.buyAndHoldPct)}`}
                    title={`期末净值 ${formatUsdt(metrics.finalEquity)} USDT · 买入持有基准 ${formatPct(metrics.buyAndHoldPct)}`}
                    valueClassName={pnlColorClass(metrics.totalReturnPct)}
                  />
                  <KpiCard
                    label="最大回撤"
                    value={formatPct(-Math.abs(metrics.maxDrawdownPct), 2, false)}
                    sub={`夏普 ${metrics.sharpeRatio.toFixed(2)} · 索提诺 ${metrics.sortinoRatio.toFixed(2)}`}
                    valueClassName="text-down"
                  />
                  <KpiCard
                    label="胜率"
                    value={formatPct(metrics.winRatePct, 1, false)}
                    sub={`${metrics.winTrades} 胜 / ${metrics.lossTrades} 负`}
                  />
                  <KpiCard
                    label="盈亏比 (PF)"
                    value={metrics.profitFactor.toFixed(2)}
                    sub={`最大连亏 ${metrics.maxConsecutiveLosses} 次`}
                  />
                  <KpiCard
                    label="交易笔数"
                    value={`${metrics.tradeCount} 笔`}
                    sub={`总磨损 ${formatUsdt(totalFriction)} USDT`}
                    title={`手续费 ${formatUsdt(metrics.totalFees, 4)} USDT · 滑点 ${formatUsdt(metrics.slippageLoss, 4)} USDT · 资金费 ${formatSignedUsdt(metrics.fundingPnl, 4)} USDT · 年化收益 ${formatPct(metrics.annualizedReturnPct)}`}
                  />
                </div>
              ) : null}

              {/* 双向联动双图卡片 */}
              <div className="overflow-hidden rounded-lg border border-line bg-panel">
                <div className="flex h-9 items-center justify-between border-b border-line bg-elevated px-3 text-xs">
                  <span className="font-mono font-medium text-ink">
                    {chartSymbol} · {chartInterval}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Popover>
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          className="group flex h-7 items-center gap-1 rounded border border-line bg-control px-2 text-xs text-ink transition-colors hover:border-line-strong data-[state=open]:border-accent"
                        >
                          <span>
                            指标 (<span className="num">{enabledIndicatorCount}</span>)
                          </span>
                          <ChevronDown className="h-3 w-3 text-muted transition-transform duration-150 group-data-[state=open]:rotate-180" />
                        </button>
                      </PopoverTrigger>
                      <PopoverContent align="end" className="w-[196px] p-1.5">
                        <div className="space-y-1">
                          {INDICATOR_OPTIONS.map((group, gIdx) => (
                            <div
                              key={group.title}
                              className={gIdx > 0 ? "border-t border-line-subtle pt-1" : ""}
                            >
                              <div className="px-2 py-0.5 text-[11px] font-medium text-muted">
                                {group.title}
                              </div>
                              {group.items.map(({ key, label }) => {
                                const checked = indicators[key];
                                return (
                                  <button
                                    key={key}
                                    type="button"
                                    onClick={() =>
                                      setIndicators((prev) => ({
                                        ...prev,
                                        [key]: !prev[key],
                                      }))
                                    }
                                    className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-ink transition-colors hover:bg-hover"
                                  >
                                    <span
                                      className={cn(
                                        "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition-colors",
                                        checked
                                          ? "border-accent bg-accent text-white"
                                          : "border-line-strong bg-control"
                                      )}
                                    >
                                      {checked ? (
                                        <Check className="h-2.5 w-2.5 stroke-[3]" />
                                      ) : null}
                                    </span>
                                    <span>{label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          ))}
                          <div className="flex justify-end border-t border-line-subtle px-1 pt-1">
                            <button
                              type="button"
                              onClick={() => setIndicators({ ...DEFAULT_BT_INDICATORS })}
                              className="rounded px-2 py-0.5 text-xs text-muted hover:bg-hover hover:text-ink"
                            >
                              重置默认
                            </button>
                          </div>
                        </div>
                      </PopoverContent>
                    </Popover>

                    {replayState.replaying ? (
                      <>
                        <span className="num rounded bg-control px-2 py-0.5 text-[11px] text-accent-soft">
                          回放中 {replayState.pct}%
                        </span>
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          className="h-7 px-2 text-[11px]"
                          onClick={() => equityHandle?.skipReplay()}
                        >
                          跳过
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        className="h-7 px-2 text-[11px]"
                        disabled={!replayState.canReplay}
                        onClick={() => equityHandle?.startReplay()}
                        title="动态播放净值生成过程"
                      >
                        <RotateCcw className="h-3 w-3" />
                        重播
                      </Button>
                    )}

                    <button
                      type="button"
                      onClick={handleResetView}
                      title="重置双图视角"
                      aria-label="重置双图视角"
                      className="flex h-7 w-7 items-center justify-center rounded border border-line bg-control text-muted transition-colors hover:border-line-strong hover:text-ink"
                    >
                      <Maximize2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="h-[300px] w-full border-b border-line">
                  <KLineChart
                    symbol={chartSymbol}
                    market={resultMarket}
                    interval={chartInterval}
                    bars={result.klines}
                    indicators={indicators}
                    markers={result.markers}
                    live={false}
                    fitTriggerKey={result.runId}
                    onChartReady={setKlineHandle}
                  />
                </div>

                <div className="h-[210px] w-full">
                  <SyncedEquityChart
                    equityCurve={result.equityCurve}
                    drawdownCurve={result.drawdownCurve}
                    initialUsdt={result.metrics.initialUsdt}
                    replayKey={result.runId}
                    onChartReady={setEquityHandle}
                    onReplayStateChange={handleReplayStateChange}
                  />
                </div>
              </div>

              {/* 合并 4 Tab 复盘面板 */}
              <div className="overflow-hidden rounded-lg border border-line bg-panel">
                <div className="flex items-center justify-between gap-2 border-b border-line px-3">
                  <Tabs
                    value={bottomTab}
                    onValueChange={(v) => setBottomTab(v as BottomTab)}
                  >
                    <TabsList className="border-b-0">
                      <TabsTrigger value="trades" className="py-2 text-xs">
                        成交明细 (<span className="num">{result.trades.length}</span>)
                      </TabsTrigger>
                      <TabsTrigger value="pnl" className="py-2 text-xs">
                        盈亏分布
                      </TabsTrigger>
                      <TabsTrigger value="holding" className="py-2 text-xs">
                        持仓时长
                      </TabsTrigger>
                      <TabsTrigger value="monthly" className="py-2 text-xs">
                        月度热力
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>

                  <div className="flex shrink-0 items-center gap-2 text-xs text-muted">
                    {bottomTab === "trades" && selectedTradeTs !== null ? (
                      <>
                        <span className="num text-ink">
                          当前聚焦：{formatFullTime(selectedTradeTs)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedTrade(null, null)}
                          className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-muted hover:bg-hover hover:text-ink"
                        >
                          <X className="h-3 w-3" />
                          清除聚焦
                        </button>
                      </>
                    ) : bottomTab === "pnl" ? (
                      <span>单位: USDT / 笔</span>
                    ) : bottomTab === "holding" ? (
                      <span>横轴: 小时 · 纵轴: USDT</span>
                    ) : bottomTab === "monthly" ? (
                      <span>单位: %</span>
                    ) : null}
                  </div>
                </div>

                {bottomTab === "trades" ? (
                  <VirtualDataTable
                    data={result.trades}
                    columns={tradeColumns}
                    heightClassName="h-[300px]"
                    className="rounded-none border-0"
                    resetSortKey={result.runId}
                    resetScrollKey={result.runId}
                    getRowKey={(row, idx) => tradeRowKey(row, idx)}
                    selectedRowKey={selectedTradeKey}
                    onRowClick={(row, idx) => {
                      if (isReplayingRef.current) {
                        equityHandle?.skipReplay();
                      }
                      const key = tradeRowKey(row, idx);
                      const stepMs = INTERVAL_MS_MAP[chartInterval];
                      setSelectedTrade(key, row.ts);
                      klineHandle?.focusRange(row.ts, row.ts, stepMs);
                      equityHandle?.focusRange(row.ts, row.ts, stepMs);
                    }}
                    emptyText="本次回测区间未触发交易信号"
                  />
                ) : (
                  <BacktestCharts
                    activeChart={bottomTab}
                    monthlyReturns={result.monthlyReturns}
                    pnlDistribution={result.pnlDistribution}
                    holdingScatter={result.holdingScatter}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      <BacktestHistoryDrawer
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        items={historyItems}
        activeRunId={result?.runId ?? null}
        isLoading={historyQuery.isLoading}
        isError={historyQuery.isError}
        onRetry={() => void historyQuery.refetch()}
        onSelectRun={(runId) => void handleLoadHistory(runId)}
        onPrefillConfig={handlePrefillConfig}
      />
    </div>
  );
}
