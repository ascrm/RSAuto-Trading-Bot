import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Loader2,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
} from "lucide-react";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useOptimizerStore } from "@/stores/useOptimizerStore";
import type { AgentChatThread } from "@/types/agent";
import type { OptimizerSessionSummary, SearchSpaceOverride } from "@/types/optimizer";
import { cn } from "@/utils/cn";
import { formatStrategyName } from "@/utils/format";
import { formatTime } from "@/utils/format";
import { isImeComposing } from "@/utils/keyboard";

const LEFT_WIDTH_KEY = "quant_opt_left_width";
const RIGHT_WIDTH_KEY = "quant_opt_right_width";
const ACTIVE_THREAD_KEY = "quant_opt_active_thread_id";
const DEFAULT_LEFT_WIDTH = 256;
const MIN_LEFT_WIDTH = 200;
const MAX_LEFT_WIDTH = 360;
const DEFAULT_RIGHT_WIDTH = 520;
const MIN_RIGHT_WIDTH = 360;
const MAX_RIGHT_WIDTH = 860;
const MIN_CENTER_WIDTH = 380;
const NARROW_MUTUAL_EXCLUSION_WIDTH = 1040;

function readStoredWidth(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, Math.round(parsed)));
  } catch {
    return fallback;
  }
}

function writeStoredWidth(key: string, value: number): void {
  try {
    window.localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // 忽略本地存储写入异常
  }
}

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

function groupThreadsByDate(
  threads: AgentChatThread[]
): Array<{ label: string; items: AgentChatThread[] }> {
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const sevenDaysAgo = startOfToday - 6 * 24 * 3600 * 1000;

  const today: AgentChatThread[] = [];
  const last7: AgentChatThread[] = [];
  const earlier: AgentChatThread[] = [];

  for (const t of threads) {
    const ts = t.updatedAtTs || t.createdAtTs || 0;
    if (ts >= startOfToday) {
      today.push(t);
    } else if (ts >= sevenDaysAgo) {
      last7.push(t);
    } else {
      earlier.push(t);
    }
  }

  return [
    { label: "今天", items: today },
    { label: "近 7 天", items: last7 },
    { label: "更早", items: earlier },
  ].filter((g) => g.items.length > 0);
}

