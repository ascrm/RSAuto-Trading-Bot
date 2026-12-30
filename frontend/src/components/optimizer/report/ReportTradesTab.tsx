import { useState } from "react";
import { REGIME_LABEL, SIDE_LABEL, isNum } from "@/components/optimizer/report/shared";
import { Badge } from "@/components/ui/badge";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { HelpTip, Tooltip } from "@/components/ui/tooltip";
import type { OptimizerSessionDetail } from "@/types/optimizer";
import { cn } from "@/utils/cn";
import {
  formatDuration,
  formatFullTime,
  formatPrice,
  formatSignedUsdt,
  pnlColorClass,
} from "@/utils/format";

export function ReportTradesTab({ detail }: { detail: OptimizerSessionDetail }) {
  const [tradeView, setTradeView] = useState<"loss" | "profit">("loss");

  const best = detail.bestTrial ?? null;
  const oosMetrics = best?.oosMetrics;
  const cost = best?.costBreakdown;
  const oosClosedTrades = oosMetrics?.closedTrades;
  const isClosedTrades = best?.isMetrics?.closedTrades;
  const winRatePct = oosMetrics?.winRatePct;

  const feeCost = cost && isNum(cost.feeUsdt) ? -Math.abs(cost.feeUsdt) : null;
  const slippageCost =
    cost && isNum(cost.slippageUsdt) ? -Math.abs(cost.slippageUsdt) : null;
  const fundingNet = cost && isNum(cost.fundingUsdt) ? cost.fundingUsdt : null;
  const feeAndSlippage =
    feeCost !== null && slippageCost !== null ? feeCost + slippageCost : null;
  const totalFrictionUsdt =
    feeAndSlippage !== null && fundingNet !== null
      ? feeAndSlippage + fundingNet
      : null;
  const avgFrictionUsdt =
    totalFrictionUsdt !== null &&
    oosClosedTrades !== undefined &&
    oosClosedTrades > 0
      ? totalFrictionUsdt / oosClosedTrades
      : null;

  const lossTrades = (detail.worstTrades ?? []).filter((t) => t.netPnl < 0);
  const winTrades = (detail.bestTrades ?? []).filter((t) => t.netPnl > 0);
  const activeTrades = tradeView === "loss" ? lossTrades : winTrades;

  return (
    <div className="mt-4 space-y-3">
      {oosMetrics || cost ? (
        <div className="inspector-grid-kpi">
          <div className="rounded-md border border-line/70 bg-panel px-3 py-2.5">
            <div className="text-[11px] text-muted">OOS 总交易次数</div>
            <div className="num mt-0.5 text-sm font-semibold text-ink">
              {oosClosedTrades !== undefined ? `${oosClosedTrades} 笔` : "--"}
            </div>
            <div className="num text-[10.5px] text-muted">
              胜率 {winRatePct !== undefined ? `${winRatePct.toFixed(1)}%` : "--"}
              {isClosedTrades !== undefined ? ` · IS ${isClosedTrades} 笔` : ""}
            </div>
          </div>
          <div className="rounded-md border border-line/70 bg-panel px-3 py-2.5">
            <div className="text-[11px] text-muted">总磨损成本 (USDT)</div>
            <div
              className={cn(
                "num mt-0.5 text-sm font-semibold",
                pnlColorClass(totalFrictionUsdt)
              )}
            >
              {totalFrictionUsdt !== null ? formatSignedUsdt(totalFrictionUsdt) : "--"}
            </div>
            <div className="num text-[10.5px] text-muted">
              {avgFrictionUsdt !== null
                ? `单笔均值 ${formatSignedUsdt(avgFrictionUsdt)}`
                : "手续费 + 滑点 + 资金费"}
            </div>
          </div>
          <div className="rounded-md border border-line/70 bg-panel px-3 py-2.5">
            <div className="text-[11px] text-muted">手续费 + 滑点 (USDT)</div>
            <div
              className={cn(
                "num mt-0.5 text-sm font-semibold",
                pnlColorClass(feeAndSlippage)
              )}
            >
              {feeAndSlippage !== null ? formatSignedUsdt(feeAndSlippage) : "--"}
            </div>
            <div className="num text-[10.5px] text-muted">
              {feeCost !== null && slippageCost !== null
                ? `费 ${formatSignedUsdt(feeCost)} · 滑 ${formatSignedUsdt(slippageCost)}`
                : "--"}
            </div>
          </div>
          <div className="rounded-md border border-line/70 bg-panel px-3 py-2.5">
            <div className="text-[11px] text-muted">资金费率净额 (USDT)</div>
            <div
              className={cn(
                "num mt-0.5 text-sm font-semibold",
                pnlColorClass(fundingNet)
              )}
            >
              {fundingNet !== null ? formatSignedUsdt(fundingNet) : "--"}
            </div>
            <div className="num text-[10.5px] text-muted">
              {cost ? `OOS 净盈亏 ${formatSignedUsdt(cost.netPnlUsdt)}` : "--"}
            </div>
          </div>
        </div>
      ) : null}

      <div className="flex items-center gap-2">
        <SegmentedControl<"loss" | "profit">
          size="xs"
          aria-label="切换亏损单与盈利单"
          value={tradeView}
          onValueChange={setTradeView}
          options={[
            { value: "loss", label: `最差亏损单 (${lossTrades.length})` },
            { value: "profit", label: `最佳盈利单 (${winTrades.length})` },
          ]}
        />
        <HelpTip content="明细展示 OOS 样本外极值 Top 20 笔交易。" />
      </div>

      {!activeTrades.length ? (
        <div className="flex h-[180px] items-center justify-center rounded-lg border border-dashed border-line bg-panel text-xs text-muted">
          {tradeView === "loss" ? "暂无亏损单记录" : "暂无盈利单记录"}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-panel">
          <table className="w-full text-left text-xs">
            <thead className="bg-elevated/80 text-[11px] text-muted">
              <tr>
                <th className="whitespace-nowrap px-3 py-2 font-medium">币种 / ID</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">方向 / 状态</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                  开/平仓价 · 数量/名义
                </th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                  入场特征 (ADX/ATR%/偏离)
                </th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                  毛盈亏 / 磨损 (USDT)
                </th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                  净盈亏 / R倍数
                </th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">持仓 / 开平时间</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">开 / 平仓原因</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {activeTrades.map((t) => {
                const feeDrag = -Math.abs(Number(t.feeUsdt ?? 0));
                const slipDrag = -Math.abs(Number(t.slippageUsdt ?? 0));
                const fundImpact = Number(t.fundingUsdt ?? 0);
                const tradeFriction = feeDrag + slipDrag + fundImpact;
                const frictionTip = `毛盈亏 ${formatSignedUsdt(t.grossPnl)} / 手续费 ${formatSignedUsdt(feeDrag)} / 滑点 ${formatSignedUsdt(slipDrag)} / 资金费 ${formatSignedUsdt(fundImpact)}`;
                return (
                  <tr key={t.tradeId} className="hover:bg-hover/40">
                    <td className="whitespace-nowrap px-3 py-2">
                      <div className="font-mono font-medium text-ink">{t.symbol}</div>
                      <Tooltip content={t.tradeId}>
                        <div className="max-w-[140px] truncate font-mono text-[10px] text-muted">
                          {t.tradeId}
                        </div>
                      </Tooltip>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <Badge
                        variant={t.side === "LONG" ? "up" : "down"}
                        className="text-[10px]"
                      >
                        {SIDE_LABEL[t.side] ?? t.side}
                      </Badge>
                      <div className="mt-0.5 text-[10.5px] text-muted">
                        {REGIME_LABEL[t.regime] ?? t.regime}
                      </div>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right">
                      <div className="text-ink">
                        {formatPrice(t.entryPrice)} → {formatPrice(t.exitPrice)}
                      </div>
                      <div className="text-[10px] text-muted">
                        量 {t.qty} · 名义 {Number(t.notional ?? 0).toFixed(2)} U
                      </div>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right text-[10.5px] text-muted">
                      <div>
                        ADX {Number(t.entryAdx ?? 0).toFixed(1)} · ATR{" "}
                        {Number(t.entryAtrPct ?? 0).toFixed(2)}%
                      </div>
                      <div>偏离 {Number(t.stretchAtr ?? 0).toFixed(2)} ATR</div>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right">
                      <Tooltip content={frictionTip} maxWidth={320}>
                        <div>
                          <div className="text-[10.5px] text-muted">
                            毛 {formatSignedUsdt(t.grossPnl)} · 损{" "}
                            <span className={pnlColorClass(tradeFriction)}>
                              {formatSignedUsdt(tradeFriction)}
                            </span>
                          </div>
                          <div className="text-[10px] text-muted">
                            费{formatSignedUsdt(feeDrag)} · 滑{formatSignedUsdt(slipDrag)} · 资
                            {formatSignedUsdt(fundImpact)}
                          </div>
                        </div>
                      </Tooltip>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2 text-right">
                      <div className={cn("font-semibold", pnlColorClass(t.netPnl))}>
                        {formatSignedUsdt(t.netPnl)}
                      </div>
                      <div className={cn("text-[10.5px]", pnlColorClass(t.rMultiple))}>
                        {Number(t.rMultiple ?? 0).toFixed(2)}R
                      </div>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2 text-[10.5px] text-muted">
                      <div className="text-ink">
                        {formatDuration(Math.round(Number(t.holdHours ?? 0) * 3600))}
                      </div>
                      <div>
                        {formatFullTime(t.entryTs)} → {formatFullTime(t.exitTs)}
                      </div>
                    </td>
                    <td className="max-w-[220px] px-3 py-2 text-[10.5px] text-muted">
                      {t.entryReason ? (
                        <Tooltip content={t.entryReason}>
                          <div className="truncate text-ink">开：{t.entryReason}</div>
                        </Tooltip>
                      ) : (
                        <div className="truncate text-ink">开：--</div>
                      )}
                      {t.exitReason ? (
                        <Tooltip content={t.exitReason}>
                          <div className="truncate">平：{t.exitReason}</div>
                        </Tooltip>
                      ) : (
                        <div className="truncate">平：--</div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
