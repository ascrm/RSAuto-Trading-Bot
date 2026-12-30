import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { CopyPlus, Link2, Loader2, Search, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Tooltip } from "@/components/ui/tooltip";
import { useOptimizerStore } from "@/stores/useOptimizerStore";
import type { OptimizerSessionSummary } from "@/types/optimizer";
import { cn } from "@/utils/cn";
import { formatStrategyName, formatTime } from "@/utils/format";

type StatusFilter = "ALL" | "RUNNING" | "PASSED" | "FAILED";

const STATUS_BADGE: Record<
  string,
  { label: string; variant: "default" | "up" | "down" | "warn" }
> = {
  RUNNING: { label: "运行中", variant: "default" },
  GATE_PASSED: { label: "门禁通过", variant: "up" },
  GATE_FAILED: { label: "未通过", variant: "down" },
  PROMOTED: { label: "已签发", variant: "up" },
  HOLDOUT_FAILED: { label: "盲测淘汰", variant: "down" },
  CANCELED: { label: "已取消", variant: "warn" },
  FAILED: { label: "失败", variant: "down" },
};

export interface OptimizerSessionsListProps {
  sessions: OptimizerSessionSummary[];
  linkedSessionId: string | null;
  hasActiveThread?: boolean;
  onSelectSession: (sessionId: string) => void;
  onLinkToThread: (sessionId: string) => void;
  onReuseConfig: (sessionId: string) => void;
  onDeleteSession: (session: OptimizerSessionSummary) => void;
}

