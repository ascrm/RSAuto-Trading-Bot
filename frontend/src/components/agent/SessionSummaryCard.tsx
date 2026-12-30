import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Bot, Loader2, Lock, Play, Square } from "lucide-react";
import { toast } from "sonner";
import { cancelOptimizerSession, fetchOptimizerSessionDetail } from "@/api/endpoints";
import { ConfirmActionDialog } from "@/components/optimizer/ConfirmActionDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { useOptimizerStore } from "@/stores/useOptimizerStore";
import { cn } from "@/utils/cn";
import { formatPct } from "@/utils/format";
import { applyOptimizerSessionToBacktest } from "@/utils/optimizerToBacktest";

const STATUS_META: Record<
  string,
  { label: string; variant: "default" | "up" | "down" | "warn"; topBar: string }
> = {
  RUNNING: {
    label: "运行中",
    variant: "default",
    topBar: "bg-accent animate-pulse",
  },
  GATE_PASSED: {
    label: "门禁通过 · 待解封盲测",
    variant: "up",
    topBar: "bg-up",
  },
  GATE_FAILED: {
    label: "门禁未通过",
    variant: "down",
    topBar: "bg-down",
  },
  PROMOTED: {
    label: "盲测通过 · 已签发",
    variant: "up",
    topBar: "bg-up",
  },
  HOLDOUT_FAILED: {
    label: "盲测淘汰",
    variant: "down",
    topBar: "bg-down",
  },
  CANCELED: {
    label: "已取消",
    variant: "warn",
    topBar: "bg-warn",
  },
  FAILED: {
    label: "运行失败",
    variant: "down",
    topBar: "bg-down",
  },
};

const PARAM_SHORT: Array<{ key: string; label: string }> = [
  { key: "dc_entry_period", label: "DC周期" },
  { key: "adx_threshold", label: "ADX" },
  { key: "init_sl_atr_mult", label: "止损ATR" },
  { key: "trailing_atr_mult", label: "追踪ATR" },
];

