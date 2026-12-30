import { useEffect, useState } from "react";
import { LineChart, Play } from "lucide-react";
import { toast } from "sonner";
import { runMultiSymbolBacktest } from "@/api/endpoints";
import { getBacktestStrategyName } from "@/components/backtest/strategyMeta";
import { FuturesPoolPicker } from "@/components/backtest/FuturesPoolPicker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type {
  BacktestConfig,
  MultiSymbolBacktestResponse,
} from "@/types/backtest";
import { cn } from "@/utils/cn";
import { formatPct, normalizeBinanceSymbol, pnlColorClass } from "@/utils/format";

export interface MultiSymbolEvalModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  baseConfig: Partial<BacktestConfig>;
  days: number;
  initialSymbols: string[];
  onSelectSymbol: (symbol: string) => void;
}

export function MultiSymbolEvalModal({
  open,
  onOpenChange,
  baseConfig,
  days,
  initialSymbols,
  onSelectSymbol,
}: MultiSymbolEvalModalProps) {
  const [symbols, setSymbols] = useState<string[]>(initialSymbols);
  const [running, setRunning] = useState(false);
  const [evalRes, setEvalRes] = useState<MultiSymbolBacktestResponse | null>(null);

  useEffect(() => {
    if (open) {
      setSymbols(
        Array.from(
          new Set(
            initialSymbols
              .map((s) => normalizeBinanceSymbol(s))
              .filter((s) => s.endsWith("USDT"))
          )
        ).slice(0, 20)
      );
      setEvalRes(null);
    }
  }, [open, initialSymbols]);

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
        market: baseConfig.strategy === "s2_oi_funding" ? "futures" : (baseConfig.market ?? "futures"),
        timeframe: baseConfig.timeframe ?? (baseConfig.strategy === "s2_oi_funding" ? "15m" : "1h"),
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[86vh] w-[min(94vw,760px)] flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b border-line px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DialogTitle className="text-sm font-semibold text-ink">
              多币种验算
            </DialogTitle>
            <Badge variant="accent" className="text-[10px]">
              {getBacktestStrategyName(baseConfig.strategy ?? "s1_donchian")} ·{" "}
              {baseConfig.timeframe ?? "1h"} · 近 {days} 天
            </Badge>
          </div>
          <DialogDescription className="text-xs text-muted">
            用当前左侧参数快速横测多个币种，看看这套参数是通吃还是只碰巧适合单个币。
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <FuturesPoolPicker
            value={symbols}
            onChange={(next) => setSymbols(next.slice(0, 20))}
            minCount={1}
            hideHint
          />

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted">
              最多一次验算 20 个 USDT 币种；缺失 K 线时会自动补拉。
            </span>
            <Button
              type="button"
              size="sm"
              loading={running}
              disabled={symbols.length === 0}
              onClick={() => void handleRun()}
            >
              {!running ? <Play className="h-3.5 w-3.5" /> : null}
              {running ? "验算中…" : "开始多币种验算"}
            </Button>
          </div>

          {summary ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-md border border-line bg-canvas/60 px-3 py-2">
                <div className="text-[11px] text-muted">盈利币种</div>
                <div className="num mt-0.5 text-base font-semibold text-ink">
                  <span className={summary.profitableCount > 0 ? "text-up" : "text-down"}>
                    {summary.profitableCount}
                  </span>
                  <span className="text-muted"> / {summary.symbolCount}</span>
                </div>
              </div>
              <div className="rounded-md border border-line bg-canvas/60 px-3 py-2">
                <div className="text-[11px] text-muted">平均收益率</div>
                <div
                  className={cn(
                    "num mt-0.5 text-base font-semibold",
                    pnlColorClass(summary.avgReturnPct)
                  )}
                >
                  {formatPct(summary.avgReturnPct)}
                </div>
              </div>
              <div className="rounded-md border border-line bg-canvas/60 px-3 py-2">
                <div className="text-[11px] text-muted">平均最大回撤</div>
                <div className="num mt-0.5 text-base font-semibold text-down">
                  -{Math.abs(summary.avgMaxDrawdownPct).toFixed(2)}%
                </div>
              </div>
              <div className="rounded-md border border-line bg-canvas/60 px-3 py-2">
                <div className="text-[11px] text-muted">总交易笔数</div>
                <div className="num mt-0.5 text-base font-semibold text-ink">
                  {summary.totalTrades} 笔
                </div>
              </div>
            </div>
          ) : null}

          {evalRes ? (
            <div className="overflow-hidden rounded-md border border-line">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-elevated/70 text-[11px] text-muted">
                    <tr>
                      <th className="px-3 py-2 font-medium">币种</th>
                      <th className="px-2.5 py-2 text-right font-medium">收益率</th>
                      <th className="px-2.5 py-2 text-right font-medium">现货基准</th>
                      <th className="px-2.5 py-2 text-right font-medium">最大回撤</th>
                      <th className="px-2.5 py-2 text-right font-medium">胜率</th>
                      <th className="px-2.5 py-2 text-right font-medium">盈亏比</th>
                      <th className="px-2.5 py-2 text-right font-medium">笔数</th>
                      <th className="px-3 py-2 text-right font-medium">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/50 bg-panel">
                    {evalRes.items.map((item) => (
                      <tr
                        key={item.symbol}
                        className="transition-colors hover:bg-hover/60"
                      >
                        <td className="px-3 py-2 font-mono font-medium text-ink">
                          {item.symbol}
                        </td>
                        {item.ok ? (
                          <>
                            <td
                              className={cn(
                                "num px-2.5 py-2 text-right font-semibold",
                                pnlColorClass(item.totalReturnPct ?? 0)
                              )}
                            >
                              {formatPct(item.totalReturnPct ?? 0)}
                            </td>
                            <td
                              className={cn(
                                "num px-2.5 py-2 text-right text-muted",
                                pnlColorClass(item.buyAndHoldPct ?? 0)
                              )}
                            >
                              {formatPct(item.buyAndHoldPct ?? 0)}
                            </td>
                            <td className="num px-2.5 py-2 text-right text-down">
                              -{Math.abs(item.maxDrawdownPct ?? 0).toFixed(2)}%
                            </td>
                            <td className="num px-2.5 py-2 text-right text-ink">
                              {(item.winRatePct ?? 0).toFixed(1)}%
                            </td>
                            <td className="num px-2.5 py-2 text-right text-ink">
                              {(item.profitFactor ?? 0).toFixed(2)}
                            </td>
                            <td className="num px-2.5 py-2 text-right text-muted">
                              {item.tradeCount ?? 0}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                className="h-6 px-2 text-[11px] text-accent-soft hover:text-ink"
                                onClick={() => {
                                  onSelectSymbol(item.symbol);
                                  onOpenChange(false);
                                }}
                              >
                                <LineChart className="h-3 w-3" /> 看图
                              </Button>
                            </td>
                          </>
                        ) : (
                          <td
                            colSpan={7}
                            className="px-2.5 py-2 text-right text-[11px] text-down"
                          >
                            {item.error || "数据不足"}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