export function OptimizerSessionsList({
  sessions,
  linkedSessionId,
  onSelectSession,
  onLinkToThread,
  onReuseConfig,
  onDeleteSession,
}: OptimizerSessionsListProps) {
  const liveProgressBySession = useOptimizerStore((s) => s.liveProgressBySession);

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("ALL");
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [query, filter]);

  const filtered = useMemo(() => {
    const kw = query.trim().toLowerCase();
    return sessions.filter((s) => {
      const liveRunning = liveProgressBySession[s.sessionId]?.status === "RUNNING";
      const effStatus = liveRunning ? "RUNNING" : s.status;
      if (filter === "RUNNING" && effStatus !== "RUNNING") return false;
      if (filter === "PASSED" && effStatus !== "GATE_PASSED" && effStatus !== "PROMOTED") {
        return false;
      }
      if (
        filter === "FAILED" &&
        effStatus !== "GATE_FAILED" &&
        effStatus !== "HOLDOUT_FAILED" &&
        effStatus !== "FAILED" &&
        effStatus !== "CANCELED"
      ) {
        return false;
      }
      if (!kw) return true;
      return (
        s.sessionId.toLowerCase().includes(kw) ||
        s.symbols.some((sym) => sym.toLowerCase().includes(kw))
      );
    });
  }, [sessions, query, filter, liveProgressBySession]);

  const virtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 86,
    overscan: 8,
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-panel">
      <div className="shrink-0 space-y-2 border-b border-line bg-panel px-3 py-2.5">
        <Input
          size="sm"
          prefix={<Search className="h-3.5 w-3.5" />}
          clearable
          onClear={() => setQuery("")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="按会话 ID 或币种筛选…"
        />
        <SegmentedControl<StatusFilter>
          fullWidth
          size="xs"
          aria-label="按实验状态筛选"
          value={filter}
          onValueChange={setFilter}
          options={[
            { value: "ALL", label: "全部" },
            { value: "RUNNING", label: "运行中" },
            { value: "PASSED", label: "已通过" },
            { value: "FAILED", label: "未通过" },
          ]}
        />
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        {filtered.length === 0 ? (
          <div className="py-16 text-center text-xs text-muted">
            {sessions.length === 0 ? "暂无优化实验记录" : "无匹配的实验记录"}
          </div>
        ) : (
          <div
            style={{ height: `${virtualizer.getTotalSize()}px` }}
            className="relative w-full"
          >
            {virtualizer.getVirtualItems().map((vRow) => {
              const item = filtered[vRow.index];
              if (!item) return null;
              const live = liveProgressBySession[item.sessionId];
              const effStatus = live?.status === "RUNNING" ? "RUNNING" : item.status;
              const badge = STATUS_BADGE[effStatus] ?? {
                label: effStatus,
                variant: "default" as const,
              };
              const isLinked = linkedSessionId === item.sessionId;
              const isRunning = effStatus === "RUNNING";
              return (
                <div
                  key={item.sessionId}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: `${vRow.size}px`,
                    transform: `translateY(${vRow.start}px)`,
                  }}
                >
                  <Tooltip content="点击查看评估报告" side="left" delayMs={600}>
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => onSelectSession(item.sessionId)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onSelectSession(item.sessionId);
                        }
                      }}
                      className={cn(
                        "flex h-full cursor-pointer flex-col justify-between border-b border-l-2 border-b-line/60 px-3.5 py-2.5 text-left transition-colors hover:bg-hover/45 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent/60",
                        isLinked ? "border-l-accent bg-accent/10" : "border-l-transparent"
                      )}
                    >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-xs font-semibold text-ink">
                        {item.sessionId}
                      </span>
                      <Badge variant={badge.variant} className="shrink-0 text-[10px]">
                        {isRunning ? <Loader2 className="mr-0.5 h-2.5 w-2.5 animate-spin" /> : null}
                        {badge.label}
                      </Badge>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                      <span className="truncate">
                        {formatStrategyName(item.strategy)} · {item.symbols.length} 币种 · {item.timeframe} ·{" "}
                        <span className={cn("num", isRunning && "text-accent-soft")}>
                          {isRunning && live
                            ? `运行 ${live.progress}%`
                            : item.bestScore !== null && item.bestScore !== undefined
                              ? `分 ${item.bestScore.toFixed(3)}`
                              : "--"}
                        </span>
                      </span>
                      <span className="num shrink-0">{formatTime(item.createdAtTs)}</span>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-[10px] font-medium text-accent-soft">
                        {isLinked ? "当前对话已关联" : ""}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Tooltip
                          content={
                            isLinked
                              ? "已关联当前对话（点击重新发送关联卡片）"
                              : "关联到当前对话"
                          }
                        >
                          <button
                            type="button"
                            aria-label="关联到当前对话"
                            onClick={(e) => {
                              e.stopPropagation();
                              onLinkToThread(item.sessionId);
                            }}
                            className={cn(
                              "inline-flex h-6 w-6 items-center justify-center rounded border transition-colors",
                              isLinked
                                ? "border-accent/55 bg-accent/15 text-accent-soft hover:bg-accent/25"
                                : "border-line bg-control text-muted hover:border-accent/50 hover:text-accent-soft"
                            )}
                          >
                            <Link2 className="h-3.5 w-3.5" />
                          </button>
                        </Tooltip>
                        <Tooltip content="复用此实验配置新建任务">
                          <button
                            type="button"
                            aria-label="复用配置"
                            onClick={(e) => {
                              e.stopPropagation();
                              onReuseConfig(item.sessionId);
                            }}
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-line bg-control text-muted transition-colors hover:border-line-strong hover:text-ink"
                          >
                            <CopyPlus className="h-3.5 w-3.5" />
                          </button>
                        </Tooltip>
                        <Tooltip
                          content={
                            isRunning
                              ? "任务运行中，请先取消后再删除"
                              : "删除此优化实验记录"
                          }
                        >
                          <span className="inline-flex">
                            <button
                              type="button"
                              disabled={isRunning}
                              aria-label="删除实验记录"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteSession(item);
                              }}
                              className="inline-flex h-6 w-6 items-center justify-center rounded border border-line bg-control text-muted transition-colors hover:border-down/50 hover:bg-down/10 hover:text-down disabled:pointer-events-none disabled:opacity-40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </span>
                        </Tooltip>
                      </div>
                    </div>
                  </div>
                  </Tooltip>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export const OptimizerSessionsDrawer = OptimizerSessionsList;
