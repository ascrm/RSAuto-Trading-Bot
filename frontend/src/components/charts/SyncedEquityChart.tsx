import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  AreaSeries,
  ColorType,
  createChart,
  CrosshairMode,
  LineSeries,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { DrawdownPoint, EquityPoint } from "@/types/backtest";
import {
  formatChartCrosshairTime,
  formatChartTickMark,
  getChartTheme,
} from "@/utils/chartTheme";
import { formatPct, formatUsdt } from "@/utils/format";
import { toUtcSec } from "@/utils/indicators";

export interface SyncedEquityReplayState {
  replaying: boolean;
  pct: number;
  canReplay: boolean;
}

export interface SyncedEquityChartHandle {
  chart: IChartApi;
  equitySeries: ISeriesApi<"Line">;
  focusRange: (fromTsMs: number, toTsMs: number, intervalMs?: number) => void;
  startReplay: () => void;
  skipReplay: () => void;
}

interface SyncedEquityChartProps {
  equityCurve: EquityPoint[];
  drawdownCurve: DrawdownPoint[];
  initialUsdt: number;
  replayKey?: string;
  onChartReady?: (handle: SyncedEquityChartHandle | null) => void;
  onReplayStateChange?: (state: SyncedEquityReplayState) => void;
}

interface CleanEquityPoint {
  time: UTCTimestamp;
  equity: number;
  benchmark: number | null;
}

interface CleanDrawdownPoint {
  time: UTCTimestamp;
  drawdownPct: number;
}

