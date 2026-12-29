import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Lock,
  Pause,
  Play,
  ShieldAlert,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import {
  cancelAllOrders,
  cancelOrder,
  closePosition,
  controlStrategy,
  fetchKlines,
  fetchMarketSymbols,
  fetchSettings,
  fetchTradingSnapshot,
  placeOrder,
  updatePositionProtection,
} from "@/api/endpoints";
import { getBacktestStrategyName } from "@/components/backtest/strategyMeta";
import {
  KLineChart,
  type ChartPriceLine,
  type KLineIndicatorsState,
} from "@/components/charts/KLineChart";
import { SymbolPickerModal } from "@/components/market/SymbolPickerModal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { NumberInput } from "@/components/ui/number-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { wsClient } from "@/services/wsClient";
import { isUpstreamDegraded, tickerKey, useMarketStore } from "@/stores/useMarketStore";
import { useSystemStore } from "@/stores/useSystemStore";
import { useTradingStore } from "@/stores/useTradingStore";
import { useWatchlistStore } from "@/stores/useWatchlistStore";
import type { KLineBar, KLineInterval, MarketType, SignalMarker } from "@/types/market";
import type { Order, Position, StrategyLogItem, StrategyLogLevel } from "@/types/trading";
import { getChartTheme } from "@/utils/chartTheme";
import { cn } from "@/utils/cn";
import { DEFAULT_WATCHLIST_GROUP_NAME } from "@/utils/constants";
import {
  formatCountdown,
  formatOrderSide,
  formatOrderType,
  formatPct,
  formatPrice,
  formatPriceRaw,
  formatQty,
  formatSignedUsdt,
  formatTime,
  formatUsdt,
  pnlColorClass,
} from "@/utils/format";
import {
  calcFee,
  calcMargin,
  calcNotional,
  calcOrderQuantityFromPercent,
  calcRiskRewardRatio,
  toDec,
} from "@/utils/math";

const DEFAULT_INDICATORS: KLineIndicatorsState = {
  ma: false,
  ema200: true,
  boll: false,
  dc20: true,
  volume: true,
  macd: false,
  showMarkers: false,
  showPriceLines: true,
};

const INDICATOR_GROUPS: Array<{
  title: string;
  items: Array<{ key: keyof KLineIndicatorsState; label: string }>;
}> = [
  {
    title: "主图叠加",
    items: [
      { key: "ema200", label: "EMA200" },
      { key: "dc20", label: "DC20 (价格突破通道)" },
      { key: "ma", label: "MA (7/25/99)" },
      { key: "boll", label: "BOLL" },
    ],
  },
  {
    title: "副图指标",
    items: [
      { key: "volume", label: "VOL (成交量)" },
      { key: "macd", label: "MACD" },
    ],
  },
  {
    title: "交易图层",
    items: [
      { key: "showPriceLines", label: "持仓 / 止盈止损线" },
      { key: "showMarkers", label: "策略买卖点" },
    ],
  },
];

const LOG_LEVELS: Array<"ALL" | StrategyLogLevel> = ["ALL", "INFO", "SIGNAL", "ORDER", "RISK", "ERROR"];

const orderSchema = z
  .object({
    side: z.enum(["LONG", "SHORT"]),
    type: z.enum(["MARKET", "LIMIT"]),
    price: z.string().optional(),
    quantity: z.string().refine((v) => toDec(v).gt(0), "数量必须大于 0"),
    tpPrice: z.string().optional(),
    slPrice: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === "LIMIT" && !toDec(data.price).gt(0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["price"],
        message: "限价单必须填写大于 0 的委托价格",
      });
    }
  });

type OrderFormValues = z.infer<typeof orderSchema>;

type PendingConfirm =
  | { kind: "CLOSE"; pos: Position }
  | { kind: "REVERSE"; pos: Position }
  | { kind: "CANCEL"; order: Order }
  | { kind: "CANCEL_ALL" };

function makeClientOrderId(): string {
  const rand = Math.random().toString(16).slice(2, 6);
  return `b_ui_ord_${Date.now()}_${rand}`.slice(0, 36);
}

