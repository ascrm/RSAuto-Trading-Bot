import {
  Loader2,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Square,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import type { OptimizerProgress, OptimizerSessionSummary } from "@/types/optimizer";
import { cn } from "@/utils/cn";

function shortSessionId(sessionId: string): string {
  if (sessionId.length <= 14) return sessionId;
  return `${sessionId.slice(0, 4)}…${sessionId.slice(-6)}`;
}

function getSessionStatusDotClass(status: string): string {
  switch (status) {
    case "RUNNING":
      return "bg-accent animate-pulse";
    case "GATE_PASSED":
    case "PROMOTED":
      return "bg-up";
    case "CANCELED":
      return "bg-warn";
    case "GATE_FAILED":
    case "HOLDOUT_FAILED":
    case "FAILED":
      return "bg-down";
    default:
      return "bg-muted";
  }
}

export interface OptimizerTopBarProps {
  sidebarOpen: boolean;
  rightPanelOpen: boolean;
  sessions: OptimizerSessionSummary[];
  activeSessionId: string | null;
  liveProgressBySession: Record<string, OptimizerProgress>;
  runningProgress: OptimizerProgress | null;
  driftLevel: string;
  driftLabel: string;
  driftAbnormal: boolean;
  onExpandSidebar: () => void;
  onSwitchSession: (sessionId: string) => void;
  onOpenDriftModal: () => void;
  onOpenCreateModal: () => void;
  onToggleRightPanel: () => void;
  onRequestCancel: (sessionId: string) => void;
}

export function OptimizerTopBar({
  sidebarOpen,
  rightPanelOpen,
  sessions,
  activeSessionId,
  liveProgressBySession,
  runningProgress,
  driftLevel,
  driftLabel,
  driftAbnormal,
  onExpandSidebar,
  onSwitchSession,
  onOpenDriftModal,
  onOpenCreateModal,
  onToggleRightPanel,
  onRequestCancel,
}: OptimizerTopBarProps) {
  const selectedSession =
    sessions.find((s) => s.sessionId === activeSessionId) ?? null;
  const selectedStatus = selectedSession
    ? liveProgressBySession[selectedSession.sessionId]?.status === "RUNNING"
      ? "RUNNING"
      : selectedSession.status
    : null;

  const renderSessionSubMeta = (s: OptimizerSessionSummary): string => {
    const live = liveProgressBySession[s.sessionId];
    if (live?.status === "RUNNING") return `运行 ${live.progress}%`;
    if (s.status === "RUNNING") return `运行 ${s.liveProgress?.progress ?? 0}%`;
    const scoreText =
      s.bestScore !== null && s.bestScore !== undefined
        ? s.bestScore.toFixed(3)
        : "--";
    return `${s.symbols.length}币 · ${scoreText}`;
  };

  return (
    <>
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line bg-panel px-3">
        <div className="flex min-w-0 items-center gap-2">
          {!sidebarOpen ? (
            <Tooltip content="展开对话栏">
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8 shrink-0"
                aria-label="展开对话栏"
                onClick={onExpandSidebar}
              >
                <PanelLeftOpen className="h-4 w-4" />
              </Button>
            </Tooltip>
          ) : null}

          <div className="w-[220px] min-w-[160px] sm:w-[260px]">
            <Select
              value={activeSessionId ?? "__none__"}
              onValueChange={onSwitchSession}
            >
              <SelectTrigger size="sm" className="h-8 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                  {selectedSession && selectedStatus ? (
                    <span
                      className={cn(
                        "h-2 w-2 shrink-0 rounded-full",
                        getSessionStatusDotClass(selectedStatus)
                      )}
                    />
                  ) : null}
                  <SelectValue placeholder="关联优化实验">
                    {selectedSession ? (
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-mono">
                          {shortSessionId(selectedSession.sessionId)}
                        </span>
                        <span className="num hidden shrink-0 text-[10.5px] text-muted sm:inline">
                          {renderSessionSubMeta(selectedSession)}
                        </span>
                      </span>
                    ) : (
                      "未关联实验"
                    )}
                  </SelectValue>
                </div>
              </SelectTrigger>
              <SelectContent className="min-w-[290px]">
                <SelectItem value="__none__">
                  <span className="text-muted">未关联实验</span>
                </SelectItem>
                {sessions.map((s) => {
                  const effStatus =
                    liveProgressBySession[s.sessionId]?.status === "RUNNING"
                      ? "RUNNING"
                      : s.status;
                  return (
                    <SelectItem key={s.sessionId} value={s.sessionId}>
                      <div className="flex w-[240px] items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className={cn(
                              "h-2 w-2 shrink-0 rounded-full",
                              getSessionStatusDotClass(effStatus)
                            )}
                          />
                          <span className="truncate font-mono text-xs">
                            {shortSessionId(s.sessionId)}
                          </span>
                        </span>
                        <span className="num shrink-0 text-[10.5px] text-muted">
                          {renderSessionSubMeta(s)}
                        </span>
                      </div>
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Tooltip content="查看实盘退化监控、参数包、S1 参数与硬风控红线">
            <button
              type="button"
              onClick={onOpenDriftModal}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors",
                driftLevel === "PAUSED"
                  ? "border-down/50 bg-down/15 text-down hover:bg-down/20"
                  : driftAbnormal
                    ? "border-warn/50 bg-warn/15 text-warn hover:bg-warn/20"
                    : "border-line bg-elevated/60 text-ink hover:border-line-strong"
              )}
            >
              {driftAbnormal ? (
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-up" />
              )}
              <span className="whitespace-nowrap">
                {driftAbnormal ? driftLabel : "状态正常"}
              </span>
            </button>
          </Tooltip>

          <Button
            size="sm"
            className="h-8 px-2.5 text-xs"
            onClick={onOpenCreateModal}
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">新建任务</span>
          </Button>

          <Tooltip
            content={rightPanelOpen ? "关闭右侧工作栏" : "打开右侧工作栏（报告 / 实验记录）"}
          >
            <button
              type="button"
              onClick={onToggleRightPanel}
              aria-label={rightPanelOpen ? "关闭右侧工作栏" : "打开右侧工作栏"}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors",
                rightPanelOpen
                  ? "border-accent/50 bg-accent/15 text-accent-soft"
                  : "border-line bg-elevated/60 text-ink hover:border-line-strong"
              )}
            >
              {rightPanelOpen ? (
                <PanelRightClose className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <PanelRightOpen className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="num rounded bg-control/80 px-1 py-0 text-[10.5px] text-muted">
                {sessions.length}
              </span>
            </button>
          </Tooltip>
        </div>
      </header>

      {runningProgress ? (
        <div className="relative h-9 shrink-0 border-b border-accent/25 bg-accent/10 px-3">
          <div className="flex h-full items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2 text-xs">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent-soft" />
              <span className="shrink-0 font-mono font-semibold text-ink">
                {shortSessionId(runningProgress.sessionId)}
              </span>
              <span className="truncate text-muted">{runningProgress.stage}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="num text-[11px] font-semibold text-accent-soft">
                R{runningProgress.roundIndex + 1}/{runningProgress.maxRounds} ·{" "}
                {runningProgress.progress}%
              </span>
              <Button
                size="xs"
                variant="danger"
                className="h-6 px-2 text-[11px]"
                onClick={() => onRequestCancel(runningProgress.sessionId)}
              >
                <Square className="h-2.5 w-2.5 fill-current" /> 取消
              </Button>
            </div>
          </div>
          <div className="absolute inset-x-0 bottom-0 h-[2px] bg-canvas/80">
            <div
              className="h-full bg-accent transition-all duration-300"
              style={{ width: `${Math.max(4, runningProgress.progress)}%` }}
            />
          </div>
        </div>
      ) : null}
    </>
  );
}
