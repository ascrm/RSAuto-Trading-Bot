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

const isNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

const METRIC_COMPARE_ROWS: Array<{
  key: keyof OptimizerMetrics;
  label: string;
  format: (v: number | undefined) => string;
}> = [
  { key: "totalReturnPct", label: "总收益率", format: (v) => (isNum(v) ? formatPct(v) : "--") },
  { key: "annualizedReturnPct", label: "年化收益率", format: (v) => (isNum(v) ? formatPct(v) : "--") },
  { key: "calmarRatio", label: "卡尔玛比 (Calmar)", format: (v) => (isNum(v) ? v.toFixed(3) : "--") },
  { key: "sharpeRatio", label: "夏普比 (Sharpe)", format: (v) => (isNum(v) ? v.toFixed(3) : "--") },
  { key: "sortinoRatio", label: "索提诺比 (Sortino)", format: (v) => (isNum(v) ? v.toFixed(3) : "--") },
  { key: "maxDrawdownPct", label: "最大回撤", format: (v) => (isNum(v) ? `${v.toFixed(2)}%` : "--") },
  { key: "winRatePct", label: "胜率", format: (v) => (isNum(v) ? `${v.toFixed(2)}%` : "--") },
  { key: "payoffRatio", label: "盈亏比 (Payoff)", format: (v) => (isNum(v) ? v.toFixed(3) : "--") },
  { key: "profitFactor", label: "Profit Factor", format: (v) => (isNum(v) ? v.toFixed(3) : "--") },
  { key: "expectancyR", label: "单笔期望 R", format: (v) => (isNum(v) ? `${v.toFixed(4)}R` : "--") },
  { key: "stdR", label: "R 标准差", format: (v) => (isNum(v) ? v.toFixed(4) : "--") },
  { key: "tStat", label: "期望 t 检验", format: (v) => (isNum(v) ? `t=${v.toFixed(3)}` : "--") },
  { key: "closedTrades", label: "成交笔数", format: (v) => (isNum(v) ? `${v} 笔` : "--") },
  { key: "maxConsecutiveLosses", label: "最大连亏", format: (v) => (isNum(v) ? `${v} 笔` : "--") },
  { key: "initialUsdt", label: "初始资金", format: (v) => (isNum(v) ? `${v.toFixed(2)} USDT` : "--") },
  { key: "finalEquity", label: "期末净值", format: (v) => (isNum(v) ? `${v.toFixed(2)} USDT` : "--") },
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
  const [showFullMeta, setShowFullMeta] = useState(false);
  const [tradeView, setTradeView] = useState<"loss" | "profit">("loss");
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

  const oosMetrics = best?.oosMetrics;
  const cost = best?.costBreakdown;
  const stress = best?.stress;
  const regimeMap = best?.regimeAttribution ?? {};
  const symbolMap = best?.symbolBreakdown ?? {};
  const regimeEntries = Object.entries(regimeMap);
  const symbolEntries = Object.entries(symbolMap).sort((a, b) => b[1].netPnl - a[1].netPnl);
  const folds = detail?.wfaFolds ?? [];

  const gateResult = detail?.gateResult;
  const gatePassed = gateResult?.passed;
  const gateRejectReasons = gateResult?.rejectReasons ?? [];

  const activeParams = detail?.activeS1Params ?? {};
  const stMeta = SESSION_STATUS_META[detail?.status ?? ""] ?? {
    label: detail?.status ?? "--",
    variant: "default" as const,
  };
  const canUnseal =
    detail?.status === "GATE_PASSED" && detail?.holdoutAudit?.status === "SEALED";
  const rawWorstTrades = detail?.worstTrades ?? [];
  const rawBestTrades = detail?.bestTrades ?? [];
  const lossTrades = rawWorstTrades.filter((t) => t.netPnl < 0);
  const winTrades = rawBestTrades.filter((t) => t.netPnl > 0);
  const activeTrades = tradeView === "loss" ? lossTrades : winTrades;
  const oosClosedTrades = oosMetrics?.closedTrades;
  const isClosedTrades = best?.isMetrics?.closedTrades;
  const winRatePct = oosMetrics?.winRatePct;
  const feeCost = cost && isNum(cost.feeUsdt) ? -Math.abs(cost.feeUsdt) : null;
  const slippageCost = cost && isNum(cost.slippageUsdt) ? -Math.abs(cost.slippageUsdt) : null;
  const fundingNet = cost && isNum(cost.fundingUsdt) ? cost.fundingUsdt : null;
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
                {earlyStopNotice ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-[11px] text-warn">
                    <span>{earlyStopNotice.text}</span>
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
                        pnlColorClass(oosMetrics?.totalReturnPct)
                      )}
                    >
                      {oosMetrics && isNum(oosMetrics.totalReturnPct)
                        ? formatPct(oosMetrics.totalReturnPct)
                        : "--"}
                    </div>
                    <div className="num text-[10.5px] text-muted">
                      年化{" "}
                      {oosMetrics && isNum(oosMetrics.annualizedReturnPct)
                        ? formatPct(oosMetrics.annualizedReturnPct)
                        : "--"}
                    </div>
                  </div>
                  <div className="rounded-md border border-line/70 bg-control/75 p-2.5">
                    <div className="text-[11px] text-muted">OOS 最大回撤 / PF</div>
                    <div className="num mt-0.5 text-base font-semibold text-ink">
                      {oosMetrics && isNum(oosMetrics.maxDrawdownPct)
                        ? `${oosMetrics.maxDrawdownPct.toFixed(2)}%`
                        : "--"}
                    </div>
                    <div className="num text-[10.5px] text-muted">
                      PF {isNum(oosMetrics?.profitFactor) ? oosMetrics.profitFactor.toFixed(2) : "--"} ·{" "}
                      {oosMetrics?.closedTrades ?? 0} 笔
                      {isNum(oosMetrics?.tStat) ? ` · t=${oosMetrics.tStat.toFixed(2)}` : ""}
                    </div>
                  </div>
                  <div className="rounded-md border border-line/70 bg-control/75 p-2.5">
                    <div className="text-[11px] text-muted">高原综合分 / 正期望率</div>
                    <div className="num mt-0.5 text-base font-semibold text-accent-soft">
                      {isNum(best?.compositeScore) ? best.compositeScore.toFixed(3) : "--"}
                    </div>
                    <div className="num text-[10.5px] text-muted">
                      正期望率{" "}
                      {isNum(best?.neighborhood?.neighborPositiveRatio)
                        ? `${(best.neighborhood.neighborPositiveRatio * 100).toFixed(1)}%`
                        : "--"}
                    </div>
                  </div>
                  <div className="rounded-md border border-line/70 bg-control/75 p-2.5">
                    <div className="text-[11px] text-muted">
                      {isNum(stress?.droppedTopTrades) && stress.droppedTopTrades > 0
                        ? `2x 滑点 / 去前 ${stress.droppedTopTrades} 笔`
                        : "2x 滑点 / 去极值收益"}
                    </div>
                    <div className="num mt-0.5 text-base font-semibold text-ink">
                      {stress && isNum(stress.doubleSlippageReturnPct)
                        ? formatPct(stress.doubleSlippageReturnPct)
                        : "--"}
                    </div>
                    <div className="num text-[10.5px] text-muted">
                      {isNum(stress?.droppedTopTrades) && stress.droppedTopTrades > 0
                        ? `去前${stress.droppedTopTrades}笔 `
                        : "去极值 "}
                      {stress && isNum(stress.withoutTop5PctTradesReturnPct)
                        ? formatPct(stress.withoutTop5PctTradesReturnPct)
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
                                  {isNum(cfg.effectiveIsDays) &&
                                  isNum(cfg.effectiveOosDays) &&
                                  (Number(cfg.effectiveIsDays) !== Number(cfg.isDays) ||
                                    Number(cfg.effectiveOosDays) !== Number(cfg.oosDays))
                                    ? `（实际 ${cfg.effectiveIsDays}d / ${cfg.effectiveOosDays}d · ${String(cfg.effectiveFolds ?? folds.length)}折）`
                                    : ""}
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
                                <span className="text-muted">交易方向：</span>
                                <span className="text-ink">
                                  {cfg.enableShort === false ? "仅做多" : "多空双边"}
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

              {/* Promotion Gate 准入门禁 */}
              {gateResult && typeof gatePassed === "boolean" ? (
                <section className="rounded-lg border border-line bg-panel p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {gatePassed ? (
                        <CheckCircle2 className="h-4 w-4 text-up" />
                      ) : (
                        <XCircle className="h-4 w-4 text-down" />
                      )}
                      <h3 className="text-xs font-semibold text-ink">
                        Promotion Gate 准入门禁
                      </h3>
                      <Badge
                        variant={gatePassed ? "up" : "down"}
                        className="text-[10.5px]"
                      >
                        {gatePassed ? "通过" : `未通过 (${gateRejectReasons.length})`}
                      </Badge>
                    </div>
                  </div>

                  {gateRejectReasons.length > 0 ? (
                    <ul className="mt-3 list-inside list-disc space-y-1 rounded-md border border-down/45 bg-down/10 px-3 py-2 text-xs text-down">
                      {gateRejectReasons.map((reason, idx) => (
                        <li key={idx}>{reason}</li>
                      ))}
                    </ul>
                  ) : null}
                </section>
              ) : null}

              {/* 吸顶紧凑 5 Tab 分析区 */}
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
                    trial={best}
                    rounds={detail.rounds ?? []}
                    earlyStopLabel={earlyStopNotice?.shortLabel}
                  />

                  {best?.isMetrics || oosMetrics ? (
                    <div className="overflow-x-auto rounded-lg border border-line bg-panel">
                      <div className="border-b border-line px-3 py-2 text-xs font-semibold text-ink">
                        IS 样本内 vs OOS 样本外全量绩效指标
                      </div>
                      <table className="w-full text-left text-xs">
                        <thead className="bg-elevated/80 text-[11px] text-muted">
                          <tr>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">指标</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                              IS 样本内均值/汇总
                            </th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">
                              OOS 样本外拼接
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
                                {row.format(oosMetrics?.[row.key])}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}

                  {haltComparison ? (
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
                            {
                              key: "crossFoldHalt",
                              fallbackLabel: "模拟实盘（跨Fold熔断）",
                              row: haltComparison.crossFoldHalt,
                            },
                            {
                              key: "perFoldIndependent",
                              fallbackLabel: "分Fold独立评估（不跨折熔断）",
                              row: haltComparison.perFoldIndependent,
                            },
                          ].map(({ key, fallbackLabel, row: modeRow }) => {
                            const haltedList = modeRow.haltedFoldIndices ?? [];
                            return (
                              <tr key={key} className="hover:bg-hover/40">
                                <td className="whitespace-nowrap px-3 py-2 font-medium text-ink">
                                  {modeRow.label || fallbackLabel}
                                </td>
                                <td
                                  className={cn(
                                    "num whitespace-nowrap px-3 py-2 text-right font-semibold",
                                    pnlColorClass(modeRow.totalReturnPct)
                                  )}
                                >
                                  {isNum(modeRow.totalReturnPct)
                                    ? formatPct(modeRow.totalReturnPct)
                                    : "--"}
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                  {isNum(modeRow.maxDrawdownPct)
                                    ? `${modeRow.maxDrawdownPct.toFixed(2)}%`
                                    : "--"}
                                  {isNum(modeRow.maxSingleFoldDdPct) ? (
                                    <span className="ml-1 text-[10.5px] text-muted">
                                      (单折 {modeRow.maxSingleFoldDdPct.toFixed(2)}%)
                                    </span>
                                  ) : null}
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                                  {modeRow.closedTrades}
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                  {isNum(modeRow.profitFactor)
                                    ? modeRow.profitFactor.toFixed(2)
                                    : "--"}
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                  {isNum(modeRow.tStat) ? modeRow.tStat.toFixed(2) : "--"}
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                                  {isNum(modeRow.positiveFoldRatio)
                                    ? `${(modeRow.positiveFoldRatio * 100).toFixed(1)}%`
                                    : "--"}
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-[11px]">
                                  {haltedList.length > 0 ? (
                                    <span className="text-down">
                                      {haltedList.map((idx) => `第${idx + 1}折`).join("、")}
                                    </span>
                                  ) : (
                                    <span className="text-muted">无</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : null}

                  {folds.length > 0 ? (
                    <div className="overflow-x-auto rounded-lg border border-line bg-panel">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
                        <span className="text-xs font-semibold text-ink">WFA 逐折明细</span>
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
                                分折独立 OOS
                              </th>
                            ) : null}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line-subtle">
                          {folds.map((f) => {
                            const crossFold = crossFoldMode?.folds?.find(
                              (x) => x.foldIndex === f.foldIndex
                            );
                            const indepFold = indepMode?.folds?.find(
                              (x) => x.foldIndex === f.foldIndex
                            );
                            return (
                              <tr key={f.foldIndex} className="hover:bg-hover/40">
                                <td className="num whitespace-nowrap px-3 py-2 font-medium text-ink">
                                  <div className="flex items-center gap-1.5">
                                    <span>第 {f.foldIndex + 1} 折</span>
                                    {crossFold?.triggeredHalt ? (
                                      <Badge variant="down" className="px-1.5 py-0 text-[10px]">
                                        触发熔断
                                      </Badge>
                                    ) : crossFold?.haltedByPrevFold ? (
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
                                  {isNum(f.oosMaxDdPct) ? `${f.oosMaxDdPct.toFixed(2)}%` : "--"}
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                                  {f.oosTrades}
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                  {isNum(f.oosProfitFactor) ? f.oosProfitFactor.toFixed(2) : "--"}
                                </td>
                                {haltComparison ? (
                                  <td className="num whitespace-nowrap px-3 py-2 text-right text-[11px]">
                                    {indepFold ? (
                                      <div className="space-y-0.5">
                                        <div className={cn("font-medium", pnlColorClass(indepFold.oosReturnPct))}>
                                          {formatPct(indepFold.oosReturnPct)}
                                        </div>
                                        <div className="text-[10px] text-muted">
                                          DD {isNum(indepFold.oosMaxDdPct) ? `${indepFold.oosMaxDdPct.toFixed(2)}%` : "--"} · {indepFold.oosTrades} 笔
                                          {indepFold.halted ? " · 熔断" : ""}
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
                    regimes={regimeMap}
                    symbols={symbolMap}
                    cost={cost}
                  />

                  {cost || stress ? (
                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="rounded-lg border border-line bg-panel p-3">
                        <div className="mb-2 text-xs font-semibold text-ink">
                          摩擦成本拆解（costBreakdown）
                        </div>
                        <div className="divide-y divide-line-subtle text-xs">
                          <div className="flex justify-between py-1">
                            <span className="text-muted">毛盈亏</span>
                            <span className="num text-ink">
                              {cost ? formatSignedUsdt(cost.grossPnlUsdt) : "--"}
                            </span>
                          </div>
                          <div className="flex justify-between py-1">
                            <span className="text-muted">手续费</span>
                            <span className="num text-ink">
                              {cost ? formatSignedUsdt(-Math.abs(cost.feeUsdt)) : "--"}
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
                              {cost ? formatSignedUsdt(cost.fundingUsdt) : "--"}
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
                          压力测试与分布指标（stress）
                        </div>
                        <div className="divide-y divide-line-subtle text-xs">
                          <div className="flex justify-between py-1">
                            <span className="text-muted">盈利 Fold 占比</span>
                            <span className="num text-ink">
                              {isNum(stress?.positiveFoldRatio)
                                ? `${(stress.positiveFoldRatio * 100).toFixed(1)}%`
                                : "--"}
                            </span>
                          </div>
                          <div className="flex justify-between py-1">
                            <span className="text-muted">正收益币种占比</span>
                            <span className="num text-ink">
                              {isNum(stress?.positiveSymbolRatio)
                                ? `${(stress.positiveSymbolRatio * 100).toFixed(1)}%${
                                    isNum(stress.positiveSymbolCount) &&
                                    isNum(stress.tradedSymbolCount) &&
                                    isNum(stress.totalSymbolCount)
                                      ? ` (${stress.positiveSymbolCount}/${stress.tradedSymbolCount} 活跃 · 总 ${stress.totalSymbolCount})`
                                      : ""
                                  }`
                                : "--"}
                            </span>
                          </div>
                          <div className="flex justify-between py-1">
                            <span className="text-muted">单币最大盈利占比</span>
                            <span className="num text-ink">
                              {isNum(stress?.maxSymbolProfitShare)
                                ? `${(stress.maxSymbolProfitShare * 100).toFixed(1)}%`
                                : "--"}
                            </span>
                          </div>
                          <div className="flex justify-between py-1">
                            <span className="text-muted">2x 滑点压测（收益 / PF）</span>
                            <span className="num text-ink">
                              {stress && isNum(stress.doubleSlippageReturnPct) && isNum(stress.doubleSlippageProfitFactor)
                                ? `${formatPct(stress.doubleSlippageReturnPct)} / PF ${stress.doubleSlippageProfitFactor.toFixed(3)}`
                                : "--"}
                            </span>
                          </div>
                          <div className="flex justify-between py-1">
                            <span className="text-muted">
                              {isNum(stress?.droppedTopTrades) && stress.droppedTopTrades > 0
                                ? `剔除前${stress.droppedTopTrades}笔最大盈利（收益 / PF）`
                                : "剔除极值暴利单（收益 / PF）"}
                            </span>
                            <span className="num text-ink">
                              {stress && isNum(stress.withoutTop5PctTradesReturnPct) && isNum(stress.withoutTop5PctProfitFactor)
                                ? `${formatPct(stress.withoutTop5PctTradesReturnPct)} / PF ${stress.withoutTop5PctProfitFactor.toFixed(3)}`
                                : "--"}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {regimeEntries.length > 0 ? (
                    <div className="overflow-x-auto rounded-lg border border-line bg-panel">
                      <div className="border-b border-line px-3 py-2 text-xs font-semibold text-ink">
                        行情状态归因明细（regimeAttribution）
                      </div>
                      <table className="w-full text-left text-xs">
                        <thead className="bg-elevated/80 text-[11px] text-muted">
                          <tr>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">行情状态</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">笔数</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">胜率</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">PF</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">净盈亏</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line-subtle">
                          {regimeEntries.map(([regime, stat]) => (
                            <tr key={regime} className="hover:bg-hover/40">
                              <td className="whitespace-nowrap px-3 py-2 text-ink">
                                {REGIME_LABEL[regime] ?? regime}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                                {stat.trades}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                {isNum(stat.winRatePct) ? `${stat.winRatePct.toFixed(2)}%` : "--"}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                {isNum(stat.profitFactor) ? stat.profitFactor.toFixed(3) : "--"}
                              </td>
                              <td
                                className={cn(
                                  "num whitespace-nowrap px-3 py-2 text-right font-medium",
                                  pnlColorClass(stat.netPnl)
                                )}
                              >
                                {formatSignedUsdt(stat.netPnl)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}

                  {symbolEntries.length > 0 ? (
                    <div className="overflow-x-auto rounded-lg border border-line bg-panel">
                      <div className="border-b border-line px-3 py-2 text-xs font-semibold text-ink">
                        跨币种绩效明细（symbolBreakdown）
                      </div>
                      <table className="w-full text-left text-xs">
                        <thead className="bg-elevated/80 text-[11px] text-muted">
                          <tr>
                            <th className="whitespace-nowrap px-3 py-2 font-medium">币种</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">笔数</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">胜率</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">PF</th>
                            <th className="whitespace-nowrap px-3 py-2 text-right font-medium">净盈亏</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line-subtle">
                          {symbolEntries.map(([symbol, stat]) => (
                            <tr key={symbol} className="hover:bg-hover/40">
                              <td className="whitespace-nowrap px-3 py-2 font-mono font-medium text-ink">
                                {symbol}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">
                                {stat.trades}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                {isNum(stat.winRatePct) ? `${stat.winRatePct.toFixed(2)}%` : "--"}
                              </td>
                              <td className="num whitespace-nowrap px-3 py-2 text-right text-ink">
                                {isNum(stat.profitFactor) ? stat.profitFactor.toFixed(3) : "--"}
                              </td>
                              <td
                                className={cn(
                                  "num whitespace-nowrap px-3 py-2 text-right font-medium",
                                  pnlColorClass(stat.netPnl)
                                )}
                              >
                                {formatSignedUsdt(stat.netPnl)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </TabsContent>

                <TabsContent value="trades" className="mt-4 space-y-3">
                  {oosMetrics || cost ? (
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
                      明细展示 OOS 样本外 Top 20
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
                            const feeDrag = -Math.abs(Number(t.feeUsdt ?? 0));
                            const slipDrag = -Math.abs(Number(t.slippageUsdt ?? 0));
                            const fundImpact = Number(t.fundingUsdt ?? 0);
                            const tradeFriction = feeDrag + slipDrag + fundImpact;
                            return (
                              <tr key={t.tradeId} className="hover:bg-hover/40">
                                <td className="whitespace-nowrap px-3 py-2">
                                  <div className="font-mono font-medium text-ink">{t.symbol}</div>
                                  <div
                                    title={t.tradeId}
                                    className="max-w-[140px] truncate font-mono text-[10px] text-muted"
                                  >
                                    {t.tradeId}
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
                                    {formatPrice(t.entryPrice)} → {formatPrice(t.exitPrice)}
                                  </div>
                                  <div className="text-[10px] text-muted">
                                    量 {t.qty} · 名义 {Number(t.notional ?? 0).toFixed(2)} U
                                  </div>
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-right text-[10.5px] text-muted">
                                  <div>
                                    ADX {Number(t.entryAdx ?? 0).toFixed(1)} · ATR {Number(t.entryAtrPct ?? 0).toFixed(2)}%
                                  </div>
                                  <div>偏离 {Number(t.stretchAtr ?? 0).toFixed(2)} ATR</div>
                                </td>
                                <td
                                  className="num whitespace-nowrap px-3 py-2 text-right"
                                  title={`毛盈亏 ${formatSignedUsdt(t.grossPnl)} / 手续费 ${formatSignedUsdt(feeDrag)} / 滑点 ${formatSignedUsdt(slipDrag)} / 资金费 ${formatSignedUsdt(fundImpact)}`}
                                >
                                  <div className="text-[10.5px] text-muted">
                                    毛 {formatSignedUsdt(t.grossPnl)} · 损{" "}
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
                                      pnlColorClass(t.netPnl)
                                    )}
                                  >
                                    {formatSignedUsdt(t.netPnl)}
                                  </div>
                                  <div className={cn("text-[10.5px]", pnlColorClass(t.rMultiple))}>
                                    {Number(t.rMultiple ?? 0).toFixed(2)}R
                                  </div>
                                </td>
                                <td className="num whitespace-nowrap px-3 py-2 text-[10.5px] text-muted">
                                  <div className="text-ink">
                                    {formatDuration(Math.round(Number(t.holdHours ?? 0) * 3600))}
                                  </div>
                                  <div>
                                    {formatFullTime(t.entryTs)} → {formatFullTime(t.exitTs)}
                                  </div>
                                </td>
                                <td className="max-w-[220px] px-3 py-2 text-[10.5px] text-muted">
                                  <div className="truncate text-ink" title={t.entryReason}>
                                    开：{t.entryReason || "--"}
                                  </div>
                                  <div className="truncate" title={t.exitReason}>
                                    平：{t.exitReason || "--"}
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