function TerminalTopBar({
  fallbackPrice,
  indicators,
  onToggleIndicator,
  onResetIndicators,
  onOpenPicker,
}: {
  fallbackPrice: number;
  indicators: KLineIndicatorsState;
  onToggleIndicator: (key: keyof KLineIndicatorsState) => void;
  onResetIndicators: () => void;
  onOpenPicker: (view?: "browse" | "manage") => void;
}) {
  const activeSymbol = useMarketStore((s) => s.activeSymbol);
  const activeMarket = useMarketStore((s) => s.activeMarket);
  const interval = useMarketStore((s) => s.interval);
  const setIntervalTf = useMarketStore((s) => s.setInterval);
  const ticker = useMarketStore((s) => s.tickers[tickerKey(s.activeMarket, s.activeSymbol)]);
  const groups = useWatchlistStore((s) => s.groups);
  const watchlistItems = useWatchlistStore((s) => s.items);
  const toggleDefaultFavorite = useWatchlistStore((s) => s.toggleDefaultFavorite);
  const restoreMultiGroupFavorite = useWatchlistStore((s) => s.restoreMultiGroupFavorite);

  const [countdown, setCountdown] = useState("--");
  const [flashClass, setFlashClass] = useState("");
  const prevPriceRef = useRef<number | null>(null);

  const isFavorite = useMemo(
    () => watchlistItems.some((i) => i.symbol === activeSymbol && i.market === activeMarket),
    [watchlistItems, activeSymbol, activeMarket]
  );

  const enabledIndicatorCount = useMemo(
    () => Object.values(indicators).filter(Boolean).length,
    [indicators]
  );

  const handleToggleFav = () => {
    const res = toggleDefaultFavorite(activeSymbol, activeMarket);
    if (res.added) {
      if (groups.length > 1) {
        toast.success(`已加入「${DEFAULT_WATCHLIST_GROUP_NAME}」分组：${activeSymbol}`, {
          action: {
            label: "调整分组",
            onClick: () => onOpenPicker("manage"),
          },
        });
      } else {
        toast.success(`已加入「${DEFAULT_WATCHLIST_GROUP_NAME}」分组：${activeSymbol}`);
      }
    } else if (res.removedFrom.length > 0) {
      toast(`已移出自选：${activeSymbol}`, {
        duration: 4000,
        action: {
          label: "撤销",
          onClick: () => restoreMultiGroupFavorite(activeSymbol, activeMarket, res.removedFrom),
        },
      });
    }
  };

  useEffect(() => {
    const chs = [`ticker:${activeMarket}:${activeSymbol}`];
    wsClient.subscribe(chs);
    return () => {
      wsClient.unsubscribe(chs);
    };
  }, [activeMarket, activeSymbol]);

  useEffect(() => {
    const next = ticker?.last;
    if (!next) return;
    if (prevPriceRef.current !== null && prevPriceRef.current !== next) {
      setFlashClass(next > prevPriceRef.current ? "flash-up" : "flash-down");
      const timer = window.setTimeout(() => setFlashClass(""), 250);
      prevPriceRef.current = next;
      return () => window.clearTimeout(timer);
    }
    prevPriceRef.current = next;
    return undefined;
  }, [ticker?.last]);

  useEffect(() => {
    if (activeMarket !== "futures") return undefined;
    const tick = () => setCountdown(formatCountdown(ticker?.nextFundingTs));
    tick();
    const t = window.setInterval(tick, 1000);
    return () => window.clearInterval(t);
  }, [activeMarket, ticker?.nextFundingTs]);

  const lastPrice = ticker?.last ?? fallbackPrice;

  return (
    <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-line bg-panel px-3">
      <div className="flex min-w-0 items-center gap-3 overflow-x-auto">
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-label={isFavorite ? "移出自选" : "加入自选"}
            title={isFavorite ? "移出自选" : `加入「${DEFAULT_WATCHLIST_GROUP_NAME}」分组`}
            onClick={handleToggleFav}
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded transition-colors hover:bg-hover",
              isFavorite ? "text-warn" : "text-muted hover:text-warn"
            )}
          >
            <Star className={cn("h-4 w-4", isFavorite && "fill-current")} />
          </button>

          <button
            type="button"
            onClick={() => onOpenPicker("browse")}
            title="打开选币与分组管理 (/ 或 Ctrl+P)"
            className="flex h-8 items-center gap-1.5 rounded-md border border-line bg-control px-2.5 transition-colors hover:border-line-strong hover:bg-hover"
          >
            <span className="font-mono text-sm font-semibold text-ink">{activeSymbol}</span>
            <span
              className={cn(
                "rounded px-1.5 py-0.5 text-[10px] font-medium leading-none",
                activeMarket === "futures"
                  ? "bg-accent/15 text-accent-soft"
                  : "bg-elevated text-muted"
              )}
            >
              {activeMarket === "futures" ? "永续" : "现货"}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-muted" />
          </button>
        </div>

        <div className="h-5 w-px shrink-0 bg-line" />

        <div className="flex shrink-0 items-baseline gap-2.5">
          <span
            className={cn(
              "num rounded px-1 py-0.5 text-[18px] font-bold leading-none",
              pnlColorClass(ticker?.changePct),
              flashClass
            )}
          >
            {formatPrice(lastPrice)}
          </span>
          <span className={cn("num text-xs font-medium", pnlColorClass(ticker?.changePct))}>
            {formatPct(ticker?.changePct)}
          </span>
        </div>

        {activeMarket === "futures" ? (
          <>
            <div className="h-5 w-px shrink-0 bg-line" />
            <div className="flex shrink-0 items-center gap-2 text-xs">
              <span className="hidden text-muted xl:inline">资金费率</span>
              <span className={cn("num font-medium", pnlColorClass(ticker?.fundingRate))}>
                {ticker?.fundingRate !== undefined && ticker?.fundingRate !== null
                  ? formatPct(ticker.fundingRate * 100, 4)
                  : "--"}
              </span>
              <span className="num text-muted">{countdown}</span>
            </div>
          </>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <Select value={interval} onValueChange={(v) => setIntervalTf(v as KLineInterval)}>
          <SelectTrigger size="sm" className="w-[82px] font-mono">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end" className="w-[128px]">
            <SelectGroup>
              <SelectLabel>短周期</SelectLabel>
              <SelectItem value="1m" className="font-mono">1m</SelectItem>
              <SelectItem value="5m" className="font-mono">5m</SelectItem>
              <SelectItem value="15m" className="font-mono">15m</SelectItem>
            </SelectGroup>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>中周期</SelectLabel>
              <SelectItem value="1h" className="font-mono">1h</SelectItem>
              <SelectItem value="4h" className="font-mono">4h</SelectItem>
            </SelectGroup>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>长周期</SelectLabel>
              <SelectItem value="1d" className="font-mono">1d</SelectItem>
              <SelectItem value="1w" className="font-mono">1w (1 周)</SelectItem>
              <SelectItem value="1M" className="font-mono">1M (1 月)</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>

        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="group flex h-8 items-center gap-1.5 rounded-md border border-line bg-control px-2.5 text-xs text-ink transition-colors hover:border-line-strong data-[state=open]:border-accent"
            >
              <span>
                指标 (<span className="num">{enabledIndicatorCount}</span>)
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-muted transition-transform duration-150 group-data-[state=open]:rotate-180" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[228px] p-1.5">
            <div className="space-y-1">
              {INDICATOR_GROUPS.map((group, gIdx) => (
                <div key={group.title} className={gIdx > 0 ? "border-t border-line-subtle pt-1" : ""}>
                  <div className="px-2 py-1 text-[11px] font-medium text-muted">{group.title}</div>
                  {group.items.map(({ key, label }) => {
                    const checked = indicators[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => onToggleIndicator(key)}
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-ink transition-colors hover:bg-hover"
                      >
                        <span
                          className={cn(
                            "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition-colors",
                            checked
                              ? "border-accent bg-accent text-white"
                              : "border-line-strong bg-control"
                          )}
                        >
                          {checked ? <Check className="h-2.5 w-2.5 stroke-[3]" /> : null}
                        </span>
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
              <div className="flex justify-end border-t border-line-subtle pt-1.5 px-1">
                <button
                  type="button"
                  onClick={onResetIndicators}
                  className="rounded px-2 py-1 text-xs text-muted transition-colors hover:bg-hover hover:text-ink"
                >
                  重置默认
                </button>
              </div>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

function TerminalChartSection({
  activeSymbol,
  activeMarket,
  bars,
  indicators,
}: {
  activeSymbol: string;
  activeMarket: MarketType;
  bars: KLineBar[];
  indicators: KLineIndicatorsState;
}) {
  const interval = useMarketStore((s) => s.interval);
  const positions = useTradingStore((s) => s.positions);
  const openOrders = useTradingStore((s) => s.openOrders);
  const mockMode = useSystemStore((s) => s.mockMode);

  useEffect(() => {
    const chs = [`kline:${activeMarket}:${activeSymbol}:${interval}`];
    wsClient.subscribe(chs);
    return () => {
      wsClient.unsubscribe(chs);
    };
  }, [activeMarket, activeSymbol, interval]);

  const [terminalMarkers, setTerminalMarkers] = useState<SignalMarker[]>([]);

  useEffect(() => {
    if (!mockMode || !indicators.showMarkers || bars.length === 0) {
      setTerminalMarkers([]);
      return;
    }
    let cancelled = false;
    void import("@/api/mock/mockData").then(({ generateMockTerminalMarkers }) => {
      if (!cancelled) {
        setTerminalMarkers(generateMockTerminalMarkers(bars));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mockMode, indicators.showMarkers, bars]);

  const priceLines = useMemo<ChartPriceLine[]>(() => {
    const theme = getChartTheme();
    const lines: ChartPriceLine[] = [];
    for (const pos of positions) {
      if (pos.symbol !== activeSymbol) continue;
      lines.push({
        price: pos.entryPrice,
        title: `${pos.side === "LONG" ? "多" : "空"}均价`,
        color: theme.accent,
        lineStyle: "dashed",
      });
      if (pos.stopLoss) {
        lines.push({ price: pos.stopLoss, title: "止损 SL", color: theme.down, lineStyle: "dashed" });
      }
      if (pos.takeProfit) {
        lines.push({ price: pos.takeProfit, title: "止盈 TP", color: theme.up, lineStyle: "dashed" });
      }
    }
    for (const od of openOrders) {
      if (od.symbol === activeSymbol && od.price > 0) {
        lines.push({
          price: od.price,
          title: `挂单 ${formatOrderSide(od.side).label}`,
          color: theme.warn,
          lineStyle: "dotted",
        });
      }
    }
    return lines;
  }, [positions, openOrders, activeSymbol]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div className="flex-1 min-h-0">
        <KLineChart
          symbol={activeSymbol}
          market={activeMarket}
          interval={interval}
          bars={bars}
          indicators={indicators}
          priceLines={priceLines}
          markers={terminalMarkers}
          live
        />
      </div>
    </div>
  );
}

function PositionRow({
  pos,
  isLocked,
  isHalted,
  onClose,
  onReverse,
  onEditProtection,
}: {
  pos: Position;
  isLocked: boolean;
  isHalted: boolean;
  onClose: (pos: Position) => void;
  onReverse: (pos: Position) => void;
  onEditProtection: (pos: Position) => void;
}) {
  const prevMarkRef = useRef<number>(pos.markPrice);
  const prevPnlRef = useRef<number>(pos.unrealizedPnl);
  const [markFlash, setMarkFlash] = useState("");
  const [pnlFlash, setPnlFlash] = useState("");

  useEffect(() => {
    if (prevMarkRef.current !== pos.markPrice) {
      setMarkFlash(pos.markPrice > prevMarkRef.current ? "flash-up" : "flash-down");
      const timer = window.setTimeout(() => setMarkFlash(""), 260);
      prevMarkRef.current = pos.markPrice;
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [pos.markPrice]);

  useEffect(() => {
    if (prevPnlRef.current !== pos.unrealizedPnl) {
      setPnlFlash(pos.unrealizedPnl > prevPnlRef.current ? "flash-up" : "flash-down");
      const timer = window.setTimeout(() => setPnlFlash(""), 260);
      prevPnlRef.current = pos.unrealizedPnl;
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [pos.unrealizedPnl]);

  return (
    <tr className="group border-b border-line/60 hover:bg-hover/60">
      <td className="whitespace-nowrap px-2 py-1.5">
        <div className="flex items-center gap-1">
          <span className="font-mono font-medium">{pos.symbol}</span>
          <Badge variant={pos.side === "LONG" ? "up" : "down"} className="px-1.5 py-0 text-[10px]">
            {pos.side === "LONG" ? "多" : "空"} {pos.leverage}x
          </Badge>
        </div>
      </td>
      <td className="whitespace-nowrap px-2 py-1.5 text-right num">{formatQty(pos.quantity, 4)}</td>
      <td className="whitespace-nowrap px-2 py-1.5 text-right num leading-tight">
        <div className="text-[11px] text-muted">{formatPrice(pos.entryPrice)}</div>
        <div className={`rounded-sm text-ink ${markFlash}`}>{formatPrice(pos.markPrice)}</div>
      </td>
      <td className="whitespace-nowrap px-2 py-1.5 text-right num text-warn">{formatPrice(pos.liquidationPrice)}</td>
      <td className="whitespace-nowrap px-2 py-1.5 text-right num">{formatUsdt(pos.margin)}</td>
      <td className={`whitespace-nowrap px-2 py-1.5 text-right num font-medium leading-tight rounded-sm ${pnlColorClass(pos.unrealizedPnl)} ${pnlFlash}`}>
        <div>{formatSignedUsdt(pos.unrealizedPnl)}</div>
        <div className="text-[10.5px]">({formatPct(pos.roePct)})</div>
      </td>
      <td className="whitespace-nowrap px-2 py-1.5 text-right num text-[11px] text-muted leading-tight">
        <div>{pos.stopLoss ? formatPrice(pos.stopLoss) : "--"}</div>
        <div>{pos.takeProfit ? formatPrice(pos.takeProfit) : "--"}</div>
      </td>
      <td className="sticky right-0 whitespace-nowrap bg-panel px-2 py-1.5 text-right shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.45)] group-hover:bg-hover">
        <div className="inline-flex items-center gap-1">
          <Button
            variant="ghost"
            size="xs"
            className="h-6 px-1.5 text-[11px]"
            title="修改止盈止损"
            onClick={() => onEditProtection(pos)}
          >
            <SlidersHorizontal className="h-3 w-3" /> SL/TP
          </Button>
          <Button
            variant="outline"
            size="xs"
            className="h-6 px-1.5 text-[11px]"
            disabled={isLocked}
            title={
              isHalted
                ? "系统已熔断，禁止反手开新仓"
                : isLocked
                  ? "行情或引擎异常，暂不可反手开新仓"
                  : "平仓并同量反向开仓"
            }
            onClick={() => onReverse(pos)}
          >
            反手
          </Button>
          <Button
            variant="danger"
            size="xs"
            className="h-6 px-1.5 text-[11px]"
            title="市价平仓"
            onClick={() => onClose(pos)}
          >
            平仓
          </Button>
        </div>
      </td>
    </tr>
  );
}

function AccountLedgerPanel({
  isLocked,
  isHalted,
  onConfirmAction,
  onEditProtection,
}: {
  isLocked: boolean;
  isHalted: boolean;
  onConfirmAction: (action: PendingConfirm) => void;
  onEditProtection: (pos: Position) => void;
}) {
  const positions = useTradingStore((s) => s.positions);
  const openOrders = useTradingStore((s) => s.openOrders);
  const logs = useTradingStore((s) => s.logs);

  const [logFilter, setLogFilter] = useState<"ALL" | StrategyLogLevel>("ALL");
  const [logPaused, setLogPaused] = useState(false);
  const [frozenLogs, setFrozenLogs] = useState<StrategyLogItem[]>([]);

  const sourceLogs = logPaused ? frozenLogs : logs;
  const filteredLogs = useMemo(
    () => (logFilter === "ALL" ? sourceLogs : sourceLogs.filter((l) => l.level === logFilter)),
    [sourceLogs, logFilter]
  );
  const hasNewLogsWhilePaused =
    logPaused && logs.length > 0 && logs[0]?.id !== frozenLogs[0]?.id;

  const toggleLogPause = () => {
    setLogPaused((prev) => {
      const next = !prev;
      if (next) {
        setFrozenLogs(logs);
      }
      return next;
    });
  };

  return (
    <Tabs defaultValue="positions" className="flex h-full min-h-0 flex-col bg-panel">
      <div className="flex items-center justify-between border-b border-line px-3 shrink-0">
        <TabsList className="border-b-0">
          <TabsTrigger value="positions">
            当前持仓 (<span className="num">{positions.length}</span>)
          </TabsTrigger>
          <TabsTrigger value="orders">
            当前委托 (<span className="num">{openOrders.length}</span>)
          </TabsTrigger>
          <TabsTrigger value="logs">
            策略日志 (<span className="num">{logs.length}</span>)
          </TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="positions" className="flex-1 min-h-0 overflow-auto">
        <table className="w-full min-w-max text-left text-xs">
          <thead className="sticky top-0 z-10 bg-elevated text-[11px] text-muted border-b border-line">
            <tr>
              <th className="whitespace-nowrap px-2 py-2 font-medium">合约 / 方向</th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">数量</th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">均价 / 标记价</th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">强平价</th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">保证金</th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">未实现盈亏 (ROE)</th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">止损 / 止盈</th>
              <th className="sticky right-0 z-20 whitespace-nowrap bg-elevated px-2 py-2 text-right font-medium shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.45)]">操作</th>
            </tr>
          </thead>
          <tbody>
            {positions.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-10 text-center text-muted">
                  当前空仓，等待策略信号或右侧手动下单
                </td>
              </tr>
            ) : (
              positions.map((pos) => (
                <PositionRow
                  key={`${pos.symbol}:${pos.side}`}
                  pos={pos}
                  isLocked={isLocked}
                  isHalted={isHalted}
                  onClose={(p) => onConfirmAction({ kind: "CLOSE", pos: p })}
                  onReverse={(p) => onConfirmAction({ kind: "REVERSE", pos: p })}
                  onEditProtection={onEditProtection}
                />
              ))
            )}
          </tbody>
        </table>
      </TabsContent>

      <TabsContent
        value="orders"
        className="flex-1 min-h-0 flex-col overflow-hidden data-[state=active]:flex"
      >
        <div className="flex items-center justify-end border-b border-line px-3 py-1.5 shrink-0">
          <Button
            variant="ghost"
            size="xs"
            disabled={openOrders.length === 0}
            onClick={() => onConfirmAction({ kind: "CANCEL_ALL" })}
          >
            <Trash2 className="h-3 w-3" /> 一键撤全单
          </Button>
        </div>
        <div className="flex-1 min-h-0 overflow-auto">
          <table className="w-full min-w-max text-left text-[13px]">
            <thead className="sticky top-0 z-10 bg-elevated text-xs text-muted border-b border-line">
              <tr>
                <th className="whitespace-nowrap px-3 py-2 font-medium">时间</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">交易对</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">类型</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">方向</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">委托价</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">数量 / 已成</th>
                <th className="sticky right-0 z-20 whitespace-nowrap bg-elevated px-3 py-2 text-right font-medium shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.45)]">操作</th>
              </tr>
            </thead>
            <tbody>
              {openOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-muted">暂无未成交委托</td>
                </tr>
              ) : (
                openOrders.map((od) => {
                  const sideInfo = formatOrderSide(od.side);
                  return (
                    <tr key={od.orderId} className="group border-b border-line/60 hover:bg-hover/60">
                      <td className="whitespace-nowrap px-3 py-2 num text-muted">{formatTime(od.createdAtTs, true)}</td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono">{od.symbol}</td>
                      <td className="whitespace-nowrap px-3 py-2">{formatOrderType(od.type)}</td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <Badge variant={sideInfo.variant}>{sideInfo.label}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right num">{formatPrice(od.price)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right num">
                        {formatQty(od.quantity, 4)} / {formatQty(od.filledQty, 4)}
                      </td>
                      <td className="sticky right-0 whitespace-nowrap bg-panel px-3 py-2 text-right shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.45)] group-hover:bg-hover">
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => onConfirmAction({ kind: "CANCEL", order: od })}
                        >
                          <X className="h-3 w-3" /> 撤单
                        </Button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </TabsContent>

      <TabsContent
        value="logs"
        className="flex-1 min-h-0 flex-col overflow-hidden data-[state=active]:flex"
      >
        <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-1.5 shrink-0">
          <div className="flex items-center gap-1 overflow-x-auto">
            {LOG_LEVELS.map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setLogFilter(lvl)}
                className={`rounded px-2 py-0.5 text-xs font-mono ${
                  logFilter === lvl ? "bg-accent/20 text-accent-soft" : "text-muted hover:text-ink"
                }`}
              >
                {lvl}
              </button>
            ))}
            {hasNewLogsWhilePaused ? (
              <Badge variant="warn" className="ml-1">已暂停 · 有新日志</Badge>
            ) : null}
          </div>
          <Button variant="ghost" size="xs" onClick={toggleLogPause}>
            {logPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
            {logPaused ? "继续滚屏" : "暂停滚屏"}
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto px-3 py-2 font-mono text-xs space-y-1.5">
          {filteredLogs.length === 0 ? (
            <div className="py-6 text-center text-muted">暂无策略日志</div>
          ) : (
            filteredLogs.map((log) => (
              <div key={log.id} className="flex gap-2 border-b border-line/40 pb-1">
                <span className="shrink-0 text-muted tabular-nums">{formatTime(log.ts, true)}</span>
                <span
                  className={`shrink-0 w-12 font-semibold ${
                    log.level === "ERROR" || log.level === "RISK"
                      ? "text-down"
                      : log.level === "ORDER"
                        ? "text-up"
                        : log.level === "SIGNAL"
                          ? "text-warn"
                          : "text-accent-soft"
                  }`}
                >
                  {log.level}
                </span>
                <span className="text-ink break-all">{log.message}</span>
              </div>
            ))
          )}
        </div>
      </TabsContent>
    </Tabs>
  );
}

function AccountSummaryCard({ maxDrawdownPct }: { maxDrawdownPct: number }) {
  const balance = useTradingStore((s) => s.balance);
  const killSwitch = useTradingStore((s) => s.killSwitchState);
  const limit = Math.max(1, maxDrawdownPct);
  const warnRatio = limit * 0.7;

  return (
    <div className="shrink-0 border-b border-line px-3 py-3 space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted">总权益 (USDT)</span>
        <span className={cn("num font-medium", pnlColorClass(balance.todayPnl))}>
          今日 {formatSignedUsdt(balance.todayPnl)}
        </span>
      </div>
      <div className="num text-[22px] font-bold leading-tight text-ink">
        {formatUsdt(balance.totalEquity)}
      </div>
      <div className="flex items-center justify-between text-xs text-muted">
        <span>
          可用保证金 <span className="num text-ink">{formatUsdt(balance.availableBalance)}</span>
        </span>
        <span>
          未实现盈亏{" "}
          <span className={cn("num font-medium", pnlColorClass(balance.unrealizedPnl))}>
            {formatSignedUsdt(balance.unrealizedPnl)}
          </span>
        </span>
      </div>
      <div className="space-y-1 pt-0.5">
        <div className="flex justify-between text-[11px] text-muted num">
          <span>峰值回撤</span>
          <span>
            {killSwitch.drawdownPct.toFixed(2)}% / {limit}%
          </span>
        </div>
        <div className="h-1 w-full overflow-hidden rounded-full bg-hover">
          <div
            className={cn(
              "h-full transition-all",
              killSwitch.drawdownPct >= warnRatio ? "bg-down" : "bg-accent"
            )}
            style={{ width: `${Math.min(100, (killSwitch.drawdownPct / limit) * 100)}%` }}
          />
        </div>
      </div>
    </div>
  );
}

function StrategyControlPane({ isLocked }: { isLocked: boolean }) {
  const strategies = useTradingStore((s) => s.strategies);
  const killSwitch = useTradingStore((s) => s.killSwitchState);
  const anyRunning = strategies.some((s) => s.running);
  const isHalted = killSwitch.systemHalted || killSwitch.dailyBreakerActive;

  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex items-center justify-between gap-2 rounded-md border border-line bg-canvas/70 px-2.5 py-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted">状态</span>
          <Badge variant={isHalted ? "down" : anyRunning ? "up" : "muted"}>
            {isHalted ? "风控熔断" : anyRunning ? "运行中" : "已暂停"}
          </Badge>
        </div>
        <Button
          variant={anyRunning ? "danger" : "buy"}
          size="xs"
          disabled={!anyRunning && isLocked}
          onClick={() => {
            void controlStrategy({ action: anyRunning ? "PAUSE" : "START" })
              .then(() => toast.info(anyRunning ? "已暂停全部策略" : "已启动自动策略"))
              .catch((e: unknown) => toast.error(e instanceof Error ? e.message : "操作失败"));
          }}
        >
          {anyRunning ? "暂停引擎" : "启动引擎"}
        </Button>
      </div>

      {isHalted ? (
        <div className="space-y-2 rounded-md border border-down/40 bg-down/10 p-2.5 text-xs text-down">
          <div className="flex items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            <span>
              {killSwitch.haltReason ||
                (killSwitch.dailyBreakerActive ? "单日亏损熔断已触发" : "系统已触发熔断锁死")}
            </span>
          </div>
          <Button
            variant="sell"
            size="xs"
            className="w-full"
            onClick={() => {
              void controlStrategy({ action: "RESUME_HALT" })
                .then(() => toast.success("已解除熔断锁死"))
                .catch((e: unknown) => toast.error(e instanceof Error ? e.message : "操作失败"));
            }}
          >
            解除熔断
          </Button>
        </div>
      ) : null}

      <div className="divide-y divide-line-subtle rounded-md border border-line bg-canvas/40">
        {strategies.map((st) => {
          const disableEnable = !st.enabled && isLocked;
          const displayName = getBacktestStrategyName(st.id, st.name);
          return (
            <div
              key={st.id}
              className="flex items-center justify-between gap-2 px-2.5 py-2.5"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-xs font-medium text-ink" title={displayName}>
                  {displayName}
                </span>
                {st.detail ? (
                  <span className="truncate text-[11px] text-muted">{st.detail}</span>
                ) : null}
              </div>
              <Switch
                checked={st.enabled}
                disabled={disableEnable}
                aria-label={`切换 ${displayName}`}
                onCheckedChange={(checked) => {
                  void controlStrategy({
                    action: checked ? "START" : "PAUSE",
                    strategyId: st.id,
                  })
                    .then(() => toast.info(`${displayName} 已${checked ? "开启" : "暂停"}`))
                    .catch((e: unknown) =>
                      toast.error(e instanceof Error ? e.message : "切换失败")
                    );
                }}
              />
            </div>
          );
        })}
      </div>

      <Button
        variant="secondary"
        size="sm"
        className="w-full"
        disabled={isLocked}
        onClick={() => {
          void controlStrategy({ action: "SCAN_ONCE" })
            .then(() => toast.success("已完成一轮全池扫描"))
            .catch((e: unknown) => toast.error(e instanceof Error ? e.message : "扫描失败"));
        }}
      >
        手动扫一轮
      </Button>
    </div>
  );
}

function OrderEntryPane({
  activeSymbol,
  activeMarket,
  fallbackPrice,
  leverage,
  feeRate,
  fatFingerUsd,
  maxSingleOrderUsdt,
  isLocked,
  isHalted,
}: {
  activeSymbol: string;
  activeMarket: MarketType;
  fallbackPrice: number;
  leverage: number;
  feeRate: number;
  fatFingerUsd: number;
  maxSingleOrderUsdt: number;
  isLocked: boolean;
  isHalted: boolean;
}) {
  const tickerLast = useMarketStore((s) => s.tickers[tickerKey(activeMarket, activeSymbol)]?.last);
  const availableBalance = useTradingStore((s) => s.balance.availableBalance);
  const isSpot = activeMarket === "spot";
  const lastPrice = tickerLast ?? fallbackPrice;

  const [sizePct, setSizePct] = useState(25);
  const [tpslEnabled, setTpslEnabled] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pendingFatFinger, setPendingFatFinger] = useState<{
    symbol: string;
    market: MarketType;
    values: OrderFormValues;
    notionalText: string;
  } | null>(null);

  const form = useForm<OrderFormValues>({
    resolver: zodResolver(orderSchema),
    defaultValues: {
      side: "LONG",
      type: "MARKET",
      price: "",
      quantity: "",
      tpPrice: "",
      slPrice: "",
    },
  });

  // 切换交易对时清空价格、数量、TP/SL 并关闭大额确认框，防止串币误下单
  useEffect(() => {
    form.reset({
      side: form.getValues("side"),
      type: form.getValues("type"),
      price: "",
      quantity: "",
      tpPrice: "",
      slPrice: "",
    });
    setSizePct(0);
    setPendingFatFinger(null);
  }, [activeSymbol, activeMarket, form]);

  const watchSide = form.watch("side");
  const watchType = form.watch("type");
  const watchPrice = form.watch("price");
  const watchQty = form.watch("quantity");
  const watchTp = form.watch("tpPrice");
  const watchSl = form.watch("slPrice");

  const refOrderPrice =
    watchType === "LIMIT" && toDec(watchPrice).gt(0) ? toDec(watchPrice) : toDec(lastPrice);
  const hasPositiveQty = toDec(watchQty).gt(0);
  const estNotional = hasPositiveQty ? calcNotional(refOrderPrice, watchQty) : null;
  const estMargin = estNotional ? calcMargin(estNotional, leverage) : null;
  const estFee = estNotional ? calcFee(estNotional, feeRate) : null;
  const exceedsMaxOrder =
    maxSingleOrderUsdt > 0 && estNotional !== null && estNotional.gt(maxSingleOrderUsdt);
  const insufficientMargin =
    estMargin !== null && estMargin.plus(estFee ?? 0).gt(toDec(availableBalance));
  const hasTpSl =
    tpslEnabled && (toDec(watchTp).gt(0) || toDec(watchSl).gt(0));
  const estRR = hasTpSl ? calcRiskRewardRatio(watchSide, refOrderPrice, watchTp, watchSl) : null;

  const applyPctSize = (pct: number) => {
    setSizePct(pct);
    if (refOrderPrice.lte(0)) return;
    const qty = calcOrderQuantityFromPercent(
      availableBalance,
      pct,
      leverage,
      refOrderPrice,
      feeRate
    );
    form.setValue("quantity", qty.toString(), { shouldValidate: true });
  };

  const executeOrder = async (
    values: OrderFormValues,
    targetSymbol: string = activeSymbol,
    targetMarket: MarketType = activeMarket
  ) => {
    setSubmitting(true);
    try {
      await placeOrder({
        clientOrderId: makeClientOrderId(),
        symbol: targetSymbol,
        market: targetMarket,
        side: values.side,
        type: values.type,
        quantity: toDec(values.quantity).toNumber(),
        price:
          values.type === "LIMIT" && toDec(values.price).gt(0)
            ? toDec(values.price).toNumber()
            : undefined,
        tpPrice:
          tpslEnabled && toDec(values.tpPrice).gt(0) ? toDec(values.tpPrice).toNumber() : undefined,
        slPrice:
          tpslEnabled && toDec(values.slPrice).gt(0) ? toDec(values.slPrice).toNumber() : undefined,
      });
      toast.success(`已提交 ${targetSymbol} ${values.side === "LONG" ? "开多" : "开空"} 委托`);
      form.setValue("quantity", "");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "下单失败");
    } finally {
      setSubmitting(false);
    }
  };

  const onSubmitOrder = form.handleSubmit(async (values) => {
    if (isSpot) {
      toast.error("现货标的暂不支持快捷下单，请切换至永续合约");
      return;
    }
    if (isHalted) {
      toast.error("系统已熔断，禁止开仓下单");
      return;
    }
    if (isLocked) {
      toast.error("行情或引擎状态异常，禁止开仓下单");
      return;
    }
    const orderPx =
      values.type === "LIMIT" && toDec(values.price).gt(0)
        ? toDec(values.price)
        : toDec(lastPrice);

    if (tpslEnabled) {
      const rawTp = (values.tpPrice ?? "").trim();
      const rawSl = (values.slPrice ?? "").trim();
      let hasProtectionErr = false;
      if (rawTp) {
        const tpDec = toDec(rawTp, "NaN");
        if (!tpDec.isFinite() || tpDec.lte(0)) {
          form.setError("tpPrice", { message: "止盈价须大于 0" });
          hasProtectionErr = true;
        } else if (values.side === "LONG" && orderPx.gt(0) && tpDec.lte(orderPx)) {
          form.setError("tpPrice", { message: "做多止盈价须高于参考价" });
          hasProtectionErr = true;
        } else if (values.side === "SHORT" && orderPx.gt(0) && tpDec.gte(orderPx)) {
          form.setError("tpPrice", { message: "做空止盈价须低于参考价" });
          hasProtectionErr = true;
        } else {
          form.clearErrors("tpPrice");
        }
      }
      if (rawSl) {
        const slDec = toDec(rawSl, "NaN");
        if (!slDec.isFinite() || slDec.lte(0)) {
          form.setError("slPrice", { message: "止损价须大于 0" });
          hasProtectionErr = true;
        } else if (values.side === "LONG" && orderPx.gt(0) && slDec.gte(orderPx)) {
          form.setError("slPrice", { message: "做多止损价须低于参考价" });
          hasProtectionErr = true;
        } else if (values.side === "SHORT" && orderPx.gt(0) && slDec.lte(orderPx)) {
          form.setError("slPrice", { message: "做空止损价须高于参考价" });
          hasProtectionErr = true;
        } else {
          form.clearErrors("slPrice");
        }
      }
      if (hasProtectionErr) {
        toast.error("止盈 / 止损价格方向不合法，请检查输入");
        return;
      }
    }

    const notional = calcNotional(orderPx, values.quantity);
    if (maxSingleOrderUsdt > 0 && notional.gt(maxSingleOrderUsdt)) {
      toast.error(`单笔名义价值 ${formatUsdt(notional.toNumber())} USDT 超过风控上限 ${formatUsdt(maxSingleOrderUsdt)} USDT`);
      return;
    }
    const reqMargin = calcMargin(notional, leverage).plus(calcFee(notional, feeRate));
    if (reqMargin.gt(toDec(availableBalance))) {
      toast.error("可用保证金不足，请降低下单数量");
      return;
    }

    if (fatFingerUsd > 0 && notional.gt(fatFingerUsd)) {
      setPendingFatFinger({
        symbol: activeSymbol,
        market: activeMarket,
        values,
        notionalText: formatUsdt(notional.toNumber()),
      });
      return;
    }
    await executeOrder(values, activeSymbol, activeMarket);
  });

  return (
    <>
      <form onSubmit={onSubmitOrder} noValidate className="flex flex-1 flex-col gap-2.5">
        {isSpot ? (
          <div className="rounded border border-warn/40 bg-warn/10 px-2.5 py-2 text-xs text-warn">
            当前为现货行情视图，快捷下单仅支持永续合约标的，可通过 Ctrl+K 切换。
          </div>
        ) : null}

        <SegmentedControl<"LONG" | "SHORT">
          fullWidth
          size="md"
          aria-label="交易方向"
          value={watchSide}
          onValueChange={(v) => form.setValue("side", v)}
          options={[
            { value: "LONG", label: "做多 / 买入", tone: "buy" },
            { value: "SHORT", label: "做空 / 卖出", tone: "sell" },
          ]}
        />

        <SegmentedControl<"MARKET" | "LIMIT">
          fullWidth
          size="sm"
          aria-label="委托类型"
          value={watchType}
          onValueChange={(v) => form.setValue("type", v)}
          options={[
            { value: "MARKET", label: "市价单" },
            { value: "LIMIT", label: "限价单" },
          ]}
        />

        {watchType === "LIMIT" ? (
          <FormField
            label="委托价格"
            extra={
              <button
                type="button"
                className="text-accent-soft hover:underline"
                onClick={() => form.setValue("price", formatPriceRaw(lastPrice), { shouldValidate: true })}
              >
                最新价
              </button>
            }
            error={form.formState.errors.price?.message}
          >
            <NumberInput
              size="sm"
              unit="USDT"
              placeholder="0.00"
              value={watchPrice ?? ""}
              onValueChange={(v) => form.setValue("price", v, { shouldValidate: true })}
              invalid={Boolean(form.formState.errors.price)}
            />
          </FormField>
        ) : null}

        <div className="space-y-1.5">
          <FormField
            label="下单数量"
            extra={<span className="num text-muted">{sizePct}%</span>}
            error={form.formState.errors.quantity?.message}
          >
            <NumberInput
              size="sm"
              placeholder="0.00"
              value={watchQty}
              onValueChange={(v) => form.setValue("quantity", v, { shouldValidate: true })}
              invalid={Boolean(form.formState.errors.quantity)}
            />
          </FormField>
          <Slider
            value={[sizePct]}
            min={0}
            max={100}
            step={5}
            onValueChange={([v]) => applyPctSize(v)}
          />
          <div className="num flex justify-between px-0.5 text-[10px] text-muted">
            <span>0%</span>
            <span>25%</span>
            <span>50%</span>
            <span>75%</span>
            <span>100%</span>
          </div>
        </div>

        <div className="flex items-center justify-between py-0.5">
          <span className="text-xs text-muted">设置止盈 / 止损 (TP/SL)</span>
          <Switch
            checked={tpslEnabled}
            aria-label="设置止盈止损"
            onCheckedChange={(checked) => {
              setTpslEnabled(checked);
              if (!checked) form.clearErrors(["tpPrice", "slPrice"]);
            }}
          />
        </div>

        {tpslEnabled ? (
          <div className="grid grid-cols-2 gap-2">
            <FormField label="止盈 TP" error={form.formState.errors.tpPrice?.message}>
              <NumberInput
                size="sm"
                unit="USDT"
                placeholder="可选"
                value={watchTp ?? ""}
                invalid={Boolean(form.formState.errors.tpPrice)}
                onValueChange={(v) => {
                  form.setValue("tpPrice", v);
                  if (form.formState.errors.tpPrice) form.clearErrors("tpPrice");
                }}
              />
            </FormField>
            <FormField label="止损 SL" error={form.formState.errors.slPrice?.message}>
              <NumberInput
                size="sm"
                unit="USDT"
                placeholder="可选"
                value={watchSl ?? ""}
                invalid={Boolean(form.formState.errors.slPrice)}
                onValueChange={(v) => {
                  form.setValue("slPrice", v);
                  if (form.formState.errors.slPrice) form.clearErrors("slPrice");
                }}
              />
            </FormField>
          </div>
        ) : null}

        <div className="space-y-1 border-t border-line pt-2 text-xs">
          <div className="flex justify-between">
            <span className="text-muted">预估保证金 ({leverage}x)</span>
            <span className={cn("num", insufficientMargin && "text-down font-medium")}>
              {estMargin ? `${formatUsdt(estMargin.toNumber())} USDT` : "--"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted">预估手续费 ({(feeRate * 100).toFixed(3)}%)</span>
            <span className="num">{estFee ? `${formatUsdt(estFee.toNumber(), 4)} USDT` : "--"}</span>
          </div>
          {hasTpSl ? (
            <div className="flex justify-between">
              <span className="text-muted">预估盈亏比</span>
              <span className="num">{estRR ? `${estRR.toFixed(2)} : 1` : "--"}</span>
            </div>
          ) : null}
          {exceedsMaxOrder ? (
            <p className="text-[11px] text-down">
              名义价值超过单笔上限（{formatUsdt(maxSingleOrderUsdt)} USDT）
            </p>
          ) : null}
          {insufficientMargin ? (
            <p className="text-[11px] text-down">可用保证金不足</p>
          ) : null}
        </div>

        <Button
          type="submit"
          variant={isSpot || isLocked ? "secondary" : watchSide === "LONG" ? "buy" : "sell"}
          className={cn(
            "w-full",
            isHalted && "border-down/55 bg-down/15 text-down opacity-100",
            !isHalted && isLocked && "border-warn/45 bg-warn/15 text-warn opacity-100",
            isSpot && !isLocked && "border-line-strong bg-elevated text-ink/75 opacity-100"
          )}
          disabled={isSpot || isLocked}
          loading={submitting}
        >
          {isSpot ? (
            "现货暂不支持下单"
          ) : isHalted ? (
            <>
              <Lock className="h-3.5 w-3.5" />
              系统已熔断，禁止开仓
            </>
          ) : isLocked ? (
            <>
              <Lock className="h-3.5 w-3.5" />
              行情已断开，禁止下单
            </>
          ) : submitting ? (
            "提交中…"
          ) : watchSide === "LONG" ? (
            `开多 ${activeSymbol}`
          ) : (
            `开空 ${activeSymbol}`
          )}
        </Button>
      </form>

      <Dialog
        open={pendingFatFinger !== null}
        onOpenChange={(o) => {
          if (!submitting && !o) setPendingFatFinger(null);
        }}
      >
        <DialogContent preventClose={submitting} className="border-warn/50">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-warn">
              <AlertTriangle className="h-4 w-4" />
              胖手指大额下单确认
            </DialogTitle>
            <DialogDescription>
              当前委托名义价值超过确认阈值（{formatUsdt(fatFingerUsd)} USDT），请核对后再提交。
            </DialogDescription>
          </DialogHeader>
          {pendingFatFinger ? (
            <div className="mb-3 rounded border border-line bg-canvas p-3 text-sm space-y-1">
              <div className="num">
                标的：<strong className="text-ink">{pendingFatFinger.symbol}</strong> · 方向：
                <strong className={pendingFatFinger.values.side === "LONG" ? "text-up" : "text-down"}>
                  {pendingFatFinger.values.side === "LONG" ? "开多" : "开空"}
                </strong>
              </div>
              <div className="num text-muted">
                名义额：<strong className="text-warn">{pendingFatFinger.notionalText} USDT</strong> · 数量：
                <strong className="text-ink">{pendingFatFinger.values.quantity}</strong>
              </div>
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={submitting} onClick={() => setPendingFatFinger(null)}>
              取消
            </Button>
            <Button
              variant={pendingFatFinger?.values.side === "LONG" ? "buy" : "sell"}
              disabled={submitting}
              onClick={() => {
                const pending = pendingFatFinger;
                setPendingFatFinger(null);
                if (pending) void executeOrder(pending.values, pending.symbol, pending.market);
              }}
            >
              确认提交委托
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function TerminalPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeSymbol = useMarketStore((s) => s.activeSymbol);
  const activeMarket = useMarketStore((s) => s.activeMarket);
  const interval = useMarketStore((s) => s.interval);
  const wsStatus = useMarketStore((s) => s.wsStatus);
  const health = useMarketStore((s) => s.health);
  const mockMode = useSystemStore((s) => s.mockMode);
  const localFatFinger = useSystemStore((s) => s.fatFingerUsd);
  const symbolPickerOpen = useSystemStore((s) => s.symbolPickerOpen);
  const setSymbolPickerOpen = useSystemStore((s) => s.setSymbolPickerOpen);
  const openOrdersCount = useTradingStore((s) => s.openOrders.length);
  const systemHalted = useTradingStore((s) => s.killSwitchState.systemHalted);
  const dailyBreakerActive = useTradingStore((s) => s.killSwitchState.dailyBreakerActive);
  const applySnapshot = useTradingStore((s) => s.applySnapshot);

  const [pickerInitialView, setPickerInitialView] = useState<"browse" | "manage">("browse");
  const [rightTab, setRightTab] = useState<"strategy" | "trade">("strategy");
  const [indicators, setIndicators] = useState<KLineIndicatorsState>(DEFAULT_INDICATORS);

  const [confirmAction, setConfirmAction] = useState<PendingConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const [editingPos, setEditingPos] = useState<Position | null>(null);
  const [editSl, setEditSl] = useState("");
  const [editTp, setEditTp] = useState("");
  const [editError, setEditError] = useState("");
  const [editBusy, setEditBusy] = useState(false);

  const liveEditingPosMark = useTradingStore((s) => {
    if (!editingPos) return undefined;
    return s.positions.find(
      (p) => p.symbol === editingPos.symbol && p.side === editingPos.side
    )?.markPrice;
  });
  const liveEditingTickerLast = useMarketStore((s) => {
    if (!editingPos) return undefined;
    return s.tickers[tickerKey("futures", editingPos.symbol)]?.last;
  });
  const editingMarkPrice = editingPos
    ? liveEditingPosMark && liveEditingPosMark > 0
      ? liveEditingPosMark
      : liveEditingTickerLast && liveEditingTickerLast > 0
        ? liveEditingTickerLast
        : editingPos.markPrice
    : 0;

  // 响应从回测页空态跳转过来的 ?picker=open（兼容旧参数 ?watchlist=open）
  useEffect(() => {
    const pickerParam = searchParams.get("picker");
    const wlParam = searchParams.get("watchlist");
    if (pickerParam !== "open" && wlParam !== "open") return;
    setPickerInitialView("browse");
    setSymbolPickerOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete("picker");
    next.delete("watchlist");
    next.delete("focus");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, setSymbolPickerOpen]);

  const handleOpenPicker = useCallback(
    (view: "browse" | "manage" = "browse") => {
      setPickerInitialView(view);
      setSymbolPickerOpen(true);
    },
    [setSymbolPickerOpen]
  );

  const handlePickerOpenChange = useCallback(
    (open: boolean) => {
      setSymbolPickerOpen(open);
      if (!open) {
        setPickerInitialView("browse");
      }
    },
    [setSymbolPickerOpen]
  );

  const handleToggleIndicator = useCallback((key: keyof KLineIndicatorsState) => {
    setIndicators((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handleResetIndicators = useCallback(() => {
    setIndicators({ ...DEFAULT_INDICATORS });
  }, []);

  const isConnectionLocked = isUpstreamDegraded(wsStatus, health, mockMode);
  const isHalted = systemHalted || dailyBreakerActive;
  const isOrderLocked = isConnectionLocked || isHalted;

  const settingsQuery = useQuery({
    queryKey: ["settings"],
    queryFn: fetchSettings,
    staleTime: 60_000,
  });

  // 空闲预热全市场币种缓存，避免首次打开选币弹窗时等待拉取
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void queryClient.prefetchQuery({
        queryKey: ["market-symbols", mockMode],
        queryFn: () => fetchMarketSymbols("all"),
        staleTime: 5 * 60_000,
      });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [mockMode, queryClient]);

  const leverage = settingsQuery.data?.config.leverage ?? 3;
  const feeRate = settingsQuery.data?.config.fee_rate ?? 0.0005;
  const maxDrawdownPct = settingsQuery.data?.config.max_drawdown_pct ?? 20;
  const fatFingerUsd = settingsQuery.data?.config.fat_finger_confirm_usdt ?? localFatFinger;
  const maxSingleOrderUsdt = settingsQuery.data?.config.max_single_order_usdt ?? 0;

  const { data: bars = [] } = useQuery({
    queryKey: ["klines", activeSymbol, interval, activeMarket, mockMode],
    queryFn: () => fetchKlines(activeSymbol, interval, 320, activeMarket),
    staleTime: 10_000,
  });

  const fallbackPrice = bars[bars.length - 1]?.close ?? 0;

  const handleOpenEditProtection = (pos: Position) => {
    setEditingPos(pos);
    setEditSl(pos.stopLoss ? String(pos.stopLoss) : "");
    setEditTp(pos.takeProfit ? String(pos.takeProfit) : "");
    setEditError("");
  };

  const handleSaveProtection = async () => {
    if (!editingPos) return;
    const rawSl = editSl.trim();
    const rawTp = editTp.trim();
    const slDec = rawSl === "" ? toDec(0) : toDec(rawSl, "NaN");
    const tpDec = rawTp === "" ? toDec(0) : toDec(rawTp, "NaN");
    if (!slDec.isFinite() || slDec.lt(0)) {
      const msg = "止损价须为大于等于 0 的数字（留空或填 0 表示清除）";
      setEditError(msg);
      toast.error(msg);
      return;
    }
    if (!tpDec.isFinite() || tpDec.lt(0)) {
      const msg = "止盈价须为大于等于 0 的数字（留空或填 0 表示清除）";
      setEditError(msg);
      toast.error(msg);
      return;
    }
    const livePosMark = useTradingStore
      .getState()
      .positions.find(
        (p) => p.symbol === editingPos.symbol && p.side === editingPos.side
      )?.markPrice;
    const liveTickerLast = useMarketStore.getState().tickers[
      tickerKey("futures", editingPos.symbol)
    ]?.last;
    const freshestMark =
      livePosMark && livePosMark > 0
        ? livePosMark
        : liveTickerLast && liveTickerLast > 0
          ? liveTickerLast
          : editingPos.markPrice;
    const refPx = toDec(freshestMark > 0 ? freshestMark : editingPos.entryPrice);
    if (refPx.gt(0)) {
      if (editingPos.side === "LONG") {
        if (slDec.gt(0) && slDec.gte(refPx)) {
          const msg = "多单止损价须低于当前标记价";
          setEditError(msg);
          toast.error(msg);
          return;
        }
        if (tpDec.gt(0) && tpDec.lte(refPx)) {
          const msg = "多单止盈价须高于当前标记价";
          setEditError(msg);
          toast.error(msg);
          return;
        }
      } else {
        if (slDec.gt(0) && slDec.lte(refPx)) {
          const msg = "空单止损价须高于当前标记价";
          setEditError(msg);
          toast.error(msg);
          return;
        }
        if (tpDec.gt(0) && tpDec.gte(refPx)) {
          const msg = "空单止盈价须低于当前标记价";
          setEditError(msg);
          toast.error(msg);
          return;
        }
      }
    }
    setEditError("");
    setEditBusy(true);
    try {
      await updatePositionProtection({
        symbol: editingPos.symbol,
        side: editingPos.side,
        stopLoss: slDec.toNumber(),
        takeProfit: tpDec.toNumber(),
      });
      toast.success(`已更新 ${editingPos.symbol} 止损/止盈设置`);
      setEditingPos(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "修改止盈止损失败");
    } finally {
      setEditBusy(false);
    }
  };

  const reverseNotional =
    confirmAction?.kind === "REVERSE"
      ? calcNotional(
          confirmAction.pos.markPrice > 0
            ? confirmAction.pos.markPrice
            : confirmAction.pos.entryPrice,
          confirmAction.pos.quantity
        )
      : null;
  const reverseExceedsMax =
    maxSingleOrderUsdt > 0 &&
    reverseNotional !== null &&
    reverseNotional.gt(maxSingleOrderUsdt);
  const reverseFatFinger =
    fatFingerUsd > 0 && reverseNotional !== null && reverseNotional.gt(fatFingerUsd);

  const handleConfirmAction = async () => {
    if (!confirmAction) return;
    if (confirmAction.kind === "REVERSE") {
      if (isHalted) {
        toast.error("系统已熔断，禁止反手开新仓");
        setConfirmAction(null);
        return;
      }
      if (isConnectionLocked) {
        toast.error("行情或引擎状态异常，禁止反手开新仓");
        setConfirmAction(null);
        return;
      }
      if (reverseExceedsMax) {
        toast.error(`反手开仓名义价值超过单笔上限（${formatUsdt(maxSingleOrderUsdt)} USDT）`);
        return;
      }
    }
    setConfirmBusy(true);
    try {
      if (confirmAction.kind === "CLOSE") {
        await closePosition({ symbol: confirmAction.pos.symbol, side: confirmAction.pos.side });
        toast.success(`已市价平仓 ${confirmAction.pos.symbol}`);
      } else if (confirmAction.kind === "REVERSE") {
        const pos = confirmAction.pos;
        await closePosition({ symbol: pos.symbol, side: pos.side });
        try {
          await placeOrder({
            clientOrderId: makeClientOrderId(),
            symbol: pos.symbol,
            market: "futures",
            side: pos.side === "LONG" ? "SHORT" : "LONG",
            type: "MARKET",
            quantity: pos.quantity,
          });
          toast.success(`已反手 ${pos.symbol}（${pos.side === "LONG" ? "转空" : "转多"}）`);
        } catch (openErr) {
          const msg = openErr instanceof Error ? openErr.message : "反向开仓失败";
          toast.error(`原仓位已平，反向开仓未成功（${msg}），请立即核对当前持仓！`, {
            duration: 10_000,
          });
          void fetchTradingSnapshot()
            .then((snap) => applySnapshot(snap))
            .catch(() => undefined);
          setConfirmAction(null);
          return;
        }
      } else if (confirmAction.kind === "CANCEL") {
        await cancelOrder(confirmAction.order.orderId, confirmAction.order.symbol);
        toast.info(`已撤单 ${confirmAction.order.symbol}`);
      } else {
        await cancelAllOrders();
        toast.info("已撤销全部挂单");
      }
      setConfirmAction(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "操作失败");
    } finally {
      setConfirmBusy(false);
    }
  };

  return (
    <div className="flex h-full overflow-hidden bg-canvas">
      <PanelGroup direction="horizontal" autoSaveId="quant-terminal-2col" className="flex-1 min-w-0 min-h-0">
        <Panel id="main-left" order={1} defaultSize={72} minSize={50} className="flex min-w-0 flex-col">
          <TerminalTopBar
            fallbackPrice={fallbackPrice}
            indicators={indicators}
            onToggleIndicator={handleToggleIndicator}
            onResetIndicators={handleResetIndicators}
            onOpenPicker={handleOpenPicker}
          />

          <PanelGroup direction="vertical" autoSaveId="quant-terminal-v" className="flex-1 min-h-0">
            <Panel defaultSize={68} minSize={40} className="min-h-0">
              <TerminalChartSection
                activeSymbol={activeSymbol}
                activeMarket={activeMarket}
                bars={bars}
                indicators={indicators}
              />
            </Panel>

            <PanelResizeHandle className="h-1 bg-line hover:bg-accent transition-colors cursor-row-resize" />

            <Panel defaultSize={32} minSize={18} className="min-h-0">
              <AccountLedgerPanel
                isLocked={isOrderLocked}
                isHalted={isHalted}
                onConfirmAction={setConfirmAction}
                onEditProtection={handleOpenEditProtection}
              />
            </Panel>
          </PanelGroup>
        </Panel>

        <PanelResizeHandle className="w-1 bg-line hover:bg-accent transition-colors cursor-col-resize" />

        <Panel
          id="main-right"
          order={2}
          defaultSize={28}
          minSize={22}
          maxSize={36}
          className="flex min-w-0 flex-col bg-panel"
        >
          <AccountSummaryCard maxDrawdownPct={maxDrawdownPct} />

          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
            <SegmentedControl<"strategy" | "trade">
              fullWidth
              size="sm"
              aria-label="右侧功能切换"
              value={rightTab}
              onValueChange={setRightTab}
              options={[
                { value: "strategy", label: "自动策略" },
                { value: "trade", label: "手动下单" },
              ]}
            />

            {rightTab === "strategy" ? (
              <StrategyControlPane isLocked={isOrderLocked} />
            ) : (
              <OrderEntryPane
                activeSymbol={activeSymbol}
                activeMarket={activeMarket}
                fallbackPrice={fallbackPrice}
                leverage={leverage}
                feeRate={feeRate}
                fatFingerUsd={fatFingerUsd}
                maxSingleOrderUsdt={maxSingleOrderUsdt}
                isLocked={isOrderLocked}
                isHalted={isHalted}
              />
            )}
          </div>
        </Panel>
      </PanelGroup>

      <SymbolPickerModal
        open={symbolPickerOpen}
        onOpenChange={handlePickerOpenChange}
        initialView={pickerInitialView}
      />

      <Dialog
        open={editingPos !== null}
        onOpenChange={(o) => {
          if (editBusy) return;
          if (!o) {
            setEditingPos(null);
            setEditError("");
          }
        }}
      >
        <DialogContent preventClose={editBusy}>
          <DialogHeader>
            <DialogTitle>
              修改止盈 / 止损 {editingPos ? `${editingPos.symbol} (${editingPos.side === "LONG" ? "多" : "空"})` : ""}
            </DialogTitle>
            <DialogDescription>
              输入新的触发价格（USDT）；留空或填 0 表示清除该保护价。
            </DialogDescription>
          </DialogHeader>
          <div className="mb-3 space-y-3">
            {editingPos ? (
              <div className="rounded border border-line bg-canvas px-3 py-2 text-xs text-muted num">
                开仓均价：<strong className="text-ink">{formatPrice(editingPos.entryPrice)}</strong> · 当前标记价：
                <strong className="text-ink">{formatPrice(editingMarkPrice)}</strong>
              </div>
            ) : null}
            <FormField label="止损价 SL">
              <NumberInput
                unit="USDT"
                value={editSl}
                onValueChange={(v) => {
                  setEditSl(v);
                  if (editError) setEditError("");
                }}
                placeholder="留空或填 0 清除"
              />
            </FormField>
            <FormField label="止盈价 TP">
              <NumberInput
                unit="USDT"
                value={editTp}
                onValueChange={(v) => {
                  setEditTp(v);
                  if (editError) setEditError("");
                }}
                placeholder="留空或填 0 清除"
              />
            </FormField>
            {editError ? (
              <div className="rounded border border-down/40 bg-down/10 px-2.5 py-2 text-xs text-down">
                {editError}
              </div>
            ) : null}
          </div>
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              disabled={editBusy}
              onClick={() => {
                setEditingPos(null);
                setEditError("");
              }}
            >
              取消
            </Button>
            <Button loading={editBusy} onClick={() => void handleSaveProtection()}>
              {editBusy ? "保存中…" : "保存保护价"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmAction !== null}
        onOpenChange={(o) => {
          if (confirmBusy) return;
          if (!o) setConfirmAction(null);
        }}
      >
        <DialogContent
          preventClose={confirmBusy}
          className={isOrderLocked || reverseFatFinger || reverseExceedsMax ? "border-warn/50" : undefined}
        >
          <DialogHeader>
            <DialogTitle>
              {confirmAction?.kind === "CLOSE"
                ? `确认市价平仓 ${confirmAction.pos.symbol}`
                : confirmAction?.kind === "REVERSE"
                  ? `确认一键反手 ${confirmAction.pos.symbol}`
                  : confirmAction?.kind === "CANCEL"
                    ? `确认撤单 ${confirmAction.order.symbol}`
                    : "确认撤销全部挂单"}
            </DialogTitle>
            <DialogDescription>
              {confirmAction?.kind === "CLOSE"
                ? `将以市价平掉 ${confirmAction.pos.side === "LONG" ? "多单" : "空单"} 数量 ${confirmAction.pos.quantity}。`
                : confirmAction?.kind === "REVERSE"
                  ? `将先平掉当前 ${confirmAction.pos.side === "LONG" ? "多单" : "空单"}，再以同数量市价开出反向仓位（非原子双请求）。`
                  : confirmAction?.kind === "CANCEL"
                    ? `撤回 ${formatOrderSide(confirmAction.order.side).label} ${confirmAction.order.quantity} @ ${formatPrice(confirmAction.order.price)} 挂单。`
                    : `将撤销当前全部 ${openOrdersCount} 笔未成交挂单。`}
            </DialogDescription>
          </DialogHeader>
          {confirmAction?.kind === "REVERSE" && reverseNotional ? (
            <div className="mb-3 space-y-2">
              <div className="rounded border border-line bg-canvas px-3 py-2 text-xs text-muted num">
                预估反手名义额：
                <strong className="text-ink">{formatUsdt(reverseNotional.toNumber())} USDT</strong>
              </div>
              {reverseExceedsMax ? (
                <div className="rounded border border-down/40 bg-down/10 p-2.5 text-xs text-down">
                  反手名义额超过风控单笔上限（{formatUsdt(maxSingleOrderUsdt)} USDT），已禁止执行。
                </div>
              ) : reverseFatFinger ? (
                <div className="rounded border border-warn/40 bg-warn/10 p-2.5 text-xs text-warn">
                  胖手指告警：反手名义额超过确认阈值（{formatUsdt(fatFingerUsd)} USDT），请再次核对。
                </div>
              ) : null}
            </div>
          ) : null}
          {isHalted && confirmAction?.kind === "REVERSE" ? (
            <div className="mb-3 rounded border border-down/40 bg-down/10 p-2.5 text-xs text-down">
              系统当前处于熔断状态，禁止执行反手开新仓。
            </div>
          ) : null}
          {isConnectionLocked ? (
            <div className="mb-3 rounded border border-warn/40 bg-warn/10 p-2.5 text-xs text-warn">
              注意：当前行情流或引擎状态异常，指令将通过 REST 应急提交，可能存在成交滑点与状态回报延迟。
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={confirmBusy} onClick={() => setConfirmAction(null)}>
              取消
            </Button>
            <Button
              variant={confirmAction?.kind === "CANCEL" || confirmAction?.kind === "CANCEL_ALL" ? "warn" : "sell"}
              disabled={confirmAction?.kind === "REVERSE" && (reverseExceedsMax || isOrderLocked)}
              loading={confirmBusy}
              onClick={handleConfirmAction}
            >
              {confirmBusy ? "执行中…" : "确认执行"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
