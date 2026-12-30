import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import {
  Bot,
  FileBarChart2,
  History,
  Play,
  Plus,
  X,
} from "lucide-react";
import {
  HoldoutVaultSection,
  StrategyProfilesSection,
} from "@/components/optimizer/DriftStatusPanel";
import { OptimizerSessionsList } from "@/components/optimizer/OptimizerSessionsDrawer";
import { ReportAttributionTab } from "@/components/optimizer/report/ReportAttributionTab";
import { ReportOverviewSection } from "@/components/optimizer/report/ReportOverviewSection";
import { ReportPlateauTab } from "@/components/optimizer/report/ReportPlateauTab";
import { ReportTradesTab } from "@/components/optimizer/report/ReportTradesTab";
import { ReportWfaTab } from "@/components/optimizer/report/ReportWfaTab";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip } from "@/components/ui/tooltip";
import {
  useOptimizerStore,
  type ReportDrawerTab,
  type RightPanelMode,
} from "@/stores/useOptimizerStore";
import type {
  OptimizerSessionDetail,
  OptimizerSessionSummary,
  StrategyProfile,
} from "@/types/optimizer";

export function AntiOverfitReportDrawer({
  detail,
  isLoading,
  sessions,
  activeSessionId,
  hasActiveThread,
  profiles,
  unsealing,
  activatingId,
  onSelectSession,
  onLinkToThread,
  onReuseConfig,
  onDeleteSession,
  onOpenCreateModal,
  onUnseal,
  onActivateProfile,
  onAskAudit,
  onApplyToBacktest,
  onBacktestProfile,
  runtimeRiskConfig,
}: {
  detail: OptimizerSessionDetail | null;
  isLoading: boolean;
  sessions: OptimizerSessionSummary[];
  activeSessionId: string | null;
  hasActiveThread: boolean;
  profiles: StrategyProfile[];
  unsealing: boolean;
  activatingId: string | null;
  onSelectSession: (sessionId: string) => void;
  onLinkToThread: (sessionId: string) => void;
  onReuseConfig: (sessionId: string) => void;
  onDeleteSession: (session: OptimizerSessionSummary) => void;
  onOpenCreateModal: () => void;
  onUnseal: () => Promise<boolean> | void;
  onActivateProfile: (profileId: string) => Promise<boolean> | void;
  onAskAudit: (sessionId: string) => void;
  onApplyToBacktest?: (detail: OptimizerSessionDetail, symbol?: string) => void;
  onBacktestProfile?: (profile: StrategyProfile) => void;
  runtimeRiskConfig?: Record<string, number>;
}) {
  const mode = useOptimizerStore((s) => s.rightPanelMode);
  const setRightPanelMode = useOptimizerStore((s) => s.setRightPanelMode);
  const tab = useOptimizerStore((s) => s.reportDrawerTab);
  const closeReportDrawer = useOptimizerStore((s) => s.closeReportDrawer);
  const setReportDrawerTab = useOptimizerStore((s) => s.setReportDrawerTab);

  const [scrollViewportHeight, setScrollViewportHeight] = useState(0);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const tabsSectionRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollTopRef = useRef<number | null>(null);

  useEffect(() => {
    if (mode !== "report") return;
    const el = scrollContainerRef.current;
    if (!el) return;
    const update = () => setScrollViewportHeight(el.clientHeight);
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, [mode]);

  useEffect(() => {
    pendingScrollTopRef.current = null;
  }, [activeSessionId]);

  const captureTabScrollTarget = useCallback(() => {
    const scroller = scrollContainerRef.current;
    const tabsEl = tabsSectionRef.current;
    if (!scroller || !tabsEl) {
      pendingScrollTopRef.current = null;
      return;
    }
    const tabsTop =
      tabsEl.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop;
    pendingScrollTopRef.current =
      scroller.scrollTop > tabsTop
        ? Math.max(0, Math.round(tabsTop))
        : scroller.scrollTop;
  }, []);

  const handleTabMouseDown = useCallback(
    (e: MouseEvent<HTMLButtonElement>, nextTab: ReportDrawerTab) => {
      if (e.button === 0 && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        if (nextTab !== tab) captureTabScrollTarget();
        e.currentTarget.focus({ preventScroll: true });
        if (nextTab !== tab) setReportDrawerTab(nextTab);
      }
    },
    [captureTabScrollTarget, setReportDrawerTab, tab]
  );

  const handleTabChange = useCallback(
    (nextValue: string) => {
      const nextTab = nextValue as ReportDrawerTab;
      if (nextTab === tab) return;
      if (pendingScrollTopRef.current === null) captureTabScrollTarget();
      setReportDrawerTab(nextTab);
    },
    [captureTabScrollTarget, setReportDrawerTab, tab]
  );

  useLayoutEffect(() => {
    const target = pendingScrollTopRef.current;
    if (target === null) return;
    const scroller = scrollContainerRef.current;
    pendingScrollTopRef.current = null;
    if (!scroller) return;
    scroller.scrollTop = target;
    const rafId = window.requestAnimationFrame(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = target;
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [tab]);

  const tabPanelMinHeight =
    scrollViewportHeight > 0 ? Math.max(240, scrollViewportHeight - 56) : undefined;

  const best = detail?.bestTrial ?? null;
  const canUnseal =
    detail?.status === "GATE_PASSED" && detail?.holdoutAudit?.status === "SEALED";
  const lossCount = (detail?.worstTrades ?? []).filter((t) => t.netPnl < 0).length;
  const winCount = (detail?.bestTrades ?? []).filter((t) => t.netPnl > 0).length;
  const tradesCount = best?.oosMetrics?.closedTrades ?? lossCount + winCount;

  const earlyStopNotice = (() => {
    if (!detail || detail.status === "RUNNING") return null;
    const ranRounds = detail.rounds?.length ?? 0;
    if (ranRounds >= detail.maxRounds) return null;
    if (detail.status === "CANCELED") {
      return {
        shortLabel: "已手动取消",
        text: "任务已手动取消，未执行后续轮次",
      };
    }
    return {
      shortLabel: "收敛/停滞提前结束",
      text: `触发搜索收敛或停滞保护，共完成 ${ranRounds}/${detail.maxRounds} 轮`,
    };
  })();

  return (
    <aside
      aria-label="右侧分析与实验工作栏"
      className="inspector-container flex h-full w-full flex-col overflow-hidden bg-canvas"
    >
      <header className="flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-line bg-panel px-2.5">
        <SegmentedControl<RightPanelMode>
          size="sm"
          className="inspector-header-seg min-w-0 shrink"
          aria-label="切换右侧工作栏视图"
          value={mode}
          onValueChange={setRightPanelMode}
          options={[
            {
              value: "report",
              label: (
                <span className="inline-flex items-center gap-1">
                  <FileBarChart2 className="h-3.5 w-3.5" />
                  防过拟合报告
                </span>
              ),
            },
            {
              value: "sessions",
              label: (
                <span className="inline-flex items-center gap-1">
                  <History className="h-3.5 w-3.5" />
                  实验记录
                  <span className="num text-[10.5px] opacity-75">({sessions.length})</span>
                </span>
              ),
            },
          ]}
        />

        <div className="flex shrink-0 items-center gap-1.5">
          {mode === "report" && detail && best?.params && onApplyToBacktest ? (
            <Tooltip content="将最优参数一键配置到回测界面并立即回测">
              <Button
                size="xs"
                variant="outline"
                onClick={() => onApplyToBacktest(detail)}
              >
                <Play className="h-3.5 w-3.5" />
                <span className="inspector-ai-label">一键回测</span>
              </Button>
            </Tooltip>
          ) : null}

          {mode === "report" && detail ? (
            <Tooltip content="将此会话发给左侧 AI 审计">
              <Button
                size="xs"
                variant="secondary"
                onClick={() => onAskAudit(detail.sessionId)}
              >
                <Bot className="h-3.5 w-3.5" />
                <span className="inspector-ai-label">问 AI</span>
              </Button>
            </Tooltip>
          ) : null}

          <Tooltip content="关闭右侧工作栏">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="关闭右侧工作栏"
              onClick={closeReportDrawer}
            >
              <X className="h-4 w-4" />
            </Button>
          </Tooltip>
        </div>
      </header>

      {mode === "sessions" ? (
        <OptimizerSessionsList
          sessions={sessions}
          linkedSessionId={activeSessionId}
          hasActiveThread={hasActiveThread}
          onSelectSession={(sid) => {
            onSelectSession(sid);
            setRightPanelMode("report");
          }}
          onLinkToThread={onLinkToThread}
          onReuseConfig={onReuseConfig}
          onDeleteSession={onDeleteSession}
        />
      ) : (
        <div
          ref={scrollContainerRef}
          className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-3 [overflow-anchor:none]"
        >
          {isLoading ? (
            <div className="space-y-3 py-6">
              <div className="h-10 animate-pulse rounded-lg bg-panel" />
              <div className="inspector-grid-kpi">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-20 animate-pulse rounded-lg bg-panel" />
                ))}
              </div>
              <div className="h-52 animate-pulse rounded-lg bg-panel" />
            </div>
          ) : !detail ? (
            <div className="flex h-full min-h-[300px] flex-col items-center justify-center px-4 text-center">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-panel text-muted">
                <FileBarChart2 className="h-5 w-5" />
              </div>
              <div className="text-sm font-medium text-ink">尚未选择优化实验</div>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setRightPanelMode("sessions")}
                >
                  <History className="h-3.5 w-3.5" /> 浏览实验记录
                </Button>
                <Button size="sm" onClick={onOpenCreateModal}>
                  <Plus className="h-3.5 w-3.5" /> 新建任务
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <ReportOverviewSection
                detail={detail}
                earlyStopText={earlyStopNotice?.text ?? null}
              />

              <div ref={tabsSectionRef}>
                <Tabs value={tab} onValueChange={handleTabChange} className="w-full">
                  <div className="sticky top-0 z-10 -mx-4 overflow-x-auto border-b border-line bg-canvas/95 px-4 backdrop-blur-sm scrollbar-none">
                    <TabsList className="w-full justify-start border-b-0">
                      <TabsTrigger
                        value="wfa"
                        onMouseDown={(e) => handleTabMouseDown(e, "wfa")}
                        className="gap-1 whitespace-nowrap px-2 py-2 text-xs"
                      >
                        WFA 演进
                      </TabsTrigger>
                      <TabsTrigger
                        value="plateau"
                        onMouseDown={(e) => handleTabMouseDown(e, "plateau")}
                        className="gap-1 whitespace-nowrap px-2 py-2 text-xs"
                      >
                        参数高原
                      </TabsTrigger>
                      <TabsTrigger
                        value="attribution"
                        onMouseDown={(e) => handleTabMouseDown(e, "attribution")}
                        className="gap-1 whitespace-nowrap px-2 py-2 text-xs"
                      >
                        归因拆解
                      </TabsTrigger>
                      <TabsTrigger
                        value="trades"
                        onMouseDown={(e) => handleTabMouseDown(e, "trades")}
                        className="gap-1 whitespace-nowrap px-2 py-2 text-xs"
                      >
                        <span>交易明细</span>
                        {tradesCount > 0 ? (
                          <span className="num rounded bg-elevated px-1 py-0 text-[10px] text-muted">
                            {tradesCount}
                          </span>
                        ) : null}
                      </TabsTrigger>
                      <TabsTrigger
                        value="vault"
                        onMouseDown={(e) => handleTabMouseDown(e, "vault")}
                        className="gap-1 whitespace-nowrap px-2 py-2 text-xs"
                      >
                        <span>盲测与参数包</span>
                        {canUnseal ? (
                          <Tooltip content="可解封盲测锁箱">
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" />
                          </Tooltip>
                        ) : null}
                      </TabsTrigger>
                    </TabsList>
                  </div>

                  <div
                    style={
                      tabPanelMinHeight ? { minHeight: tabPanelMinHeight } : undefined
                    }
                  >
                    <TabsContent value="wfa">
                      <ReportWfaTab
                        detail={detail}
                        earlyStopLabel={earlyStopNotice?.shortLabel}
                      />
                    </TabsContent>

                    <TabsContent value="plateau">
                      <ReportPlateauTab detail={detail} />
                    </TabsContent>

                    <TabsContent value="attribution">
                      <ReportAttributionTab
                        detail={detail}
                        onBacktestSymbol={
                          best?.params && onApplyToBacktest
                            ? (sym) => onApplyToBacktest(detail, sym)
                            : undefined
                        }
                      />
                    </TabsContent>

                    <TabsContent value="trades">
                      <ReportTradesTab detail={detail} />
                    </TabsContent>

                    <TabsContent value="vault" className="mt-4 space-y-4">
                      <HoldoutVaultSection
                        detail={detail}
                        unsealing={unsealing}
                        onUnseal={onUnseal}
                      />
                      <StrategyProfilesSection
                        profiles={profiles}
                        activatingId={activatingId}
                        onActivateProfile={onActivateProfile}
                        onBacktestProfile={onBacktestProfile}
                        runtimeRiskConfig={runtimeRiskConfig}
                      />
                    </TabsContent>
                  </div>
                </Tabs>
              </div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
