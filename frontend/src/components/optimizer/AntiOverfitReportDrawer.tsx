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
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileBarChart2,
  History,
  Plus,
  X,
  XCircle,
} from "lucide-react";
import { AiAuditTimeline } from "@/components/optimizer/AiAuditTimeline";
import {
  HoldoutVaultSection,
  RISK_LABEL_MAP,
  StrategyProfilesSection,
  formatRiskValue,
} from "@/components/optimizer/DriftStatusPanel";
import {
  AttributionCharts,
  PlateauHeatmapCharts,
  WfaEvolutionCharts,
} from "@/components/optimizer/OptimizerCharts";
import { OptimizerSessionsList } from "@/components/optimizer/OptimizerSessionsDrawer";
import {
  S1_ALL_PARAM_META,
  formatS1ParamValue,
} from "@/components/optimizer/s1ParamMeta";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  useOptimizerStore,
  type ReportDrawerTab,
  type RightPanelMode,
} from "@/stores/useOptimizerStore";
import type {
  OptimizerMetrics,
  OptimizerSessionDetail,
  OptimizerSessionSummary,
  StrategyProfile,
} from "@/types/optimizer";
import { cn } from "@/utils/cn";
import {
  formatDuration,
  formatFullTime,
  formatPct,
  formatPrice,
  formatSignedUsdt,
  formatStrategyName,
  pnlColorClass,
} from "@/utils/format";

const SESSION_STATUS_META: Record<
  string,
  { label: string; variant: "default" | "up" | "down" | "warn" }
> = {
  RUNNING: { label: "运行中", variant: "default" },
  GATE_PASSED: { label: "门禁通过", variant: "up" },
  GATE_FAILED: { label: "门禁未通过", variant: "down" },
  PROMOTED: { label: "盲测通过 · 已签发", variant: "up" },
  HOLDOUT_FAILED: { label: "盲测淘汰", variant: "down" },
  CANCELED: { label: "已取消", variant: "warn" },
  FAILED: { label: "运行失败", variant: "down" },
};

const SIDE_LABEL: Record<string, string> = {
  LONG: "做多",
  SHORT: "做空",
};

const REGIME_LABEL: Record<string, string> = {
  UPTREND: "单边上涨",
  DOWNTREND: "单边下跌",
  SIDEWAYS: "横盘震荡",
};

const PARAM_META: Array<{ key: string; label: string }> = [
  { key: "dc_entry_period", label: "DC入场周期" },
  { key: "adx_threshold", label: "ADX阈值" },
  { key: "init_sl_atr_mult", label: "初始止损(ATR)" },
  { key: "trailing_atr_mult", label: "追踪止盈(ATR)" },
];

const METRIC_COMPARE_ROWS: Array<{
  key: keyof OptimizerMetrics;
  label: string;
  format: (v: number | undefined) => string;
}> = [
  { key: "totalReturnPct", label: "总收益率", format: (v) => (v !== undefined ? formatPct(v) : "--") },
  { key: "annualizedReturnPct", label: "年化收益率", format: (v) => (v !== undefined ? formatPct(v) : "--") },
  { key: "calmarRatio", label: "卡尔玛比 (Calmar)", format: (v) => (v !== undefined ? v.toFixed(3) : "--") },
  { key: "sharpeRatio", label: "夏普比 (Sharpe)", format: (v) => (v !== undefined ? v.toFixed(3) : "--") },
  { key: "sortinoRatio", label: "索提诺比 (Sortino)", format: (v) => (v !== undefined ? v.toFixed(3) : "--") },
  { key: "maxDrawdownPct", label: "最大回撤", format: (v) => (v !== undefined ? `${v.toFixed(2)}%` : "--") },
  { key: "winRatePct", label: "胜率", format: (v) => (v !== undefined ? `${v.toFixed(2)}%` : "--") },
  { key: "payoffRatio", label: "盈亏比 (Payoff)", format: (v) => (v !== undefined ? v.toFixed(3) : "--") },
  { key: "profitFactor", label: "Profit Factor", format: (v) => (v !== undefined ? v.toFixed(3) : "--") },
  { key: "expectancyR", label: "单笔期望 R", format: (v) => (v !== undefined ? `${v.toFixed(4)}R` : "--") },
  { key: "stdR", label: "R 标准差", format: (v) => (v !== undefined ? v.toFixed(4) : "--") },
  { key: "tStat", label: "期望 t 检验", format: (v) => (v !== undefined ? `t=${v.toFixed(3)}` : "--") },
  { key: "closedTrades", label: "成交笔数", format: (v) => (v !== undefined ? `${v} 笔` : "--") },
  { key: "maxConsecutiveLosses", label: "最大连亏", format: (v) => (v !== undefined ? `${v} 笔` : "--") },
  { key: "initialUsdt", label: "初始资金", format: (v) => (v !== undefined ? `${v.toFixed(2)} USDT` : "--") },
  { key: "finalEquity", label: "期末净值", format: (v) => (v !== undefined ? `${v.toFixed(2)} USDT` : "--") },
];