export function OptimizerPage() {
  const queryClient = useQueryClient();

  const activeSessionId = useOptimizerStore((s) => s.activeSessionId);
  const reportSessionId = useOptimizerStore((s) => s.reportSessionId);
  const liveProgressBySession = useOptimizerStore((s) => s.liveProgressBySession);
  const rightPanelOpen = useOptimizerStore((s) => s.rightPanelOpen);
  const setActiveSessionId = useOptimizerStore((s) => s.setActiveSessionId);
  const setReportSessionId = useOptimizerStore((s) => s.setReportSessionId);
  const viewedSessionId = reportSessionId ?? activeSessionId;
  const clearLiveProgress = useOptimizerStore((s) => s.clearLiveProgress);
  const toggleRightPanel = useOptimizerStore((s) => s.toggleRightPanel);
  const openDriftModal = useOptimizerStore((s) => s.openDriftModal);
  const openCreateModal = useOptimizerStore((s) => s.openCreateModal);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [threadSearch, setThreadSearch] = useState("");
  const [preferredLeftWidth, setPreferredLeftWidth] = useState(() =>
    readStoredWidth(LEFT_WIDTH_KEY, DEFAULT_LEFT_WIDTH, MIN_LEFT_WIDTH, MAX_LEFT_WIDTH)
  );
  const [preferredRightWidth, setPreferredRightWidth] = useState(() =>
    readStoredWidth(
      RIGHT_WIDTH_KEY,
      DEFAULT_RIGHT_WIDTH,
      MIN_RIGHT_WIDTH,
      MAX_RIGHT_WIDTH
    )
  );
  const [containerWidth, setContainerWidth] = useState(0);
  const [resizingSide, setResizingSide] = useState<"left" | "right" | null>(null);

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

  // 由偏好宽度和容器宽动态派生有效渲染宽度，窗口放大后自动恢复偏好宽
  const { effectiveLeftWidth, effectiveRightWidth } = useMemo(() => {
    let effLeft = preferredLeftWidth;
    let effRight = preferredRightWidth;
    if (containerWidth <= 0) {
      return { effectiveLeftWidth: effLeft, effectiveRightWidth: effRight };
    }
    const curLeft = sidebarOpen ? effLeft : 0;
    const curRight = rightPanelOpen ? effRight : 0;
    let overflow = curLeft + curRight + MIN_CENTER_WIDTH - containerWidth;
    if (overflow > 0 && rightPanelOpen) {
      const nextRight = Math.max(MIN_RIGHT_WIDTH, effRight - overflow);
      overflow -= effRight - nextRight;
      effRight = nextRight;
    }
    if (overflow > 0 && sidebarOpen) {
      const nextLeft = Math.max(MIN_LEFT_WIDTH, effLeft - overflow);
      effLeft = nextLeft;
    }
    return { effectiveLeftWidth: effLeft, effectiveRightWidth: effRight };
  }, [preferredLeftWidth, preferredRightWidth, containerWidth, sidebarOpen, rightPanelOpen]);

  const effectiveLeftWidthRef = useRef(effectiveLeftWidth);
  const effectiveRightWidthRef = useRef(effectiveRightWidth);
  const sidebarOpenRef = useRef(sidebarOpen);
  const rightPanelOpenRef = useRef(rightPanelOpen);

  useEffect(() => {
    effectiveLeftWidthRef.current = effectiveLeftWidth;
  }, [effectiveLeftWidth]);
  useEffect(() => {
    effectiveRightWidthRef.current = effectiveRightWidth;
  }, [effectiveRightWidth]);
  useEffect(() => {
    sidebarOpenRef.current = sidebarOpen;
  }, [sidebarOpen]);
  useEffect(() => {
    rightPanelOpenRef.current = rightPanelOpen;
  }, [rightPanelOpen]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setContainerWidth(el.getBoundingClientRect().width);
    const obs = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      setContainerWidth(entry.contentRect.width);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // 窄视口（<1040px）同时展开三栏会裁切右侧工作栏，自动互斥收起左侧对话栏
  useEffect(() => {
    if (containerWidth > 0 && containerWidth < NARROW_MUTUAL_EXCLUSION_WIDTH && sidebarOpen && rightPanelOpen) {
      setSidebarOpen(false);
    }
  }, [containerWidth, sidebarOpen, rightPanelOpen]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  useEffect(() => {
    if (searchOpen) {
      const timer = window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 40);
      return () => window.clearTimeout(timer);
    }
  }, [searchOpen]);

  const startResize = (side: "left" | "right", e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCleanupRef.current?.();

    const startX = e.clientX;
    const startLeft = effectiveLeftWidthRef.current;
    const startRight = effectiveRightWidthRef.current;
    const cw = containerRef.current?.getBoundingClientRect().width ?? 1440;

    setResizingSide(side);
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    let latestValue = side === "left" ? startLeft : startRight;

    const handleMove = (ev: PointerEvent) => {
      const delta = ev.clientX - startX;
      if (side === "left") {
        const reservedRight = rightPanelOpenRef.current ? effectiveRightWidthRef.current : 0;
        const maxLeft = Math.max(
          MIN_LEFT_WIDTH,
          Math.min(MAX_LEFT_WIDTH, cw - MIN_CENTER_WIDTH - reservedRight)
        );
        latestValue = Math.round(Math.min(maxLeft, Math.max(MIN_LEFT_WIDTH, startLeft + delta)));
        setPreferredLeftWidth(latestValue);
      } else {
        const reservedLeft = sidebarOpenRef.current ? effectiveLeftWidthRef.current : 0;
        const maxRight = Math.max(
          MIN_RIGHT_WIDTH,
          Math.min(MAX_RIGHT_WIDTH, cw - MIN_CENTER_WIDTH - reservedLeft)
        );
        latestValue = Math.round(
          Math.min(maxRight, Math.max(MIN_RIGHT_WIDTH, startRight - delta))
        );
        setPreferredRightWidth(latestValue);
      }
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      setResizingSide(null);
      dragCleanupRef.current = null;
    };

    const handleUp = () => {
      writeStoredWidth(
        side === "left" ? LEFT_WIDTH_KEY : RIGHT_WIDTH_KEY,
        latestValue
      );
      cleanup();
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
  };

  const resetPanelWidth = (side: "left" | "right") => {
    const cw = containerRef.current?.getBoundingClientRect().width ?? 1440;
    if (side === "left") {
      const reservedRight = rightPanelOpenRef.current ? effectiveRightWidthRef.current : 0;
      const maxLeft = Math.max(
        MIN_LEFT_WIDTH,
        Math.min(MAX_LEFT_WIDTH, cw - MIN_CENTER_WIDTH - reservedRight)
      );
      const next = Math.min(DEFAULT_LEFT_WIDTH, maxLeft);
      setPreferredLeftWidth(next);
      writeStoredWidth(LEFT_WIDTH_KEY, next);
    } else {
      const reservedLeft = sidebarOpenRef.current ? effectiveLeftWidthRef.current : 0;
      const maxRight = Math.max(
        MIN_RIGHT_WIDTH,
        Math.min(MAX_RIGHT_WIDTH, cw - MIN_CENTER_WIDTH - reservedLeft)
      );
      const next = Math.min(DEFAULT_RIGHT_WIDTH, maxRight);
      setPreferredRightWidth(next);
      writeStoredWidth(RIGHT_WIDTH_KEY, next);
    }
  };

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

  // 首次加载线程列表后校验并恢复上次打开的对话，缺失或已删除时回退到最近一条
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

  const filteredThreads = useMemo(() => {
    const kw = threadSearch.trim().toLowerCase();
    if (!kw) return threads;
    return threads.filter((t) => t.title.toLowerCase().includes(kw));
  }, [threads, threadSearch]);

  const groupedThreads = useMemo(
    () => groupThreadsByDate(filteredThreads),
    [filteredThreads]
  );

  const selectedSession = useMemo(
    () => sessions.find((s) => s.sessionId === activeSessionId) ?? null,
    [sessions, activeSessionId]
  );

  const driftLevel = String(driftQuery.data?.level ?? "NORMAL");
  const driftMeta = DRIFT_LEVEL_META[driftLevel] ?? {
    label: driftLevel,
    variant: "up" as const,
  };
  const driftAbnormal = driftLevel !== "NORMAL";

  const renderSessionSubMeta = (s: OptimizerSessionSummary): string => {
    const live = liveProgressBySession[s.sessionId];
    if (live?.status === "RUNNING") {
      return `运行 ${live.progress}%`;
    }
    if (s.status === "RUNNING") {
      return `运行 ${s.liveProgress?.progress ?? 0}%`;
    }
    const scoreText =
      s.bestScore !== null && s.bestScore !== undefined
        ? s.bestScore.toFixed(3)
        : "--";
    return `${s.symbols.length}币 · ${scoreText}`;
  };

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
    if (syncReport) {
      setReportSessionId(nextId);
    }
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
        useAi: cfg.useAi !== false,
        enableShort: cfg.enableShort !== false,
        initialUsdt: Number(cfg.initialUsdt ?? 500),
        searchSpaceOverride:
          (cfg.searchSpaceOverride as SearchSpaceOverride | undefined) ?? undefined,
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
      if (reportSessionId === sid) {
        setReportSessionId(null);
      }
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

  const hasActiveFilter = threadSearch.trim().length > 0;
  const selectedStatus = selectedSession
    ? liveProgressBySession[selectedSession.sessionId]?.status === "RUNNING"
      ? "RUNNING"
      : selectedSession.status
    : null;

  return (
    <div
      ref={containerRef}
      className="flex h-full min-h-0 w-full overflow-hidden bg-canvas text-ink"
    >
      {/* 左侧对话栏（常驻 DOM，收起时宽过渡到 0 防文字折行抖动） */}
      <div
        aria-hidden={!sidebarOpen}
        inert={!sidebarOpen}
        style={{ width: sidebarOpen ? effectiveLeftWidth : 0 }}
        className={cn(
          "relative flex h-full shrink-0 overflow-hidden bg-panel",
          sidebarOpen ? "border-r border-line opacity-100" : "pointer-events-none border-r-0 opacity-0",
          resizingSide === null && "transition-[width,opacity] duration-200 ease-out"
        )}
      >
        <aside
          style={{ width: effectiveLeftWidth }}
          className="flex h-full shrink-0 flex-col bg-panel"
        >
          <div className="flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-line px-2.5">
            <Button
              size="sm"
              variant="secondary"
              className="h-8 flex-1 justify-start px-2.5 text-xs"
              onClick={handleNewThread}
            >
              <Plus className="h-3.5 w-3.5 shrink-0" /> 新建对话
            </Button>

            <button
              type="button"
              aria-label="搜索对话"
              title={searchOpen ? "收起搜索" : "搜索对话"}
              onClick={() => setSearchOpen((o) => !o)}
              className={cn(
                "relative flex h-8 w-8 shrink-0 items-center justify-center rounded-md border transition-colors",
                searchOpen
                  ? "border-accent/50 bg-accent/15 text-accent-soft"
                  : "border-transparent text-muted hover:bg-hover hover:text-ink"
              )}
            >
              <Search className="h-4 w-4" />
              {!searchOpen && hasActiveFilter ? (
                <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-accent" />
              ) : null}
            </button>

            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 shrink-0"
              title="收起对话栏"
              aria-label="收起对话栏"
              onClick={() => setSidebarOpen(false)}
            >
              <PanelLeftClose className="h-4 w-4" />
            </Button>
          </div>

          {/* 滑出式搜索输入框 */}
          <div
            className={cn(
              "grid shrink-0 transition-[grid-template-rows,opacity] duration-200 ease-out",
              searchOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
            )}
          >
            <div className="overflow-hidden">
              <div className="border-b border-line/70 px-2.5 py-2">
                <Input
                  ref={searchInputRef}
                  size="sm"
                  prefix={<Search className="h-3.5 w-3.5" />}
                  clearable
                  onClear={() => setThreadSearch("")}
                  value={threadSearch}
                  onChange={(e) => setThreadSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      if (threadSearch) {
                        setThreadSearch("");
                      } else {
                        setSearchOpen(false);
                      }
                    }
                  }}
                  placeholder="搜索历史对话…"
                />
              </div>
            </div>
          </div>

          {/* 按时间分组的线程列表 */}
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 pt-1">
            {groupedThreads.length === 0 ? (
              <div className="py-12 text-center text-[11.5px] text-muted">
                {threads.length === 0 ? "暂无历史对话" : "无匹配对话"}
              </div>
            ) : (
              groupedThreads.map((group) => (
                <div key={group.label} className="mb-1.5">
                  <div className="px-2 pb-1 pt-2 text-[11px] font-medium text-muted/75">
                    {group.label}
                  </div>
                  <div className="space-y-0.5">
                    {group.items.map((t) => {
                      const isSelected = activeThreadId === t.threadId;
                      const isEditing = editingThreadId === t.threadId;
                      const linkedSid =
                        typeof t.context?.activeSessionId === "string"
                          ? t.context.activeSessionId.trim()
                          : "";
                      return (
                        <div
                          key={t.threadId}
                          onClick={() => !isEditing && handleSelectThread(t.threadId)}
                          onDoubleClick={() => handleStartRename(t.threadId, t.title)}
                          className={cn(
                            "group flex cursor-pointer items-center justify-between gap-1.5 rounded-md border-l-2 py-2 pl-2 pr-2 text-xs transition-colors",
                            isSelected
                              ? "border-l-accent bg-accent/15 text-ink"
                              : "border-l-transparent text-muted hover:bg-hover/60 hover:text-ink"
                          )}
                        >
                          {isEditing ? (
                            <Input
                              size="sm"
                              autoFocus
                              value={editingTitle}
                              onChange={(e) => setEditingTitle(e.target.value)}
                              onBlur={() => void handleCommitRename()}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && !isImeComposing(e)) {
                                  e.preventDefault();
                                  void handleCommitRename();
                                }
                                if (e.key === "Escape") {
                                  e.stopPropagation();
                                  setEditingThreadId(null);
                                }
                              }}
                              className="h-6 border-accent px-1.5 text-xs"
                            />
                          ) : (
                            <>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <MessageSquare className="h-3 w-3 shrink-0 opacity-70" />
                                  <span className="truncate font-medium">{t.title}</span>
                                </div>
                                <div className="mt-0.5 flex items-center gap-1.5 pl-[18px] text-[10px] text-muted/75">
                                  {linkedSid ? (
                                    <span className="num rounded bg-elevated px-1 py-0 text-accent-soft/90">
                                      #{linkedSid.slice(-6)}
                                    </span>
                                  ) : (
                                    <span className="num">{formatTime(t.updatedAtTs)}</span>
                                  )}
                                </div>
                              </div>
                              <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                                <button
                                  type="button"
                                  aria-label="重命名对话"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleStartRename(t.threadId, t.title);
                                  }}
                                  className="rounded p-1 hover:bg-control hover:text-ink"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  aria-label="删除对话"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPendingDeleteThread(t);
                                  }}
                                  className="rounded p-1 hover:bg-down/20 hover:text-down"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>

      {/* 左侧拖拽调宽手柄 */}
      {sidebarOpen ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整左侧对话栏宽度"
          title="拖拽调整宽度，双击恢复默认"
          onPointerDown={(e) => startResize("left", e)}
          onDoubleClick={() => resetPanelWidth("left")}
          className="relative z-20 w-0 shrink-0 select-none"
        >
          <div className="group absolute inset-y-0 -left-1 flex w-2 cursor-col-resize items-stretch justify-center">
            <div
              className={cn(
                "w-[2px] transition-colors",
                resizingSide === "left"
                  ? "bg-accent/90"
                  : "bg-transparent group-hover:bg-accent/65"
              )}
            />
          </div>
        </div>
      ) : null}

      {/* 中间对话主舞台 */}
      <main
        style={{ minWidth: MIN_CENTER_WIDTH }}
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        {/* 48px 精简规范顶栏（所有控件统一 h-8） */}
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line bg-panel px-3">
          {/* 左侧上下文锚点 */}
          <div className="flex min-w-0 items-center gap-2">
            {!sidebarOpen ? (
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8 shrink-0"
                title="展开对话栏"
                aria-label="展开对话栏"
                onClick={() => {
                  if (containerWidth > 0 && containerWidth < NARROW_MUTUAL_EXCLUSION_WIDTH) {
                    useOptimizerStore.getState().setRightPanelOpen(false);
                  }
                  setSidebarOpen(true);
                }}
              >
                <PanelLeftOpen className="h-4 w-4" />
              </Button>
            ) : null}

            <div className="w-[220px] min-w-[160px] sm:w-[260px]">
              <Select
                value={activeSessionId ?? "__none__"}
                onValueChange={(v) => void handleSwitchLinkedSession(v)}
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

          {/* 右侧 3 组精简动作 */}
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => openDriftModal("drift")}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors",
                driftLevel === "PAUSED"
                  ? "border-down/50 bg-down/15 text-down hover:bg-down/20"
                  : driftAbnormal
                    ? "border-warn/50 bg-warn/15 text-warn hover:bg-warn/20"
                    : "border-line bg-elevated/60 text-ink hover:border-line-strong"
              )}
              title="查看实盘退化监控、参数包、S1 全量参数与硬风控红线"
            >
              {driftAbnormal ? (
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-up" />
              )}
              <span className="whitespace-nowrap">
                {driftAbnormal ? driftMeta.label : "状态正常"}
              </span>
            </button>

            <Button
              size="sm"
              className="h-8 px-2.5 text-xs"
              onClick={() => openCreateModal(null)}
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">新建任务</span>
            </Button>

            <button
              type="button"
              onClick={() => {
                if (!rightPanelOpen && containerWidth > 0 && containerWidth < NARROW_MUTUAL_EXCLUSION_WIDTH) {
                  setSidebarOpen(false);
                }
                toggleRightPanel();
              }}
              aria-label={rightPanelOpen ? "关闭右侧工作栏" : "打开右侧工作栏"}
              title={rightPanelOpen ? "关闭右侧工作栏" : "打开右侧工作栏（报告 / 实验记录）"}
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
          </div>
        </header>

        {/* 紧凑单行运行中状态条（底边 2px 进度轨） */}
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
                  onClick={() => setConfirmCancelId(runningProgress.sessionId)}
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

        {/* 流式对话主舞台 */}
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

      {/* 右侧拖拽调宽手柄 */}
      {rightPanelOpen ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整右侧工作栏宽度"
          title="拖拽调整宽度，双击恢复默认"
          onPointerDown={(e) => startResize("right", e)}
          onDoubleClick={() => resetPanelWidth("right")}
          className="relative z-20 w-0 shrink-0 select-none"
        >
          <div className="group absolute inset-y-0 -left-1 flex w-2 cursor-col-resize items-stretch justify-center">
            <div
              className={cn(
                "w-[2px] transition-colors",
                resizingSide === "right"
                  ? "bg-accent/90"
                  : "bg-transparent group-hover:bg-accent/65"
              )}
            />
          </div>
        </div>
      ) : null}

      {/* 右侧平级工作栏（无遮罩，常驻 DOM 平滑伸缩） */}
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
          />
        </div>
      </div>

      {/* 系统状态与风控中心弹窗（四 Tab：退化监控 / 参数包 / S1 参数与引擎规格 / 硬风控红线） */}
      <DriftAndProfilesModal
        drift={driftQuery.data}
        profiles={profilesQuery.data ?? []}
        meta={metaQuery.data}
        lockedRiskInvariants={metaQuery.data?.lockedRiskInvariants ?? {}}
        resettingDrift={resettingDrift}
        activatingId={activatingId}
        onResetDrift={handleResetDrift}
        onActivateProfile={handleActivateProfile}
      />

      {/* 新建 / 微调优化任务弹窗 */}
      <CreateOptimizerModal
        meta={metaQuery.data}
        threadId={activeThreadId}
        onLaunched={(sid) => {
          setActiveSessionId(sid);
          setReportSessionId(sid);
        }}
      />

      {/* 删除优化实验记录二次确认弹窗 */}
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

      {/* 取消运行中任务确认弹窗 */}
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

      {/* 删除历史对话确认弹窗 */}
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
