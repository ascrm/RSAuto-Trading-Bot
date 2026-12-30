import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Star } from "lucide-react";
import { toast } from "sonner";
import type { KLineIndicatorsState } from "@/components/charts/KLineChart";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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
import { Tooltip } from "@/components/ui/tooltip";
import { wsClient } from "@/services/wsClient";
import { tickerKey, useMarketStore } from "@/stores/useMarketStore";
import { useWatchlistStore } from "@/stores/useWatchlistStore";
import type { KLineInterval } from "@/types/market";
import { cn } from "@/utils/cn";
import { DEFAULT_WATCHLIST_GROUP_NAME } from "@/utils/constants";
import {
  formatCountdown,
  formatPct,
  formatPrice,
  pnlColorClass,
} from "@/utils/format";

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

export function TerminalTopBar({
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
          <Tooltip
            content={
              isFavorite ? "移出自选" : `加入「${DEFAULT_WATCHLIST_GROUP_NAME}」分组`
            }
          >
            <button
              type="button"
              aria-label={isFavorite ? "移出自选" : "加入自选"}
              onClick={handleToggleFav}
              className={cn(
                "flex h-7 w-7 items-center justify-center rounded transition-colors hover:bg-hover",
                isFavorite ? "text-warn" : "text-muted hover:text-warn"
              )}
            >
              <Star className={cn("h-4 w-4", isFavorite && "fill-current")} />
            </button>
          </Tooltip>

          <Tooltip content="打开选币与分组管理 (/ 或 Ctrl+P)">
            <button
              type="button"
              onClick={() => onOpenPicker("browse")}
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
          </Tooltip>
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
              <div className="flex justify-end border-t border-line-subtle px-1 pt-1.5">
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
