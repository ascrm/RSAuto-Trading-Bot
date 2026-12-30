import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  activateStrategyProfile,
  cancelOptimizerSession,
  deleteAgentThread,
  deleteOptimizerSession,
  fetchAgentThreads,
  fetchDriftStatus,
  fetchOptimizerMeta,
  fetchOptimizerSessionDetail,
  fetchOptimizerSessions,
  fetchStrategyProfiles,
  linkSessionToThread,
  resetDriftStatus,
  unsealOptimizerHoldout,
  updateAgentThread,
} from "@/api/endpoints";
import { AgentWorkspace } from "@/components/agent/AgentWorkspace";
import { AntiOverfitReportDrawer } from "@/components/optimizer/AntiOverfitReportDrawer";
import { ConfirmActionDialog } from "@/components/optimizer/ConfirmActionDialog";
import { CreateOptimizerModal } from "@/components/optimizer/CreateOptimizerModal";
import { DriftAndProfilesModal } from "@/components/optimizer/DriftAndProfilesModal";
import { DRIFT_LEVEL_META } from "@/components/optimizer/DriftStatusPanel";
import { OptimizerThreadsSidebar } from "@/components/optimizer/OptimizerThreadsSidebar";
import { OptimizerTopBar } from "@/components/optimizer/OptimizerTopBar";
import { PanelEdgeHandle } from "@/components/ui/resize-handle";
import { useResizableSidebars } from "@/hooks/useResizableSidebars";
import { useOptimizerStore } from "@/stores/useOptimizerStore";
import type { AgentChatThread } from "@/types/agent";
import type {
  OptimizerSessionDetail,
  OptimizerSessionSummary,
  S1FixedParamsOverride,
  SearchSpaceOverride,
  SessionRiskOverride,
  StrategyProfile,
} from "@/types/optimizer";
import { cn } from "@/utils/cn";
import { formatStrategyName } from "@/utils/format";
import {
  applyOptimizerSessionToBacktest,
  applyProfileToBacktest,
} from "@/utils/optimizerToBacktest";

const ACTIVE_THREAD_KEY = "quant_opt_active_thread_id";
const LEFT_BOUNDS = { defaultWidth: 256, minWidth: 200, maxWidth: 360 };
const RIGHT_BOUNDS = { defaultWidth: 520, minWidth: 360, maxWidth: 860 };
const MIN_CENTER_WIDTH = 380;
const NARROW_MUTUAL_EXCLUSION_WIDTH = 1040;

function readStoredThreadId(): string | null {
  try {
    const raw = window.localStorage.getItem(ACTIVE_THREAD_KEY)?.trim();
    return raw ? raw : null;
  } catch {
    return null;
  }
}

function writeStoredThreadId(threadId: string | null): void {
  try {
    if (threadId && threadId.trim()) {
      window.localStorage.setItem(ACTIVE_THREAD_KEY, threadId.trim());
    } else {
      window.localStorage.removeItem(ACTIVE_THREAD_KEY);
    }
  } catch {
    // 忽略本地存储写入异常
  }
}

