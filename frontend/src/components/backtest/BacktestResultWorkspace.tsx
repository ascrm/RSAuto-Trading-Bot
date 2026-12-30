import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import {
  AlertTriangle,
  BarChart3,
  Check,
  ChevronDown,
  Maximize2,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import { getBacktestStrategyName } from "@/components/backtest/strategyMeta";
import {
  BacktestCharts,
  type BacktestDiagnosticTab,
} from "@/components/charts/BacktestCharts";
import {
  KLineChart,
  type KLineChartHandle,
  type KLineIndicatorsState,
} from "@/components/charts/KLineChart";
import {
  SyncedEquityChart,
  type SyncedEquityChartHandle,
  type SyncedEquityReplayState,
} from "@/components/charts/SyncedEquityChart";
import { VirtualDataTable } from "@/components/tables/VirtualDataTable";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip } from "@/components/ui/tooltip";
import type {
  BacktestHistoryItem,
  BacktestResult,
  BacktestTradeRecord,
} from "@/types/backtest";
import type { KLineInterval, MarketType } from "@/types/market";
import { cn } from "@/utils/cn";
import {
  formatFullTime,
  formatOrderSide,
  formatPct,
  formatPrice,
  formatQty,
  formatSignedUsdt,
  formatTime,
  formatUsdt,
  pnlColorClass,
} from "@/utils/format";

export type BacktestBottomTab = "trades" | BacktestDiagnosticTab;

export const DEFAULT_BT_INDICATORS: KLineIndicatorsState = {
  ma: false,
  ema200: true,
  boll: false,
  dc20: true,
  volume: false,
  macd: false,
  showMarkers: true,
  showPriceLines: false,
};

const INDICATOR_OPTIONS: Array<{
  title: string;
  items: Array<{ key: keyof KLineIndicatorsState; label: string }>;
}> = [
  {
    title: "主图叠加",
    items: [
      { key: "ema200", label: "EMA200" },
      { key: "dc20", label: "DC20" },
      { key: "ma", label: "MA" },
      { key: "boll", label: "BOLL" },
    ],
  },
  {
    title: "副图指标",
    items: [
      { key: "volume", label: "VOL" },
      { key: "macd", label: "MACD" },
    ],
  },
  {
    title: "交易图层",
    items: [{ key: "showMarkers", label: "买卖点" }],
  },
];

function tradeRowKey(row: BacktestTradeRecord, index: number): string {
  return `${row.ts}-${row.side}-${row.price}-${row.amount}-${index}`;
}

function KpiCard({
  label,
  value,
  sub,
  valueClassName,
  tooltip,
}: {
  label: string;
  value: string;
  sub: string;
  valueClassName?: string;
  tooltip?: string;
}) {
  const card = (
    <div className="flex flex-col justify-start rounded-md border border-line/70 bg-panel px-2.5 py-2.5">
      <span className="truncate text-[11px] text-muted">{label}</span>
      <span
        className={cn(
          "num mt-1 whitespace-nowrap text-[18px] font-semibold leading-tight text-ink",
          valueClassName
        )}
      >
        {value}
      </span>
      <span className="num mt-1 truncate text-[10.5px] text-muted">{sub}</span>
    </div>
  );
  return tooltip ? <Tooltip content={tooltip}>{card}</Tooltip> : card;
}

export interface BacktestResultWorkspaceProps {
  result: BacktestResult | null;
  recentThree: BacktestHistoryItem[];
  hasEligibleSymbol: boolean;
  isRunning: boolean;
  chartSymbol: string;
  resultMarket: MarketType;
  chartInterval: KLineInterval;
  indicators: KLineIndicatorsState;
  bottomTab: BacktestBottomTab;
  selectedTradeKey: string | null;
  selectedTradeTs: number | null;
  replayState: SyncedEquityReplayState;
  equityHandle: SyncedEquityChartHandle | null;
  onStartSubmit: () => void;
  onLoadHistory: (runId: string) => void;
  onSetIndicators: React.Dispatch<React.SetStateAction<KLineIndicatorsState>>;
  onSetBottomTab: (tab: BacktestBottomTab) => void;
  onResetView: () => void;
  onClearSelectedTrade: () => void;
  onSelectTrade: (key: string, ts: number) => void;
  onKlineReady: (handle: KLineChartHandle | null) => void;
  onEquityReady: (handle: SyncedEquityChartHandle | null) => void;
  onReplayStateChange: (state: SyncedEquityReplayState) => void;
}

