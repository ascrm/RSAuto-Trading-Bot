import { WfaEvolutionCharts } from "@/components/optimizer/OptimizerCharts";
import {
  METRIC_COMPARE_ROWS,
  isNum,
  shortDate,
} from "@/components/optimizer/report/shared";
import { Badge } from "@/components/ui/badge";
import { HelpTip } from "@/components/ui/tooltip";
import type { OptimizerSessionDetail } from "@/types/optimizer";
import { cn } from "@/utils/cn";
import { formatPct, pnlColorClass } from "@/utils/format";

export function ReportWfaTab({
  detail,
  earlyStopLabel,
}: {
  detail: OptimizerSessionDetail;
  earlyStopLabel?: string;
}) {
  const best = detail.bestTrial ?? null;
  const oosMetrics = best?.oosMetrics;
  const haltComparison = best?.stress?.haltModeComparison;
  const crossFoldMode = haltComparison?.crossFoldHalt;
  const indepMode = haltComparison?.perFoldIndependent;
  const folds = detail.wfaFolds ?? [];

  return (
    <div className="mt-4 space-y-4">
      <WfaEvolutionCharts
        trial={best}
        rounds={detail.rounds ?? []}
        earlyStopLabel={earlyStopLabel}
      />

      {best?.isMetrics || oosMetrics ? (
        <div className="overflow-x-auto rounded-lg border border-line bg-panel">
          <div className="border-b border-line px-3 py-2 text-xs font-semibold text-ink">
            IS vs OOS 绩效指标
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-elevated/80 text-[11px] text-muted">
              <tr>
                <th className="whitespace-nowrap px-3 py-2 font-medium">指标</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                  IS 样本内均值/汇总
                </th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                  OOS 样本外拼接
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {METRIC_COMPARE_ROWS.map((row) => (
                <tr key={row.key} className="hover:bg-hover/40">
                  <td className="whitespace-nowrap px-3 py-1.5 text-muted">
                    {row.label}
                  </td>
                  <td className="num whitespace-nowrap px-3 py-1.5 text-right text-ink">
                    {row.format(best?.isMetrics?.[row.key])}
                  </td>
                  <td className="num whitespace-nowrap px-3 py-1.5 text-right font-medium text-ink">
                    {row.format(oosMetrics?.[row.key])}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {haltComparison ? (
        <div className="overflow-x-auto rounded-lg border border-line bg-panel">
          <div className="flex items-center gap-1.5 border-b border-line px-3 py-2">
            <span className="text-xs font-semibold text-ink">双口径熔断对照</span>
            <HelpTip content="准入门禁严格采用「跨 Fold 熔断（模拟实盘）」口径；分折独立口径仅供排查参考。" />
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-elevated/80 text-[11px] text-muted">
              <tr>
                <th className="whitespace-nowrap px-3 py-2 font-medium">评估口径</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">OOS 净收益</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">最大回撤</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">笔数</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">PF</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">t 值</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">盈利折占比</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">熔断折</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {[
                {
                  key: "crossFoldHalt",
                  fallbackLabel: "模拟实盘（跨Fold熔断）",
                  row: haltComparison.crossFoldHalt,
                },
                {
                  key: "perFoldIndependent",
                  fallbackLabel: "分Fold独立评估",
                  row: haltComparison.perFoldIndependent,
                },
              ].map(({ key, fallbackLabel, row: modeRow }) => {
                const haltedList = modeRow.haltedFoldIndices ?? [];
                return (
                  <tr key={key} className="hover:bg-hover/40">
                    <td className="whitespace-nowrap px-3 py-2 font-medium text-ink">
                      {modeRow.label || fallbackLabel}
                    </td>
                    <td
                      className={cn(
                        "num whitespace-nowrap px-3 py-2 text-right font-semibold",
                        pnlColorClass(modeRow.totalReturnPct)
                      )}
                    >
                      {isNum(modeRow.totalReturnPct)
                        ? formatPct(modeRow.totalReturnPct)
                        : "--"}
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                      {isNum(modeRow.maxDrawdownPct)
                        ? `${modeRow.maxDrawdownPct.toFixed(2)}%`
                        : "--"}
                      {isNum(modeRow.maxSingleFoldDdPct) ? (
                        <span className="ml-1 text-[10.5px] text-muted">
                          (单折 {modeRow.maxSingleFoldDdPct.toFixed(2)}%)
                        </span>
                      ) : null}
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                      {modeRow.closedTrades}
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                      {isNum(modeRow.profitFactor)
                        ? modeRow.profitFactor.toFixed(2)
                        : "--"}
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                      {isNum(modeRow.tStat) ? modeRow.tStat.toFixed(2) : "--"}
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                      {isNum(modeRow.positiveFoldRatio)
                        ? `${(modeRow.positiveFoldRatio * 100).toFixed(1)}%`
                        : "--"}
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2 text-[11px]">
                      {haltedList.length > 0 ? (
                        <span className="text-down">
                          {haltedList.map((idx) => `第${idx + 1}折`).join("、")}
                        </span>
                      ) : (
                        <span className="text-muted">无</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {folds.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-line bg-panel">
          <div className="border-b border-line px-3 py-2 text-xs font-semibold text-ink">
            WFA 逐折明细
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-elevated/80 text-[11px] text-muted">
              <tr>
                <th className="whitespace-nowrap px-3 py-2 font-medium">折号</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">IS / OOS 时间窗</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">IS 收益</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">OOS 收益</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">OOS 回撤</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">OOS 笔数</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">OOS PF</th>
                {haltComparison ? (
                  <th className="whitespace-nowrap px-3 py-2 text-right font-medium">分折独立 OOS</th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {folds.map((f) => {
                const crossFold = crossFoldMode?.folds?.find(
                  (x) => x.foldIndex === f.foldIndex
                );
                const indepFold = indepMode?.folds?.find(
                  (x) => x.foldIndex === f.foldIndex
                );
                return (
                  <tr key={f.foldIndex} className="hover:bg-hover/40">
                    <td className="num whitespace-nowrap px-3 py-2 font-medium text-ink">
                      <div className="flex items-center gap-1.5">
                        <span>第 {f.foldIndex + 1} 折</span>
                        {crossFold?.triggeredHalt ? (
                          <Badge variant="down" className="px-1.5 py-0 text-[10px]">
                            触发熔断
                          </Badge>
                        ) : crossFold?.haltedByPrevFold ? (
                          <Badge variant="warn" className="px-1.5 py-0 text-[10px]">
                            上折熔断停机
                          </Badge>
                        ) : null}
                      </div>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2 text-[10.5px] text-muted">
                      <div>
                        IS {shortDate(f.isStartMs)}~{shortDate(f.isEndMs)}
                      </div>
                      <div>
                        OOS {shortDate(f.oosStartMs)}~{shortDate(f.oosEndMs)}
                      </div>
                    </td>
                    <td
                      className={cn(
                        "num whitespace-nowrap px-3 py-2 text-right",
                        pnlColorClass(f.isReturnPct)
                      )}
                    >
                      {formatPct(f.isReturnPct)}
                    </td>
                    <td
                      className={cn(
                        "num whitespace-nowrap px-3 py-2 text-right font-semibold",
                        pnlColorClass(f.oosReturnPct)
                      )}
                    >
                      {formatPct(f.oosReturnPct)}
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                      {isNum(f.oosMaxDdPct) ? `${f.oosMaxDdPct.toFixed(2)}%` : "--"}
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                      {f.oosTrades}
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                      {isNum(f.oosProfitFactor) ? f.oosProfitFactor.toFixed(2) : "--"}
                    </td>
                    {haltComparison ? (
                      <td className="num whitespace-nowrap px-3 py-2 text-right text-[11px]">
                        {indepFold ? (
                          <div className="space-y-0.5">
                            <div className={cn("font-medium", pnlColorClass(indepFold.oosReturnPct))}>
                              {formatPct(indepFold.oosReturnPct)}
                            </div>
                            <div className="text-[10px] text-muted">
                              DD {isNum(indepFold.oosMaxDdPct) ? `${indepFold.oosMaxDdPct.toFixed(2)}%` : "--"} · {indepFold.oosTrades} 笔
                              {indepFold.halted ? " · 熔断" : ""}
                            </div>
                          </div>
                        ) : (
                          <span className="text-muted">--</span>
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {(detail.rounds ?? []).length > 0 ? (
        <div className="overflow-x-auto rounded-lg border border-line bg-panel">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
            <span className="text-xs font-semibold text-ink">迭代轮次明细</span>
            {earlyStopLabel ? (
              <span className="text-[10.5px] text-warn">{earlyStopLabel}</span>
            ) : null}
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-elevated/80 text-[11px] text-muted">
              <tr>
                <th className="whitespace-nowrap px-3 py-2 font-medium">轮次</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">最优 Trial</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">搜索区间</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                  综合 / 高原均值
                </th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                  OOS 收益 / 回撤
                </th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">摘要</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {detail.rounds.map((r) => (
                <tr key={r.roundIndex} className="hover:bg-hover/40">
                  <td className="num whitespace-nowrap px-3 py-2 font-medium text-ink">
                    R{r.roundIndex + 1}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-[10.5px] text-ink">
                    {r.bestTrialId || "--"}
                  </td>
                  <td className="num whitespace-nowrap px-3 py-2 text-[10.5px] text-muted">
                    {Object.entries(r.searchSpace ?? {})
                      .map(([k, sp]) => `${k.replace("_period", "")}[${sp.min},${sp.max}]`)
                      .join(" · ")}
                  </td>
                  <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                    {r.bestScore?.toFixed(3) ?? "--"} /{" "}
                    {r.plateauScore?.toFixed(3) ?? "--"}
                  </td>
                  <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                    {r.oosReturnPct !== null ? formatPct(r.oosReturnPct) : "--"} /{" "}
                    {r.oosMaxDdPct !== null ? `${r.oosMaxDdPct.toFixed(2)}%` : "--"}
                  </td>
                  <td className="px-3 py-2 text-[11px] text-muted">
                    {r.summary || "--"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