export function OptimizerPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const activeSessionId = useOptimizerStore((s) => s.activeSessionId);
  const reportSessionId = useOptimizerStore((s) => s.reportSessionId);
  const liveProgressBySession = useOptimizerStore((s) => s.liveProgressBySession);
  const rightPanelOpen = useOptimizerStore((s) => s.rightPanelOpen);
  const setActiveSessionId = useOptimizerStore((s) => s.setActiveSessionId);
  const setReportSessionId = useOptimizerStore((s) => s.setReportSessionId);
  const setDriftModalOpen = useOptimizerStore((s) => s.setDriftModalOpen);
  const viewedSessionId = reportSessionId ?? activeSessionId;
  const clearLiveProgress = useOptimizerStore((s) => s.clearLiveProgress);
  const toggleRightPanel = useOptimizerStore((s) => s.toggleRightPanel);
  const openDriftModal = useOptimizerStore((s) => s.openDriftModal);
  const openCreateModal = useOptimizerStore((s) => s.openCreateModal);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [threadSearch, setThreadSearch] = useState("");
  const [activeThreadId, setActiveThreadId] = useState<string | null>(() =>
    readStoredThreadId()
  );
  const threadRestoreHandledRef = useRef(false);
  const sessionInitRef = useRef(false);
  const [editingThreadId, setEditingThreadId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);

  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [canceling, setCanceling] = useState(false);
  const [pendingDeleteSession, setPendingDeleteSession] =
    useState<OptimizerSessionSummary | null>(null);
  const [deletingSession, setDeletingSession] = useState(false);
  const [pendingDeleteThread, setPendingDeleteThread] =
    useState<AgentChatThread | null>(null);
  const [deletingThread, setDeletingThread] = useState(false);
  const [unsealing, setUnsealing] = useState(false);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [resettingDrift, setResettingDrift] = useState(false);

  const handleAutoCollapseLeft = useCallback(() => {
    setSidebarOpen(false);
  }, []);

  const {
    containerRef,
    containerWidth,
    resizingSide,
    effectiveLeftWidth,
    effectiveRightWidth,
    startResize,
    resetPanelWidth,
  } = useResizableSidebars({
    leftOpen: sidebarOpen,
    rightOpen: rightPanelOpen,
    onAutoCollapseLeft: handleAutoCollapseLeft,
    leftStorageKey: "quant_opt_left_width",
    rightStorageKey: "quant_opt_right_width",
    leftBounds: LEFT_BOUNDS,
    rightBounds: RIGHT_BOUNDS,
    minCenterWidth: MIN_CENTER_WIDTH,
    narrowBreakpoint: NARROW_MUTUAL_EXCLUSION_WIDTH,
  });

  const metaQuery = useQuery({
    queryKey: ["optimizer-meta"],
    queryFn: fetchOptimizerMeta,
    staleTime: 60_000,
  });

  const threadsQuery = useQuery({
    queryKey: ["agent-threads"],
    queryFn: fetchAgentThreads,
  });

  const sessionsQuery = useQuery({
    queryKey: ["optimizer-sessions"],
    queryFn: fetchOptimizerSessions,
    refetchInterval: 15_000,
  });

  const detailQuery = useQuery({
    queryKey: ["optimizer-detail", viewedSessionId],
    queryFn: () => fetchOptimizerSessionDetail(viewedSessionId as string),
    enabled: Boolean(viewedSessionId) && rightPanelOpen,
    refetchInterval: (q) =>
      rightPanelOpen && q.state.data?.status === "RUNNING" ? 4000 : false,
  });

  const profilesQuery = useQuery({
    queryKey: ["optimizer-profiles"],
    queryFn: fetchStrategyProfiles,
  });

  const driftQuery = useQuery({
    queryKey: ["drift-status"],
    queryFn: fetchDriftStatus,
    refetchInterval: false,
    staleTime: 30_000,
  });

  const sessions = useMemo(() => sessionsQuery.data ?? [], [sessionsQuery.data]);
  const threads = useMemo(() => threadsQuery.data ?? [], [threadsQuery.data]);

  useEffect(() => {
    if (threadRestoreHandledRef.current) return;
    if (!threadsQuery.isSuccess || threadsQuery.isFetching) return;
    threadRestoreHandledRef.current = true;

    const matched = activeThreadId
      ? threads.find((t) => t.threadId === activeThreadId) ?? null
      : null;
    if (matched) {
      const ctxSid = matched.context?.activeSessionId;
      if (!activeSessionId && typeof ctxSid === "string" && ctxSid.trim()) {
        setActiveSessionId(ctxSid);
      }
      return;
    }

    const fallbackThread = threads[0] ?? null;
    const fallbackTid = fallbackThread?.threadId ?? null;
    setActiveThreadId(fallbackTid);
    writeStoredThreadId(fallbackTid);
    const ctxSid = fallbackThread?.context?.activeSessionId;
    if (!activeSessionId && typeof ctxSid === "string" && ctxSid.trim()) {
      setActiveSessionId(ctxSid);
    }
  }, [
    threadsQuery.isSuccess,
    threadsQuery.isFetching,
    threads,
    activeThreadId,
    activeSessionId,
    setActiveSessionId,
  ]);

  useEffect(() => {
    if (sessionInitRef.current) return;
    if (activeSessionId) {
      sessionInitRef.current = true;
      return;
    }
    if (sessions.length > 0) {
      sessionInitRef.current = true;
      const running = sessions.find((s) => s.status === "RUNNING");
      setActiveSessionId((running ?? sessions[0]).sessionId);
    }
  }, [activeSessionId, sessions, setActiveSessionId]);

  const runningProgress = useMemo(() => {
    const liveValues = Object.values(liveProgressBySession).filter(
      (p) => p.status === "RUNNING"
    );
    if (liveValues.length > 0) return liveValues[0];
    const fromSessions = sessions.find((s) => s.status === "RUNNING");
    if (fromSessions) {
      return (
        fromSessions.liveProgress ?? {
          sessionId: fromSessions.sessionId,
          status: "RUNNING" as const,
          roundIndex: fromSessions.currentRound,
          maxRounds: fromSessions.maxRounds,
          progress: 12,
          stage: "优化任务运行中...",
          bestScore: fromSessions.bestScore,
        }
      );
    }
    return null;
  }, [liveProgressBySession, sessions]);

  const driftLevel = String(driftQuery.data?.level ?? "NORMAL");
  const driftMeta = DRIFT_LEVEL_META[driftLevel] ?? {
    label: driftLevel,
    variant: "up" as const,
  };
  const driftAbnormal = driftLevel !== "NORMAL";

  const handleSelectThread = (tid: string) => {
    threadRestoreHandledRef.current = true;
    setActiveThreadId(tid);
    writeStoredThreadId(tid);
    const t = threads.find((item) => item.threadId === tid);
    const ctxSid = t?.context?.activeSessionId;
    if (typeof ctxSid === "string" && ctxSid.trim()) {
      setActiveSessionId(ctxSid);
    }
  };

  const handleNewThread = () => {
    threadRestoreHandledRef.current = true;
    setActiveThreadId(null);
    setEditingThreadId(null);
  };

  const handleStartRename = (tid: string, curTitle: string) => {
    setEditingThreadId(tid);
    setEditingTitle(curTitle);
  };

  const handleCommitRename = async () => {
    const tid = editingThreadId;
    const clean = editingTitle.trim();
    setEditingThreadId(null);
    if (!tid || !clean) return;
    try {
      await updateAgentThread(tid, { title: clean });
      void queryClient.invalidateQueries({ queryKey: ["agent-threads"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "重命名对话失败");
    }
  };

  const handleConfirmDeleteThread = async () => {
    if (!pendingDeleteThread) return;
    const tid = pendingDeleteThread.threadId;
    setDeletingThread(true);
    try {
      await deleteAgentThread(tid);
      const nextTid = threads.find((t) => t.threadId !== tid)?.threadId ?? null;
      if (activeThreadId === tid) {
        threadRestoreHandledRef.current = true;
        setActiveThreadId(nextTid);
        writeStoredThreadId(nextTid);
      } else if (readStoredThreadId() === tid) {
        writeStoredThreadId(nextTid);
      }
      setPendingDeleteThread(null);
      void queryClient.invalidateQueries({ queryKey: ["agent-threads"] });
      toast.info("已删除对话线程");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "删除对话失败");
    } finally {
      setDeletingThread(false);
    }
  };

  const handleSwitchLinkedSession = async (sessionId: string, syncReport = true) => {
    const nextId = sessionId === "__none__" ? null : sessionId;
    setActiveSessionId(nextId);
    if (syncReport) setReportSessionId(nextId);
    if (activeThreadId) {
      try {
        await updateAgentThread(activeThreadId, {
          context: { activeSessionId: nextId },
        });
        void queryClient.invalidateQueries({ queryKey: ["agent-threads"] });
      } catch {
        // 忽略上下文回写非致命失败
      }
    }
  };

  const handleLinkSessionWithCard = async (sessionId: string) => {
    if (!activeThreadId) {
      setActiveSessionId(sessionId);
      return;
    }
    try {
      await linkSessionToThread(activeThreadId, {
        sessionId,
        appendCard: true,
        cardType: "session_linked",
        summary: `已将优化会话 ${sessionId} 关联到当前对话`,
      });
      setActiveSessionId(sessionId);
      void queryClient.invalidateQueries({ queryKey: ["agent-threads"] });
      void queryClient.invalidateQueries({
        queryKey: ["agent-messages", activeThreadId],
      });
      toast.success(`已关联 ${sessionId}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "关联会话失败");
    }
  };

  const handleReuseConfig = async (sessionId: string) => {
    try {
      const detail = await fetchOptimizerSessionDetail(sessionId);
      const cfg = detail.config ?? {};
      openCreateModal({
        title: `复用配置 (${sessionId.slice(-6)})`,
        timeframe: detail.timeframe || "1h",
        symbols: detail.symbols,
        lookbackMonths: Number(cfg.lookbackMonths ?? 12),
        maxRounds: Number(cfg.maxRounds ?? 3),
        trialsPerRound: Number(cfg.trialsPerRound ?? 20),
        isDays: Number(cfg.isDays ?? 90),
        oosDays: Number(cfg.oosDays ?? 30),
        embargoDays: Number(cfg.embargoDays ?? 0),
        minOosTrades: Number(cfg.minOosTrades ?? 80),
        enableShort: cfg.enableShort !== false,
        initialUsdt: Number(cfg.initialUsdt ?? 500),
        searchSpaceOverride:
          (cfg.searchSpaceOverride as SearchSpaceOverride | undefined) ?? undefined,
        riskOverride: (cfg.riskOverride as SessionRiskOverride | undefined) ?? undefined,
        fixedParamsOverride:
          (cfg.fixedParamsOverride as S1FixedParamsOverride | undefined) ?? undefined,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "读取会话配置失败");
    }
  };

  const handleConfirmCancel = async () => {
    if (!confirmCancelId) return;
    const targetId = confirmCancelId;
    setCanceling(true);
    try {
      await cancelOptimizerSession(targetId);
      clearLiveProgress(targetId);
      setConfirmCancelId(null);
      toast.info(`已取消优化会话 ${targetId}`);
      void queryClient.invalidateQueries({ queryKey: ["optimizer-sessions"] });
      void queryClient.invalidateQueries({
        queryKey: ["optimizer-detail", targetId],
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "取消任务失败");
    } finally {
      setCanceling(false);
    }
  };

  const handleConfirmDeleteSession = async () => {
    if (!pendingDeleteSession) return;
    const sid = pendingDeleteSession.sessionId;
    setDeletingSession(true);
    try {
      await deleteOptimizerSession(sid);
      clearLiveProgress(sid);
      if (reportSessionId === sid) setReportSessionId(null);
      if (activeSessionId === sid) {
        await handleSwitchLinkedSession("__none__", false);
      }
      setPendingDeleteSession(null);
      queryClient.removeQueries({ queryKey: ["optimizer-detail", sid] });
      void queryClient.invalidateQueries({ queryKey: ["optimizer-sessions"] });
      toast.info(`已删除优化实验 ${sid}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "删除优化实验失败");
    } finally {
      setDeletingSession(false);
    }
  };

  const handleUnsealHoldout = async (): Promise<boolean> => {
    if (!viewedSessionId) return false;
    setUnsealing(true);
    try {
      const res = await unsealOptimizerHoldout(viewedSessionId);
      toast[res.passed ? "success" : "warning"](
        res.passed
          ? "盲测通过，已签发候选策略参数包"
          : "盲测未达标，已淘汰该候选方案"
      );
      void queryClient.invalidateQueries({ queryKey: ["optimizer-sessions"] });
      void queryClient.invalidateQueries({
        queryKey: ["optimizer-detail", viewedSessionId],
      });
      void queryClient.invalidateQueries({ queryKey: ["optimizer-profiles"] });
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "盲测解封失败");
      return false;
    } finally {
      setUnsealing(false);
    }
  };

  const handleActivateProfile = async (profileId: string): Promise<boolean> => {
    setActivatingId(profileId);
    try {
      const res = await activateStrategyProfile(profileId);
      if (res.engineSynced) toast.success(`已激活参数包 ${profileId}`);
      else toast.warning(res.syncWarning || "参数包已写入配置，但未实时通知引擎");
      void queryClient.invalidateQueries({ queryKey: ["optimizer-profiles"] });
      void queryClient.invalidateQueries({ queryKey: ["optimizer-meta"] });
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      void queryClient.invalidateQueries({
        queryKey: ["optimizer-detail", viewedSessionId],
      });
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "激活参数包失败");
      return false;
    } finally {
      setActivatingId(null);
    }
  };

  const handleResetDrift = async (): Promise<boolean> => {
    setResettingDrift(true);
    try {
      await resetDriftStatus();
      toast.success("已重置实盘退化监控为正常 (L0)");
      void queryClient.invalidateQueries({ queryKey: ["drift-status"] });
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "重置退化状态失败");
      return false;
    } finally {
      setResettingDrift(false);
    }
  };

  const handleAskAudit = (sessionId: string) => {
    setActiveSessionId(sessionId);
    setReportSessionId(sessionId);
    setPendingPrompt(
      `请对优化会话 ${sessionId} 做一次完整的反过拟合深度审计（检查 IS/OOS 衰减、高原正期望率、2x 滑点压测、最差亏损单及盲测状态）。`
    );
  };

  const handleApplySessionToBacktest = (
    detail: OptimizerSessionDetail,
    symbol?: string
  ) => {
    const res = applyOptimizerSessionToBacktest(
      detail,
      metaQuery.data?.runtimeRiskConfig,
      symbol
    );
    if (!res.ok) {
      toast.error("当前会话暂无可用最优参数");
      return;
    }
    if (res.autoAdded && res.symbol) {
      toast.info(`已将 ${res.symbol} 加入默认永续自选`);
    }
    navigate("/backtest");
  };

  const handleApplyProfileToBacktest = (profile: StrategyProfile) => {
    const res = applyProfileToBacktest(
      profile,
      metaQuery.data?.runtimeRiskConfig,
      metaQuery.data?.defaultPool
    );
    if (!res.ok) {
      toast.error("该参数包暂无可用参数");
      return;
    }
    if (res.autoAdded && res.symbol) {
      toast.info(`已将 ${res.symbol} 加入默认永续自选`);
    }
    setDriftModalOpen(false);
    navigate("/backtest");
  };

  return (
    <div
      ref={containerRef}
      className="flex h-full min-h-0 w-full overflow-hidden bg-canvas text-ink"
    >
      <div
        aria-hidden={!sidebarOpen}
        inert={!sidebarOpen}
        style={{ width: sidebarOpen ? effectiveLeftWidth : 0 }}
        className={cn(
          "relative flex h-full shrink-0 overflow-hidden bg-panel",
          sidebarOpen
            ? "border-r border-line opacity-100"
            : "pointer-events-none border-r-0 opacity-0",
          resizingSide === null && "transition-[width,opacity] duration-200 ease-out"
        )}
      >
        <OptimizerThreadsSidebar
          width={effectiveLeftWidth}
          threads={threads}
          activeThreadId={activeThreadId}
          searchOpen={searchOpen}
          threadSearch={threadSearch}
          editingThreadId={editingThreadId}
          editingTitle={editingTitle}
          onToggleSearch={() => setSearchOpen((o) => !o)}
          onChangeSearch={setThreadSearch}
          onCloseSearch={() => setSearchOpen(false)}
          onCollapse={() => setSidebarOpen(false)}
          onNewThread={handleNewThread}
          onSelectThread={handleSelectThread}
          onStartRename={handleStartRename}
          onChangeEditingTitle={setEditingTitle}
          onCommitRename={() => void handleCommitRename()}
          onCancelRename={() => setEditingThreadId(null)}
          onRequestDeleteThread={setPendingDeleteThread}
        />
      </div>

      {sidebarOpen ? (
        <PanelEdgeHandle
          side="left"
          active={resizingSide === "left"}
          ariaLabel="调整左侧对话栏宽度"
          onPointerDown={(e) => startResize("left", e)}
          onDoubleClick={() => resetPanelWidth("left")}
        />
      ) : null}

      <main
        style={{ minWidth: MIN_CENTER_WIDTH }}
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        <OptimizerTopBar
          sidebarOpen={sidebarOpen}
          rightPanelOpen={rightPanelOpen}
          sessions={sessions}
          activeSessionId={activeSessionId}
          liveProgressBySession={liveProgressBySession}
          runningProgress={runningProgress}
          driftLevel={driftLevel}
          driftLabel={driftMeta.label}
          driftAbnormal={driftAbnormal}
          onExpandSidebar={() => {
            if (containerWidth > 0 && containerWidth < NARROW_MUTUAL_EXCLUSION_WIDTH) {
              useOptimizerStore.getState().setRightPanelOpen(false);
            }
            setSidebarOpen(true);
          }}
          onSwitchSession={(v) => void handleSwitchLinkedSession(v)}
          onOpenDriftModal={() => openDriftModal("drift")}
          onOpenCreateModal={() => openCreateModal(null)}
          onToggleRightPanel={() => {
            if (
              !rightPanelOpen &&
              containerWidth > 0 &&
              containerWidth < NARROW_MUTUAL_EXCLUSION_WIDTH
            ) {
              setSidebarOpen(false);
            }
            toggleRightPanel();
          }}
          onRequestCancel={(sid) => setConfirmCancelId(sid)}
        />

        <AgentWorkspace
          threadId={activeThreadId}
          activeSessionId={activeSessionId}
          onThreadCreated={(tid) => {
            threadRestoreHandledRef.current = true;
            setActiveThreadId(tid);
            writeStoredThreadId(tid);
          }}
          onClearLinkedSession={() => void handleSwitchLinkedSession("__none__")}
          pendingPrompt={pendingPrompt}
          onConsumePendingPrompt={() => setPendingPrompt(null)}
        />
      </main>

      {rightPanelOpen ? (
        <PanelEdgeHandle
          side="right"
          active={resizingSide === "right"}
          ariaLabel="调整右侧工作栏宽度"
          onPointerDown={(e) => startResize("right", e)}
          onDoubleClick={() => resetPanelWidth("right")}
        />
      ) : null}

      <div
        aria-hidden={!rightPanelOpen}
        inert={!rightPanelOpen}
        style={{ width: rightPanelOpen ? effectiveRightWidth : 0 }}
        className={cn(
          "relative flex h-full shrink-0 overflow-hidden bg-canvas",
          rightPanelOpen
            ? "border-l border-line opacity-100"
            : "pointer-events-none border-l-0 opacity-0",
          resizingSide === null && "transition-[width,opacity] duration-200 ease-out"
        )}
      >
        <div style={{ width: effectiveRightWidth }} className="h-full shrink-0">
          <AntiOverfitReportDrawer
            detail={detailQuery.data ?? null}
            isLoading={Boolean(viewedSessionId && detailQuery.isLoading)}
            sessions={sessions}
            activeSessionId={activeSessionId}
            hasActiveThread={Boolean(activeThreadId)}
            profiles={profilesQuery.data ?? []}
            unsealing={unsealing}
            activatingId={activatingId}
            onSelectSession={(sid) => setReportSessionId(sid)}
            onLinkToThread={(sid) => void handleLinkSessionWithCard(sid)}
            onReuseConfig={(sid) => void handleReuseConfig(sid)}
            onDeleteSession={(s) => setPendingDeleteSession(s)}
            onOpenCreateModal={() => openCreateModal(null)}
            onUnseal={handleUnsealHoldout}
            onActivateProfile={handleActivateProfile}
            onAskAudit={handleAskAudit}
            onApplyToBacktest={handleApplySessionToBacktest}
            onBacktestProfile={handleApplyProfileToBacktest}
            runtimeRiskConfig={metaQuery.data?.runtimeRiskConfig}
          />
        </div>
      </div>

      <DriftAndProfilesModal
        drift={driftQuery.data}
        profiles={profilesQuery.data ?? []}
        meta={metaQuery.data}
        lockedRiskInvariants={metaQuery.data?.lockedRiskInvariants ?? {}}
        resettingDrift={resettingDrift}
        activatingId={activatingId}
        onResetDrift={handleResetDrift}
        onActivateProfile={handleActivateProfile}
        onBacktestProfile={handleApplyProfileToBacktest}
      />

      <CreateOptimizerModal
        meta={metaQuery.data}
        threadId={activeThreadId}
        onLaunched={(sid) => {
          setActiveSessionId(sid);
          setReportSessionId(sid);
        }}
      />

      <ConfirmActionDialog
        open={pendingDeleteSession !== null}
        onOpenChange={(o) => !o && setPendingDeleteSession(null)}
        tone="danger"
        title="确认删除优化实验记录？"
        description="删除后该实验的轮次、候选试验、WFA 折与 OOS 交易明细将被永久清除且不可恢复。已签发的策略参数包及已消费的盲测防重叠审计记录会继续保留。"
        summary={
          pendingDeleteSession ? (
            <div className="space-y-1 text-xs">
              <div className="font-mono font-medium text-ink">
                {pendingDeleteSession.sessionId}
              </div>
              <div className="num text-[11px] text-muted">
                {formatStrategyName(pendingDeleteSession.strategy)} ·{" "}
                {pendingDeleteSession.symbols.length} 币种 ·{" "}
                {pendingDeleteSession.timeframe} · {pendingDeleteSession.status}
              </div>
            </div>
          ) : undefined
        }
        confirmText="确认删除"
        loading={deletingSession}
        onConfirm={() => void handleConfirmDeleteSession()}
      />

      <ConfirmActionDialog
        open={confirmCancelId !== null}
        onOpenChange={(o) => !o && setConfirmCancelId(null)}
        tone="danger"
        title="确认取消当前优化任务？"
        description="取消后任务将停止运行并标记为已取消，已完成轮次仍保留供审计参考。"
        summary={
          confirmCancelId ? (
            <div className="font-mono text-xs text-ink">{confirmCancelId}</div>
          ) : undefined
        }
        confirmText="确认取消"
        cancelText="继续运行"
        loading={canceling}
        onConfirm={() => void handleConfirmCancel()}
      />

      <ConfirmActionDialog
        open={pendingDeleteThread !== null}
        onOpenChange={(o) => !o && setPendingDeleteThread(null)}
        tone="danger"
        title="删除历史对话？"
        description="删除后该对话的全部消息记录将无法恢复，已关联的优化实验记录不受影响。"
        summary={
          pendingDeleteThread ? (
            <div className="truncate font-medium text-ink">
              {pendingDeleteThread.title}
            </div>
          ) : undefined
        }
        confirmText="确认删除"
        loading={deletingThread}
        onConfirm={() => void handleConfirmDeleteThread()}
      />
    </div>
  );
}