function dedupeEquity(points: EquityPoint[]): CleanEquityPoint[] {
  const byTime = new Map<number, CleanEquityPoint>();
  for (const p of points) {
    if (!Number.isFinite(p.ts) || !Number.isFinite(p.equity)) continue;
    const t = toUtcSec(p.ts);
    byTime.set(t, {
      time: t,
      equity: p.equity,
      benchmark:
        p.benchmark !== undefined && p.benchmark !== null && Number.isFinite(p.benchmark)
          ? p.benchmark
          : null,
    });
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

function dedupeDrawdown(points: DrawdownPoint[]): CleanDrawdownPoint[] {
  const byTime = new Map<number, CleanDrawdownPoint>();
  for (const p of points) {
    if (!Number.isFinite(p.ts) || !Number.isFinite(p.drawdownPct)) continue;
    const t = toUtcSec(p.ts);
    byTime.set(t, {
      time: t,
      drawdownPct: p.drawdownPct > 0 ? -p.drawdownPct : p.drawdownPct,
    });
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

export function SyncedEquityChart({
  equityCurve,
  drawdownCurve,
  initialUsdt,
  replayKey,
  onChartReady,
  onReplayStateChange,
}: SyncedEquityChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const equitySeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const benchSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const ddSeriesRef = useRef<ISeriesApi<"Area"> | null>(null);
  const rafRef = useRef<number | null>(null);
  const replayIdxRef = useRef<number>(0);
  const cleanEqRef = useRef<CleanEquityPoint[]>([]);
  const cleanDdRef = useRef<CleanDrawdownPoint[]>([]);
  const onChartReadyRef = useRef(onChartReady);
  const onReplayStateChangeRef = useRef(onReplayStateChange);
  onChartReadyRef.current = onChartReady;
  onReplayStateChangeRef.current = onReplayStateChange;

  const cleanEq = useMemo(() => dedupeEquity(equityCurve), [equityCurve]);
  const cleanDd = useMemo(() => dedupeDrawdown(drawdownCurve), [drawdownCurve]);
  cleanEqRef.current = cleanEq;
  cleanDdRef.current = cleanDd;

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const renderAllData = useCallback(() => {
    stopRaf();
    const chart = chartRef.current;
    const eqS = equitySeriesRef.current;
    const bmS = benchSeriesRef.current;
    const ddS = ddSeriesRef.current;
    const eq = cleanEqRef.current;
    const dd = cleanDdRef.current;
    if (!chart || !eqS || !bmS || !ddS) return;

    eqS.setData(eq.map((p) => ({ time: p.time, value: p.equity })));
    bmS.setData(
      eq
        .filter((p): p is CleanEquityPoint & { benchmark: number } => p.benchmark !== null)
        .map((p) => ({ time: p.time, value: p.benchmark }))
    );
    ddS.setData(dd.map((p) => ({ time: p.time, value: p.drawdownPct })));
    if (eq.length > 0) {
      chart.timeScale().fitContent();
    }
    onReplayStateChangeRef.current?.({
      replaying: false,
      pct: 100,
      canReplay: eq.length >= 3,
    });
  }, [stopRaf]);

  const startReplay = useCallback(() => {
    stopRaf();
    const chart = chartRef.current;
    const eqS = equitySeriesRef.current;
    const bmS = benchSeriesRef.current;
    const ddS = ddSeriesRef.current;
    const eq = cleanEqRef.current;
    const dd = cleanDdRef.current;
    if (!chart || !eqS || !bmS || !ddS || eq.length < 3) {
      renderAllData();
      return;
    }

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) {
      renderAllData();
      return;
    }

    const ddMap = new Map<number, number>();
    for (const d of dd) ddMap.set(d.time, d.drawdownPct);

    eqS.setData([]);
    bmS.setData([]);
    ddS.setData([]);
    replayIdxRef.current = 0;
    onReplayStateChangeRef.current?.({ replaying: true, pct: 0, canReplay: true });

    const step = Math.max(1, Math.ceil(eq.length / 100));
    let frameCount = 0;

    const tick = () => {
      const start = replayIdxRef.current;
      const end = Math.min(eq.length, start + step);
      for (let i = start; i < end; i++) {
        const pt = eq[i];
        eqS.update({ time: pt.time, value: pt.equity });
        if (pt.benchmark !== null) {
          bmS.update({ time: pt.time, value: pt.benchmark });
        }
        const ddVal = ddMap.get(pt.time);
        if (ddVal !== undefined) {
          ddS.update({ time: pt.time, value: ddVal });
        }
      }
      replayIdxRef.current = end;
      frameCount += 1;

      if (end < eq.length) {
        if (frameCount % 8 === 0) {
          onReplayStateChangeRef.current?.({
            replaying: true,
            pct: Math.round((end / eq.length) * 100),
            canReplay: true,
          });
        }
        if (frameCount % 12 === 0) {
          chart.timeScale().fitContent();
        }
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        chart.timeScale().fitContent();
        rafRef.current = null;
        onReplayStateChangeRef.current?.({ replaying: false, pct: 100, canReplay: true });
      }
    };

    rafRef.current = window.requestAnimationFrame(tick);
  }, [renderAllData, stopRaf]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const theme = getChartTheme();

    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: theme.bgCanvas },
        textColor: theme.textSecondary,
        fontSize: 12,
        fontFamily: theme.fontMono,
        panes: {
          enableResize: true,
          separatorColor: theme.borderBase,
          separatorHoverColor: "rgba(41, 98, 255, 0.35)",
        },
      },
      localization: {
        locale: "zh-CN",
        timeFormatter: formatChartCrosshairTime,
      },
      grid: {
        vertLines: { color: theme.borderSubtle },
        horzLines: { color: theme.borderSubtle },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: theme.borderStrong,
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: theme.bgElevated,
        },
        horzLine: {
          color: theme.borderStrong,
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: theme.bgElevated,
        },
      },
      rightPriceScale: {
        borderColor: theme.borderBase,
        scaleMargins: { top: 0.14, bottom: 0.08 },
      },
      timeScale: {
        borderColor: theme.borderBase,
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: formatChartTickMark,
      },
      width: el.clientWidth || 600,
      height: el.clientHeight || 210,
    });

    const equitySeries = chart.addSeries(LineSeries, {
      color: theme.accent,
      lineWidth: 2,
      lastValueVisible: true,
      priceFormat: {
        type: "custom",
        minMove: 0.01,
        formatter: (price: number) => formatUsdt(price, 2),
      },
    });

    const benchSeries = chart.addSeries(LineSeries, {
      color: theme.textSecondary,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: {
        type: "custom",
        minMove: 0.01,
        formatter: (price: number) => formatUsdt(price, 2),
      },
    });

    // 回撤放在独立 Pane 1，避免与净值 Y 轴刻度及标签叠压
    const ddSeries = chart.addSeries(
      AreaSeries,
      {
        lineColor: theme.down,
        topColor: "rgba(246, 70, 93, 0.04)",
        bottomColor: "rgba(246, 70, 93, 0.32)",
        lineWidth: 1,
        invertFilledArea: true,
        priceLineVisible: false,
        lastValueVisible: false,
        priceFormat: {
          type: "custom",
          minMove: 0.01,
          formatter: (price: number) => `${price.toFixed(2)}%`,
        },
      },
      1
    );

    const panes = chart.panes();
    panes[0]?.setStretchFactor(0.65);
    panes[1]?.setStretchFactor(0.35);

    chartRef.current = chart;
    equitySeriesRef.current = equitySeries;
    benchSeriesRef.current = benchSeries;
    ddSeriesRef.current = ddSeries;

    onChartReadyRef.current?.({
      chart,
      equitySeries,
      focusRange: (fromTsMs: number, toTsMs: number, intervalMs?: number) => {
        const pts = cleanEqRef.current;
        if (pts.length < 2) return;
        const firstSec = pts[0].time;
        const lastSec = pts[pts.length - 1].time;
        const pad = Math.max((intervalMs ?? 3_600_000) * 18, (toTsMs - fromTsMs) * 2);
        const from = Math.max(firstSec, toUtcSec(fromTsMs - pad)) as UTCTimestamp;
        const to = Math.min(lastSec, toUtcSec(toTsMs + pad)) as UTCTimestamp;
        if (from >= to) return;
        try {
          chart.timeScale().setVisibleRange({ from, to });
        } catch {
          // 忽略瞬态时间轴边界异常
        }
      },
      startReplay,
      skipReplay: renderAllData,
    });

    return () => {
      stopRaf();
      onReplayStateChangeRef.current?.({ replaying: false, pct: 0, canReplay: false });
      onChartReadyRef.current?.(null);
      equitySeriesRef.current = null;
      benchSeriesRef.current = null;
      ddSeriesRef.current = null;
      chartRef.current = null;
      chart.remove();
    };
  }, [renderAllData, startReplay, stopRaf]);

  // 默认静态渲染全量曲线，仅用户从头栏触发时播放回放
  useEffect(() => {
    cleanEqRef.current = cleanEq;
    cleanDdRef.current = cleanDd;
    if (cleanEq.length === 0) {
      stopRaf();
      equitySeriesRef.current?.setData([]);
      benchSeriesRef.current?.setData([]);
      ddSeriesRef.current?.setData([]);
      onReplayStateChangeRef.current?.({ replaying: false, pct: 0, canReplay: false });
      return;
    }
    renderAllData();
    return () => stopRaf();
  }, [cleanEq, cleanDd, replayKey, renderAllData, stopRaf]);

  const lastEq = cleanEq[cleanEq.length - 1];
  const minDd = cleanDd.reduce((acc, p) => Math.min(acc, p.drawdownPct), 0);

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div className="pointer-events-none absolute left-2.5 top-1.5 z-10 flex flex-wrap items-center gap-3 rounded bg-canvas/80 px-2 py-0.5 text-[11px]">
        <span className="inline-flex items-center gap-1.5 text-muted">
          <span className="h-0.5 w-3 bg-accent" />
          策略净值{" "}
          <strong className="num text-ink">
            {lastEq ? `${formatUsdt(lastEq.equity)} USDT` : `${formatUsdt(initialUsdt)} USDT`}
          </strong>
        </span>
        <span className="inline-flex items-center gap-1.5 text-muted">
          <span className="h-0 w-3 border-t border-dashed border-muted" />
          买入持有
        </span>
        <span className="inline-flex items-center gap-1.5 text-muted">
          <span className="h-2 w-2 rounded-sm bg-down/60" />
          最大回撤 <strong className="num text-down">{formatPct(minDd, 2, false)}</strong>
        </span>
      </div>

      <div ref={containerRef} className="h-full w-full overflow-hidden" />
    </div>
  );
}
