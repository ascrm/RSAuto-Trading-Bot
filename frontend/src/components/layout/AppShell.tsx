import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Bot,
  Clock,
  FlaskConical,
  RefreshCw,
  Settings,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";
import {
  controlStrategy,
  fetchDriftStatus,
  fetchHealth,
  fetchTradingSnapshot,
  fetchWatchlist,
  saveWatchlistGroups,
} from "@/api/endpoints";
import { AgentChatDrawer } from "@/components/agent/AgentChatDrawer";
import { CommandMenu } from "@/components/layout/CommandMenu";
import { KillSwitchModal } from "@/components/layout/KillSwitchModal";
import { ConfirmActionDialog } from "@/components/optimizer/ConfirmActionDialog";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { eventBus } from "@/services/eventBus";
import { switchMockMode } from "@/services/switchMockMode";
import { wsClient } from "@/services/wsClient";
import { isUpstreamDegraded, useMarketStore } from "@/stores/useMarketStore";
import { useAgentChatStore } from "@/stores/useAgentChatStore";
import { useOptimizerStore } from "@/stores/useOptimizerStore";
import { useSystemStore } from "@/stores/useSystemStore";
import { useTradingStore } from "@/stores/useTradingStore";
import { setWatchlistSyncHandler, useWatchlistStore } from "@/stores/useWatchlistStore";
import type { KLineInterval } from "@/types/market";
import { cn } from "@/utils/cn";
import { formatStrategyName, formatTradingMode } from "@/utils/format";

const NAV_ITEMS = [
  { to: "/terminal", label: "盘面", icon: Activity },
  { to: "/backtest", label: "回测", icon: BarChart3 },
  { to: "/optimizer", label: "优化", icon: FlaskConical },
  { to: "/records", label: "账本", icon: BookOpen },
  { to: "/settings", label: "设置", icon: Settings },
];

const INTERVAL_KEYS: Record<string, KLineInterval> = {
  "1": "1m",
  "2": "5m",
  "3": "15m",
  "4": "1h",
  "5": "4h",
  "6": "1d",
  "7": "1w",
  "8": "1M",
};

function playAlertBeep(): void {
  try {
    const AudioCtx = window.AudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.22);
    osc.onended = () => {
      void ctx.close().catch(() => undefined);
    };
  } catch {
    // 忽略浏览器自动播放策略阻止
  }
}

function formatClockDriftShort(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "--";
  const rounded = Math.round(ms);
  const sign = rounded > 0 ? "+" : rounded < 0 ? "-" : "";
  const abs = Math.abs(rounded);
  if (abs >= 10_000) return `${sign}${(abs / 1000).toFixed(0)}s`;
  if (abs >= 1_000) return `${sign}${(abs / 1000).toFixed(1)}s`;
  return `${sign}${abs}ms`;
}

