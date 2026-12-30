import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { RefreshCw, Search, Trash2, X } from "lucide-react";
import {
  getBacktestStrategyName,
  normalizeBacktestStrategyId,
} from "@/components/backtest/strategyMeta";
import { StrategyId, StrategyName } from "@/constants/strategies";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Tooltip } from "@/components/ui/tooltip";
import type { BacktestHistoryItem } from "@/types/backtest";
import { cn } from "@/utils/cn";
import { formatPct, formatTime, pnlColorClass } from "@/utils/format";

type HistoryStrategyFilter = "ALL" | "s1_donchian" | "s2_oi_funding";

export interface BacktestHistoryPanelProps {
  items: BacktestHistoryItem[];
  activeRunId: string | null;
  isLoading: boolean;
  isError: boolean;
  hideHeader?: boolean;
  onClose: () => void;
  onRetry: () => void;
  onSelectRun: (runId: string) => void;
  onPrefillConfig: (item: BacktestHistoryItem) => void;
  onRequestDelete: (item: BacktestHistoryItem) => void;
}

export function BacktestHistoryPanel({
  items,
  activeRunId,
  isLoading,
  isError,
  hideHeader = false,
  onClose,
  onRetry,
  onSelectRun,
  onPrefillConfig,
  onRequestDelete,
}: BacktestHistoryPanelProps) {
  const [query, setQuery] = useState("");
  const [strategyFilter, setStrategyFilter] = useState<HistoryStrategyFilter>("ALL");
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [query, strategyFilter]);

  const filtered = useMemo(() => {
    const kw = query.trim().toLowerCase();
    return items.filter((item) => {
      if (
        strategyFilter !== "ALL" &&
        normalizeBacktestStrategyId(item.strategy) !== strategyFilter
      ) {
        return false;
      }
      if (!kw) return true;
      return item.symbol.toLowerCase().includes(kw);
    });
  }, [items, query, strategyFilter]);

  const virtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 68,
    overscan: 8,
  });

  return (
    <aside
      aria-label="历史回测侧边栏"
      className="flex h-full w-full flex-col overflow-hidden bg-panel"
    >
      {!hideHeader ? (
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-3.5">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-ink">历史回测</span>
            <span className="num rounded bg-elevated px-1.5 py-0.5 text-[11px] text-muted">
              {items.length}
            </span>
          </div>
          <Tooltip content="关闭历史栏">
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={onClose}
              aria-label="关闭历史栏"
            >
              <X className="h-4 w-4" />
            </Button>
          </Tooltip>
        </div>
      ) : null}

      <div className="shrink-0 space-y-2 border-b border-line px-3 py-2.5">
        <Input
          size="sm"
          prefix={<Search className="h-3.5 w-3.5" />}
          clearable
          onClear={() => setQuery("")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="按币种筛选，如 ETH、SOL…"
        />
        <SegmentedControl<HistoryStrategyFilter>
          fullWidth
          size="xs"
          aria-label="按策略筛选历史"
          value={strategyFilter}
          onValueChange={setStrategyFilter}
          options={[
            { value: "ALL", label: "全部" },
            { value: StrategyId.S1_TREND_BREAKOUT, label: StrategyName.S1_TREND_BREAKOUT },
            { value: StrategyId.S2_CAPITAL_FLOW, label: StrategyName.S2_CAPITAL_FLOW },
          ]}
        />
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <div className="py-16 text-center text-xs text-muted">正在加载历史记录…</div>
        ) : isError ? (
          <div className="m-3 flex items-center justify-between gap-2 rounded-md border border-down/40 bg-down/10 px-3 py-2.5 text-xs text-down">
            <span>历史记录加载失败</span>
            <Button size="xs" variant="outline" onClick={onRetry}>
              <RefreshCw className="h-3 w-3" />
              重试
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-16 text-center text-xs text-muted">
            {items.length === 0 ? "暂无历史回测记录" : "无匹配的历史记录"}
          </div>
        ) : (
          <div
            style={{ height: `${virtualizer.getTotalSize()}px` }}
            className="relative w-full"
          >
            {virtualizer.getVirtualItems().map((vRow) => {
              const item = filtered[vRow.index];
              if (!item) return null;
              const isActive = activeRunId === item.runId;
              return (
                <div
                  key={item.runId}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: `${vRow.size}px`,
                    transform: `translateY(${vRow.start}px)`,
                  }}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectRun(item.runId)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectRun(item.runId);
                      }
                    }}
                    className={cn(
                      "group flex h-full cursor-pointer flex-col justify-center gap-1 border-b border-l-2 border-b-line/50 px-3.5 transition-colors hover:bg-hover/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent/60",
                      isActive ? "border-l-accent bg-accent/10" : "border-l-transparent"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-mono text-[13px] font-medium text-ink">
                          {item.symbol}
                        </span>
                        <span
                          className={cn(
                            "shrink-0 rounded px-1 py-0 text-[10px]",
                            item.market === "futures"
                              ? "bg-accent/15 text-accent-soft"
                              : "bg-elevated text-muted"
                          )}
                        >
                          {item.market === "futures" ? "永续" : "现货"}
                        </span>
                        <span className="num shrink-0 text-[11px] text-muted">
                          {item.timeframe}
                        </span>
                      </div>
                      <span
                        className={cn(
                          "num shrink-0 text-sm font-semibold",
                          pnlColorClass(item.metrics.totalReturnPct)
                        )}
                      >
                        {formatPct(item.metrics.totalReturnPct)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                      <span className="truncate">
                        {getBacktestStrategyName(item.strategy)} ·{" "}
                        <span className="num">{item.metrics.tradeCount}</span> 笔 · 回撤{" "}
                        <span className="num">
                          -{Math.abs(item.metrics.maxDrawdownPct).toFixed(2)}%
                        </span>
                      </span>
                      <span className="num shrink-0 group-hover:hidden group-focus-within:hidden">
                        {formatTime(item.createdAtTs)}
                      </span>
                      <div className="hidden shrink-0 items-center gap-1 group-hover:flex group-focus-within:flex">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onPrefillConfig(item);
                          }}
                          className="rounded border border-accent/40 bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent-soft transition-colors hover:bg-accent/25"
                        >
                          回填参数
                        </button>
                        <Tooltip content="删除此历史记录">
                          <button
                            type="button"
                            aria-label="删除历史记录"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRequestDelete(item);
                            }}
                            className="inline-flex h-5 w-5 items-center justify-center rounded border border-line bg-control text-muted transition-colors hover:border-down/50 hover:bg-down/10 hover:text-down"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </Tooltip>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