export function SessionSummaryCard({
  sessionId,
  onAskAudit,
}: {
  sessionId: string;
  onAskAudit?: (sessionId: string) => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const liveProgress = useOptimizerStore((s) => s.liveProgressBySession[sessionId]);
  const openReportDrawer = useOptimizerStore((s) => s.openReportDrawer);
  const clearLiveProgress = useOptimizerStore((s) => s.clearLiveProgress);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);
  const [canceling, setCanceling] = useState(false);

  const detailQuery = useQuery({
    queryKey: ["optimizer-detail", sessionId],
    queryFn: () => fetchOptimizerSessionDetail(sessionId),
    refetchInterval: (q) => (q.state.data?.status === "RUNNING" ? 4000 : false),
  });

  const detail = detailQuery.data;
  const effProgress = liveProgress ?? detail?.liveProgress ?? null;
  const isRunning = detail?.status === "RUNNING" || effProgress?.status === "RUNNING";
  const statusKey = isRunning ? "RUNNING" : (detail?.status ?? "RUNNING");
  const statusMeta = STATUS_META[statusKey] ?? {
    label: statusKey,
    variant: "default" as const,
    topBar: "bg-accent",
  };

  const gatePassed = detail?.gateResult?.passed;
  const rejectCount = detail?.gateResult?.rejectReasons?.length ?? 0;
  const best = detail?.bestTrial;
  const activeParams = detail?.activeS1Params ?? {};
  const canUnseal =
    detail?.status === "GATE_PASSED" && detail?.holdoutAudit?.status === "SEALED";

  const handleConfirmCancel = async () => {
    setCanceling(true);
    try {
      await cancelOptimizerSession(sessionId);
      clearLiveProgress(sessionId);
      toast.info(`已取消优化会话 ${sessionId}`);
      void queryClient.invalidateQueries({ queryKey: ["optimizer-sessions"] });
      void queryClient.invalidateQueries({ queryKey: ["optimizer-detail", sessionId] });
      setConfirmCancelOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "取消任务失败");
    } finally {
      setCanceling(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-line-strong/80 bg-panel shadow-[0_4px_18px_rgba(0,0,0,0.28)]">
      <div className={cn("h-0.5 w-full", statusMeta.topBar)} />
      <div className="p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-mono text-xs font-semibold text-ink">
              {sessionId}
            </span>
            <Badge variant={statusMeta.variant} className="text-[10.5px]">
              {isRunning ? <Loader2 className="mr-0.5 h-3 w-3 animate-spin" /> : null}
              {statusMeta.label}
            </Badge>
          </div>
          {detail?.symbols?.length ? (
            <span className="num text-[11px] text-muted">{detail.symbols.length} 币种池</span>
          ) : null}
        </div>

        {isRunning ? (
          <div className="mt-3 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate text-muted">
                {effProgress?.stage || "正在执行滚动 WFA 搜索与高原评估..."}
              </span>
              <span className="num shrink-0 font-semibold text-accent-soft">
                R{(effProgress?.roundIndex ?? detail?.currentRound ?? 0) + 1}/
                {effProgress?.maxRounds ?? detail?.maxRounds ?? 1} ·{" "}
                {effProgress?.progress ?? 0}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-canvas">
              <div
                className="h-full rounded-full bg-accent transition-all duration-300"
                style={{ width: `${Math.max(4, effProgress?.progress ?? 4)}%` }}
              />
            </div>
            <div className="flex items-center justify-between pt-1">
              <span className="num text-[11px] text-muted">
                当前最优高原分：
                {effProgress?.bestScore !== null && effProgress?.bestScore !== undefined
                  ? effProgress.bestScore.toFixed(3)
                  : "--"}
              </span>
              <Button size="xs" variant="danger" onClick={() => setConfirmCancelOpen(true)}>
                <Square className="h-3 w-3 fill-current" /> 取消任务
              </Button>
            </div>
          </div>
        ) : detail ? (
          <>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-md border border-line/70 bg-control/80 px-2.5 py-2">
                <div className="text-[10.5px] text-muted">门禁检查</div>
                <div
                  className={cn(
                    "num mt-0.5 text-sm font-semibold",
                    gatePassed === true
                      ? "text-up"
                      : gatePassed === false
                        ? "text-down"
                        : "text-muted"
                  )}
                >
                  {gatePassed === true
                    ? "通过"
                    : gatePassed === false
                      ? rejectCount > 0
                        ? `未通过 (${rejectCount})`
                        : "未通过"
                      : "--"}
                </div>
              </div>
              <div className="rounded-md border border-line/70 bg-control/80 px-2.5 py-2">
                <div className="text-[10.5px] text-muted">OOS 净收益</div>
                <div
                  className={cn(
                    "num mt-0.5 text-sm font-semibold",
                    (best?.oosMetrics?.totalReturnPct ?? 0) > 0 ? "text-up" : "text-down"
                  )}
                >
                  {best?.oosMetrics ? formatPct(best.oosMetrics.totalReturnPct) : "--"}
                </div>
              </div>
              <div className="rounded-md border border-line/70 bg-control/80 px-2.5 py-2">
                <div className="text-[10.5px] text-muted">OOS 最大回撤</div>
                <div className="num mt-0.5 text-sm font-semibold text-ink">
                  {best?.oosMetrics ? `${best.oosMetrics.maxDrawdownPct.toFixed(2)}%` : "--"}
                </div>
              </div>
              <div className="rounded-md border border-line/70 bg-control/80 px-2.5 py-2">
                <div className="text-[10.5px] text-muted">高原正期望率</div>
                <div className="num mt-0.5 text-sm font-semibold text-ink">
                  {best?.neighborhood?.neighborPositiveRatio !== undefined
                    ? `${(best.neighborhood.neighborPositiveRatio * 100).toFixed(1)}%`
                    : "--"}
                </div>
              </div>
            </div>

            {best?.params ? (
              <div className="mt-2.5 flex flex-wrap gap-2 text-[11px]">
                {PARAM_SHORT.map(({ key, label }) => {
                  const cur = activeParams[key];
                  const cand = best.params[key];
                  const changed =
                    cur !== undefined && cand !== undefined && Number(cur) !== Number(cand);
                  return (
                    <div
                      key={key}
                      className={cn(
                        "num rounded-md border px-2 py-0.5",
                        changed
                          ? "border-accent/45 bg-accent/10 text-ink"
                          : "border-line/70 bg-control/80 text-muted"
                      )}
                    >
                      <span className="font-sans text-muted">{label}: </span>
                      {cur !== undefined ? <span className="text-muted">{cur} → </span> : null}
                      <strong className={changed ? "text-accent-soft" : "text-ink"}>
                        {cand ?? "--"}
                      </strong>
                    </div>
                  );
                })}
              </div>
            ) : null}

            <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-line/60 pt-2.5">
              {best?.params ? (
                <Tooltip content="将此最优参数一键配置到回测界面并开始回测">
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      const res = applyOptimizerSessionToBacktest(detail);
                      if (!res.ok) {
                        toast.error("当前会话暂无可用最优参数");
                        return;
                      }
                      if (res.autoAdded && res.symbol) {
                        toast.info(`已将 ${res.symbol} 加入默认永续自选`);
                      }
                      navigate("/backtest");
                    }}
                  >
                    <Play className="h-3 w-3" /> 一键回测
                  </Button>
                </Tooltip>
              ) : null}
              {onAskAudit ? (
                <Button size="xs" variant="ghost" onClick={() => onAskAudit(sessionId)}>
                  <Bot className="h-3.5 w-3.5" /> AI 深度审计
                </Button>
              ) : null}
              {canUnseal ? (
                <Button
                  size="xs"
                  variant="warn"
                  onClick={() => openReportDrawer("vault", sessionId)}
                >
                  <Lock className="h-3 w-3" /> 前往解封盲测
                </Button>
              ) : null}
              <Button
                size="xs"
                variant="secondary"
                onClick={() => openReportDrawer("wfa", sessionId)}
              >
                展开防过拟合详情 <ArrowUpRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </>
        ) : (
          <div className="mt-2 text-xs text-muted">
            {detailQuery.isLoading ? "正在加载会话摘要..." : "未能读取该会话详情"}
          </div>
        )}
      </div>

      <ConfirmActionDialog
        open={confirmCancelOpen}
        onOpenChange={setConfirmCancelOpen}
        tone="danger"
        title="确认取消当前优化任务？"
        description="取消后任务将立即停止，已完成的轮次记录仍会保留供后续审计参考。"
        summary={
          <div className="font-mono text-xs text-ink">{sessionId}</div>
        }
        confirmText="确认取消"
        cancelText="继续运行"
        loading={canceling}
        onConfirm={() => void handleConfirmCancel()}
      />
    </div>
  );
}