export function AppShell() {
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const mockMode = useSystemStore((s) => s.mockMode);
  const driftQuery = useQuery({
    queryKey: ["drift-status"],
    queryFn: fetchDriftStatus,
    refetchInterval: 60_000,
  });
  const setMockDisconnectMode = useSystemStore((s) => s.setMockDisconnectMode);
  const setSymbolPickerOpen = useSystemStore((s) => s.setSymbolPickerOpen);
  const setCommandOpen = useSystemStore((s) => s.setCommandMenuOpen);
  const setKillOpen = useSystemStore((s) => s.setKillSwitchModalOpen);
  const agentOpen = useAgentChatStore((s) => s.open);
  const toggleAgentOpen = useAgentChatStore((s) => s.toggleOpen);

  const wsStatus = useMarketStore((s) => s.wsStatus);
  const latencyMs = useMarketStore((s) => s.latencyMs);
  const health = useMarketStore((s) => s.health);
  const setIntervalTf = useMarketStore((s) => s.setInterval);
  const setHealth = useMarketStore((s) => s.setHealth);

  const mode = useTradingStore((s) => s.mode);
  const halted = useTradingStore((s) => s.killSwitchState.systemHalted);
  const dailyBreakerActive = useTradingStore((s) => s.killSwitchState.dailyBreakerActive);
  const haltReason = useTradingStore((s) => s.killSwitchState.haltReason);
  const isKillHalted = halted || dailyBreakerActive;
  const applySnapshot = useTradingStore((s) => s.applySnapshot);
  const isOptimizerRoute = location.pathname.startsWith("/optimizer");
  const [resumeConfirmOpen, setResumeConfirmOpen] = useState(false);
  const [resumingHalt, setResumingHalt] = useState(false);

  const handleResumeHalt = async () => {
    setResumingHalt(true);
    try {
      await controlStrategy({ action: "RESUME_HALT" });
      toast.success("已解除系统熔断状态");
      setResumeConfirmOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "解除熔断失败");
    } finally {
      setResumingHalt(false);
    }
  };

  // 注册自选分组的串行化后端同步钩子，并在模式切换时水合对应数据源
  useEffect(() => {
    setWatchlistSyncHandler(async (groups) => {
      try {
        const res = await saveWatchlistGroups(groups);
        if (res.engineSynced === false && res.syncWarning) {
          toast.warning(res.syncWarning);
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "保存自选分组失败", {
          action: {
            label: "重试",
            onClick: () => useWatchlistStore.getState().retrySync(),
          },
        });
        throw err;
      }
    });
    return () => setWatchlistSyncHandler(null);
  }, []);

  useEffect(() => {
    if (mockMode) {
      useWatchlistStore.getState().loadMockCache();
      return;
    }
    void fetchWatchlist()
      .then((res) => {
        if (res.groups && res.groups.length > 0) {
          useWatchlistStore.getState().hydrateGroups(res.groups);
        }
      })
      .catch(() => undefined);
  }, [mockMode]);

  // 全局单例 WS 连接与断线重连快照对齐（切换路由不卸载）
  useEffect(() => {
    const loadSnapshot = () => {
      void fetchTradingSnapshot()
        .then((snap) => {
          applySnapshot(snap);
        })
        .catch(() => undefined);
      void fetchHealth()
        .then((h) => setHealth(h))
        .catch(() => undefined);
    };

    wsClient.setOnReconnect(loadSnapshot);
    wsClient.start();
    wsClient.subscribe(["account", "logs", "backtest", "optimizer"]);
    loadSnapshot();

    const offAlert = eventBus.on("risk:alert", (alert) => {
      if (alert.code === "CLOCK_DRIFT") {
        void fetchHealth()
          .then((h) => setHealth(h))
          .catch(() => undefined);
        return;
      }
      if (alert.code.startsWith("DRIFT_")) {
        void queryClient.invalidateQueries({ queryKey: ["drift-status"] });
      }
      if (alert.level === "CRITICAL") {
        toast.error(`[${alert.code}] ${alert.message}`, { duration: 8000 });
        if (useSystemStore.getState().soundEnabled) {
          playAlertBeep();
        }
      } else if (alert.level === "INFO") {
        toast.success(`[${alert.code}] ${alert.message}`, { duration: 4000 });
      } else {
        toast.warning(`[${alert.code}] ${alert.message}`, { duration: 5000 });
      }
    });

    const offReconnected = eventBus.on("ws:reconnected", () => {
      void queryClient.invalidateQueries({ queryKey: ["klines"] });
      void queryClient.invalidateQueries({ queryKey: ["records-summary"] });
      void queryClient.invalidateQueries({ queryKey: ["optimizer-sessions"] });
    });

    const offOptProgress = eventBus.on("optimizer:progress", (p) => {
      useOptimizerStore.getState().setLiveProgress(p);
      if (p.status !== "RUNNING") {
        void queryClient.invalidateQueries({ queryKey: ["optimizer-sessions"] });
        void queryClient.invalidateQueries({ queryKey: ["optimizer-detail", p.sessionId] });
        if (p.status === "GATE_PASSED") {
          toast.success(`优化会话 ${p.sessionId} 已通过准入门禁，等待人工解封盲测`);
        } else if (p.status === "PROMOTED") {
          toast.success(`优化会话 ${p.sessionId} 盲测通过，已签发候选参数包`);
        } else if (p.status === "FAILED") {
          toast.error(`优化会话 ${p.sessionId} 失败：${p.stage}`);
        }
      }
    });

    const healthTimer = window.setInterval(() => {
      if (document.hidden || useSystemStore.getState().mockMode) return;
      void fetchHealth()
        .then((h) => setHealth(h))
        .catch(() => undefined);
    }, 15_000);

    return () => {
      offAlert();
      offReconnected();
      offOptProgress();
      window.clearInterval(healthTimer);
      wsClient.unsubscribe(["account", "logs", "backtest", "optimizer"]);
      wsClient.stop();
    };
  }, [applySnapshot, queryClient, setHealth]);

  // 全局快捷键：Ctrl/Cmd+K 打开命令面板；盘面 Ctrl/Cmd+P 或 / 打开选币；1-8 切周期
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        if (location.pathname.startsWith("/optimizer")) {
          useOptimizerStore.getState().requestChatFocus();
        } else {
          toggleAgentOpen();
        }
        return;
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "p" &&
        location.pathname.startsWith("/terminal")
      ) {
        e.preventDefault();
        setSymbolPickerOpen(true);
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (location.pathname.startsWith("/terminal")) {
        if (e.key === "/") {
          e.preventDefault();
          setSymbolPickerOpen(true);
          return;
        }
        if (INTERVAL_KEYS[e.key]) {
          setIntervalTf(INTERVAL_KEYS[e.key]);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [location.pathname, setCommandOpen, setIntervalTf, setSymbolPickerOpen, toggleAgentOpen]);

  const wsDotClass =
    wsStatus === "CONNECTED"
      ? "bg-up"
      : wsStatus === "STALE" || wsStatus === "CONNECTING"
        ? "bg-warn"
        : "bg-down";

  const isDegraded = isUpstreamDegraded(wsStatus, health, mockMode);
  const engineOffline = !mockMode && health !== null && !health.engineAlive;

  const modeInfo = formatTradingMode(mode, mockMode);
  const envLabel = modeInfo.badge;

  const envBadgeClass = mockMode
    ? "border-warn/45 bg-warn/15 text-warn"
    : mode === "LIVE"
      ? "border-down bg-down text-white"
      : "border-accent/45 bg-accent/15 text-accent-soft";

  const wsTooltip = [
    wsStatus === "CONNECTED"
      ? `WebSocket 已连接${latencyMs !== null ? ` (${latencyMs}ms)` : ""}`
      : wsStatus === "STALE"
        ? "WebSocket 行情超时"
        : wsStatus === "CONNECTING"
          ? "WebSocket 连接中"
          : "WebSocket 已断开",
    !mockMode && health ? `引擎心跳：${health.engineAlive ? "在线" : "离线"}` : "",
    isKillHalted ? "状态：已熔断停机" : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const wsShortMs =
    wsStatus === "CONNECTED" && latencyMs !== null
      ? `${latencyMs}ms`
      : wsStatus === "CONNECTED"
        ? "OK"
        : "--";

  const clockDriftMs =
    !engineOffline &&
    health !== null &&
    typeof health.clockDriftMs === "number" &&
    Number.isFinite(health.clockDriftMs)
      ? health.clockDriftMs
      : null;
  const absClockDrift = clockDriftMs !== null ? Math.abs(clockDriftMs) : null;
  const clockDriftLevel: "unknown" | "safe" | "moderate" | "danger" =
    absClockDrift === null
      ? "unknown"
      : absClockDrift > 500
        ? "danger"
        : absClockDrift > 200
          ? "moderate"
          : "safe";
  const clockDriftBoxClass =
    clockDriftLevel === "danger"
      ? "border-down/45 bg-down/10 text-down"
      : clockDriftLevel === "moderate"
        ? "border-warn/40 bg-warn/10 text-warn"
        : clockDriftLevel === "safe"
          ? "border-transparent text-up"
          : "border-transparent text-muted";
  const clockDriftSigned =
    clockDriftMs !== null
      ? `${Math.round(clockDriftMs) > 0 ? "+" : ""}${Math.round(clockDriftMs)}ms`
      : null;
  const clockDriftTooltip =
    clockDriftLevel === "danger"
      ? `本机与币安时钟偏移：${clockDriftSigned}（偏移过大 >500ms，可能影响实盘签名，建议校准系统时钟）`
      : clockDriftLevel === "moderate"
        ? `本机与币安时钟偏移：${clockDriftSigned}（偏移适中，200~500ms）`
        : clockDriftLevel === "safe"
          ? `本机与币安时钟偏移：${clockDriftSigned}（安全，≤200ms）`
          : "本机与币安时钟偏移：暂无数据";

  return (
    <div className="flex h-screen w-screen flex-row overflow-hidden bg-canvas text-ink">
      <aside className="flex w-[52px] shrink-0 select-none flex-col items-center justify-between border-r border-line bg-panel py-2.5">
        <div className="flex w-full flex-col items-center gap-3">
          <Tooltip content="QuantTerminal" side="right">
            <div className="flex h-7 w-7 items-center justify-center rounded-md border border-accent/45 bg-accent/15 font-mono text-sm font-bold text-accent-soft">
              Q
            </div>
          </Tooltip>

          <nav className="flex w-full flex-col items-center gap-0.5">
            {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
              <Tooltip key={to} content={label} side="right">
                <NavLink
                  to={to}
                  className={({ isActive }) =>
                    cn(
                      "relative flex w-full flex-col items-center justify-center gap-1 border-l-2 py-2.5 text-[10px] leading-none transition-colors",
                      isActive
                        ? "border-accent bg-accent/10 font-medium text-ink"
                        : "border-transparent text-muted hover:bg-hover/60 hover:text-ink"
                    )
                  }
                >
                  <Icon className="h-[18px] w-[18px]" />
                  <span>{label}</span>
                </NavLink>
              </Tooltip>
            ))}
          </nav>
        </div>

        <div className="flex w-full flex-col items-center gap-2.5 px-1">
          <Tooltip
            content={
              isKillHalted
                ? `${modeInfo.label} · 已熔断停机`
                : `运行模式：${modeInfo.label}`
            }
            side="right"
          >
            <div
              className={cn(
                "relative rounded border px-1 py-0.5 font-mono text-[9px] font-semibold leading-none tracking-tight",
                envBadgeClass,
                isKillHalted ? "ring-1 ring-down ring-offset-1 ring-offset-panel" : ""
              )}
            >
              {envLabel}
            </div>
          </Tooltip>

          <Tooltip content={wsTooltip} side="right">
            <div className="flex flex-col items-center gap-0.5 rounded px-1 py-0.5">
              <span className={cn("h-2 w-2 rounded-full", wsDotClass)} />
              <span
                className={cn(
                  "num text-[9px] leading-none",
                  isDegraded ? "text-warn" : "text-muted"
                )}
              >
                {wsShortMs}
              </span>
            </div>
          </Tooltip>

          <Tooltip content={clockDriftTooltip} side="right" maxWidth={290}>
            <div
              aria-label={clockDriftTooltip}
              className={cn(
                "flex w-full flex-col items-center gap-0.5 rounded border px-0.5 py-1 transition-colors",
                clockDriftBoxClass
              )}
            >
              <Clock className="h-3 w-3 shrink-0" />
              <span className="num max-w-full truncate text-[9px] font-medium leading-none">
                {formatClockDriftShort(clockDriftMs)}
              </span>
            </div>
          </Tooltip>

          <Tooltip
            content={
              isOptimizerRoute
                ? "聚焦优化对话输入框 (Ctrl+J)"
                : "AI 量化审计助手 (Ctrl+J)"
            }
            side="right"
          >
            <button
              type="button"
              onClick={() => {
                if (isOptimizerRoute) {
                  useOptimizerStore.getState().requestChatFocus();
                } else {
                  toggleAgentOpen();
                }
              }}
              aria-label="AI 量化审计助手"
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40",
                agentOpen || isOptimizerRoute
                  ? "border-accent bg-accent/20 text-accent-soft"
                  : "border-line bg-elevated/60 text-muted hover:border-accent/50 hover:text-ink"
              )}
            >
              <Bot className="h-4 w-4" />
            </button>
          </Tooltip>

          <Tooltip content="一键全平并停机" side="right">
            <button
              type="button"
              onClick={() => setKillOpen(true)}
              aria-label="一键全平并停机"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-down/50 bg-down/10 text-down transition-colors hover:bg-down/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-down/40"
            >
              <ShieldAlert className="h-4 w-4" />
            </button>
          </Tooltip>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {isKillHalted ? (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-down/60 bg-down/15 px-4 py-1.5 text-xs text-down">
            <div className="flex min-w-0 items-center gap-2">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate font-medium">
                {halted ? "全局熔断停机已激活，已锁定开仓与策略启动" : "单日亏损熔断已触发，已锁定开仓与策略启动"}
                {haltReason ? ` · ${haltReason}` : ""}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {!location.pathname.startsWith("/terminal") ? (
                <Button
                  variant="outline"
                  size="xs"
                  className="border-down/50 text-down hover:bg-down/15"
                  onClick={() => navigate("/terminal")}
                >
                  前往盘面
                </Button>
              ) : null}
              <Button variant="danger" size="xs" onClick={() => setResumeConfirmOpen(true)}>
                解除熔断
              </Button>
            </div>
          </div>
        ) : null}

        {isDegraded ? (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-warn/40 bg-warn/10 px-4 py-1.5 text-xs text-warn">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {mockMode
                  ? wsStatus === "STALE"
                    ? "Mock 模拟行情超时状态，已锁定开仓与策略启动（点击右侧可恢复）。"
                    : "Mock 模拟断线状态，已锁定开仓（不会自动重连，点击右侧可恢复）。"
                  : engineOffline
                    ? "交易引擎心跳离线或未启动，已自动锁定开仓与策略启动。"
                    : wsStatus === "STALE"
                      ? "行情推送已超时，已自动锁定开仓与策略启动防止盲下。"
                      : "与后端 WebSocket 网关断开连接，已锁定开仓并正在自动重连…"}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {mockMode ? (
                <Button
                  variant="warn"
                  size="xs"
                  onClick={() => {
                    setMockDisconnectMode("ONLINE");
                    toast.success("已恢复 Mock 模拟在线");
                  }}
                >
                  <RefreshCw className="h-3 w-3" /> 恢复模拟在线
                </Button>
              ) : (
                <>
                  <Button variant="warn" size="xs" onClick={() => wsClient.reconnectNow()}>
                    <RefreshCw className="h-3 w-3" /> 立即重连
                  </Button>
                  <Button
                    variant="outline"
                    size="xs"
                    className="border-warn/40 text-warn hover:bg-warn/15"
                    onClick={() => {
                      switchMockMode(true, queryClient);
                      toast.info("已切至本地 Mock 模式，可独立预览全部功能");
                    }}
                  >
                    切换 Mock 演示
                  </Button>
                </>
              )}
            </div>
          </div>
        ) : null}

        {driftQuery.data &&
        (driftQuery.data.level === "REDUCED_RISK" || driftQuery.data.level === "PAUSED") ? (
          <div
            className={cn(
              "flex shrink-0 items-center justify-between gap-2 border-b px-4 py-1.5 text-xs",
              driftQuery.data.level === "PAUSED"
                ? "border-down/50 bg-down/15 text-down"
                : "border-warn/45 bg-warn/10 text-warn"
            )}
          >
            <div className="flex min-w-0 items-center gap-2">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {driftQuery.data.level === "PAUSED"
                  ? `实盘退化触发 L3：已自动暂停 ${formatStrategyName(driftQuery.data.strategy)} 开新仓（保留已有保护单）`
                  : `实盘退化触发 L2：已自动将 ${formatStrategyName(driftQuery.data.strategy)} 风险倍率降至 0.5x`}
                {driftQuery.data.triggers?.[0] ? ` · ${driftQuery.data.triggers[0]}` : ""}
              </span>
            </div>
            <Button
              variant={driftQuery.data.level === "PAUSED" ? "danger" : "warn"}
              size="xs"
              className="shrink-0"
              onClick={() => {
                useOptimizerStore.getState().openDriftModal("drift");
                navigate("/optimizer");
              }}
            >
              查看退化监控
            </Button>
          </div>
        ) : null}

        <div className="flex-1 min-h-0 overflow-hidden">
          <Outlet />
        </div>
      </div>

      <CommandMenu />
      <KillSwitchModal />
      <ConfirmActionDialog
        open={resumeConfirmOpen}
        onOpenChange={setResumeConfirmOpen}
        tone="danger"
        title="确认解除系统熔断？"
        description="解除后将重新开放手动下单与自动策略启动权限，请确认已核查持仓、挂单与触发原因。"
        summary={
          haltReason ? (
            <div className="text-xs text-down">{haltReason}</div>
          ) : undefined
        }
        confirmText="确认解除熔断"
        loading={resumingHalt}
        onConfirm={() => void handleResumeHalt()}
      />
      {!isOptimizerRoute ? <AgentChatDrawer /> : null}
    </div>
  );
}