export function BacktestResultWorkspace({
  result,
  recentThree,
  hasEligibleSymbol,
  isRunning,
  chartSymbol,
  resultMarket,
  chartInterval,
  indicators,
  bottomTab,
  selectedTradeKey,
  selectedTradeTs,
  replayState,
  equityHandle,
  onStartSubmit,
  onLoadHistory,
  onSetIndicators,
  onSetBottomTab,
  onResetView,
  onClearSelectedTrade,
  onSelectTrade,
  onKlineReady,
  onEquityReady,
  onReplayStateChange,
}: BacktestResultWorkspaceProps) {
  const enabledIndicatorCount = useMemo(
    () =>
      INDICATOR_OPTIONS.reduce(
        (acc, g) => acc + g.items.filter((i) => indicators[i.key]).length,
        0
      ),
    [indicators]
  );

  const tradeColumns = useMemo<ColumnDef<BacktestTradeRecord, unknown>[]>(
    () => [
      {
        accessorKey: "ts",
        header: "时间",
        size: 124,
        cell: ({ row }) => (
          <span className="num text-muted">{formatTime(row.original.ts, true)}</span>
        ),
      },
      {
        accessorKey: "side",
        header: "方向",
        size: 76,
        cell: ({ row }) => {
          const info = formatOrderSide(row.original.side);
          return <Badge variant={info.variant}>{info.label}</Badge>;
        },
      },
      {
        accessorKey: "price",
        header: "成交价",
        meta: { align: "right" },
        cell: ({ row }) => <span className="num">{formatPrice(row.original.price)}</span>,
      },
      {
        accessorKey: "amount",
        header: "数量",
        meta: { align: "right" },
        cell: ({ row }) => <span className="num">{formatQty(row.original.amount)}</span>,
      },
      {
        accessorKey: "cost",
        header: "成交额",
        meta: { align: "right" },
        cell: ({ row }) => <span className="num">{formatUsdt(row.original.cost)}</span>,
      },
      {
        accessorKey: "fee",
        header: "手续费",
        meta: { align: "right" },
        cell: ({ row }) => <span className="num text-muted">{formatUsdt(row.original.fee, 4)}</span>,
      },
      {
        accessorKey: "pnl",
        header: "净盈亏",
        meta: { align: "right" },
        cell: ({ row }) =>
          row.original.pnl === null ? (
            <span className="text-muted">--</span>
          ) : (
            <span className={cn("num font-medium", pnlColorClass(row.original.pnl))}>
              {formatSignedUsdt(row.original.pnl)}
            </span>
          ),
      },
      {
        accessorKey: "reason",
        header: "原因",
        cell: ({ row }) => {
          const reason = row.original.reason;
          const span = (
            <span className="block max-w-[200px] truncate text-muted">
              {reason || "--"}
            </span>
          );
          return reason ? <Tooltip content={reason}>{span}</Tooltip> : span;
        },
      },
    ],
    []
  );

  if (!result) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <div className="flex h-full min-h-[420px] flex-col items-center justify-center gap-4 rounded-lg border border-dashed border-line bg-panel/40 p-8 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-elevated text-muted">
            <BarChart3 className="h-5 w-5" />
          </div>
          <p className="text-base font-medium text-ink">准备就绪，等待回测</p>
          <Button
            type="button"
            disabled={!hasEligibleSymbol || isRunning}
            loading={isRunning}
            onClick={onStartSubmit}
          >
            {!isRunning ? <Play className="h-3.5 w-3.5" /> : null}
            开始回测
          </Button>

          {recentThree.length > 0 ? (
            <div className="mt-4 w-full max-w-2xl space-y-2 text-left">
              <div className="text-[11px] font-medium text-muted">最近回测</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {recentThree.map((item) => (
                  <button
                    key={item.runId}
                    type="button"
                    onClick={() => onLoadHistory(item.runId)}
                    className="flex flex-col gap-1 rounded-md border border-line/70 bg-panel px-3 py-2.5 text-left transition-colors hover:border-line-strong hover:bg-hover/60"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-xs font-medium text-ink">
                        {item.symbol}
                      </span>
                      <span
                        className={cn(
                          "num shrink-0 text-xs font-semibold",
                          pnlColorClass(item.metrics.totalReturnPct)
                        )}
                      >
                        {formatPct(item.metrics.totalReturnPct)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-muted">
                      <span className="truncate">
                        {getBacktestStrategyName(item.strategy)} · {item.timeframe}
                      </span>
                      <span className="num shrink-0">{item.metrics.tradeCount} 笔</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  const metrics = result.metrics;
  const totalFriction = metrics.totalFees + metrics.slippageLoss;
  const netProfit = metrics.finalEquity - metrics.initialUsdt;
  const riskHints: string[] = [];
  if (metrics.tradeCount < 15) {
    riskHints.push(
      `成交仅 ${metrics.tradeCount} 笔，样本偏少，建议拉长回测周期后再评估`
    );
  }
  if (Math.abs(metrics.maxDrawdownPct) > 25) {
    riskHints.push(
      `最大回撤达 ${Math.abs(metrics.maxDrawdownPct).toFixed(1)}%，波动偏大，建议收紧止损或降仓`
    );
  }
  if (
    (netProfit > 0 && totalFriction > netProfit * 0.5) ||
    (netProfit <= 0 && metrics.initialUsdt > 0 && totalFriction > metrics.initialUsdt * 0.05)
  ) {
    riskHints.push(
      `手续费和滑点磨损较高（${formatUsdt(totalFriction)} USDT），正在明显吞噬收益`
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3">
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
          <KpiCard
            label="总收益率"
            value={formatPct(metrics.totalReturnPct)}
            sub={`期末 ${formatUsdt(metrics.finalEquity)} · 基准 ${formatPct(metrics.buyAndHoldPct)}`}
            tooltip={`期末净值 ${formatUsdt(metrics.finalEquity)} USDT · 买入持有基准 ${formatPct(metrics.buyAndHoldPct)}`}
            valueClassName={pnlColorClass(metrics.totalReturnPct)}
          />
          <KpiCard
            label="最大回撤"
            value={formatPct(-Math.abs(metrics.maxDrawdownPct), 2, false)}
            sub={`最大连亏 ${metrics.maxConsecutiveLosses} 次`}
            valueClassName="text-down"
          />
          <KpiCard
            label="胜率"
            value={formatPct(metrics.winRatePct, 1, false)}
            sub={`${metrics.winTrades} 胜 / ${metrics.lossTrades} 负`}
          />
          <KpiCard
            label="盈亏比"
            value={metrics.profitFactor.toFixed(2)}
            sub={`净盈亏 ${formatSignedUsdt(netProfit)} USDT`}
          />
          <KpiCard
            label="交易笔数"
            value={`${metrics.tradeCount} 笔`}
            sub={`总磨损 ${formatUsdt(totalFriction)} USDT`}
            tooltip={`手续费 ${formatUsdt(metrics.totalFees, 4)} USDT · 滑点 ${formatUsdt(metrics.slippageLoss, 4)} USDT · 资金费 ${formatSignedUsdt(metrics.fundingPnl, 4)} USDT`}
          />
        </div>

        {riskHints.length > 0 ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-warn/35 bg-warn/10 px-3 py-1.5 text-[11px] text-warn">
            {riskHints.slice(0, 3).map((hint) => (
              <span key={hint} className="inline-flex items-center gap-1.5">
                <AlertTriangle className="h-3 w-3 shrink-0" />
                <span>{hint}</span>
              </span>
            ))}
          </div>
        ) : null}

        <div className="overflow-hidden rounded-lg border border-line bg-panel">
          <div className="flex h-9 items-center justify-between border-b border-line bg-elevated px-3 text-xs">
            <span className="font-mono font-medium text-ink">
              {chartSymbol} · {chartInterval}
            </span>
            <div className="flex items-center gap-1.5">
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="group flex h-7 items-center gap-1 rounded border border-line bg-control px-2 text-xs text-ink transition-colors hover:border-line-strong data-[state=open]:border-accent"
                  >
                    <span>
                      指标 (<span className="num">{enabledIndicatorCount}</span>)
                    </span>
                    <ChevronDown className="h-3 w-3 text-muted transition-transform duration-150 group-data-[state=open]:rotate-180" />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-[196px] p-1.5">
                  <div className="space-y-1">
                    {INDICATOR_OPTIONS.map((group, gIdx) => (
                      <div
                        key={group.title}
                        className={gIdx > 0 ? "border-t border-line-subtle pt-1" : ""}
                      >
                        <div className="px-2 py-0.5 text-[11px] font-medium text-muted">
                          {group.title}
                        </div>
                        {group.items.map(({ key, label }) => {
                          const checked = indicators[key];
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() =>
                                onSetIndicators((prev) => ({
                                  ...prev,
                                  [key]: !prev[key],
                                }))
                              }
                              className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-ink transition-colors hover:bg-hover"
                            >
                              <span
                                className={cn(
                                  "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition-colors",
                                  checked
                                    ? "border-accent bg-accent text-white"
                                    : "border-line-strong bg-control"
                                )}
                              >
                                {checked ? (
                                  <Check className="h-2.5 w-2.5 stroke-[3]" />
                                ) : null}
                              </span>
                              <span>{label}</span>
                            </button>
                          );
                        })}
                      </div>
                    ))}
                    <div className="flex justify-end border-t border-line-subtle px-1 pt-1">
                      <button
                        type="button"
                        onClick={() => onSetIndicators({ ...DEFAULT_BT_INDICATORS })}
                        className="rounded px-2 py-0.5 text-xs text-muted hover:bg-hover hover:text-ink"
                      >
                        重置默认
                      </button>
                    </div>
                  </div>
                </PopoverContent>
              </Popover>

              {replayState.replaying ? (
                <>
                  <span className="num rounded bg-control px-2 py-0.5 text-[11px] text-accent-soft">
                    回放中 {replayState.pct}%
                  </span>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className="h-7 px-2 text-[11px]"
                    onClick={() => equityHandle?.skipReplay()}
                  >
                    跳过
                  </Button>
                </>
              ) : (
                <Tooltip content="动态播放净值生成过程">
                  <span className="inline-flex">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      className="h-7 px-2 text-[11px]"
                      disabled={!replayState.canReplay}
                      onClick={() => equityHandle?.startReplay()}
                    >
                      <RotateCcw className="h-3 w-3" />
                      重播
                    </Button>
                  </span>
                </Tooltip>
              )}

              <Tooltip content="重置双图视角">
                <button
                  type="button"
                  onClick={onResetView}
                  aria-label="重置双图视角"
                  className="flex h-7 w-7 items-center justify-center rounded border border-line bg-control text-muted transition-colors hover:border-line-strong hover:text-ink"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
            </div>
          </div>

          <div className="h-[300px] w-full border-b border-line">
            <KLineChart
              symbol={chartSymbol}
              market={resultMarket}
              interval={chartInterval}
              bars={result.klines}
              indicators={indicators}
              markers={result.markers}
              live={false}
              fitTriggerKey={result.runId}
              onChartReady={onKlineReady}
            />
          </div>

          <div className="h-[210px] w-full">
            <SyncedEquityChart
              equityCurve={result.equityCurve}
              drawdownCurve={result.drawdownCurve}
              initialUsdt={result.metrics.initialUsdt}
              replayKey={result.runId}
              onChartReady={onEquityReady}
              onReplayStateChange={onReplayStateChange}
            />
          </div>
        </div>

        <div className="overflow-hidden rounded-lg border border-line bg-panel">
          <div className="flex items-center justify-between gap-2 border-b border-line px-3">
            <Tabs
              value={bottomTab}
              onValueChange={(v) => onSetBottomTab(v as BacktestBottomTab)}
            >
              <TabsList className="border-b-0">
                <TabsTrigger value="trades" className="py-2 text-xs">
                  成交明细 (<span className="num">{result.trades.length}</span>)
                </TabsTrigger>
                <TabsTrigger value="pnl" className="py-2 text-xs">
                  盈亏分布
                </TabsTrigger>
                <TabsTrigger value="holding" className="py-2 text-xs">
                  持仓时长
                </TabsTrigger>
                <TabsTrigger value="monthly" className="py-2 text-xs">
                  月度热力
                </TabsTrigger>
              </TabsList>
            </Tabs>

            <div className="flex shrink-0 items-center gap-2 text-xs text-muted">
              {bottomTab === "trades" && selectedTradeTs !== null ? (
                <>
                  <span className="num text-ink">
                    当前聚焦：{formatFullTime(selectedTradeTs)}
                  </span>
                  <button
                    type="button"
                    onClick={onClearSelectedTrade}
                    className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-muted hover:bg-hover hover:text-ink"
                  >
                    <X className="h-3 w-3" />
                    清除聚焦
                  </button>
                </>
              ) : null}
            </div>
          </div>

          {bottomTab === "trades" ? (
            <VirtualDataTable
              data={result.trades}
              columns={tradeColumns}
              heightClassName="h-[300px]"
              className="rounded-none border-0"
              resetSortKey={result.runId}
              resetScrollKey={result.runId}
              getRowKey={(row, idx) => tradeRowKey(row, idx)}
              selectedRowKey={selectedTradeKey}
              onRowClick={(row, idx) => {
                onSelectTrade(tradeRowKey(row, idx), row.ts);
              }}
              emptyText="本次回测区间未触发交易信号"
            />
          ) : (
            <BacktestCharts
              activeChart={bottomTab}
              monthlyReturns={result.monthlyReturns}
              pnlDistribution={result.pnlDistribution}
              holdingScatter={result.holdingScatter}
            />
          )}
        </div>
      </div>
    </div>
  );
}
