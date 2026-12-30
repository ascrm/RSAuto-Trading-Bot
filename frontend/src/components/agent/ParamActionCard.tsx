import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Play, Rocket, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { applyDirectStrategyProfile } from "@/api/endpoints";
import { ConfirmActionDialog } from "@/components/ui/confirm-action-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { HelpTip } from "@/components/ui/tooltip";
import type { ParamActionProposal, SplitMetricsSnapshot } from "@/types/agent";
import { cn } from "@/utils/cn";
import { formatPct, formatStrategyName, pnlColorClass } from "@/utils/format";
import { applyParamActionToBacktest } from "@/utils/optimizerToBacktest";

function SplitMetricRow({
  label,
  m,
  highlight,
  statusBadge,
}: {
  label: string;
  m: SplitMetricsSnapshot;
  highlight?: boolean;
  statusBadge?: { text: string; variant: "up" | "down" | "muted" };
}) {
  const trades =
    typeof m.tradeCount === "number"
      ? m.tradeCount
      : typeof m.closedTrades === "number"
        ? m.closedTrades
        : null;
  return (
    <div
      className={cn(
        "rounded-md border px-2.5 py-2 text-[11px]",
        highlight
          ? "border-accent/40 bg-accent/10"
          : "border-line/70 bg-control/80"
      )}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className={cn("text-[10.5px] font-medium", highlight ? "text-ink" : "text-muted")}>
          {label}
        </span>
        {statusBadge ? (
          <Badge variant={statusBadge.variant} className="px-1.5 py-0 text-[9.5px]">
            {statusBadge.text}
          </Badge>
        ) : null}
      </div>
      <div className="grid grid-cols-5 gap-1.5">
        <div>
          <div className="text-[9.5px] text-muted">收益</div>
          <div className={cn("num font-semibold", pnlColorClass(m.totalReturnPct))}>
            {typeof m.totalReturnPct === "number" ? formatPct(m.totalReturnPct) : "--"}
          </div>
        </div>
        <div>
          <div className="text-[9.5px] text-muted">回撤</div>
          <div className="num font-semibold text-down">
            {typeof m.maxDrawdownPct === "number"
              ? `-${Math.abs(m.maxDrawdownPct).toFixed(2)}%`
              : "--"}
          </div>
        </div>
        <div>
          <div className="text-[9.5px] text-muted">胜率</div>
          <div className="num font-semibold text-ink">
            {typeof m.winRatePct === "number" ? `${m.winRatePct.toFixed(1)}%` : "--"}
          </div>
        </div>
        <div>
          <div className="text-[9.5px] text-muted">盈亏比</div>
          <div className="num font-semibold text-ink">
            {typeof m.profitFactor === "number" ? m.profitFactor.toFixed(2) : "--"}
          </div>
        </div>
        <div>
          <div className="text-[9.5px] text-muted">笔数</div>
          <div className="num font-semibold text-ink">
            {trades !== null ? trades : "--"}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ParamActionCard({
  action,
  runtimeMode = "PAPER",
  runtimeRiskConfig,
  onPreviewInChart,
  onOpenApplyModal,
}: {
  action: ParamActionProposal;
  runtimeMode?: string;
  runtimeRiskConfig?: Record<string, number>;
  onPreviewInChart?: (action: ParamActionProposal) => void;
  onOpenApplyModal?: (action: ParamActionProposal) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [applying, setApplying] = useState(false);
  const [appliedProfileId, setAppliedProfileId] = useState<string | null>(null);
  const [confirmLiveOpen, setConfirmLiveOpen] = useState(false);

  const isLive = runtimeMode.toUpperCase() === "LIVE";
  const isS2 = action.strategy === "s2_oi_funding";
  const metrics = action.metrics ?? null;
  const diffs = action.paramDiffs ?? [];

  const handleApplyToBacktest = () => {
    if (onPreviewInChart) {
      onPreviewInChart(action);
      return;
    }
    const res = applyParamActionToBacktest(action, runtimeRiskConfig);
    if (!res.ok) {
      toast.error("方案暂无可用参数");
      return;
    }
    if (res.autoAdded && res.symbol) {
      toast.info(`已将 ${res.symbol} 加入默认永续自选`);
    }
    if (!location.pathname.startsWith("/backtest")) {
      navigate("/backtest");
    }
  };

  const doActivate = async (confirmLive: boolean) => {
    setApplying(true);
    try {
      const res = await applyDirectStrategyProfile({
        strategy: action.strategy,
        timeframe: action.timeframe || (isS2 ? "15m" : "1h"),
        params: action.params,
        source: "agent_tuned",
        note: action.title,
        metrics: (action.metrics ?? {}) as Record<string, unknown>,
        recommendedRisk: action.riskOverrides
          ? { ...(action.riskOverrides as Record<string, unknown>) }
          : undefined,
        activateNow: true,
        confirmLive,
      });
      setAppliedProfileId(res.profile.profileId);
      setConfirmLiveOpen(false);
      if (res.engineSynced) {
        toast.success(
          isLive
            ? `已启用到实盘 (${res.profile.profileId})`
            : `已启用到模拟盘 (${res.profile.profileId})`
        );
      } else {
        toast.warning(res.syncWarning || "参数包已保存，但引擎实时同步异常");
      }
      void queryClient.invalidateQueries({ queryKey: ["optimizer-profiles"] });
      void queryClient.invalidateQueries({ queryKey: ["optimizer-meta"] });
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "启用参数失败");
    } finally {
      setApplying(false);
    }
  };

  const handleEnableClick = () => {
    if (appliedProfileId || applying) return;
    if (onOpenApplyModal) {
      onOpenApplyModal(action);
      return;
    }
    if (isLive) {
      setConfirmLiveOpen(true);
      return;
    }
    void doActivate(false);
  };

  return (
    <div className="mt-2.5 overflow-hidden rounded-xl border border-line-strong/80 bg-panel shadow-[0_4px_18px_rgba(0,0,0,0.28)]">
      <div className={cn("h-0.5 w-full", appliedProfileId ? "bg-up" : "bg-accent")} />
      <div className="p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent-soft" />
            <span className="text-[13px] font-semibold text-ink">{action.title}</span>
            <HelpTip content={action.rationale} maxWidth={320} />
            <Badge variant={isS2 ? "warn" : "accent"} className="text-[10px]">
              {formatStrategyName(action.strategy)}
            </Badge>
            {appliedProfileId ? (
              <Badge variant="up" className="text-[10px]">
                {isLive ? "已启用实盘" : "已启用模拟盘"}
              </Badge>
            ) : null}
          </div>
          <span className="num shrink-0 rounded border border-line/70 bg-control/80 px-2 py-0.5 text-[10.5px] text-muted">
            {action.symbol} · {action.timeframe} · {action.days}d
          </span>
        </div>

        {action.splitValidation?.enabled &&
        action.splitValidation.trainMetrics &&
        action.splitValidation.examMetrics ? (
          <div className="mt-2.5 space-y-1.5">
            <SplitMetricRow
              label={`练习期 · 前 ${action.splitValidation.trainDays} 天`}
              m={action.splitValidation.trainMetrics}
            />
            <SplitMetricRow
              highlight
              label={`考卷 · 近 ${action.splitValidation.examDays} 天未见`}
              m={action.splitValidation.examMetrics}
              statusBadge={(() => {
                const em = action.splitValidation!.examMetrics!;
                const t = Number(em.tradeCount ?? em.closedTrades ?? 0);
                const r = Number(em.totalReturnPct ?? 0);
                if (t === 0) return { text: "考卷无信号", variant: "muted" as const };
                if (r > 0) return { text: "考卷盈利", variant: "up" as const };
                return { text: "考卷亏损", variant: "down" as const };
              })()}
            />
          </div>
        ) : metrics && Object.keys(metrics).length > 0 ? (
          <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-md border border-line/70 bg-control/80 px-2.5 py-2 text-[11px] sm:grid-cols-5">
            <div>
              <div className="text-[10px] text-muted">总收益</div>
              <div className={cn("num font-semibold", pnlColorClass(metrics.totalReturnPct))}>
                {typeof metrics.totalReturnPct === "number"
                  ? formatPct(metrics.totalReturnPct)
                  : "--"}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-muted">最大回撤</div>
              <div className="num font-semibold text-ink">
                {typeof metrics.maxDrawdownPct === "number"
                  ? `${metrics.maxDrawdownPct.toFixed(2)}%`
                  : "--"}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-muted">盈亏比</div>
              <div className="num font-semibold text-ink">
                {typeof metrics.profitFactor === "number"
                  ? metrics.profitFactor.toFixed(2)
                  : "--"}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-muted">胜率</div>
              <div className="num font-semibold text-ink">
                {typeof metrics.winRatePct === "number"
                  ? `${metrics.winRatePct.toFixed(1)}%`
                  : "--"}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-muted">成交笔数</div>
              <div className="num font-semibold text-ink">
                {typeof metrics.closedTrades === "number"
                  ? metrics.closedTrades
                  : typeof metrics.tradeCount === "number"
                    ? metrics.tradeCount
                    : "--"}
              </div>
            </div>
          </div>
        ) : null}

        {diffs.length > 0 ? (
          <div className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
            {diffs.map((d) => (
              <div
                key={d.param}
                className="flex items-center justify-between gap-2 rounded-md border border-accent/35 bg-accent/10 px-2.5 py-1.5 text-[11px]"
              >
                <span className="truncate text-ink">{d.label}</span>
                <span className="num shrink-0 font-semibold">
                  <span className="text-muted">{d.currentVal}</span>
                  <span className="mx-1 text-muted/60">→</span>
                  <span className="text-accent-soft">{d.newVal}</span>
                </span>
              </div>
            ))}
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-line/60 pt-2.5">
          <Button size="xs" variant="outline" onClick={handleApplyToBacktest}>
            <Play className="h-3 w-3" /> {onPreviewInChart ? "主图预览" : "一键带入回测"}
          </Button>
          {appliedProfileId ? (
            <Button size="xs" variant="secondary" className="border-up/40 text-up" disabled>
              <CheckCircle2 className="h-3.5 w-3.5" /> {isLive ? "已启用实盘" : "已启用模拟盘"}
            </Button>
          ) : (
            <Button
              size="xs"
              variant={isLive ? "warn" : "default"}
              loading={applying}
              onClick={handleEnableClick}
            >
              <Rocket className="h-3 w-3" /> {isLive ? "启用到实盘" : "启用到模拟盘"}
            </Button>
          )}
        </div>
      </div>

      <ConfirmActionDialog
        open={confirmLiveOpen}
        onOpenChange={setConfirmLiveOpen}
        tone="warn"
        title="确认将此参数方案启用到实盘 (LIVE)？"
        description="当前运行模式为实盘 LIVE，建议先切回模拟盘验证表现。确认后将立即切换引擎生效参数（有活跃持仓时会被安全拦截）。"
        summary={
          <div className="space-y-1 text-xs">
            <div className="font-medium text-ink">{action.title}</div>
            <div className="num text-[11px] text-muted">
              {formatStrategyName(action.strategy)} · {action.symbol} · {action.timeframe}
            </div>
          </div>
        }
        confirmText="确认启用到实盘"
        loading={applying}
        onConfirm={() => void doActivate(true)}
      />
    </div>
  );
}
