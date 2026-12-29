import { useEffect, useMemo, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useVirtualizer } from "@tanstack/react-virtual";
import { RefreshCw, Search, X } from "lucide-react";
import {
  getBacktestStrategyName,
  normalizeBacktestStrategyId,
} from "@/components/backtest/strategyMeta";
import { StrategyId, StrategyName } from "@/constants/strategies";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import type { BacktestHistoryItem } from "@/types/backtest";
import { cn } from "@/utils/cn";
import { formatPct, formatTime, pnlColorClass } from "@/utils/format";

type HistoryStrategyFilter = "ALL" | "s1_donchian" | "s2_oi_funding";

export interface BacktestHistoryDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: BacktestHistoryItem[];
  activeRunId: string | null;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  onSelectRun: (runId: string) => void;
  onPrefillConfig: (item: BacktestHistoryItem) => void;
}

export function BacktestHistoryDrawer({
  open,
  onOpenChange,
  items,
  activeRunId,
  isLoading,
  isError,
  onRetry,
  onSelectRun,
  onPrefillConfig,
}: BacktestHistoryDrawerProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      {open ? (
        <HistoryDrawerContent
          items={items}
          activeRunId={activeRunId}
          isLoading={isLoading}
          isError={isError}
          onRetry={onRetry}
          onSelectRun={onSelectRun}
          onPrefillConfig={onPrefillConfig}
          onClose={() => onOpenChange(false)}
        />
      ) : null}
    </DialogPrimitive.Root>
  );
}

interface HistoryDrawerContentProps {
  items: BacktestHistoryItem[];
  activeRunId: string | null;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  onSelectRun: (runId: string) => void;
  onPrefillConfig: (item: BacktestHistoryItem) => void;
  onClose: () => void;
}

function HistoryDrawerContent({
  items,
  activeRunId,
  isLoading,
  isError,
  onRetry,
  onSelectRun,
  onPrefillConfig,
  onClose,
}: HistoryDrawerContentProps) {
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
    estimateSize: () => 66,
    overscan: 8,
  });

  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="ui-fade-in fixed inset-0 z-50 bg-black/55" />
      <DialogPrimitive.Content className="ui-drawer-in fixed right-0 top-0 z-50 flex h-screen w-[min(92vw,380px)] flex-col border-l border-line bg-panel shadow-2xl outline-none">
        <DialogPrimitive.Description className="sr-only">
          浏览历史回测记录、按币种或策略筛选、载入结果或回填参数
        </DialogPrimitive.Description>

        <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-3.5">
          <div className="flex items-center gap-2">
            <DialogPrimitive.Title className="text-sm font-semibold text-ink">
              历史回测记录
            </DialogPrimitive.Title>
            <span className="num rounded bg-elevated px-1.5 py-0.5 text-[11px] text-muted">
              {items.length}
            </span>
          </div>
          <DialogPrimitive.Close
            aria-label="关闭历史抽屉"
            className="rounded p-1 text-muted transition-colors hover:bg-hover hover:text-ink"
          >
            <X className="h-4 w-4" />
          </DialogPrimitive.Close>
        </div>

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
                      onClick={() => {
                        onSelectRun(item.runId);
                        onClose();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onSelectRun(item.runId);
                          onClose();
                        }
                      }}
                      className={cn(
                        "group flex h-full cursor-pointer flex-col justify-center gap-1 border-b border-line/50 border-l-2 px-3.5 transition-colors hover:bg-hover/70",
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
                          <span className="num">{item.metrics.tradeCount}</span> 笔 · 最大回撤{" "}
                          <span className="num">
                            -{Math.abs(item.metrics.maxDrawdownPct).toFixed(2)}%
                          </span>
                        </span>
                        <span className="num shrink-0 group-hover:hidden group-focus-within:hidden">
                          {formatTime(item.createdAtTs)}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onPrefillConfig(item);
                          }}
                          className="hidden shrink-0 rounded border border-accent/40 bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent-soft hover:bg-accent/25 group-hover:inline-flex group-focus-within:inline-flex"
                        >
                          回填参数
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
