import { Fragment, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Play,
  ShieldCheck,
} from "lucide-react";
import { ConfirmActionDialog } from "@/components/optimizer/ConfirmActionDialog";
import {
  S1_ALL_PARAM_META,
  formatS1ParamValue,
} from "@/components/optimizer/s1ParamMeta";
import { PROFILE_STATUS_META } from "@/components/optimizer/status/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { HelpTip, Tooltip } from "@/components/ui/tooltip";
import type { StrategyProfile } from "@/types/optimizer";
import { formatFullTime, formatStrategyName } from "@/utils/format";

export function StrategyProfilesSection({
  profiles,
  activatingId,
  onActivateProfile,
  onBacktestProfile,
  runtimeRiskConfig,
  embedded = false,
}: {
  profiles: StrategyProfile[];
  activatingId: string | null;
  onActivateProfile: (profileId: string) => Promise<boolean> | void;
  onBacktestProfile?: (profile: StrategyProfile) => void;
  runtimeRiskConfig?: Record<string, number>;
  embedded?: boolean;
}) {
  const [pendingProfile, setPendingProfile] = useState<StrategyProfile | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const getRiskMismatchNotes = (pf: StrategyProfile): string[] => {
    const rec = pf.recommendedRisk;
    if (!rec || !runtimeRiskConfig) return [];
    const notes: string[] = [];
    if (
      rec.riskPerTradePct !== undefined &&
      runtimeRiskConfig.riskPerTradePct !== undefined &&
      Math.abs(rec.riskPerTradePct - runtimeRiskConfig.riskPerTradePct) > 0.01
    ) {
      notes.push(
        `单笔风险：参数包建议 ${rec.riskPerTradePct}%，当前账户为 ${runtimeRiskConfig.riskPerTradePct}%`
      );
    }
    if (
      rec.maxConcurrentPositions !== undefined &&
      runtimeRiskConfig.maxConcurrentPositions !== undefined &&
      Math.round(rec.maxConcurrentPositions) !== Math.round(runtimeRiskConfig.maxConcurrentPositions)
    ) {
      notes.push(
        `最大持仓：参数包建议 ${rec.maxConcurrentPositions} 个，当前账户为 ${runtimeRiskConfig.maxConcurrentPositions} 个`
      );
    }
    return notes;
  };

  const toggleExpand = (profileId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(profileId)) next.delete(profileId);
      else next.add(profileId);
      return next;
    });
  };

  const content = (
    <>
      {!profiles.length ? (
        <div className="flex h-[160px] flex-col items-center justify-center rounded-lg border border-dashed border-line bg-control/40 px-4 text-center">
          <ShieldCheck className="mb-2 h-6 w-6 text-muted/70" />
          <div className="text-xs font-medium text-ink">暂无已签发参数包</div>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-control/50">
          <table className="w-full text-left text-xs">
            <thead className="bg-elevated/80 text-[11px] text-muted">
              <tr>
                <th className="whitespace-nowrap px-3 py-2 font-medium">参数包 ID</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">状态</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">核心 4 参数</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                  盲测收益 / 回撤
                </th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">签名</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {profiles.map((pf) => {
                const stMeta = PROFILE_STATUS_META[pf.status] ?? {
                  label: pf.status,
                  variant: "default" as const,
                };
                const shortId =
                  pf.profileId.length > 18
                    ? `${pf.profileId.slice(0, 8)}…${pf.profileId.slice(-6)}`
                    : pf.profileId;
                const expanded = expandedIds.has(pf.profileId);
                const hoMetrics = pf.holdoutSummary?.metrics;
                const hoStress = pf.holdoutSummary?.stress;
                return (
                  <Fragment key={pf.profileId}>
                    <tr className="hover:bg-hover/40">
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-ink">
                        <Tooltip content={pf.profileId}>
                          <span>{shortId}</span>
                        </Tooltip>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <Badge variant={pf.integrityOk === false ? "down" : stMeta.variant}>
                          {pf.integrityOk === false ? "校验异常" : stMeta.label}
                        </Badge>
                      </td>
                      <td className="num whitespace-nowrap px-3 py-2 text-[11px] text-muted">
                        {pf.oosBaseline?.timeframe ? (
                          <span className="mr-1.5 rounded border border-line/80 bg-elevated/70 px-1 py-0 text-[10px] text-ink">
                            {pf.oosBaseline.timeframe}
                          </span>
                        ) : null}
                        DC={pf.params.dc_entry_period} · ADX={pf.params.adx_threshold} · SL=
                        {pf.params.init_sl_atr_mult} · TR={pf.params.trailing_atr_mult}
                      </td>
                      <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                        {hoMetrics?.totalReturnPct?.toFixed(2) ?? "--"}% /{" "}
                        {hoMetrics?.maxDrawdownPct?.toFixed(2) ?? "--"}%
                      </td>
                      <td className="num whitespace-nowrap px-3 py-2 text-[11px] text-muted">
                        {pf.integrityOk === false ? (
                          <span className="text-down">校验失败</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-up">
                            <CheckCircle2 className="h-3 w-3" /> {pf.sha256.slice(0, 8)}…
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => toggleExpand(pf.profileId)}
                          >
                            {expanded ? (
                              <ChevronDown className="h-3 w-3" />
                            ) : (
                              <ChevronRight className="h-3 w-3" />
                            )}
                            {expanded ? "收起" : "详情"}
                          </Button>
                          {onBacktestProfile && pf.integrityOk !== false ? (
                            <Tooltip content="使用此参数包一键配置并回测">
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => onBacktestProfile(pf)}
                              >
                                <Play className="h-3 w-3" /> 回测
                              </Button>
                            </Tooltip>
                          ) : null}
                          {pf.status === "CANDIDATE" && pf.integrityOk !== false ? (
                            <Button
                              size="xs"
                              variant="secondary"
                              loading={activatingId === pf.profileId}
                              onClick={() => setPendingProfile(pf)}
                            >
                              激活
                            </Button>
                          ) : pf.status === "ACTIVE" ? (
                            <span className="text-[11px] font-medium text-up">运行中</span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                    {expanded ? (
                      <tr className="bg-canvas/70">
                        <td colSpan={6} className="space-y-3 px-4 py-3 text-[11px]">
                          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            <div>
                              <span className="text-muted">完整 ID：</span>
                              <span className="break-all font-mono text-ink">{pf.profileId}</span>
                            </div>
                            <div>
                              <span className="text-muted">策略 / 版本：</span>
                              <span className="num text-ink">
                                {formatStrategyName(pf.strategy)} · v{pf.version}
                              </span>
                            </div>
                            <div>
                              <span className="text-muted">来源会话：</span>
                              <span className="break-all font-mono text-ink">{pf.sessionId || "--"}</span>
                            </div>
                            <div>
                              <span className="text-muted">来源 Trial：</span>
                              <span className="break-all font-mono text-ink">{pf.trialId || "--"}</span>
                            </div>
                            <div>
                              <span className="text-muted">创建时间：</span>
                              <span className="num text-ink">
                                {pf.createdAtTs ? formatFullTime(pf.createdAtTs) : "--"}
                              </span>
                            </div>
                            <div>
                              <span className="text-muted">激活时间：</span>
                              <span className="num text-ink">
                                {pf.activatedAtTs ? formatFullTime(pf.activatedAtTs) : "未激活"}
                              </span>
                            </div>
                            <div className="sm:col-span-2 lg:col-span-3">
                              <span className="text-muted">数据集指纹：</span>
                              <span className="num break-all font-mono text-ink">
                                {pf.datasetFingerprint || "--"}
                              </span>
                            </div>
                            <div className="sm:col-span-2 lg:col-span-3">
                              <span className="text-muted">完整签名：</span>
                              <span className="num break-all font-mono text-ink">
                                {pf.sha256 || "--"}
                              </span>
                            </div>
                          </div>

                          <div className="space-y-1.5 border-t border-line-subtle pt-2.5">
                            <div className="font-semibold text-muted">完整 15 维 S1 参数</div>
                            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-5">
                              {S1_ALL_PARAM_META.map((item) => (
                                <div
                                  key={item.key}
                                  className="rounded border border-line/60 bg-control/60 px-2 py-1"
                                >
                                  <div className="truncate text-[10px] text-muted">{item.label}</div>
                                  <div className="num font-medium text-ink">
                                    {formatS1ParamValue(pf.params[item.key], item.unit)}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>

                          <div className="grid gap-3 border-t border-line-subtle pt-2.5 md:grid-cols-2">
                            <div className="space-y-1">
                              <div className="font-semibold text-muted">样本外基线</div>
                              <div className="grid grid-cols-2 gap-x-3 gap-y-1 rounded border border-line/60 bg-control/60 p-2">
                                {Object.entries(pf.oosBaseline ?? {}).map(([k, v]) => (
                                  <div key={k} className="flex justify-between gap-2">
                                    <span className="truncate text-muted">{k}</span>
                                    <span className="num shrink-0 text-ink">
                                      {k === "assumedSlippageRate" && typeof v === "number"
                                        ? `${(v * 100).toFixed(3)}%`
                                        : String(v)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                              {pf.recommendedRisk ? (
                                <div className="mt-2 rounded border border-line/60 bg-control/60 p-2">
                                  <div className="mb-1 font-semibold text-muted">建议仓位风控</div>
                                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-muted">
                                    {pf.recommendedRisk.riskPerTradePct !== undefined ? (
                                      <span className="num">
                                        单笔风险{" "}
                                        <strong className="text-ink">
                                          {pf.recommendedRisk.riskPerTradePct}%
                                        </strong>
                                      </span>
                                    ) : null}
                                    {pf.recommendedRisk.maxConcurrentPositions !== undefined ? (
                                      <span className="num">
                                        最大持仓{" "}
                                        <strong className="text-ink">
                                          {pf.recommendedRisk.maxConcurrentPositions} 个
                                        </strong>
                                      </span>
                                    ) : null}
                                    {pf.recommendedRisk.leverage !== undefined ? (
                                      <span className="num">
                                        杠杆{" "}
                                        <strong className="text-ink">
                                          {pf.recommendedRisk.leverage}x
                                        </strong>
                                      </span>
                                    ) : null}
                                  </div>
                                </div>
                              ) : null}
                            </div>
                            <div className="space-y-1">
                              <div className="font-semibold text-muted">盲测摘要</div>
                              <div className="grid grid-cols-2 gap-x-3 gap-y-1 rounded border border-line/60 bg-control/60 p-2">
                                {Object.entries(hoMetrics ?? {}).map(([k, v]) => (
                                  <div key={`m-${k}`} className="flex justify-between gap-2">
                                    <span className="truncate text-muted">{k}</span>
                                    <span className="num shrink-0 text-ink">{String(v)}</span>
                                  </div>
                                ))}
                                {Object.entries(hoStress ?? {}).map(([k, v]) => (
                                  <div key={`s-${k}`} className="flex justify-between gap-2">
                                    <span className="truncate text-muted">{k}</span>
                                    <span className="num shrink-0 text-ink">{String(v)}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmActionDialog
        open={pendingProfile !== null}
        onOpenChange={(o) => !o && setPendingProfile(null)}
        tone="warn"
        title="激活候选参数包到交易引擎"
        description={
          <>
            强烈建议先在 <strong>模拟盘 / 测试网</strong>{" "}
            模式观察实盘退化监控至少 1~2 周，确认真实滑点与收益分布符合预期后，再上币安主网实盘。
          </>
        }
        summary={
          pendingProfile ? (
            <div className="space-y-1.5">
              <div className="font-mono font-medium text-ink">
                {pendingProfile.profileId}
              </div>
              <div className="num text-[11px] text-muted">
                DC={pendingProfile.params.dc_entry_period} · ADX=
                {pendingProfile.params.adx_threshold} · SL=
                {pendingProfile.params.init_sl_atr_mult} · TR=
                {pendingProfile.params.trailing_atr_mult}
              </div>
              {pendingProfile.recommendedRisk ? (
                <div className="num text-[11px] text-muted">
                  实验风控：单笔 {pendingProfile.recommendedRisk.riskPerTradePct ?? "--"}% · 最大持仓{" "}
                  {pendingProfile.recommendedRisk.maxConcurrentPositions ?? "--"} 个
                </div>
              ) : null}
              {(() => {
                const notes = getRiskMismatchNotes(pendingProfile);
                if (!notes.length) return null;
                return (
                  <div className="mt-1.5 rounded border border-warn/45 bg-warn/10 p-2 text-[11px] text-warn">
                    <div className="flex items-start gap-1.5">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <div className="space-y-0.5">
                        <div className="font-medium">
                          激活仅切换策略参数，不会自动修改账户全局风控设置：
                        </div>
                        {notes.map((n, idx) => (
                          <div key={idx} className="num">
                            {n}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          ) : undefined
        }
        confirmText="确认激活"
        loading={Boolean(pendingProfile && activatingId === pendingProfile.profileId)}
        onConfirm={() => {
          if (!pendingProfile) return;
          const pid = pendingProfile.profileId;
          void Promise.resolve(onActivateProfile(pid)).then((ok) => {
            if (ok !== false) setPendingProfile(null);
          });
        }}
      />
    </>
  );

  if (embedded) return content;

  return (
    <section className="rounded-lg border border-line bg-panel p-4">
      <div className="mb-3 flex items-center gap-1.5">
        <ShieldCheck className="h-4 w-4 text-up" />
        <h3 className="text-sm font-semibold text-ink">已签发策略参数包</h3>
        <HelpTip content="通过准入门禁与盲测锁箱后自动签发，附 SHA256 防篡改签名。" />
      </div>
      {content}
    </section>
  );
}
