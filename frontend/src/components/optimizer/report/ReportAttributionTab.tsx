import { Play } from "lucide-react";
import { AttributionCharts } from "@/components/optimizer/OptimizerCharts";
import { REGIME_LABEL, isNum } from "@/components/optimizer/report/shared";
import { Tooltip } from "@/components/ui/tooltip";
import type { OptimizerSessionDetail } from "@/types/optimizer";
import { cn } from "@/utils/cn";
import { formatPct, formatSignedUsdt, pnlColorClass } from "@/utils/format";

export function ReportAttributionTab({
  detail,
  onBacktestSymbol,
}: {
  detail: OptimizerSessionDetail;
  onBacktestSymbol?: (symbol: string) => void;
}) {
  const best = detail.bestTrial ?? null;
  const cost = best?.costBreakdown;
  const stress = best?.stress;
  const regimeMap = best?.regimeAttribution ?? {};
  const symbolMap = best?.symbolBreakdown ?? {};
  const regimeEntries = Object.entries(regimeMap);
  const symbolEntries = Object.entries(symbolMap).sort(
    (a, b) => b[1].netPnl - a[1].netPnl
  );

  return (
    <div className="mt-4 space-y-4">
      <AttributionCharts regimes={regimeMap} symbols={symbolMap} cost={cost} />

      {cost || stress ? (
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-line bg-panel p-3">
            <div className="mb-2 text-xs font-semibold text-ink">摩擦成本拆解</div>
            <div className="divide-y divide-line-subtle text-xs">
              <div className="flex justify-between py-1">
                <span className="text-muted">毛盈亏</span>
                <span className="num text-ink">
                  {cost ? formatSignedUsdt(cost.grossPnlUsdt) : "--"}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted">手续费</span>
                <span className="num text-ink">
                  {cost ? formatSignedUsdt(-Math.abs(cost.feeUsdt)) : "--"}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted">滑点损耗</span>
                <span className="num text-ink">
                  {cost ? formatSignedUsdt(-Math.abs(cost.slippageUsdt)) : "--"}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted">资金费率净额</span>
                <span className="num text-ink">
                  {cost ? formatSignedUsdt(cost.fundingUsdt) : "--"}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted">净盈亏</span>
                <span className={cn("num font-semibold", pnlColorClass(cost?.netPnlUsdt))}>
                  {cost ? formatSignedUsdt(cost.netPnlUsdt) : "--"}
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-line bg-panel p-3">
            <div className="mb-2 text-xs font-semibold text-ink">压力测试与分布</div>
            <div className="divide-y divide-line-subtle text-xs">
              <div className="flex justify-between py-1">
                <span className="text-muted">盈利 Fold 占比</span>
                <span className="num text-ink">
                  {isNum(stress?.positiveFoldRatio)
                    ? `${(stress.positiveFoldRatio * 100).toFixed(1)}%`
                    : "--"}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted">正收益币种占比</span>
                <span className="num text-ink">
                  {isNum(stress?.positiveSymbolRatio)
                    ? `${(stress.positiveSymbolRatio * 100).toFixed(1)}%${
                        isNum(stress.positiveSymbolCount) &&
                        isNum(stress.tradedSymbolCount) &&
                        isNum(stress.totalSymbolCount)
                          ? ` (${stress.positiveSymbolCount}/${stress.tradedSymbolCount} 活跃 · 总 ${stress.totalSymbolCount})`
                          : ""
                      }`
                    : "--"}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted">单币最大盈利占比</span>
                <span className="num text-ink">
                  {isNum(stress?.maxSymbolProfitShare)
                    ? `${(stress.maxSymbolProfitShare * 100).toFixed(1)}%`
                    : "--"}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted">2x 滑点（收益 / PF）</span>
                <span className="num text-ink">
                  {stress &&
                  isNum(stress.doubleSlippageReturnPct) &&
                  isNum(stress.doubleSlippageProfitFactor)
                    ? `${formatPct(stress.doubleSlippageReturnPct)} / PF ${stress.doubleSlippageProfitFactor.toFixed(3)}`
                    : "--"}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-muted">
                  {isNum(stress?.droppedTopTrades) && stress.droppedTopTrades > 0
                    ? `剔除前${stress.droppedTopTrades}笔（收益 / PF）`
                    : "剔除极值（收益 / PF）"}
                </span>
                <span className="num text-ink">
                  {stress &&
                  isNum(stress.withoutTop5PctTradesReturnPct) &&
                  isNum(stress.withoutTop5PctProfitFactor)
                    ? `${formatPct(stress.withoutTop5PctTradesReturnPct)} / PF ${stress.withoutTop5PctProfitFactor.toFixed(3)}`
                    : "--"}
                </span>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {regimeEntries.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-line bg-panel">
          <div className="border-b border-line px-3 py-2 text-xs font-semibold text-ink">
            行情状态归因
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-elevated/80 text-[11px] text-muted">
              <tr>
                <th className="whitespace-nowrap px-3 py-2 font-medium">行情状态</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">笔数</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">胜率</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">PF</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">净盈亏</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {regimeEntries.map(([regime, stat]) => (
                <tr key={regime} className="hover:bg-hover/40">
                  <td className="whitespace-nowrap px-3 py-2 text-ink">
                    {REGIME_LABEL[regime] ?? regime}
                  </td>
                  <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                    {stat.trades}
                  </td>
                  <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                    {isNum(stat.winRatePct) ? `${stat.winRatePct.toFixed(2)}%` : "--"}
                  </td>
                  <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                    {isNum(stat.profitFactor) ? stat.profitFactor.toFixed(3) : "--"}
                  </td>
                  <td
                    className={cn(
                      "num whitespace-nowrap px-3 py-2 text-right font-medium",
                      pnlColorClass(stat.netPnl)
                    )}
                  >
                    {formatSignedUsdt(stat.netPnl)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {symbolEntries.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-line bg-panel">
          <div className="border-b border-line px-3 py-2 text-xs font-semibold text-ink">
            跨币种绩效明细
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-elevated/80 text-[11px] text-muted">
              <tr>
                <th className="whitespace-nowrap px-3 py-2 font-medium">币种</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">笔数</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">胜率</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">PF</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">净盈亏</th>
                {onBacktestSymbol ? (
                  <th className="whitespace-nowrap px-2.5 py-2 text-right font-medium">回测</th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {symbolEntries.map(([symbol, stat]) => (
                <tr key={symbol} className="hover:bg-hover/40">
                  <td className="whitespace-nowrap px-3 py-2 font-mono font-medium text-ink">
                    {symbol}
                  </td>
                  <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                    {stat.trades}
                  </td>
                  <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                    {isNum(stat.winRatePct) ? `${stat.winRatePct.toFixed(2)}%` : "--"}
                  </td>
                  <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                    {isNum(stat.profitFactor) ? stat.profitFactor.toFixed(3) : "--"}
                  </td>
                  <td
                    className={cn(
                      "num whitespace-nowrap px-3 py-2 text-right font-medium",
                      pnlColorClass(stat.netPnl)
                    )}
                  >
                    {formatSignedUsdt(stat.netPnl)}
                  </td>
                  {onBacktestSymbol ? (
                    <td className="whitespace-nowrap px-2.5 py-2 text-right">
                      <Tooltip content={`用此最优参数回测 ${symbol}`}>
                        <button
                          type="button"
                          aria-label={`用此最优参数回测 ${symbol}`}
                          onClick={() => onBacktestSymbol(symbol)}
                          className="inline-flex h-6 w-6 items-center justify-center rounded border border-line bg-control text-muted transition-colors hover:border-accent/55 hover:bg-accent/15 hover:text-accent-soft"
                        >
                          <Play className="h-3 w-3" />
                        </button>
                      </Tooltip>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
