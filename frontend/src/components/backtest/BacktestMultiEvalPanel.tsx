import { useEffect, useState } from "react";
import { Play } from "lucide-react";
import { toast } from "sonner";
import { runMultiSymbolBacktest } from "@/api/endpoints";
import { FuturesPoolPicker } from "@/components/backtest/FuturesPoolPicker";
import { getBacktestStrategyName } from "@/components/backtest/strategyMeta";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useBacktestStore } from "@/stores/useBacktestStore";
import type { BacktestConfig } from "@/types/backtest";
import { cn } from "@/utils/cn";
import { formatPct, normalizeBinanceSymbol, pnlColorClass } from "@/utils/format";

export interface BacktestMultiEvalPanelProps {
  baseConfig: Partial<BacktestConfig>;
  days: number;
  activeSymbol: string;
  isChartRunning: boolean;
  defaultSymbols: string[];
  onSelectSymbol: (symbol: string) => void;
}

export function BacktestMultiEvalPanel({
  baseConfig,
  days,
  activeSymbol,
  isChartRunning,
  defaultSymbols,
  onSelectSymbol,
}: BacktestMultiEvalPanelProps) {
  const symbols = useBacktestStore((s) => s.multiEvalSymbols);
  const evalRes = useBacktestStore((s) => s.multiEvalResult);
  const setSymbols = useBacktestStore((s) => s.setMultiEvalSymbols);
  const setEvalRes = useBacktestStore((s) => s.setMultiEvalResult);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (symbols.length === 0 && defaultSymbols.length > 0) {
      setSymbols(
        Array.from(
          new Set(
            defaultSymbols
              .map((s) => normalizeBinanceSymbol(s))
              .filter((s) => s.endsWith("USDT"))
          )
        ).slice(0, 20)
      );
    }
  }, [symbols.length, defaultSymbols, setSymbols]);

  const handleRun = async () => {
    if (symbols.length === 0) {
      toast.error("请至少选择 1 个 USDT 永续合约币种");
      return;
    }
    setRunning(true);
    try {
      const res = await runMultiSymbolBacktest({
        strategy: baseConfig.strategy ?? "s1_donchian",
        symbols: symbols.slice(0, 20),
        market:
          baseConfig.strategy === "s2_oi_funding"
            ? "futures"
            : (baseConfig.market ?? "futures"),
        timeframe:
          baseConfig.timeframe ??
          (baseConfig.strategy === "s2_oi_funding" ? "15m" : "1h"),
        days,
        initialUsdt: baseConfig.initialUsdt ?? 500,
        feeRate: baseConfig.feeRate,
        slippageRate: baseConfig.slippageRate,
        leverage: baseConfig.leverage,
        riskPerTradePct: baseConfig.riskPerTradePct,
        maxNotionalEquityRatio: baseConfig.maxNotionalEquityRatio,
        enableDrawdownGuard: baseConfig.enableDrawdownGuard ?? true,
        dailyMaxLossPct: baseConfig.dailyMaxLossPct,
        maxDrawdownPct: baseConfig.maxDrawdownPct,
        shortFundingBlockPct: baseConfig.shortFundingBlockPct ?? -0.2,
        enableShort: baseConfig.enableShort ?? true,
        enable2a: baseConfig.enable2a ?? true,
        enable2b: baseConfig.enable2b ?? true,
        s1Params: baseConfig.s1Params,
        s2Params: baseConfig.s2Params,
      });
      setEvalRes(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "多币种验算失败");
    } finally {
      setRunning(false);
    }
  };

  const summary = evalRes?.summary;
  const normActive = normalizeBinanceSymbol(activeSymbol);

  return (
    <div className="flex h-full min-h-0 flex-col bg-panel">
      <div className="shrink-0 space-y-2.5 border-b border-line px-3 py-2.5">
        <FuturesPoolPicker
          value={symbols}
          onChange={(next) => setSymbols(next.slice(0, 20))}
          minCount={1}
          hideHint
        />
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[11px] text-muted">
            {getBacktestStrategyName(baseConfig.strategy ?? "s1_donchian")} ·{" "}
            {baseConfig.timeframe ?? "1h"} · 近 {days} 天
          </span>
          <Button
            type="button"
            size="xs"
            className="shrink-0"
            loading={running}
            disabled={symbols.length === 0}
            onClick={() => void handleRun()}
          >
            {!running ? <Play className="h-3 w-3" /> : null}
            {running ? "验算中…" : "开始验算"}
          </Button>
        </div>
      </div>

      {summary ? (
        <div className="grid shrink-0 grid-cols-2 gap-1.5 border-b border-line bg-canvas/40 px-3 py-2">
          <div className="rounded border border-line/70 bg-panel px-2.5 py-1.5">
            <div className="text-[10px] text-muted">盈利币种</div>
            <div className="num text-xs font-semibold text-ink">
              <span className={summary.profitableCount > 0 ? "text-up" : "text-down"}>
                {summary.profitableCount}
              </span>
              <span className="text-muted"> / {summary.symbolCount}</span>
            </div>
          </div>
          <div className="rounded border border-line/70 bg-panel px-2.5 py-1.5">
            <div className="text-[10px] text-muted">平均收益</div>
            <div
              className={cn(
                "num text-xs font-semibold",
                pnlColorClass(summary.avgReturnPct)
              )}
            >
              {formatPct(summary.avgReturnPct)}
            </div>
          </div>
          <div className="rounded border border-line/70 bg-panel px-2.5 py-1.5">
            <div className="text-[10px] text-muted">平均回撤</div>
            <div className="num text-xs font-semibold text-down">
              -{Math.abs(summary.avgMaxDrawdownPct).toFixed(2)}%
            </div>
          </div>
          <div className="rounded border border-line/70 bg-panel px-2.5 py-1.5">
            <div className="text-[10px] text-muted">总笔数</div>
            <div className="num text-xs font-semibold text-ink">
              {summary.totalTrades} 笔
            </div>
          </div>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {!evalRes ? (
          <div className="px-6 py-16 text-center text-xs leading-relaxed text-muted">
            选择币种后点击「开始验算」。结果会保留在右侧栏，点击任意币种即可直接切换主图看 K 线与买卖点。
          </div>
        ) : evalRes.items.length === 0 ? (
          <div className="py-16 text-center text-xs text-muted">暂无验算结果</div>
        ) : (
          <div className="divide-y divide-line/50">
            {evalRes.items.map((item) => {
              const isCurrent = normalizeBinanceSymbol(item.symbol) === normActive;
              if (!item.ok) {
                return (
                  <div
                    key={item.symbol}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs"
                  >
                    <span className="font-mono font-medium text-muted">{item.symbol}</span>
                    <span className="truncate text-[11px] text-down">
                      {item.error || "数据不足"}
                    </span>
                  </div>
                );
              }
              return (
                <button
                  key={item.symbol}
                  type="button"
                  disabled={isChartRunning}
                  onClick={() => onSelectSymbol(item.symbol)}
                  className={cn(
                    "flex w-full flex-col gap-1 border-l-2 px-3 py-2.5 text-left transition-colors hover:bg-hover/70 disabled:opacity-60",
                    isCurrent ? "border-l-accent bg-accent/10" : "border-l-transparent"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-mono text-[13px] font-medium text-ink">
                        {item.symbol}
                      </span>
                      {isCurrent ? (
                        <Badge variant="accent" className="px-1 py-0 text-[9.5px]">
                          当前
                        </Badge>
                      ) : null}
                    </div>
                    <span
                      className={cn(
                        "num shrink-0 text-sm font-semibold",
                        pnlColorClass(item.totalReturnPct ?? 0)
                      )}
                    >
                      {formatPct(item.totalReturnPct ?? 0)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                    <span className="num truncate">
                      基准 {formatPct(item.buyAndHoldPct ?? 0)} · 胜率{" "}
                      {(item.winRatePct ?? 0).toFixed(1)}% · 盈亏比{" "}
                      {(item.profitFactor ?? 0).toFixed(2)} · {item.tradeCount ?? 0}笔
                    </span>
                    <span className="num shrink-0 text-down">
                      回撤 -{Math.abs(item.maxDrawdownPct ?? 0).toFixed(2)}%
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
