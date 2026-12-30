import { useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, XCircle } from "lucide-react";
import { RISK_LABEL_MAP, formatRiskValue } from "@/components/optimizer/DriftStatusPanel";
import { S1_ALL_PARAM_META, formatS1ParamValue } from "@/components/optimizer/s1ParamMeta";
import {
  PARAM_META,
  SESSION_STATUS_META,
  isNum,
  shortDate,
} from "@/components/optimizer/report/shared";
import { Badge } from "@/components/ui/badge";
import { HelpTip } from "@/components/ui/tooltip";
import type { OptimizerSessionDetail } from "@/types/optimizer";
import { cn } from "@/utils/cn";
import { formatPct, formatStrategyName, pnlColorClass } from "@/utils/format";

export function ReportOverviewSection({
  detail,
  earlyStopText,
}: {
  detail: OptimizerSessionDetail;
  earlyStopText: string | null;
}) {
  const [showFullMeta, setShowFullMeta] = useState(false);

  const best = detail.bestTrial ?? null;
  const oosMetrics = best?.oosMetrics;
  const stress = best?.stress;
  const folds = detail.wfaFolds ?? [];
  const gateResult = detail.gateResult;
  const gatePassed = gateResult?.passed;
  const gateRejectReasons = gateResult?.rejectReasons ?? [];
  const activeParams = detail.activeS1Params ?? {};
  const stMeta = SESSION_STATUS_META[detail.status] ?? {
    label: detail.status ?? "--",
    variant: "default" as const,
  };

  return (
    <>
      <div className="space-y-2 rounded-lg border border-line bg-panel px-3.5 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="truncate font-mono text-xs font-semibold text-ink">
              {detail.sessionId}
            </span>
            <Badge variant={stMeta.variant} className="text-[10.5px]">
              {stMeta.label}
            </Badge>
          </div>
          <span className="num shrink-0 text-[11px] text-muted">
            {formatStrategyName(detail.strategy)} · {detail.symbols.length} 币种 ·{" "}
            {detail.timeframe} · R
            {Math.min(
              detail.maxRounds,
              detail.rounds?.length ? detail.rounds.length : detail.currentRound + 1
            )}
            /{detail.maxRounds}
          </span>
        </div>
        {earlyStopText ? (
          <div className="rounded border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-[11px] text-warn">
            {earlyStopText}
          </div>
        ) : null}
        {detail.errorMessage ? (
          <div className="rounded border border-down/45 bg-down/10 px-2.5 py-1.5 text-[11px] text-down">
            {detail.errorMessage}
          </div>
        ) : null}
      </div>

      <section className="rounded-lg border border-line bg-panel p-3.5">
        <div className="inspector-grid-kpi">
          <div className="rounded-md border border-line/70 bg-control/75 p-2.5">
            <div className="text-[11px] text-muted">OOS 净收益 / 年化</div>
            <div
              className={cn(
                "num mt-0.5 text-base font-semibold",
                pnlColorClass(oosMetrics?.totalReturnPct)
              )}
            >
              {oosMetrics && isNum(oosMetrics.totalReturnPct)
                ? formatPct(oosMetrics.totalReturnPct)
                : "--"}
            </div>
            <div className="num text-[10.5px] text-muted">
              年化{" "}
              {oosMetrics && isNum(oosMetrics.annualizedReturnPct)
                ? formatPct(oosMetrics.annualizedReturnPct)
                : "--"}
            </div>
          </div>
          <div className="rounded-md border border-line/70 bg-control/75 p-2.5">
            <div className="text-[11px] text-muted">OOS 最大回撤 / PF</div>
            <div className="num mt-0.5 text-base font-semibold text-ink">
              {oosMetrics && isNum(oosMetrics.maxDrawdownPct)
                ? `${oosMetrics.maxDrawdownPct.toFixed(2)}%`
                : "--"}
            </div>
            <div className="num text-[10.5px] text-muted">
              PF {isNum(oosMetrics?.profitFactor) ? oosMetrics.profitFactor.toFixed(2) : "--"} ·{" "}
              {oosMetrics?.closedTrades ?? 0} 笔
              {isNum(oosMetrics?.tStat) ? ` · t=${oosMetrics.tStat.toFixed(2)}` : ""}
            </div>
          </div>
          <div className="rounded-md border border-line/70 bg-control/75 p-2.5">
            <div className="text-[11px] text-muted">高原综合分 / 正期望率</div>
            <div className="num mt-0.5 text-base font-semibold text-accent-soft">
              {isNum(best?.compositeScore) ? best.compositeScore.toFixed(3) : "--"}
            </div>
            <div className="num text-[10.5px] text-muted">
              正期望率{" "}
              {isNum(best?.neighborhood?.neighborPositiveRatio)
                ? `${(best.neighborhood.neighborPositiveRatio * 100).toFixed(1)}%`
                : "--"}
            </div>
          </div>
          <div className="rounded-md border border-line/70 bg-control/75 p-2.5">
            <div className="text-[11px] text-muted">
              {isNum(stress?.droppedTopTrades) && stress.droppedTopTrades > 0
                ? `2x 滑点 / 去前 ${stress.droppedTopTrades} 笔`
                : "2x 滑点 / 去极值收益"}
            </div>
            <div className="num mt-0.5 text-base font-semibold text-ink">
              {stress && isNum(stress.doubleSlippageReturnPct)
                ? formatPct(stress.doubleSlippageReturnPct)
                : "--"}
            </div>
            <div className="num text-[10.5px] text-muted">
              {isNum(stress?.droppedTopTrades) && stress.droppedTopTrades > 0
                ? `去前${stress.droppedTopTrades}笔 `
                : "去极值 "}
              {stress && isNum(stress.withoutTop5PctTradesReturnPct)
                ? formatPct(stress.withoutTop5PctTradesReturnPct)
                : "--"}
            </div>
          </div>
        </div>

        {best?.params ? (
          <div className="mt-3 border-t border-line/60 pt-3">
            <div className="mb-2 flex items-center gap-1 text-[11px] font-medium text-muted">
              <span>核心 4 参数对比</span>
              <HelpTip content={`当前激活 S1 参数 → 最优候选 ${best.trialId}`} />
            </div>
            <div className="inspector-grid-kpi">
              {PARAM_META.map(({ key, label }) => {
                const cur = activeParams[key];
                const cand = best.params[key];
                const changed =
                  cur !== undefined &&
                  cand !== undefined &&
                  Number(cur) !== Number(cand);
                return (
                  <div
                    key={key}
                    className={cn(
                      "rounded-md border px-2.5 py-2 text-xs",
                      changed
                        ? "border-accent/45 bg-accent/10"
                        : "border-line/70 bg-control/60"
                    )}
                  >
                    <div className="text-[10.5px] text-muted">{label}</div>
                    <div className="num mt-0.5 flex items-center gap-1.5 font-semibold">
                      <span className="text-muted">{cur ?? "--"}</span>
                      <span className="text-muted/60">→</span>
                      <span className={changed ? "text-accent-soft" : "text-ink"}>
                        {cand ?? "--"}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="mt-3 border-t border-line/60 pt-2.5">
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowFullMeta((v) => !v)}
              className="inline-flex items-center gap-1 text-[11.5px] text-muted transition-colors hover:text-ink"
            >
              {showFullMeta ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <span>{showFullMeta ? "收起完整参数与配置" : "完整 15 维 S1 参数与会话配置"}</span>
            </button>
            <HelpTip content="包含 4 维可搜索、4 维会话行为微调、7 维锁定底座及数据集指纹快照。" />
          </div>

          {showFullMeta ? (
            <div className="mt-2.5 space-y-3 rounded-md border border-line/70 bg-control/55 p-3 text-[11px]">
              <div>
                <div className="mb-1.5 font-semibold text-muted">完整 15 维 S1 参数</div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-5">
                  {S1_ALL_PARAM_META.map((item) => {
                    const cur = activeParams[item.key];
                    const cand = item.tunable ? best?.params?.[item.key] : undefined;
                    const sessionBase = detail.config?.baseS1Params as
                      | Record<string, number>
                      | undefined;
                    const sessionVal =
                      !item.tunable && sessionBase ? sessionBase[item.key] : undefined;
                    const baseChanged =
                      !item.tunable &&
                      sessionVal !== undefined &&
                      cur !== undefined &&
                      Number(sessionVal) !== Number(cur);
                    return (
                      <div
                        key={item.key}
                        className={cn(
                          "rounded border px-2 py-1",
                          item.tunable || baseChanged
                            ? "border-accent/35 bg-accent/5"
                            : "border-line/60 bg-panel/60"
                        )}
                      >
                        <div className="truncate text-[10px] text-muted">{item.label}</div>
                        <div className="truncate font-mono text-[9.5px] text-muted/75">
                          {item.key}
                        </div>
                        <div className="num mt-0.5 font-medium text-ink">
                          {item.tunable && cand !== undefined
                            ? `${cur ?? "--"} → ${cand}`
                            : baseChanged
                              ? `${cur ?? "--"} → ${sessionVal}`
                              : formatS1ParamValue(sessionVal ?? cur, item.unit)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {(() => {
                const cfg = detail.config ?? {};
                const override = cfg.searchSpaceOverride as
                  | Record<string, { min: number; max: number }>
                  | undefined;
                const riskOv = cfg.riskOverride as
                  | Record<string, number>
                  | null
                  | undefined;
                const fixedOv = cfg.fixedParamsOverride as
                  | Record<string, number>
                  | null
                  | undefined;
                const locked = (cfg.lockedRisk ?? detail.lockedRiskInvariants ?? {}) as Record<
                  string,
                  string | number
                >;
                return (
                  <div className="space-y-2 border-t border-line-subtle pt-2.5">
                    <div className="font-semibold text-muted">会话元数据与运行配置</div>
                    <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
                      <div className="sm:col-span-2">
                        <span className="text-muted">数据集指纹：</span>
                        <span className="num break-all font-mono text-ink">
                          {detail.datasetFingerprint || "--"}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted">Dev 开发集：</span>
                        <span className="num text-ink">
                          {shortDate(detail.devStartMs)} ~ {shortDate(detail.devEndMs)}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted">Holdout 盲测窗：</span>
                        <span className="num text-ink">
                          {shortDate(detail.devEndMs)} ~ {shortDate(detail.holdoutEndMs)}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted">回溯 / 轮次 / 试验：</span>
                        <span className="num text-ink">
                          {String(cfg.lookbackMonths ?? "--")} 月 ·{" "}
                          {String(cfg.maxRounds ?? detail.maxRounds)} ×{" "}
                          {String(cfg.trialsPerRound ?? "--")}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted">IS / OOS / 隔离期：</span>
                        <span className="num text-ink">
                          {String(cfg.isDays ?? "--")}d / {String(cfg.oosDays ?? "--")}d /{" "}
                          {String(cfg.embargoDays ?? 0)}d
                          {isNum(cfg.effectiveIsDays) &&
                          isNum(cfg.effectiveOosDays) &&
                          (Number(cfg.effectiveIsDays) !== Number(cfg.isDays) ||
                            Number(cfg.effectiveOosDays) !== Number(cfg.oosDays))
                            ? `（实际 ${cfg.effectiveIsDays}d / ${cfg.effectiveOosDays}d · ${String(cfg.effectiveFolds ?? folds.length)}折）`
                            : ""}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted">最小 OOS 笔数 / 初始资金：</span>
                        <span className="num text-ink">
                          {String(cfg.minOosTrades ?? "--")} 笔 /{" "}
                          {String(cfg.initialUsdt ?? "--")} USDT
                        </span>
                      </div>
                      <div>
                        <span className="text-muted">交易方向：</span>
                        <span className="text-ink">
                          {cfg.enableShort === false ? "仅做多" : "多空双边"}
                        </span>
                      </div>
                      <div className="sm:col-span-2">
                        <span className="text-muted">
                          完整标的池 ({detail.symbols.length})：
                        </span>
                        <span className="num font-mono text-ink">
                          {detail.symbols.join(", ")}
                        </span>
                      </div>
                      {override && Object.keys(override).length > 0 ? (
                        <div className="sm:col-span-2">
                          <span className="text-muted">搜索区间覆写：</span>
                          <span className="num font-mono text-ink">
                            {Object.entries(override)
                              .map(([k, r]) => `${k}=[${r.min}, ${r.max}]`)
                              .join(" · ")}
                          </span>
                        </div>
                      ) : null}
                      {riskOv && Object.keys(riskOv).length > 0 ? (
                        <div className="sm:col-span-2">
                          <span className="text-muted">会话级风控覆写：</span>
                          <span className="num font-mono text-accent-soft">
                            {Object.entries(riskOv)
                              .map(([k, v]) => `${k}=${v}`)
                              .join(" · ")}
                          </span>
                        </div>
                      ) : null}
                      {fixedOv && Object.keys(fixedOv).length > 0 ? (
                        <div className="sm:col-span-2">
                          <span className="text-muted">策略行为覆写：</span>
                          <span className="num font-mono text-accent-soft">
                            {Object.entries(fixedOv)
                              .map(([k, v]) => `${k}=${v}`)
                              .join(" · ")}
                          </span>
                        </div>
                      ) : null}
                    </div>

                    {Object.keys(locked).length > 0 ? (
                      <div className="border-t border-line-subtle pt-2">
                        <div className="mb-1 text-muted">会话快照硬风控与生效成本</div>
                        <div className="flex flex-wrap gap-x-3 gap-y-1">
                          {Object.entries(locked).map(([k, v]) => (
                            <span key={k} className="num text-muted">
                              {RISK_LABEL_MAP[k] ?? k}：
                              <strong className="text-ink">
                                {formatRiskValue(k, v)}
                              </strong>
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {best?.rejectReasons?.length ? (
                      <div className="rounded border border-down/40 bg-down/10 p-2 text-down">
                        <div className="mb-0.5 font-semibold">最优候选硬门禁未通过项：</div>
                        <ul className="list-inside list-disc space-y-0.5">
                          {best.rejectReasons.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                );
              })()}
            </div>
          ) : null}
        </div>
      </section>

      {gateResult && typeof gatePassed === "boolean" ? (
        <section className="rounded-lg border border-line bg-panel p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {gatePassed ? (
                <CheckCircle2 className="h-4 w-4 text-up" />
              ) : (
                <XCircle className="h-4 w-4 text-down" />
              )}
              <h3 className="text-xs font-semibold text-ink">Promotion Gate 准入门禁</h3>
              <HelpTip content="校验统计显著性、回撤上限、跨币分布、压力测试及参数高原稳健性。" />
              <Badge
                variant={gatePassed ? "up" : "down"}
                className="text-[10.5px]"
              >
                {gatePassed ? "通过" : `未通过 (${gateRejectReasons.length})`}
              </Badge>
            </div>
          </div>

          {gateRejectReasons.length > 0 ? (
            <ul className="mt-3 list-inside list-disc space-y-1 rounded-md border border-down/45 bg-down/10 px-3 py-2 text-xs text-down">
              {gateRejectReasons.map((reason, idx) => (
                <li key={idx}>{reason}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
