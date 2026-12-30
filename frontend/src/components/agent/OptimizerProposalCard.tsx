import { useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Play, SlidersHorizontal, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { startOptimizerSession } from "@/api/endpoints";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { HelpTip } from "@/components/ui/tooltip";
import { useOptimizerStore } from "@/stores/useOptimizerStore";
import type { OptimizerProposal } from "@/types/agent";
import { cn } from "@/utils/cn";

export function OptimizerProposalCard({
  proposal,
  threadId,
  onLaunched,
}: {
  proposal: OptimizerProposal;
  threadId: string | null;
  onLaunched?: (sessionId: string) => void;
}) {
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const submittedSessionId = useOptimizerStore(
    (s) => s.submittedProposals[proposal.proposalId]
  );
  const markProposalSubmitted = useOptimizerStore((s) => s.markProposalSubmitted);
  const setActiveSessionId = useOptimizerStore((s) => s.setActiveSessionId);
  const setReportSessionId = useOptimizerStore((s) => s.setReportSessionId);
  const openCreateModal = useOptimizerStore((s) => s.openCreateModal);
  const openReportDrawer = useOptimizerStore((s) => s.openReportDrawer);
  const [submitting, setSubmitting] = useState(false);
  const launchLockRef = useRef(false);

  const handleLaunch = async () => {
    if (launchLockRef.current || submitting || submittedSessionId) return;
    launchLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await startOptimizerSession({
        strategy: proposal.strategy || "s1_donchian",
        timeframe: proposal.timeframe || "1h",
        symbols: proposal.symbols,
        lookbackMonths: proposal.lookbackMonths,
        maxRounds: proposal.maxRounds,
        trialsPerRound: proposal.trialsPerRound,
        isDays: proposal.isDays,
        oosDays: proposal.oosDays,
        embargoDays: proposal.embargoDays ?? 0,
        minOosTrades: proposal.minOosTrades,
        enableShort: proposal.enableShort,
        initialUsdt: proposal.initialUsdt,
        searchSpaceOverride: proposal.searchSpaceOverride,
        riskOverride: proposal.riskOverride,
        fixedParamsOverride: proposal.fixedParamsOverride,
        threadId,
      });
      markProposalSubmitted(proposal.proposalId, res.sessionId);
      setActiveSessionId(res.sessionId);
      setReportSessionId(res.sessionId);
      void queryClient.invalidateQueries({ queryKey: ["optimizer-sessions"] });
      void queryClient.invalidateQueries({ queryKey: ["agent-threads"] });
      if (threadId) {
        void queryClient.invalidateQueries({ queryKey: ["agent-messages", threadId] });
      }
      toast.success(`已启动优化会话 ${res.sessionId}`);
      onLaunched?.(res.sessionId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "启动优化会话失败");
    } finally {
      launchLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleEdit = () => {
    openCreateModal({
      title: proposal.title,
      rationale: proposal.rationale,
      strategy: proposal.strategy,
      timeframe: proposal.timeframe,
      symbols: proposal.symbols,
      lookbackMonths: proposal.lookbackMonths,
      maxRounds: proposal.maxRounds,
      trialsPerRound: proposal.trialsPerRound,
      isDays: proposal.isDays,
      oosDays: proposal.oosDays,
      embargoDays: proposal.embargoDays ?? 0,
      minOosTrades: proposal.minOosTrades,
      enableShort: proposal.enableShort,
      initialUsdt: proposal.initialUsdt,
      searchSpaceOverride: proposal.searchSpaceOverride,
      riskOverride: proposal.riskOverride,
      fixedParamsOverride: proposal.fixedParamsOverride,
    });
    if (!location.pathname.startsWith("/optimizer")) {
      navigate("/optimizer");
    }
  };

  const diffs = proposal.spaceDiffs ?? [];
  const overrideDiffs = proposal.overrideDiffs ?? [];

  return (
    <div className="mt-2.5 overflow-hidden rounded-xl border border-line-strong/80 bg-panel shadow-[0_4px_18px_rgba(0,0,0,0.28)]">
      <div className={cn("h-0.5 w-full", submittedSessionId ? "bg-up" : "bg-accent")} />
      <div className="p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent-soft" />
              <span className="text-[13px] font-semibold text-ink">{proposal.title}</span>
              <HelpTip content={proposal.rationale} maxWidth={320} />
              <Badge variant={submittedSessionId ? "up" : "accent"} className="text-[10px]">
                {submittedSessionId ? "已提交运行" : "待人工确认"}
              </Badge>
            </div>
          </div>
          <div className="num shrink-0 rounded-md border border-line/70 bg-control/80 px-2.5 py-1 text-right text-[10.5px] text-muted">
            <div>
              约 <strong className="text-ink">{proposal.estimatedFolds}</strong> 折 WFA
            </div>
            <div>
              共 <strong className="text-ink">{proposal.estimatedTrials}</strong> 组试验
            </div>
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {proposal.symbols.map((sym) => (
            <span
              key={sym}
              className="rounded border border-line/80 bg-elevated/70 px-1.5 py-0.5 font-mono text-[10.5px] text-ink"
            >
              {sym.replace("USDT", "")}
            </span>
          ))}
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-md border border-line/70 bg-control/80 px-2.5 py-2 text-[11px] text-muted sm:grid-cols-4">
          <div>
            周期/回溯：<strong className="num text-ink">{proposal.timeframe || "1h"} · {proposal.lookbackMonths} 个月</strong>
          </div>
          <div>
            Dev/Blind：<strong className="num text-ink">{proposal.devDays}d / {proposal.holdoutDays}d</strong>
          </div>
          <div>
            方向/隔离：<strong className="text-ink">{proposal.enableShort ? "多空双边" : "仅做多"}{proposal.embargoDays ? ` · 隔离 ${proposal.embargoDays}d` : ""}</strong>
          </div>
          <div>
            轮次/试验：<strong className="num text-ink">{proposal.maxRounds} × {proposal.trialsPerRound}</strong>
          </div>
        </div>

        {diffs.length > 0 ? (
          <div className="space-y-1.5 mt-2.5">
            <div className="flex items-center gap-1 text-[11px] font-medium text-muted">
              <span>搜索空间收窄对比</span>
              <HelpTip content="相对默认白名单的参数搜索区间变化。" />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {diffs.map((d) => {
                const span = Math.max(1e-6, d.hardMax - d.hardMin);
                const defLeft = ((d.defaultMin - d.hardMin) / span) * 100;
                const defWidth = ((d.defaultMax - d.defaultMin) / span) * 100;
                const newLeft = Math.max(0, ((d.min - d.hardMin) / span) * 100);
                const newWidth = Math.max(4, ((d.max - d.min) / span) * 100);
                return (
                  <div key={d.param} className="rounded-md border border-line/70 bg-control/80 p-2 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-ink">{d.label}</span>
                      <span className="num shrink-0 text-accent-soft">
                        [{d.min}, {d.max}]
                      </span>
                    </div>
                    <div className="relative mt-1.5 h-1.5 w-full rounded bg-canvas">
                      <div
                        className="absolute top-0 h-1.5 rounded bg-muted/35"
                        style={{ left: `${defLeft}%`, width: `${defWidth}%` }}
                      />
                      <div
                        className="absolute top-0 h-1.5 rounded bg-accent"
                        style={{ left: `${newLeft}%`, width: `${newWidth}%` }}
                      />
                    </div>
                    <div className="num mt-1 text-[10px] text-muted">
                      默认 [{d.defaultMin}, {d.defaultMax}] · 硬界 [{d.hardMin}, {d.hardMax}]
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {overrideDiffs.length > 0 ? (
          <div className="mt-2.5 space-y-1.5">
            <div className="flex items-center gap-1 text-[11px] font-medium text-muted">
              <span>会话级实验覆写</span>
              <HelpTip content="仅对本次任务生效，不修改全局实盘配置。" />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {overrideDiffs.map((od) => (
                <div
                  key={od.param}
                  className="flex items-center justify-between gap-2 rounded-md border border-accent/40 bg-accent/10 px-2.5 py-2 text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-ink">{od.label}</div>
                    <div className="text-[10px] text-muted">
                      {od.group === "risk" ? "仓位风控档位" : "策略行为微调"}
                    </div>
                  </div>
                  <div className="num shrink-0 font-semibold">
                    <span className="text-muted">{od.defaultVal}</span>
                    <span className="mx-1 text-muted/60">→</span>
                    <span className="text-accent-soft">
                      {od.value}
                      {od.unit ? (od.unit === "根" || od.unit === "个" ? ` ${od.unit}` : od.unit) : ""}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-2.5">
          <div className="flex items-center gap-1 text-[10.5px] text-muted">
            <span>人机确认</span>
            <HelpTip content="不会自动启动；硬风控红线与 Holdout 盲测锁箱保持锁定。" />
          </div>
          <div className="flex items-center gap-2">
            {submittedSessionId ? (
              <Button
                size="xs"
                variant="secondary"
                className="border-up/40 text-up"
                onClick={() => {
                  openReportDrawer("wfa", submittedSessionId);
                  if (!location.pathname.startsWith("/optimizer")) {
                    navigate("/optimizer");
                  }
                }}
              >
                <CheckCircle2 className="h-3.5 w-3.5" /> 已启动 · 查看详情
              </Button>
            ) : (
              <>
                <Button size="xs" variant="outline" onClick={handleEdit} disabled={submitting}>
                  <SlidersHorizontal className="h-3.5 w-3.5" /> 微调参数
                </Button>
                <Button
                  size="xs"
                  loading={submitting}
                  onClick={handleLaunch}
                  className={cn(submitting && "opacity-90")}
                >
                  <Play className="h-3 w-3" /> 确认并启动优化
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
