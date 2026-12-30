import { useState } from "react";
import { AlertTriangle, Lock, Unlock } from "lucide-react";
import { ConfirmActionDialog } from "@/components/optimizer/ConfirmActionDialog";
import { S1_PARAM_META_MAP } from "@/components/optimizer/s1ParamMeta";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { HelpTip } from "@/components/ui/tooltip";
import type {
  OptimizerHoldoutAudit,
  OptimizerSessionDetail,
} from "@/types/optimizer";
import { cn } from "@/utils/cn";
import { formatFullTime } from "@/utils/format";

export function HoldoutVaultSection({
  detail,
  unsealing,
  onUnseal,
}: {
  detail: OptimizerSessionDetail | null;
  unsealing: boolean;
  onUnseal: () => Promise<boolean> | void;
}) {
  const [confirmUnsealOpen, setConfirmUnsealOpen] = useState(false);

  const audit: OptimizerHoldoutAudit | null = detail?.holdoutAudit ?? null;
  const canUnseal = detail?.status === "GATE_PASSED" && audit?.status === "SEALED";
  const oosM = detail?.bestTrial?.oosMetrics;
  const hoM = audit?.holdoutMetrics;
  const hoS = audit?.holdoutStress;

  return (
    <section className="rounded-lg border border-line bg-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {audit?.status === "CONSUMED" ? (
            <Unlock className="h-4 w-4 text-warn" />
          ) : (
            <Lock className="h-4 w-4 text-accent-soft" />
          )}
          <h3 className="text-sm font-semibold text-ink">盲测锁箱 (Holdout)</h3>
          <HelpTip
            maxWidth={320}
            content={
              audit
                ? `末尾 20% 物理隔离；多轮 WFA 搜索期间禁止读取 ${formatFullTime(audit.devEndMs)} 之后的数据。数据集指纹：${audit.datasetFingerprint}`
                : "末尾 20% 物理隔离，仅在准入门禁通过后允许人工一次性解封验证。"
            }
          />
          <Badge
            variant={
              audit?.status === "CONSUMED"
                ? audit.passed
                  ? "up"
                  : "down"
                : "default"
            }
          >
            {audit?.status === "CONSUMED"
              ? audit.passed
                ? "已解封 · 通过"
                : "已解封 · 淘汰"
              : "已密封"}
          </Badge>
        </div>
        {canUnseal ? (
          <Button
            size="sm"
            variant="warn"
            loading={unsealing}
            onClick={() => setConfirmUnsealOpen(true)}
          >
            <Unlock className="h-3.5 w-3.5" /> 一次性解封验证
          </Button>
        ) : null}
      </div>

      {audit ? (
        <div className="mt-3 space-y-3">
          <div className="num text-[11px] text-muted">
            盲测窗：{formatFullTime(audit.devEndMs)} ~ {formatFullTime(audit.holdoutEndMs)}
            {audit.unsealedAtTs ? ` · 解封于 ${formatFullTime(audit.unsealedAtTs)}` : ""}
          </div>

          {audit.status === "CONSUMED" ? (
            <div className="space-y-3">
              {(audit.candidateTrialId ||
                Object.keys(audit.candidateParams ?? {}).length > 0) ? (
                <div className="rounded-md border border-line/70 bg-control/60 px-3 py-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-muted">
                      候选 Trial：
                      <strong className="ml-1 font-mono text-ink">
                        {audit.candidateTrialId || "--"}
                      </strong>
                    </span>
                    {Object.entries(audit.candidateParams ?? {}).map(([k, v]) => (
                      <span key={k} className="num text-muted">
                        {S1_PARAM_META_MAP[k]?.label ?? k}=
                        <strong className="text-accent-soft">{v}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="overflow-x-auto rounded-md border border-line/70">
                <table className="w-full text-left text-xs">
                  <thead className="bg-elevated/80 text-[11px] text-muted">
                    <tr>
                      <th className="px-3 py-2 font-medium">指标</th>
                      <th className="px-3 py-2 text-right font-medium">Dev 样本外</th>
                      <th className="px-3 py-2 text-right font-medium">Holdout 盲测</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-subtle">
                    <tr>
                      <td className="px-3 py-2 text-muted">净收益率</td>
                      <td className="num px-3 py-2 text-right">
                        {oosM?.totalReturnPct?.toFixed(2) ?? "--"}%
                      </td>
                      <td
                        className={cn(
                          "num px-3 py-2 text-right font-semibold",
                          (hoM?.totalReturnPct ?? 0) > 0 ? "text-up" : "text-down"
                        )}
                      >
                        {hoM?.totalReturnPct?.toFixed(2) ?? "--"}%
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 text-muted">年化收益率</td>
                      <td className="num px-3 py-2 text-right">
                        {oosM?.annualizedReturnPct?.toFixed(2) ?? "--"}%
                      </td>
                      <td className="num px-3 py-2 text-right">
                        {hoM?.annualizedReturnPct?.toFixed(2) ?? "--"}%
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 text-muted">最大回撤</td>
                      <td className="num px-3 py-2 text-right">
                        {oosM?.maxDrawdownPct?.toFixed(2) ?? "--"}%
                      </td>
                      <td
                        className={cn(
                          "num px-3 py-2 text-right font-semibold",
                          (hoM?.maxDrawdownPct ?? 100) <= 18 ? "text-up" : "text-down"
                        )}
                      >
                        {hoM?.maxDrawdownPct?.toFixed(2) ?? "--"}%
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 text-muted">Profit Factor</td>
                      <td className="num px-3 py-2 text-right">
                        {oosM?.profitFactor?.toFixed(2) ?? "--"}
                      </td>
                      <td className="num px-3 py-2 text-right">
                        {hoM?.profitFactor?.toFixed(2) ?? "--"}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 text-muted">夏普 / 索提诺 / 卡尔玛</td>
                      <td className="num px-3 py-2 text-right">
                        {oosM?.sharpeRatio?.toFixed(2) ?? "--"} /{" "}
                        {oosM?.sortinoRatio?.toFixed(2) ?? "--"} /{" "}
                        {oosM?.calmarRatio?.toFixed(2) ?? "--"}
                      </td>
                      <td className="num px-3 py-2 text-right">
                        {hoM?.sharpeRatio?.toFixed(2) ?? "--"} /{" "}
                        {hoM?.sortinoRatio?.toFixed(2) ?? "--"} /{" "}
                        {hoM?.calmarRatio?.toFixed(2) ?? "--"}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 text-muted">胜率 / 盈亏比</td>
                      <td className="num px-3 py-2 text-right">
                        {oosM?.winRatePct?.toFixed(2) ?? "--"}% /{" "}
                        {oosM?.payoffRatio?.toFixed(2) ?? "--"}
                      </td>
                      <td className="num px-3 py-2 text-right">
                        {hoM?.winRatePct?.toFixed(2) ?? "--"}% /{" "}
                        {hoM?.payoffRatio?.toFixed(2) ?? "--"}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 text-muted">期望 R / R 标准差 / t 值</td>
                      <td className="num px-3 py-2 text-right">
                        {oosM?.expectancyR?.toFixed(3) ?? "--"} /{" "}
                        {oosM?.stdR?.toFixed(3) ?? "--"} /{" "}
                        {oosM?.tStat !== undefined ? oosM.tStat.toFixed(2) : "--"}
                      </td>
                      <td className="num px-3 py-2 text-right">
                        {hoM?.expectancyR?.toFixed(3) ?? "--"} /{" "}
                        {hoM?.stdR?.toFixed(3) ?? "--"} /{" "}
                        {hoM?.tStat !== undefined ? hoM.tStat.toFixed(2) : "--"}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 text-muted">成交笔数 / 最大连亏</td>
                      <td className="num px-3 py-2 text-right">
                        {oosM?.closedTrades ?? "--"} 笔 /{" "}
                        {oosM?.maxConsecutiveLosses ?? "--"} 笔
                      </td>
                      <td className="num px-3 py-2 text-right">
                        {hoM?.closedTrades ?? "--"} 笔 /{" "}
                        {hoM?.maxConsecutiveLosses ?? "--"} 笔
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 text-muted">2x 滑点（收益 / PF）</td>
                      <td className="num px-3 py-2 text-right">
                        {detail?.bestTrial?.stress?.doubleSlippageReturnPct?.toFixed(2) ??
                          "--"}
                        % /{" "}
                        {detail?.bestTrial?.stress?.doubleSlippageProfitFactor?.toFixed(2) ??
                          "--"}
                      </td>
                      <td className="num px-3 py-2 text-right">
                        {hoS?.doubleSlippageReturnPct?.toFixed(2) ?? "--"}% /{" "}
                        {hoS?.doubleSlippageProfitFactor?.toFixed(2) ?? "--"}
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 text-muted">去极值（收益 / PF）</td>
                      <td className="num px-3 py-2 text-right">
                        {detail?.bestTrial?.stress?.withoutTop5PctTradesReturnPct?.toFixed(
                          2
                        ) ?? "--"}
                        % /{" "}
                        {detail?.bestTrial?.stress?.withoutTop5PctProfitFactor?.toFixed(2) ??
                          "--"}
                      </td>
                      <td className="num px-3 py-2 text-right">
                        {hoS?.withoutTop5PctTradesReturnPct?.toFixed(2) ?? "--"}% /{" "}
                        {hoS?.withoutTop5PctProfitFactor?.toFixed(2) ?? "--"}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {audit.rejectReasons?.length ? (
            <div className="rounded-md border border-down/40 bg-down/10 p-2.5 text-xs text-down">
              <div className="mb-1 flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5" /> 盲测淘汰原因：
              </div>
              <ul className="list-inside list-disc space-y-0.5">
                {audit.rejectReasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="mt-2 text-xs text-muted">请先选择或运行一个优化会话。</p>
      )}

      <ConfirmActionDialog
        open={confirmUnsealOpen}
        onOpenChange={setConfirmUnsealOpen}
        tone="warn"
        title="确认一次性解封盲测锁箱？"
        description={
          <>
            同一数据集指纹全局仅允许解封 <strong>1 次</strong>
            。解封后无论通过与否，该盲测时间区间都将被永久标记为已消费，禁止二次用于新会话验证。
          </>
        }
        summary={
          audit ? (
            <div className="space-y-1">
              <div className="text-[11px] text-muted">即将消耗的盲测区间</div>
              <div className="num font-medium text-ink">
                {formatFullTime(audit.devEndMs)} ~ {formatFullTime(audit.holdoutEndMs)}
              </div>
              <div className="num truncate text-[10.5px] text-muted">
                指纹：{audit.datasetFingerprint}
              </div>
            </div>
          ) : undefined
        }
        confirmText="确认解封验证"
        loading={unsealing}
        onConfirm={() => {
          void Promise.resolve(onUnseal()).then((ok) => {
            if (ok !== false) setConfirmUnsealOpen(false);
          });
        }}
      />
    </section>
  );
}
