import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Play, RefreshCw, Rocket, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  activateStrategyProfile,
  deleteStrategyProfile,
  fetchStrategyProfiles,
} from "@/api/endpoints";
import { getBacktestStrategyName } from "@/components/backtest/strategyMeta";
import { ConfirmActionDialog } from "@/components/ui/confirm-action-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import type { StrategyProfile } from "@/types/optimizer";
import { cn } from "@/utils/cn";
import { formatPct, formatTime, pnlColorClass } from "@/utils/format";

export interface BacktestPresetsPanelProps {
  runtimeMode: string;
  onPreviewProfile: (profile: StrategyProfile) => void;
}

function getPresetTitle(p: StrategyProfile): string {
  const name = p.holdoutSummary?.name?.trim();
  if (name) return name;
  const note = p.holdoutSummary?.note?.trim();
  if (note) return note;
  return p.profileId.length > 16 ? p.profileId.slice(-8) : p.profileId;
}

export function BacktestPresetsPanel({
  runtimeMode,
  onPreviewProfile,
}: BacktestPresetsPanelProps) {
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmLiveProfile, setConfirmLiveProfile] = useState<StrategyProfile | null>(null);
  const [pendingDeleteProfile, setPendingDeleteProfile] = useState<StrategyProfile | null>(null);

  const isLive = runtimeMode.toUpperCase() === "LIVE";

  const profilesQuery = useQuery({
    queryKey: ["optimizer-profiles"],
    queryFn: fetchStrategyProfiles,
  });
  const profiles = profilesQuery.data ?? [];

  const doActivate = async (p: StrategyProfile) => {
    setBusyId(p.profileId);
    try {
      const res = await activateStrategyProfile(p.profileId);
      setConfirmLiveProfile(null);
      if (res.engineSynced) {
        toast.success(
          isLive
            ? `已切换实盘方案为「${getPresetTitle(p)}」`
            : `已切换模拟盘方案为「${getPresetTitle(p)}」`
        );
      } else {
        toast.warning(res.syncWarning || "方案已保存，但引擎实时同步异常");
      }
      void queryClient.invalidateQueries({ queryKey: ["optimizer-profiles"] });
      void queryClient.invalidateQueries({ queryKey: ["optimizer-meta"] });
      void queryClient.invalidateQueries({ queryKey: ["trading-snapshot"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "切换方案失败");
    } finally {
      setBusyId(null);
    }
  };

  const doDelete = async () => {
    if (!pendingDeleteProfile) return;
    const target = pendingDeleteProfile;
    setBusyId(target.profileId);
    try {
      await deleteStrategyProfile(target.profileId);
      setPendingDeleteProfile(null);
      void queryClient.invalidateQueries({ queryKey: ["optimizer-profiles"] });
      toast.info(`已删除方案「${getPresetTitle(target)}」`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "删除方案失败");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-panel">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {profilesQuery.isLoading ? (
          <div className="py-16 text-center text-xs text-muted">正在加载已保存方案…</div>
        ) : profilesQuery.isError ? (
          <div className="m-3 flex items-center justify-between gap-2 rounded-md border border-down/40 bg-down/10 px-3 py-2.5 text-xs text-down">
            <span>方案列表加载失败</span>
            <Button size="xs" variant="outline" onClick={() => void profilesQuery.refetch()}>
              <RefreshCw className="h-3 w-3" /> 重试
            </Button>
          </div>
        ) : profiles.length === 0 ? (
          <div className="px-6 py-16 text-center text-xs leading-relaxed text-muted">
            暂无已保存方案。回测调优完成后，点击顶部「启用到模拟盘」或 AI 方案卡片即可保存命名方案。
          </div>
        ) : (
          <div className="divide-y divide-line/60">
            {profiles.map((p) => {
              const title = getPresetTitle(p);
              const isActive = p.status === "ACTIVE";
              const isTampered = p.status === "TAMPERED" || p.integrityOk === false;
              const tf = p.oosBaseline?.timeframe || (p.strategy.startsWith("s2") ? "15m" : "1h");
              const m = p.holdoutSummary?.metrics;
              const ret = typeof m?.totalReturnPct === "number" ? m.totalReturnPct : null;
              const dd =
                typeof m?.maxDrawdownPct === "number"
                  ? m.maxDrawdownPct
                  : typeof p.oosBaseline?.oosMaxDrawdownPct === "number"
                    ? p.oosBaseline.oosMaxDrawdownPct
                    : null;
              const wr =
                typeof m?.winRatePct === "number"
                  ? m.winRatePct
                  : typeof p.oosBaseline?.winRatePct === "number"
                    ? p.oosBaseline.winRatePct
                    : null;

              return (
                <div
                  key={p.profileId}
                  className={cn(
                    "space-y-2 border-l-2 px-3.5 py-3 transition-colors hover:bg-hover/40",
                    isActive ? "border-l-up bg-up/5" : "border-l-transparent"
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-ink">
                          {title}
                        </span>
                        {isActive ? (
                          <Badge variant="up" className="text-[10px]">
                            {isLive ? "实盘运行中" : "模拟盘运行中"}
                          </Badge>
                        ) : isTampered ? (
                          <Badge variant="down" className="text-[10px]">
                            签名异常
                          </Badge>
                        ) : (
                          <Badge variant="muted" className="text-[10px]">
                            备选
                          </Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                        <span>{getBacktestStrategyName(p.strategy)}</span>
                        <span>·</span>
                        <span className="num">{tf}</span>
                        <span>·</span>
                        <span className="num">{formatTime(p.createdAtTs)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                    {ret !== null ? (
                      <span className={cn("num font-semibold", pnlColorClass(ret))}>
                        收益 {formatPct(ret)}
                      </span>
                    ) : null}
                    {dd !== null ? (
                      <span className="num text-down">
                        回撤 -{Math.abs(dd).toFixed(2)}%
                      </span>
                    ) : null}
                    {wr !== null ? (
                      <span className="num text-muted">胜率 {wr.toFixed(1)}%</span>
                    ) : null}
                  </div>

                  <div className="flex items-center justify-end gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => onPreviewProfile(p)}
                    >
                      <Play className="h-3 w-3" /> 主图预览
                    </Button>
                    {!isActive && !isTampered ? (
                      <Button
                        type="button"
                        size="xs"
                        variant={isLive ? "warn" : "default"}
                        loading={busyId === p.profileId}
                        onClick={() => {
                          if (isLive) setConfirmLiveProfile(p);
                          else void doActivate(p);
                        }}
                      >
                        <Rocket className="h-3 w-3" /> 启用
                      </Button>
                    ) : null}
                    <Tooltip content={isActive ? "运行中的方案不可删除" : "删除方案"}>
                      <span className="inline-flex">
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          disabled={isActive || busyId === p.profileId}
                          aria-label="删除方案"
                          className="h-6 w-6 text-muted hover:bg-down/10 hover:text-down disabled:opacity-35"
                          onClick={() => setPendingDeleteProfile(p)}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </span>
                    </Tooltip>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmActionDialog
        open={confirmLiveProfile !== null}
        onOpenChange={(o) => !o && setConfirmLiveProfile(null)}
        tone="warn"
        title="确认将此方案启用到实盘 (LIVE)？"
        description="确认后会立即切换实盘策略参数（存在活跃持仓时会被安全拦截）。"
        summary={
          confirmLiveProfile ? (
            <div className="text-xs font-medium text-ink">
              {getPresetTitle(confirmLiveProfile)}
            </div>
          ) : undefined
        }
        confirmText="确认启用到实盘"
        loading={confirmLiveProfile !== null && busyId === confirmLiveProfile.profileId}
        onConfirm={() => confirmLiveProfile && void doActivate(confirmLiveProfile)}
      />

      <ConfirmActionDialog
        open={pendingDeleteProfile !== null}
        onOpenChange={(o) => !o && setPendingDeleteProfile(null)}
        tone="danger"
        title="确认删除该策略方案？"
        description="删除后不可恢复。"
        summary={
          pendingDeleteProfile ? (
            <div className="text-xs font-medium text-ink">
              {getPresetTitle(pendingDeleteProfile)}
            </div>
          ) : undefined
        }
        confirmText="确认删除"
        loading={pendingDeleteProfile !== null && busyId === pendingDeleteProfile.profileId}
        onConfirm={() => void doDelete()}
      />
    </div>
  );
}