const shortDate = (ts: number) => (ts > 0 ? formatFullTime(ts).slice(0, 10) : "--");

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
}) {
  const mode = useOptimizerStore((s) => s.rightPanelMode);
  const setRightPanelMode = useOptimizerStore((s) => s.setRightPanelMode);
  const tab = useOptimizerStore((s) => s.reportDrawerTab);
  const closeReportDrawer = useOptimizerStore((s) => s.closeReportDrawer);
  const setReportDrawerTab = useOptimizerStore((s) => s.setReportDrawerTab);
  const [showPassedChecks, setShowPassedChecks] = useState(false);
  const [showFullMeta, setShowFullMeta] = useState(false);
  const [tradeView, setTradeView] = useState<"loss" | "profit">("loss");
  const [evalMode, setEvalMode] = useState<"cross_fold" | "independent">("cross_fold");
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
    setEvalMode("cross_fold");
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
        if (nextTab !== tab) {
          captureTabScrollTarget();
        }
        e.currentTarget.focus({ preventScroll: true });
        if (nextTab !== tab) {
          setReportDrawerTab(nextTab);
        }
      }
    },
    [captureTabScrollTarget, setReportDrawerTab, tab]
  );

  const handleTabChange = useCallback(
    (nextValue: string) => {
      const nextTab = nextValue as ReportDrawerTab;
      if (nextTab === tab) return;
      if (pendingScrollTopRef.current === null) {
        captureTabScrollTarget();
      }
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
  const haltComparison = best?.stress?.haltModeComparison;
  const crossFoldMode = haltComparison?.crossFoldHalt;
  const indepMode = haltComparison?.perFoldIndependent;
  const hasFullIndep = Boolean(indepMode?.oosMetrics);
  const isIndepView = evalMode === "independent" && hasFullIndep;
  const activeModeLabel = hasFullIndep
    ? isIndepView
      ? "分Fold独立"
      : "模拟实盘"
    : undefined;

  const viewOosMetrics = isIndepView ? indepMode?.oosMetrics : best?.oosMetrics;
  const viewCost = isIndepView ? indepMode?.costBreakdown : best?.costBreakdown;
  const viewStress = isIndepView ? indepMode?.stress : best?.stress;
  const viewRegime = isIndepView
    ? (indepMode?.regimeAttribution ?? [])
    : (best?.regimeAttribution ?? []);
  const viewSymbol = isIndepView
    ? (indepMode?.symbolBreakdown ?? [])
    : (best?.symbolBreakdown ?? []);
  const viewTrial = best
    ? {
        ...best,
        oosMetrics: viewOosMetrics ?? best.oosMetrics,
        costBreakdown: viewCost ?? best.costBreakdown,
        equityCurve: isIndepView
          ? (indepMode?.equityCurve ?? [])
          : best.equityCurve,
      }
    : null;
  const viewFolds = isIndepView && indepMode?.folds?.length
    ? indepMode.folds.map((fi) => {
        const baseFold = (detail?.wfaFolds ?? []).find((wf) => wf.foldIndex === fi.foldIndex);
        return {
          foldIndex: fi.foldIndex,
          isStartMs: fi.isStartMs ?? baseFold?.isStartMs ?? 0,
          isEndMs: fi.isEndMs ?? baseFold?.isEndMs ?? 0,
          oosStartMs: fi.oosStartMs ?? baseFold?.oosStartMs ?? 0,
          oosEndMs: fi.oosEndMs ?? baseFold?.oosEndMs ?? 0,
          isReturnPct: fi.isReturnPct ?? baseFold?.isReturnPct ?? 0,
          oosReturnPct: fi.oosReturnPct,
          oosMaxDdPct: fi.oosMaxDdPct,
          oosTrades: fi.oosTrades,
          oosProfitFactor: fi.oosProfitFactor,
        };
      })
    : (detail?.wfaFolds ?? []);

  const viewGate = isIndepView
    ? (detail?.gateResult?.independentComparison ?? detail?.gateResult)
    : detail?.gateResult;
  const checks = viewGate?.checks ?? [];
  const failedChecks = checks.filter((c) => !c.passed);
  const passedChecks = checks.filter((c) => c.passed);

  const activeParams = detail?.activeS1Params ?? {};
  const stMeta = SESSION_STATUS_META[detail?.status ?? ""] ?? {
    label: detail?.status ?? "--",
    variant: "default" as const,
  };
  const canUnseal =
    detail?.status === "GATE_PASSED" && detail?.holdoutAudit?.status === "SEALED";
  const aiCount = detail?.aiDecisions?.length ?? 0;
  const rawWorstTrades = isIndepView
    ? (detail?.independentWorstTrades ?? [])
    : (detail?.worstTrades ?? []);
  const rawBestTrades = isIndepView
    ? (detail?.independentBestTrades ?? [])
    : (detail?.bestTrades ?? []);
  const lossTrades = rawWorstTrades.filter((t) => t.net_pnl < 0);
  const winTrades = rawBestTrades.filter((t) => t.net_pnl > 0);
  const activeTrades = tradeView === "loss" ? lossTrades : winTrades;
  const oosClosedTrades = viewOosMetrics?.closedTrades;
  const isClosedTrades = best?.isMetrics?.closedTrades;
  const winRatePct = viewOosMetrics?.winRatePct;
  const cost = viewCost;
  const feeCost = cost ? -Math.abs(cost.feeUsdt) : null;
  const slippageCost = cost ? -Math.abs(cost.slippageUsdt) : null;
  const fundingNet = cost ? cost.fundingNetUsdt : null;
  const feeAndSlippage =
    feeCost !== null && slippageCost !== null ? feeCost + slippageCost : null;
  const totalFrictionUsdt =
    feeAndSlippage !== null && fundingNet !== null
      ? feeAndSlippage + fundingNet
      : null;
  const avgFrictionUsdt =
    totalFrictionUsdt !== null &&
    oosClosedTrades !== undefined &&
    oosClosedTrades > 0
      ? totalFrictionUsdt / oosClosedTrades
      : null;
  const tradesCount = oosClosedTrades ?? lossTrades.length + winTrades.length;

  const earlyStopNotice = (() => {
    if (!detail || detail.status === "RUNNING") return null;
    const ranRounds = detail.rounds?.length ?? 0;
    if (ranRounds >= detail.maxRounds) return null;
    const lastPassedAi = [...(detail.aiDecisions ?? [])]
      .reverse()
      .find((d) => d.status === "PASSED");
    const aiAction = lastPassedAi?.parsedDecision?.action;
    if (lastPassedAi && aiAction === "STOP_NO_EDGE") {
      return {
        isAiStop: true,
        shortLabel: "AI 判 STOP_NO_EDGE 提前终止",
        text: `第 ${lastPassedAi.roundIndex + 1} 轮后 AI 判定无稳健可部署边际（STOP_NO_EDGE）主动提前终止，未执行第 ${lastPassedAi.roundIndex + 2} 轮`,
      };
    }
    if (lastPassedAi && aiAction === "STOP_AND_PROMOTE") {
      return {
        isAiStop: true,
        shortLabel: "AI 判 STOP_AND_PROMOTE 提前终止",
        text: `第 ${lastPassedAi.roundIndex + 1} 轮后 AI 判定已达标（STOP_AND_PROMOTE）主动提前终止`,
      };
    }
    if (detail.status === "CANCELED") {
      return {
        isAiStop: false,
        shortLabel: "已手动取消",
        text: "任务已手动取消，未执行后续轮次",
      };
    }
    return {
      isAiStop: false,
      shortLabel: "收敛/停滞提前结束",
      text: `触发搜索收敛或停滞保护，共完成 ${ranRounds}/${detail.maxRounds} 轮`,
    };
  })();

  return (
    <aside
      aria-label="右侧分析与实验工作栏"
      className="inspector-container flex h-full w-full flex-col overflow-hidden bg-canvas"
    >
      {/* 顶部固定切换栏 */}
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
          {mode === "report" && detail ? (
            <Button
              size="xs"
              variant="secondary"
              title="将此会话发给左侧 AI 审计（不关闭当前报告）"
              onClick={() => onAskAudit(detail.sessionId)}
            >
              <Bot className="h-3.5 w-3.5" />
              <span className="inspector-ai-label">问 AI 审计</span>
            </Button>
          ) : null}
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="关闭右侧工作栏"
            title="关闭右侧工作栏"
            onClick={closeReportDrawer}
          >
            <X className="h-4 w-4" />
          </Button>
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
              <p className="mt-1 max-w-[280px] text-xs leading-relaxed text-muted">
                选择一条历史实验查看门禁评分与曲线，或立即发起新的防过拟合优化任务。
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setRightPanelMode("sessions")}
                >
                  <History className="h-3.5 w-3.5" /> 浏览实验记录
                </Button>
                <Button size="sm" onClick={onOpenCreateModal}>
                  <Plus className="h-3.5 w-3.5" /> 新建优化任务
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* 报告头部精炼信息条 */}
              <div className="space-y-2 rounded-lg border border-line bg-panel px-3.5 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="truncate font-mono text-xs font-semibold text-ink">
                      {detail.sessionId}
                    </span>
                    <Badge variant={stMeta.variant} className="text-[10.5px]">
                      {stMeta.label}
                    </Badge>
                  </div>
                  <span className="num shrink-0 text-[11px] text-muted">
                    {formatStrategyName(detail.strategy)} · {detail.symbols.length} 币种 ·{" "}
                    {detail.timeframe} · R
                    {Math.min(
                      detail.maxRounds,
                      detail.rounds?.length ? detail.rounds.length : detail.currentRound + 1
                    )}
                    /{detail.maxRounds}
                  </span>
                </div>
                {hasFullIndep ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-2">
                    <span className="text-[11px] text-muted">报告数据口径：</span>
                    <SegmentedControl<"cross_fold" | "independent">
                      size="xs"
                      aria-label="切换模拟实盘与分Fold独立数据口径"
                      value={evalMode}
                      onValueChange={setEvalMode}
                      options={[
                        { value: "cross_fold", label: "模拟实盘（跨Fold熔断）" },
                        { value: "independent", label: "分Fold独立（不跨折熔断）" },
                      ]}
                    />
                  </div>
                ) : null}
                {earlyStopNotice ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-[11px] text-warn">
                    <span>{earlyStopNotice.text}</span>
                    {earlyStopNotice.isAiStop ? (
                      <button
                        type="button"
                        onClick={() => setReportDrawerTab("ai")}
                        className="shrink-0 underline underline-offset-2 transition-opacity hover:opacity-80"
                      >
                        查看 AI 审计理由
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {detail.errorMessage ? (
                  <div className="rounded border border-down/45 bg-down/10 px-2.5 py-1.5 text-[11px] text-down">
                    {detail.errorMessage}
                  </div>
                ) : null}
              </div>

              {/* 结论摘要 + 核心 4 参数 Diff */}
              <section className="rounded-lg border border-line bg-panel p-3.5">
                <div className="inspector-grid-kpi">
                  <div className="rounded-md border border-line/70 bg-control/75 p-2.5">
                    <div className="text-[11px] text-muted">OOS 净收益 / 年化</div>
                    <div
                      className={cn(
                        "num mt-0.5 text-base font-semibold",
                        pnlColorClass(viewOosMetrics?.totalReturnPct)
                      )}
                    >
                      {viewOosMetrics ? formatPct(viewOosMetrics.totalReturnPct) : "--"}
                    </div>
                    <div className="num text-[10.5px] text-muted">
                      年化{" "}
                      {viewOosMetrics ? formatPct(viewOosMetrics.annualizedReturnPct) : "--"}
                    </div>
                  </div>
                  <div className="rounded-md border border-line/70 bg-control/75 p-2.5">
                    <div className="text-[11px] text-muted">OOS 最大回撤 / PF</div>
                    <div className="num mt-0.5 text-base font-semibold text-ink">
                      {viewOosMetrics ? `${viewOosMetrics.maxDrawdownPct.toFixed(2)}%` : "--"}
                    </div>
                    <div className="num text-[10.5px] text-muted">
                      PF {viewOosMetrics?.profitFactor?.toFixed(2) ?? "--"} ·{" "}
                      {viewOosMetrics?.closedTrades ?? 0} 笔
                      {viewOosMetrics?.tStat !== undefined
                        ? ` · t=${viewOosMetrics.tStat.toFixed(2)}`
                        : ""}
                    </div>
                  </div>
                  <div className="rounded-md border border-line/70 bg-control/75 p-2.5">
                    <div className="text-[11px] text-muted">高原综合分 / 正期望率</div>
                    <div className="num mt-0.5 text-base font-semibold text-accent-soft">
                      {best?.compositeScore !== null && best?.compositeScore !== undefined
                        ? best.compositeScore.toFixed(3)
                        : "--"}
                    </div>
                    <div className="num text-[10.5px] text-muted">
                      正期望率{" "}
                      {best?.neighborhood?.neighborPositiveRatio !== undefined
                        ? `${(best.neighborhood.neighborPositiveRatio * 100).toFixed(1)}%`
                        : "--"}
                    </div>
                  </div>
                  <div className="rounded-md border border-line/70 bg-control/75 p-2.5">
                    <div className="text-[11px] text-muted">2x 滑点 / 去前 5% 收益</div>
                    <div className="num mt-0.5 text-base font-semibold text-ink">
                      {viewStress ? formatPct(viewStress.doubleSlippageReturnPct) : "--"}
                    </div>
                    <div className="num text-[10.5px] text-muted">
                      去前5%{" "}
                      {viewStress
                        ? formatPct(viewStress.withoutTop5PctTradesReturnPct)
                        : "--"}
                    </div>
                  </div>
                </div>

                {best?.params ? (
                  <div className="mt-3 border-t border-line/60 pt-3">
                    <div className="mb-2 text-[11px] font-medium text-muted">
                      核心 4 参数变更对比（当前激活 S1 → 最优候选 {best.trialId}）
                    </div>
                    <div className="inspector-grid-kpi">
                      {PARAM_META.map(({ key, label }) => {
                        const cur = activeParams[key];
                        const cand = best.params[key];
                        const changed =
                          cur !== undefined &&
                          cand !== undefined &&
                          Number(cur) !== Number(cand);
                        return (
                          <div
                            key={key}
                            className={cn(
                              "rounded-md border px-2.5 py-2 text-xs",
                              changed
                                ? "border-accent/45 bg-accent/10"
                                : "border-line/70 bg-control/60"
                            )}
                          >
                            <div className="text-[10.5px] text-muted">{label}</div>
                            <div className="num mt-0.5 flex items-center gap-1.5 font-semibold">
                              <span className="text-muted">{cur ?? "--"}</span>
                              <span className="text-muted/60">→</span>
                              <span className={changed ? "text-accent-soft" : "text-ink"}>
                                {cand ?? "--"}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* 完整 15 维 S1 参数与会话运行配置（只读折叠区） */}
                <div className="mt-3 border-t border-line/60 pt-2.5">
                  <button
                    type="button"
                    onClick={() => setShowFullMeta((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11.5px] text-muted transition-colors hover:text-ink"
                  >
                    {showFullMeta ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    {showFullMeta
                      ? "收起完整 15 维 S1 参数与会话配置"
                      : "查看完整 15 维 S1 参数与会话运行配置"}
                  </button>

                  {showFullMeta ? (
                    <div className="mt-2.5 space-y-3 rounded-md border border-line/70 bg-control/55 p-3 text-[11px]">
                      <div>
                        <div className="mb-1.5 font-semibold text-muted">
                          全部 15 维 S1 参数（4 维可优化对照 + 11 维锁死底座）
                        </div>
                        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-5">
                          {S1_ALL_PARAM_META.map((item) => {
                            const cur = activeParams[item.key];
                            const cand = item.tunable ? best?.params?.[item.key] : undefined;
                            return (
                              <div
                                key={item.key}
                                className={cn(
                                  "rounded border px-2 py-1",
                                  item.tunable
                                    ? "border-accent/35 bg-accent/5"
                                    : "border-line/60 bg-panel/60"
                                )}
                              >
                                <div className="truncate text-[10px] text-muted">
                                  {item.label}
                                </div>
                                <div className="truncate font-mono text-[9.5px] text-muted/75">
                                  {item.key}
                                </div>
                                <div className="num mt-0.5 font-medium text-ink">
                                  {item.tunable && cand !== undefined
                                    ? `${cur ?? "--"} → ${cand}`
                                    : formatS1ParamValue(cur, item.unit)}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {(() => {
                        const cfg = detail.config ?? {};
                        const override = cfg.searchSpaceOverride as
                          | Record<string, { min: number; max: number }>
                          | undefined;
                        const locked = (cfg.lockedRisk ?? detail.lockedRiskInvariants ?? {}) as Record<
                          string,
                          string | number
                        >;
                        return (
                          <div className="space-y-2 border-t border-line-subtle pt-2.5">
                            <div className="font-semibold text-muted">会话元数据与运行配置</div>
                            <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
                              <div className="sm:col-span-2">
                                <span className="text-muted">数据集指纹：</span>
                                <span className="num break-all font-mono text-ink">
                                  {detail.datasetFingerprint || "--"}
                                </span>
                              </div>
                              <div>
                                <span className="text-muted">Dev 开发集：</span>
                                <span className="num text-ink">
                                  {shortDate(detail.devStartMs)} ~ {shortDate(detail.devEndMs)}
                                </span>
                              </div>
                              <div>
                                <span className="text-muted">Holdout 盲测窗：</span>
                                <span className="num text-ink">
                                  {shortDate(detail.devEndMs)} ~ {shortDate(detail.holdoutEndMs)}
                                </span>
                              </div>
                              <div>
                                <span className="text-muted">回溯 / 轮次 / 试验：</span>
                                <span className="num text-ink">
                                  {String(cfg.lookbackMonths ?? "--")} 月 ·{" "}
                                  {String(cfg.maxRounds ?? detail.maxRounds)} ×{" "}
                                  {String(cfg.trialsPerRound ?? "--")}
                                </span>
                              </div>
                              <div>
                                <span className="text-muted">IS / OOS / 隔离期：</span>
                                <span className="num text-ink">
                                  {String(cfg.isDays ?? "--")}d / {String(cfg.oosDays ?? "--")}d /{" "}
                                  {String(cfg.embargoDays ?? 0)}d
                                </span>
                              </div>
                              <div>
                                <span className="text-muted">最小 OOS 笔数 / 初始资金：</span>
                                <span className="num text-ink">
                                  {String(cfg.minOosTrades ?? "--")} 笔 /{" "}
                                  {String(cfg.initialUsdt ?? "--")} USDT
                                </span>
                              </div>
                              <div>
                                <span className="text-muted">做空 / AI 诊断：</span>
                                <span className="text-ink">
                                  {cfg.enableShort === false ? "仅做多" : "多空双边"} ·{" "}
                                  {cfg.useAi === false ? "关闭" : "开启"}
                                </span>
                              </div>
                              <div className="sm:col-span-2">
                                <span className="text-muted">
                                  完整标的池 ({detail.symbols.length})：
                                </span>
                                <span className="num font-mono text-ink">
                                  {detail.symbols.join(", ")}
                                </span>
                              </div>
                              {override && Object.keys(override).length > 0 ? (
                                <div className="sm:col-span-2">
                                  <span className="text-muted">搜索区间覆写：</span>
                                  <span className="num font-mono text-ink">
                                    {Object.entries(override)
                                      .map(([k, r]) => `${k}=[${r.min}, ${r.max}]`)
                                      .join(" · ")}
                                  </span>
                                </div>
                              ) : null}
                            </div>

                            {Object.keys(locked).length > 0 ? (
                              <div className="border-t border-line-subtle pt-2">
                                <div className="mb-1 text-muted">
                                  会话快照硬风控与生效成本（lockedRisk）
                                </div>
                                <div className="flex flex-wrap gap-x-3 gap-y-1">
                                  {Object.entries(locked).map(([k, v]) => (
                                    <span key={k} className="num text-muted">
                                      {RISK_LABEL_MAP[k] ?? k}：
                                      <strong className="text-ink">
                                        {formatRiskValue(k, v)}
                                      </strong>
                                    </span>
                                  ))}
                                </div>
                              </div>
                            ) : null}

                            {best?.rejectReasons?.length ? (
                              <div className="rounded border border-down/40 bg-down/10 p-2 text-down">
                                <div className="mb-0.5 font-semibold">
                                  最优候选硬门禁未通过项（rejectReasons）：
                                </div>
                                <ul className="list-inside list-disc space-y-0.5">
                                  {best.rejectReasons.map((r, i) => (
                                    <li key={i}>{r}</li>
                                  ))}
                                </ul>
                              </div>
                            ) : null}
                          </div>
                        );
                      })()}
                    </div>
                  ) : null}
                </div>
              </section>

              {/* Promotion Gate 记分卡 */}
              {checks.length > 0 ? (
                <section className="rounded-lg border border-line bg-panel p-3.5">
                  {isIndepView ? (
                    <div className="mb-2.5 rounded border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-[11px] text-warn">
                      当前展示「分Fold独立」稳健性对照数据；实盘准入与盲测解封仍严格以「模拟实盘（跨Fold熔断）」口径为准
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {failedChecks.length === 0 ? (
                        <CheckCircle2 className="h-4 w-4 text-up" />
                      ) : (
                        <XCircle className="h-4 w-4 text-down" />
                      )}
                      <h3 className="text-xs font-semibold text-ink">
                        Promotion Gate 准入门禁记分卡
                      </h3>
                      <Badge
                        variant={failedChecks.length === 0 ? "up" : "down"}
                        className="text-[10.5px]"
                      >
                        通过 {passedChecks.length} / {checks.length}
                      </Badge>
                    </div>
                    {passedChecks.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => setShowPassedChecks((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11.5px] text-muted hover:text-ink"
                      >
                        {showPassedChecks ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                        {showPassedChecks
                          ? "收起已通过项"
                          : `展开已通过项 (${passedChecks.length})`}
                      </button>
                    ) : null}
                  </div>

                  {failedChecks.length > 0 ? (
                    <div className="inspector-grid-2 mt-3">
                      {failedChecks.map((ck, idx) => (
                        <div
                          key={`${ck.name}-${idx}`}
                          className="flex items-center justify-between gap-2 rounded-md border border-down/50 bg-down/10 px-3 py-2 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-1.5 text-down">
                            <XCircle className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate font-medium">{ck.name}</span>
                          </div>
                          <div className="num shrink-0 text-right">
                            <div className="font-semibold text-down">{String(ck.actual)}</div>
                            <div className="text-[10px] text-muted">门槛 {ck.threshold}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {showPassedChecks && passedChecks.length > 0 ? (
                    <div className="inspector-grid-2 mt-3">
                      {passedChecks.map((ck, idx) => (
                        <div
                          key={`${ck.name}-${idx}`}
                          className="flex items-center justify-between gap-2 rounded-md border border-line/70 bg-control/60 px-2.5 py-1.5 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-1.5 text-ink">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-up" />
                            <span className="truncate">{ck.name}</span>
                          </div>
                          <div className="num shrink-0 text-right text-[11px]">
                            <span className="text-up">{String(ck.actual)}</span>
                            <span className="ml-1 text-[10px] text-muted">({ck.threshold})</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </section>
              ) : null}

              {/* 吸顶紧凑 6 Tab 分析区 */}
              <div ref={tabsSectionRef}>
                <Tabs
                  value={tab}
                  onValueChange={handleTabChange}
                  className="w-full"
                >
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
                        value="ai"
                        onMouseDown={(e) => handleTabMouseDown(e, "ai")}
                        className="gap-1 whitespace-nowrap px-2 py-2 text-xs"
                      >
                        <span>AI 审计轨迹</span>
                        {aiCount > 0 ? (
                          <span className="num rounded bg-elevated px-1 py-0 text-[10px] text-muted">
                            {aiCount}
                          </span>
                        ) : null}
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
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn"
                            title="可解封盲测锁箱"
                          />
                        ) : null}
                      </TabsTrigger>
                    </TabsList>
                  </div>

                  <div
                    style={
                      tabPanelMinHeight ? { minHeight: tabPanelMinHeight } : undefined
                    }
                  >

                <TabsContent value="wfa" className="mt-4 space-y-4">
                  <WfaEvolutionCharts
                    trial={viewTrial}
                    rounds={detail.rounds ?? []}
                    modeLabel={activeModeLabel}
                    earlyStopLabel={earlyStopNotice?.shortLabel}
                  />

                  {best?.isMetrics || viewOosMetrics ? (
                    <div className="overflow-x-auto rounded-lg border border-line bg-panel">
                      <div className="border-b border-line px-3 py-2 text-xs font-semibold text-ink">
                        IS 样本内 vs OOS 样本外全量绩效指标
                        {activeModeLabel ? `（${activeModeLabel}）` : ""}
                      </div>
                      <table className="w-full text-left text-xs">
                        <thead className="bg-elevated/80 text-[11px] text-muted">
                          <tr>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">指标</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                              IS 样本内均值/汇总
                            </th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                              {isIndepView ? "OOS 分Fold独立拼接" : "OOS 样本外拼接"}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line-subtle">
                          {METRIC_COMPARE_ROWS.map((row) => (
                            <tr key={row.key} className="hover:bg-hover/40">
                              <td className="whitespace-nowrap px-3 py-1.5 text-muted">
                                {row.label}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-1.5 text-right text-ink">
                                {row.format(best?.isMetrics?.[row.key])}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-1.5 text-right font-medium text-ink">
                                {row.format(viewOosMetrics?.[row.key])}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}

                  {best?.stress?.haltModeComparison ? (
                    <div className="overflow-x-auto rounded-lg border border-line bg-panel">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
                        <span className="text-xs font-semibold text-ink">
                          双口径熔断对照（模拟实盘 vs 分折独立）
                        </span>
                        <span className="text-[10.5px] text-muted">
                          准入门禁仍严格采用「跨Fold熔断（模拟实盘）」口径
                        </span>
                      </div>
                      <table className="w-full text-left text-xs">
                        <thead className="bg-elevated/80 text-[11px] text-muted">
                          <tr>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">评估口径</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">OOS 净收益</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">最大回撤</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">笔数</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">PF</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">t 值</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">盈利折占比</th>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">熔断折</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line-subtle">
                          {[
                            best.stress.haltModeComparison.crossFoldHalt,
                            best.stress.haltModeComparison.perFoldIndependent,
                          ].map((modeRow) => (
                            <tr key={modeRow.label} className="hover:bg-hover/40">
                              <td className="whitespace-nowrap px-3 py-2 font-medium text-ink">
                                {modeRow.label}
                              </td>
                              <td
                                className={cn(
                                  "num whitespace-nowrap px-3 py-2 text-right font-semibold",
                                  pnlColorClass(modeRow.totalReturnPct)
                                )}
                              >
                                {formatPct(modeRow.totalReturnPct)}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                {modeRow.maxDrawdownPct.toFixed(2)}%
                                {modeRow.maxSingleFoldDdPct !== undefined ? (
                                  <span className="ml-1 text-[10.5px] text-muted">
                                    (单折 {modeRow.maxSingleFoldDdPct.toFixed(2)}%)
                                  </span>
                                ) : null}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                                {modeRow.closedTrades}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                {modeRow.profitFactor.toFixed(2)}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                {modeRow.tStat.toFixed(2)}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                                {(modeRow.positiveFoldRatio * 100).toFixed(1)}%
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-[11px]">
                                {modeRow.haltedFoldIndices.length > 0 ? (
                                  <span className="text-down">
                                    {modeRow.haltedFoldIndices.map((idx) => `第${idx + 1}折`).join("、")}
                                  </span>
                                ) : (
                                  <span className="text-muted">无</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}

                  {viewFolds.length > 0 ? (
                    <div className="overflow-x-auto rounded-lg border border-line bg-panel">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
                        <span className="text-xs font-semibold text-ink">
                          WFA 逐折明细{activeModeLabel ? `（${activeModeLabel}）` : ""}
                        </span>
                      </div>
                      <table className="w-full text-left text-xs">
                        <thead className="bg-elevated/80 text-[11px] text-muted">
                          <tr>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">折号</th>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">
                              IS / OOS 时间窗
                            </th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                              IS 样本内收益
                            </th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                              OOS 样本外收益
                            </th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                              OOS 最大回撤
                            </th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                              OOS 笔数
                            </th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                              OOS PF
                            </th>
                            {haltComparison ? (
                              <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                                {isIndepView ? "跨Fold熔断对照" : "分折独立 OOS"}
                              </th>
                            ) : null}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line-subtle">
                          {viewFolds.map((f) => {
                            const crossFold = crossFoldMode?.folds.find(
                              (x) => x.foldIndex === f.foldIndex
                            );
                            const indepFold = indepMode?.folds.find(
                              (x) => x.foldIndex === f.foldIndex
                            );
                            const counterpart = isIndepView ? crossFold : indepFold;
                            const badgeFold = isIndepView ? indepFold : crossFold;
                            return (
                              <tr key={f.foldIndex} className="hover:bg-hover/40">
                                <td className="num whitespace-nowrap px-3 py-2 font-medium text-ink">
                                  <div className="flex items-center gap-1.5">
                                    <span>第 {f.foldIndex + 1} 折</span>
                                    {badgeFold?.triggeredHalt ? (
                                      <Badge variant="down" className="px-1.5 py-0 text-[10px]">
                                        触发熔断
                                      </Badge>
                                    ) : badgeFold?.haltedByPrevFold ? (
                                      <Badge variant="warn" className="px-1.5 py-0 text-[10px]">
                                        上折熔断停机
                                      </Badge>
                                    ) : null}
                                  </div>
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-[10.5px] text-muted">
                                  <div>
                                    IS {shortDate(f.isStartMs)}~{shortDate(f.isEndMs)}
                                  </div>
                                  <div>
                                    OOS {shortDate(f.oosStartMs)}~{shortDate(f.oosEndMs)}
                                  </div>
                                </td>
                                <td
                                  className={cn(
                                    "num whitespace-nowrap px-3 py-2 text-right",
                                    pnlColorClass(f.isReturnPct)
                                  )}
                                >
                                  {formatPct(f.isReturnPct)}
                                </td>
                                <td
                                  className={cn(
                                    "num whitespace-nowrap px-3 py-2 text-right font-semibold",
                                    pnlColorClass(f.oosReturnPct)
                                  )}
                                >
                                  {formatPct(f.oosReturnPct)}
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                  {f.oosMaxDdPct.toFixed(2)}%
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                                  {f.oosTrades}
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                  {f.oosProfitFactor.toFixed(2)}
                                </td>
                                {haltComparison ? (
                                  <td className="num whitespace-nowrap px-3 py-2 text-right text-[11px]">
                                    {counterpart ? (
                                      <div className="space-y-0.5">
                                        <div className={cn("font-medium", pnlColorClass(counterpart.oosReturnPct))}>
                                          {formatPct(counterpart.oosReturnPct)}
                                        </div>
                                        <div className="text-[10px] text-muted">
                                          DD {counterpart.oosMaxDdPct.toFixed(2)}% · {counterpart.oosTrades} 笔
                                          {counterpart.halted ? " · 熔断" : ""}
                                        </div>
                                      </div>
                                    ) : (
                                      <span className="text-muted">--</span>
                                    )}
                                  </td>
                                ) : null}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : null}

                  {(detail.rounds ?? []).length > 0 ? (
                    <div className="overflow-x-auto rounded-lg border border-line bg-panel">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
                        <span className="text-xs font-semibold text-ink">
                          各轮搜索空间与迭代明细（rounds）
                        </span>
                        {earlyStopNotice ? (
                          <span className="text-[10.5px] text-warn">{earlyStopNotice.shortLabel}</span>
                        ) : null}
                      </div>
                      <table className="w-full text-left text-xs">
                        <thead className="bg-elevated/80 text-[11px] text-muted">
                          <tr>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">轮次</th>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">最优 Trial</th>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">搜索区间</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                              综合 / 高原均值
                            </th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                              OOS 收益 / 回撤
                            </th>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">摘要</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line-subtle">
                          {detail.rounds.map((r) => (
                            <tr key={r.roundIndex} className="hover:bg-hover/40">
                              <td className="num whitespace-nowrap px-3 py-2 font-medium text-ink">
                                R{r.roundIndex + 1}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2 font-mono text-[10.5px] text-ink">
                                {r.bestTrialId || "--"}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-[10.5px] text-muted">
                                {Object.entries(r.searchSpace ?? {})
                                  .map(([k, sp]) => `${k.replace("_period", "")}[${sp.min},${sp.max}]`)
                                  .join(" · ")}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                {r.bestScore?.toFixed(3) ?? "--"} /{" "}
                                {r.plateauScore?.toFixed(3) ?? "--"}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                {r.oosReturnPct !== null ? formatPct(r.oosReturnPct) : "--"} /{" "}
                                {r.oosMaxDdPct !== null ? `${r.oosMaxDdPct.toFixed(2)}%` : "--"}
                              </td>
                              <td className="px-3 py-2 text-[11px] text-muted">
                                {r.summary || "--"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </TabsContent>

                <TabsContent value="plateau" className="mt-4 space-y-3">
                  {best?.neighborhood ? (
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {[
                        {
                          label: "单点效用 (含 2x)",
                          val:
                            best.singleScore !== null && best.singleScore !== undefined
                              ? best.singleScore.toFixed(4)
                              : "--",
                        },
                        {
                          label: "中心效用 (1x)",
                          val: best.neighborhood.centerScore?.toFixed(4) ?? "--",
                        },
                        {
                          label: "邻域均值效用",
                          val: best.neighborhood.neighborMeanScore?.toFixed(4) ?? "--",
                        },
                        {
                          label: "邻域 20 分位下界",
                          val: best.neighborhood.neighborQ20Score?.toFixed(4) ?? "--",
                        },
                        {
                          label: "邻域最差效用",
                          val: best.neighborhood.neighborMinScore?.toFixed(4) ?? "--",
                        },
                        {
                          label: "邻域正期望占比",
                          val:
                            best.neighborhood.neighborPositiveRatio !== undefined
                              ? `${(best.neighborhood.neighborPositiveRatio * 100).toFixed(1)}%`
                              : "--",
                          sub:
                            best.neighborhood.neighborProfitableRatio !== undefined &&
                            best.neighborhood.neighborDdPassRatio !== undefined
                              ? `纯盈利 ${(best.neighborhood.neighborProfitableRatio * 100).toFixed(1)}% · 回撤≤20% ${(best.neighborhood.neighborDdPassRatio * 100).toFixed(1)}%`
                              : undefined,
                        },
                        {
                          label: "孤岛尖峰惩罚",
                          val: best.neighborhood.spikePenalty?.toFixed(4) ?? "--",
                        },
                        {
                          label: "最终高原综合分",
                          val: best.neighborhood.compositeScore?.toFixed(4) ?? "--",
                        },
                      ].map((item) => (
                        <div
                          key={item.label}
                          className="rounded-md border border-line/70 bg-panel px-2.5 py-2 text-xs"
                        >
                          <div className="text-[10.5px] text-muted">{item.label}</div>
                          <div className="num mt-0.5 font-semibold text-ink">{item.val}</div>
                          {"sub" in item && item.sub ? (
                            <div className="num mt-0.5 text-[10px] text-muted">{item.sub}</div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <PlateauHeatmapCharts
                    neighborhood={best?.neighborhood}
                    trials={detail.trials ?? []}
                  />
                </TabsContent>

                <TabsContent value="attribution" className="mt-4 space-y-4">
                  <AttributionCharts
                    regimes={viewRegime}
                    symbols={viewSymbol}
                    cost={viewCost}
                  />

                  {cost || viewStress ? (
                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="rounded-lg border border-line bg-panel p-3">
                        <div className="mb-2 text-xs font-semibold text-ink">
                          摩擦成本拆解（costBreakdown{activeModeLabel ? ` · ${activeModeLabel}` : ""}）
                        </div>
                        <div className="divide-y divide-line-subtle text-xs">
                          <div className="flex justify-between py-1">
                            <span className="text-muted">毛盈亏</span>
                            <span className="num text-ink">
                              {cost ? formatSignedUsdt(cost.grossPnlUsdt) : "--"}
                            </span>
                          </div>
                          <div className="flex justify-between py-1">
                            <span className="text-muted">手续费 / 占毛利比</span>
                            <span className="num text-ink">
                              {cost
                                ? `${formatSignedUsdt(-Math.abs(cost.feeUsdt))} (${cost.feeShareOfGrossPct.toFixed(2)}%)`
                                : "--"}
                            </span>
                          </div>
                          <div className="flex justify-between py-1">
                            <span className="text-muted">滑点损耗</span>
                            <span className="num text-ink">
                              {cost ? formatSignedUsdt(-Math.abs(cost.slippageUsdt)) : "--"}
                            </span>
                          </div>
                          <div className="flex justify-between py-1">
                            <span className="text-muted">资金费率净额</span>
                            <span className="num text-ink">
                              {cost ? formatSignedUsdt(cost.fundingNetUsdt) : "--"}
                            </span>
                          </div>
                          <div className="flex justify-between py-1">
                            <span className="text-muted">净盈亏</span>
                            <span
                              className={cn(
                                "num font-semibold",
                                pnlColorClass(cost?.netPnlUsdt)
                              )}
                            >
                              {cost ? formatSignedUsdt(cost.netPnlUsdt) : "--"}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="rounded-lg border border-line bg-panel p-3">
                        <div className="mb-2 text-xs font-semibold text-ink">
                          压力测试与分布指标（stress{activeModeLabel ? ` · ${activeModeLabel}` : ""}）
                        </div>
                        <div className="divide-y divide-line-subtle text-xs">
                          <div className="flex justify-between py-1">
                            <span className="text-muted">盈利 Fold 占比</span>
                            <span className="num text-ink">
                              {viewStress?.positiveFoldRatio !== undefined
                                ? `${(viewStress.positiveFoldRatio * 100).toFixed(1)}%`
                                : "--"}
                            </span>
                          </div>
                          <div className="flex justify-between py-1">
                            <span className="text-muted">正收益币种占比</span>
                            <span className="num text-ink">
                              {viewStress?.positiveSymbolRatio !== undefined
                                ? `${(viewStress.positiveSymbolRatio * 100).toFixed(1)}%`
                                : "--"}
                            </span>
                          </div>
                          <div className="flex justify-between py-1">
                            <span className="text-muted">单币最大盈利占比</span>
                            <span className="num text-ink">
                              {viewStress?.maxSymbolProfitShare !== undefined
                                ? `${(viewStress.maxSymbolProfitShare * 100).toFixed(1)}%`
                                : "--"}
                            </span>
                          </div>
                          <div className="flex justify-between py-1">
                            <span className="text-muted">2x 滑点压测（收益 / PF）</span>
                            <span className="num text-ink">
                              {viewStress
                                ? `${formatPct(viewStress.doubleSlippageReturnPct)} / PF ${viewStress.doubleSlippageProfitFactor.toFixed(3)}`
                                : "--"}
                            </span>
                          </div>
                          <div className="flex justify-between py-1">
                            <span className="text-muted">剔除前5%暴利（收益 / PF）</span>
                            <span className="num text-ink">
                              {viewStress
                                ? `${formatPct(viewStress.withoutTop5PctTradesReturnPct)} / PF ${viewStress.withoutTop5PctProfitFactor.toFixed(3)}`
                                : "--"}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {viewRegime.length > 0 ? (
                    <div className="overflow-x-auto rounded-lg border border-line bg-panel">
                      <div className="border-b border-line px-3 py-2 text-xs font-semibold text-ink">
                        行情状态归因完整明细（regimeAttribution{activeModeLabel ? ` · ${activeModeLabel}` : ""}）
                      </div>
                      <table className="w-full text-left text-xs">
                        <thead className="bg-elevated/80 text-[11px] text-muted">
                          <tr>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">行情状态</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">笔数</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">胜率</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">PF</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">净盈亏</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">亏损占比</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">平均持仓</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">止损率</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line-subtle">
                          {viewRegime.map((r) => (
                            <tr key={r.regime} className="hover:bg-hover/40">
                              <td className="whitespace-nowrap px-3 py-2 text-ink">
                                {REGIME_LABEL[r.regime] ?? r.regime}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                                {r.trades}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                {r.winRatePct.toFixed(2)}%
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                {r.profitFactor.toFixed(3)}
                              </td>
                              <td
                                className={cn(
                                  "num whitespace-nowrap px-3 py-2 text-right font-medium",
                                  pnlColorClass(r.netPnlUsdt)
                                )}
                              >
                                {formatSignedUsdt(r.netPnlUsdt)}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                                {r.lossSharePct.toFixed(2)}%
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                                {r.avgHoldHours.toFixed(2)}h
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                                {r.stopLossRatePct !== undefined
                                  ? `${r.stopLossRatePct.toFixed(2)}%`
                                  : "--"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}

                  {viewSymbol.length > 0 ? (
                    <div className="overflow-x-auto rounded-lg border border-line bg-panel">
                      <div className="border-b border-line px-3 py-2 text-xs font-semibold text-ink">
                        跨币种绩效与成本明细（symbolBreakdown{activeModeLabel ? ` · ${activeModeLabel}` : ""}）
                      </div>
                      <table className="w-full text-left text-xs">
                        <thead className="bg-elevated/80 text-[11px] text-muted">
                          <tr>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">币种</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">笔数</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">胜率</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">PF</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">净盈亏</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">资金费</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">滑点</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">单币回撤</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line-subtle">
                          {viewSymbol.map((s) => (
                            <tr key={s.symbol} className="hover:bg-hover/40">
                              <td className="whitespace-nowrap px-3 py-2 font-mono font-medium text-ink">
                                {s.symbol}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                                {s.trades}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                {s.winRatePct.toFixed(2)}%
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                {s.profitFactor.toFixed(3)}
                              </td>
                              <td
                                className={cn(
                                  "num whitespace-nowrap px-3 py-2 text-right font-medium",
                                  pnlColorClass(s.netPnlUsdt)
                                )}
                              >
                                {formatSignedUsdt(s.netPnlUsdt)}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                                {formatSignedUsdt(s.fundingNetUsdt)}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                                {formatSignedUsdt(-Math.abs(s.slippageUsdt))}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                {s.maxDrawdownUsdt.toFixed(2)} U
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </TabsContent>

                <TabsContent value="ai" className="mt-4">
                  <AiAuditTimeline
                    decisions={detail.aiDecisions ?? []}
                    rounds={detail.rounds ?? []}
                  />
                </TabsContent>

                <TabsContent value="trades" className="mt-4 space-y-3">
                  {viewOosMetrics || cost ? (
                    <div className="inspector-grid-kpi">
                      <div className="rounded-md border border-line/70 bg-panel px-3 py-2.5">
                        <div className="text-[11px] text-muted">OOS 总交易次数</div>
                        <div className="num mt-0.5 text-sm font-semibold text-ink">
                          {oosClosedTrades !== undefined ? `${oosClosedTrades} 笔` : "--"}
                        </div>
                        <div className="num text-[10.5px] text-muted">
                          胜率{" "}
                          {winRatePct !== undefined ? `${winRatePct.toFixed(1)}%` : "--"}
                          {isClosedTrades !== undefined ? ` · IS ${isClosedTrades} 笔` : ""}
                        </div>
                      </div>
                      <div className="rounded-md border border-line/70 bg-panel px-3 py-2.5">
                        <div className="text-[11px] text-muted">总磨损成本 (USDT)</div>
                        <div
                          className={cn(
                            "num mt-0.5 text-sm font-semibold",
                            pnlColorClass(totalFrictionUsdt)
                          )}
                        >
                          {totalFrictionUsdt !== null
                            ? formatSignedUsdt(totalFrictionUsdt)
                            : "--"}
                        </div>
                        <div className="num text-[10.5px] text-muted">
                          {avgFrictionUsdt !== null
                            ? `单笔均值 ${formatSignedUsdt(avgFrictionUsdt)}`
                            : "手续费 + 滑点 + 资金费"}
                        </div>
                      </div>
                      <div className="rounded-md border border-line/70 bg-panel px-3 py-2.5">
                        <div className="text-[11px] text-muted">手续费 + 滑点 (USDT)</div>
                        <div
                          className={cn(
                            "num mt-0.5 text-sm font-semibold",
                            pnlColorClass(feeAndSlippage)
                          )}
                        >
                          {feeAndSlippage !== null
                            ? formatSignedUsdt(feeAndSlippage)
                            : "--"}
                        </div>
                        <div className="num text-[10.5px] text-muted">
                          {feeCost !== null && slippageCost !== null
                            ? `费 ${formatSignedUsdt(feeCost)} · 滑 ${formatSignedUsdt(slippageCost)}`
                            : "--"}
                        </div>
                      </div>
                      <div className="rounded-md border border-line/70 bg-panel px-3 py-2.5">
                        <div className="text-[11px] text-muted">资金费率净额 (USDT)</div>
                        <div
                          className={cn(
                            "num mt-0.5 text-sm font-semibold",
                            pnlColorClass(fundingNet)
                          )}
                        >
                          {fundingNet !== null ? formatSignedUsdt(fundingNet) : "--"}
                        </div>
                        <div className="num text-[10.5px] text-muted">
                          {cost
                            ? `OOS 净盈亏 ${formatSignedUsdt(cost.netPnlUsdt)}`
                            : "--"}
                        </div>
                      </div>
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <SegmentedControl<"loss" | "profit">
                      size="xs"
                      aria-label="切换亏损单与盈利单"
                      value={tradeView}
                      onValueChange={setTradeView}
                      options={[
                        { value: "loss", label: `最差亏损单 (${lossTrades.length})` },
                        { value: "profit", label: `最佳盈利单 (${winTrades.length})` },
                      ]}
                    />
                    <span className="text-[11px] text-muted">
                      明细展示 OOS {activeModeLabel ? `（${activeModeLabel}）` : "样本外"} Top 25
                    </span>
                  </div>
                  {!activeTrades.length ? (
                    <div className="flex h-[180px] items-center justify-center rounded-lg border border-dashed border-line bg-panel text-xs text-muted">
                      {tradeView === "loss" ? "暂无亏损单记录" : "暂无盈利单记录"}
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-lg border border-line bg-panel">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-elevated/80 text-[11px] text-muted">
                          <tr>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">币种 / ID</th>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">方向 / 状态</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                              开/平仓价 · 数量/名义
                            </th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                              入场特征 (ADX/ATR%/偏离)
                            </th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                              毛盈亏 / 磨损 (USDT)
                            </th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                              净盈亏 / R倍数
                            </th>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">
                              持仓 / 开平时间
                            </th>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">
                              开 / 平仓原因
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line-subtle">
                          {activeTrades.map((t) => {
                            const feeDrag = -Math.abs(Number(t.fee_usdt ?? 0));
                            const slipDrag = -Math.abs(Number(t.slippage_usdt ?? 0));
                            const fundImpact = Number(t.funding_usdt ?? 0);
                            const tradeFriction = feeDrag + slipDrag + fundImpact;
                            return (
                              <tr key={t.trade_id} className="hover:bg-hover/40">
                                <td className="whitespace-nowrap px-3 py-2">
                                  <div className="font-mono font-medium text-ink">{t.symbol}</div>
                                  <div
                                    title={t.trade_id}
                                    className="max-w-[140px] truncate font-mono text-[10px] text-muted"
                                  >
                                    {t.trade_id}
                                  </div>
                                </td>
                                <td className="whitespace-nowrap px-3 py-2">
                                  <Badge
                                    variant={t.side === "LONG" ? "up" : "down"}
                                    className="text-[10px]"
                                  >
                                    {SIDE_LABEL[t.side] ?? t.side}
                                  </Badge>
                                  <div className="mt-0.5 text-[10.5px] text-muted">
                                    {REGIME_LABEL[t.regime] ?? t.regime}
                                  </div>
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-right">
                                  <div className="text-ink">
                                    {formatPrice(t.entry_price)} → {formatPrice(t.exit_price)}
                                  </div>
                                  <div className="text-[10px] text-muted">
                                    量 {t.qty} · 名义 {t.notional.toFixed(2)} U
                                  </div>
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-right text-[10.5px] text-muted">
                                  <div>
                                    ADX {t.entry_adx.toFixed(1)} · ATR {t.entry_atr_pct.toFixed(2)}%
                                  </div>
                                  <div>偏离 {t.stretch_atr.toFixed(2)} ATR</div>
                                </td>
                                <td
                                  className="num whitespace-nowrap px-3 py-2 text-right"
                                  title={`毛盈亏 ${formatSignedUsdt(t.gross_pnl)} / 手续费 ${formatSignedUsdt(feeDrag)} / 滑点 ${formatSignedUsdt(slipDrag)} / 资金费 ${formatSignedUsdt(fundImpact)}`}
                                >
                                  <div className="text-[10.5px] text-muted">
                                    毛 {formatSignedUsdt(t.gross_pnl)} · 损{" "}
                                    <span className={pnlColorClass(tradeFriction)}>
                                      {formatSignedUsdt(tradeFriction)}
                                    </span>
                                  </div>
                                  <div className="text-[10px] text-muted">
                                    费{formatSignedUsdt(feeDrag)} · 滑{formatSignedUsdt(slipDrag)} · 资{formatSignedUsdt(fundImpact)}
                                  </div>
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-right">
                                  <div
                                    className={cn(
                                      "font-semibold",
                                      pnlColorClass(t.net_pnl)
                                    )}
                                  >
                                    {formatSignedUsdt(t.net_pnl)}
                                  </div>
                                  <div className={cn("text-[10.5px]", pnlColorClass(t.r_multiple))}>
                                    {t.r_multiple.toFixed(2)}R
                                  </div>
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-[10.5px] text-muted">
                                  <div className="text-ink">
                                    {formatDuration(Math.round(t.hold_hours * 3600))}
                                  </div>
                                  <div>
                                    {formatFullTime(t.entry_ts)} → {formatFullTime(t.exit_ts)}
                                  </div>
                                </td>
                                <td className="max-w-[220px] px-3 py-2 text-[10.5px] text-muted">
                                  <div className="truncate text-ink" title={t.entry_reason}>
                                    开：{t.entry_reason || "--"}
                                  </div>
                                  <div className="truncate" title={t.exit_reason}>
                                    平：{t.exit_reason || "--"}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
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
