import { useState } from "react";
import { Activity, AlertTriangle, RotateCcw } from "lucide-react";
import { ConfirmActionDialog } from "@/components/optimizer/ConfirmActionDialog";
import {
  DRIFT_LEVEL_META,
  HEALTH_BAR_CLASS,
  HEALTH_TEXT_CLASS,
  type HealthTone,
} from "@/components/optimizer/status/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { HelpTip } from "@/components/ui/tooltip";
import type { DriftStatus } from "@/types/optimizer";
import { cn } from "@/utils/cn";
import { formatFullTime, formatStrategyName, formatTradingMode } from "@/utils/format";

export function DriftMonitorSection({
  drift,
  resettingDrift,
  onResetDrift,
  embedded = false,
}: {
  drift: DriftStatus | undefined;
  resettingDrift: boolean;
  onResetDrift: () => Promise<boolean> | void;
  embedded?: boolean;
}) {
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const driftMeta = DRIFT_LEVEL_META[String(drift?.level ?? "NORMAL")] ?? {
    label: String(drift?.level ?? "正常"),
    variant: "up" as const,
  };

  const m = drift?.metrics;
  const rolling15Pf = m?.pf15;
  const rollingPf = m?.pf20;
  const basePf = drift?.baseline?.profitFactor;
  const pfTone: HealthTone =
    rollingPf === null || rollingPf === undefined
      ? rolling15Pf !== null && rolling15Pf !== undefined && rolling15Pf < 0.85
        ? "warn"
        : "neutral"
      : rollingPf < 0.7
        ? "down"
        : (rolling15Pf !== null && rolling15Pf !== undefined && rolling15Pf < 0.85) ||
            rollingPf < 0.85
          ? "warn"
          : "up";

  const slippage = m?.avgSlippageRate ?? 0;
  const baseSlippage = drift?.baseline?.assumedSlippageRate ?? 0.001;
  const slipRatio = baseSlippage > 0 ? slippage / baseSlippage : 0;
  const slipTone: HealthTone = slipRatio > 1.8 ? "warn" : "up";
  const slipBarPct = Math.min(100, Math.max(0, (slipRatio / 2.0) * 100));

  const consec = m?.consecLosses ?? 0;
  const baseMcl = drift?.baseline?.maxConsecutiveLosses;
  const l1Mcl = baseMcl && baseMcl > 0 ? Math.ceil(1.1 * baseMcl) : null;
  const l2Mcl = baseMcl && baseMcl > 0 ? Math.ceil(1.4 * baseMcl) : null;
  const mclRatio = l2Mcl ? consec / l2Mcl : 0;
  const mclTone: HealthTone =
    l2Mcl && l1Mcl
      ? consec >= l2Mcl
        ? "down"
        : consec >= l1Mcl
          ? "warn"
          : "up"
      : "neutral";
  const mclBarPct = l2Mcl ? Math.min(100, Math.max(0, mclRatio * 100)) : 0;

  const phScore = m?.pageHinkley ?? 0;
  const phTone: HealthTone = phScore >= 4.5 ? "down" : phScore >= 3.5 ? "warn" : "up";
  const phBarPct = Math.min(100, Math.max(0, (phScore / 4.5) * 100));

  const content = (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-line bg-control/70 px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Activity className="h-4 w-4 text-accent-soft" />
          <span className="font-medium text-ink">
            {formatStrategyName(drift?.strategy || "s1_donchian")}
          </span>
          {drift?.mode ? (
            <Badge variant="muted" className="text-[10px]">
              {formatTradingMode(drift.mode).badge}
            </Badge>
          ) : null}
          <Badge variant={driftMeta.variant}>{driftMeta.label}</Badge>
          <span className="num text-muted">
            倍率 <strong className="text-ink">{(drift?.riskScale ?? 1).toFixed(1)}x</strong>
          </span>
        </div>
        {drift && drift.level !== "NORMAL" ? (
          <Button
            size="xs"
            variant="outline"
            loading={resettingDrift}
            onClick={() => setConfirmResetOpen(true)}
          >
            <RotateCcw className="h-3 w-3" /> 复盘后重置
          </Button>
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-line bg-control/60 p-3">
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1">
              近 20 笔 PF
              <HelpTip content="L1 预警阈值 < 0.85，L2 降仓阈值 < 0.70。" />
            </span>
            <span className="num">基线 {basePf?.toFixed(2) ?? "--"}</span>
          </div>
          <div
            className={cn(
              "num mt-1.5 text-lg font-semibold leading-none",
              HEALTH_TEXT_CLASS[pfTone]
            )}
          >
            {rollingPf !== null && rollingPf !== undefined ? rollingPf.toFixed(2) : "--"}
          </div>
          <div className="num mt-2 text-[10.5px] text-muted">
            近 15 笔 PF {rolling15Pf !== null && rolling15Pf !== undefined ? rolling15Pf.toFixed(2) : "--"}
          </div>
        </div>

        <div className="rounded-lg border border-line bg-control/60 p-3">
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1">
              实盘平均滑点
              <HelpTip content="实际成交滑点超过假设基线 1.8x 时触发 L1 预警。" />
            </span>
            <span className="num">基线 {(baseSlippage * 100).toFixed(2)}%</span>
          </div>
          <div
            className={cn(
              "num mt-1.5 text-lg font-semibold leading-none",
              HEALTH_TEXT_CLASS[slipTone]
            )}
          >
            {(slippage * 100).toFixed(3)}%
          </div>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-canvas">
            <div
              className={cn("h-full rounded-full transition-all", HEALTH_BAR_CLASS[slipTone])}
              style={{ width: `${slipBarPct}%` }}
            />
          </div>
          <div className="num mt-1 text-[10px] text-muted">
            基线倍数 {slipRatio.toFixed(2)}x
          </div>
        </div>

        <div className="rounded-lg border border-line bg-control/60 p-3">
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1">
              当前连续亏损
              <HelpTip
                content={
                  l1Mcl && l2Mcl
                    ? `L1 预警 ≥ ${l1Mcl} 笔，L2 降仓 ≥ ${l2Mcl} 笔。`
                    : "L1 预警 ≥ 1.1x 基线连亏，L2 降仓 ≥ 1.4x 基线连亏。"
                }
              />
            </span>
            <span className="num">基线 MCL {baseMcl ?? "--"}</span>
          </div>
          <div
            className={cn(
              "num mt-1.5 text-lg font-semibold leading-none",
              HEALTH_TEXT_CLASS[mclTone]
            )}
          >
            {consec} 笔
          </div>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-canvas">
            <div
              className={cn("h-full rounded-full transition-all", HEALTH_BAR_CLASS[mclTone])}
              style={{ width: `${mclBarPct}%` }}
            />
          </div>
          <div className="num mt-1 text-[10px] text-muted">
            {l2Mcl ? `距降仓线 ${(mclRatio * 100).toFixed(0)}%` : "暂无连亏基线"}
          </div>
        </div>

        <div className="rounded-lg border border-line bg-control/60 p-3">
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1">
              Page-Hinkley 负偏离
              <HelpTip content="累积期望下滑检验；达到 3.5 预警，达到 4.5 触发 L2 降仓。" />
            </span>
            <span className="num">阈值 4.50</span>
          </div>
          <div
            className={cn(
              "num mt-1.5 text-lg font-semibold leading-none",
              HEALTH_TEXT_CLASS[phTone]
            )}
          >
            {phScore.toFixed(2)}
          </div>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-canvas">
            <div
              className={cn("h-full rounded-full transition-all", HEALTH_BAR_CLASS[phTone])}
              style={{ width: `${phBarPct}%` }}
            />
          </div>
          <div className="num mt-1 text-[10px] text-muted">
            进度 {phBarPct.toFixed(0)}%
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-line bg-control/60 p-3">
          <div className="mb-2 text-xs font-semibold text-ink">补充统计</div>
          <div className="divide-y divide-line-subtle text-xs">
            <div className="flex items-center justify-between gap-2 py-1 first:pt-0">
              <span className="text-muted">有效样本笔数</span>
              <span className="num text-ink">{m?.tradeCount ?? "--"} 笔</span>
            </div>
            <div className="flex items-center justify-between gap-2 py-1">
              <span className="text-muted">近 20 笔均值 R</span>
              <span className="num text-ink">
                {m?.avgR !== undefined ? `${m.avgR.toFixed(4)}R` : "--"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 py-1">
              <span className="text-muted">策略累计回撤</span>
              <span className="num text-ink">
                {m?.stratDdPct !== undefined ? `${m.stratDdPct.toFixed(2)}%` : "--"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 py-1">
              <span className="text-muted">期望 t 检验</span>
              <span className="num text-ink">
                {m?.tStat !== null && m?.tStat !== undefined ? m.tStat.toFixed(3) : "--"}
              </span>
            </div>
            {drift?.l2StreakLosses !== undefined ? (
              <div className="flex items-center justify-between gap-2 py-1">
                <span className="text-muted">L2 降仓后连亏</span>
                <span className="num text-ink">{drift.l2StreakLosses} 笔</span>
              </div>
            ) : null}
            {drift?.resetAtTs ? (
              <div className="flex items-center justify-between gap-2 py-1 last:pb-0">
                <span className="text-muted">上次重置时间</span>
                <span className="num text-[11px] text-ink">
                  {formatFullTime(drift.resetAtTs)}
                </span>
              </div>
            ) : null}
          </div>
        </div>

        <div className="rounded-lg border border-line bg-control/60 p-3">
          <div className="mb-2 text-xs font-semibold text-ink">样本外基线</div>
          {Object.keys(drift?.baseline ?? {}).length === 0 ? (
            <div className="flex h-[108px] items-center justify-center text-xs text-muted">
              使用默认兜底基线
            </div>
          ) : (
            <div className="divide-y divide-line-subtle text-xs">
              {Object.entries(drift?.baseline ?? {}).map(([k, v]) => {
                const labelMap: Record<string, string> = {
                  timeframe: "K 线周期",
                  expectancyR: "期望 R",
                  stdR: "R 标准差",
                  profitFactor: "Profit Factor",
                  winRatePct: "胜率",
                  maxConsecutiveLosses: "最大连亏",
                  oosMaxDrawdownPct: "OOS 最大回撤",
                  assumedSlippageRate: "假设滑点率",
                };
                const display =
                  typeof v === "number"
                    ? k === "assumedSlippageRate"
                      ? `${(v * 100).toFixed(3)}%`
                      : k === "winRatePct" || k === "oosMaxDrawdownPct"
                        ? `${v.toFixed(2)}%`
                        : String(v)
                    : String(v);
                return (
                  <div
                    key={k}
                    className="flex items-center justify-between gap-2 py-1 first:pt-0 last:pb-0"
                  >
                    <span className="text-muted">{labelMap[k] ?? k}</span>
                    <span className="num text-ink">{display}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {drift?.triggers?.length ? (
        <div className="space-y-1.5">
          {drift.triggers.map((t, idx) => (
            <div
              key={idx}
              className={cn(
                "flex items-start gap-2 rounded-lg border px-3 py-2 text-xs",
                drift.level === "PAUSED"
                  ? "border-down/45 bg-down/10 text-down"
                  : "border-warn/45 bg-warn/10 text-warn"
              )}
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{t}</span>
            </div>
          ))}
        </div>
      ) : null}

      <ConfirmActionDialog
        open={confirmResetOpen}
        onOpenChange={setConfirmResetOpen}
        tone="danger"
        title="确认复盘后重置实盘退化监控？"
        description={
          <>
            重置后将解除当前的 <strong>L2 降仓（0.5x）</strong> 或{" "}
            <strong>L3 自动停策略</strong> 保护，恢复至 <strong>1.0x 满仓风险</strong>。请确保已完成亏损复盘并确认原因已处理。
          </>
        }
        summary={
          drift ? (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-ink">
                  {formatStrategyName(drift.strategy)}
                </span>
                <Badge variant={driftMeta.variant} className="text-[10px]">
                  {driftMeta.label}
                </Badge>
                <span className="num text-[11px] text-muted">
                  当前倍率 {(drift.riskScale ?? 1).toFixed(1)}x → 1.0x
                </span>
              </div>
              {drift.triggers?.length ? (
                <ul className="list-inside list-disc space-y-0.5 text-[11px] text-down">
                  {drift.triggers.map((t, idx) => (
                    <li key={idx}>{t}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : undefined
        }
        confirmText="确认重置为正常"
        loading={resettingDrift}
        onConfirm={() => {
          void Promise.resolve(onResetDrift()).then((ok) => {
            if (ok !== false) setConfirmResetOpen(false);
          });
        }}
      />
    </div>
  );

  if (embedded) return content;

  return (
    <section className="rounded-lg border border-line bg-panel p-4">
      <div className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-ink">
        <span>实盘退化监控</span>
        <HelpTip content="实时对比实盘表现与样本外基线，检测策略退化并按 L0~L3 分级响应。" />
      </div>
      {content}
    </section>
  );
}
