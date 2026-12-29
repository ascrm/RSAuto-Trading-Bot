import { useCallback, useEffect, useRef } from "react";
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { eventBus } from "@/services/eventBus";
import type { KLineBar, KLineInterval, MarketType, SignalMarker } from "@/types/market";
import {
  formatChartCrosshairTime,
  formatChartTickMark,
  getChartTheme,
  type ChartTheme,
} from "@/utils/chartTheme";
import { formatPrice, formatVolume, getPricePrecision } from "@/utils/format";
import {
  calcBollingerBands,
  calcBollingerTail,
  calcDonchian,
  calcDonchianTail,
  calcEMAWithState,
  calcMACDWithState,
  calcSMA,
  calcSMATail,
  stepEmaState,
  stepMacdState,
  toUtcSec,
  type EmaLiveState,
  type MacdLiveState,
} from "@/utils/indicators";

const MAX_LIVE_BARS = 1000;

export interface ChartPriceLine {
  price: number;
  title: string;
  color: string;
  lineStyle?: "solid" | "dashed" | "dotted";
}

export interface KLineIndicatorsState {
  ma: boolean;
  ema200: boolean;
  boll: boolean;
  dc20: boolean;
  volume: boolean;
  macd: boolean;
  showMarkers: boolean;
  showPriceLines: boolean;
}

export interface KLineChartHandle {
  chart: IChartApi;
  candleSeries: ISeriesApi<"Candlestick">;
  focusRange: (fromTsMs: number, toTsMs: number, intervalMs?: number) => void;
}

interface OverlaySeriesMap {
  ma7?: ISeriesApi<"Line">;
  ma25?: ISeriesApi<"Line">;
  ma99?: ISeriesApi<"Line">;
  ema200?: ISeriesApi<"Line">;
  bbUpper?: ISeriesApi<"Line">;
  bbMiddle?: ISeriesApi<"Line">;
  bbLower?: ISeriesApi<"Line">;
  dcHigh?: ISeriesApi<"Line">;
  dcLow?: ISeriesApi<"Line">;
}

interface MacdSeriesGroup {
  hist: ISeriesApi<"Histogram">;
  dif: ISeriesApi<"Line">;
  dea: ISeriesApi<"Line">;
}

interface KLineChartProps {
  symbol: string;
  market?: MarketType;
  interval: KLineInterval;
  bars: KLineBar[];
  indicators: KLineIndicatorsState;
  priceLines?: ChartPriceLine[];
  markers?: SignalMarker[];
  live?: boolean;
  fitTriggerKey?: string;
  onChartReady?: (handle: KLineChartHandle | null) => void;
}

function buildPriceFormat(precision: number): {
  type: "price";
  precision: number;
  minMove: number;
} {
  const p = Math.max(0, Math.min(10, Math.floor(precision)));
  return {
    type: "price",
    precision: p,
    minMove: Number((10 ** -p).toFixed(p)),
  };
}

function formatMarkerText(side: string): string {
  switch (side.toUpperCase()) {
    case "OPEN_LONG":
      return "开多";
    case "OPEN_SHORT":
      return "开空";
    case "CLOSE_LONG":
      return "平多";
    case "CLOSE_SHORT":
      return "平空";
    case "PARTIAL_LONG":
      return "分批平多";
    case "PARTIAL_SHORT":
      return "分批平空";
    case "BUY":
      return "买入";
    case "SELL":
      return "卖出";
    default:
      return side;
  }
}

export function KLineChart({
  symbol,
  market,
  interval,
  bars,
  indicators,
  priceLines = [],
  markers = [],
  live = false,
  fitTriggerKey,
  onChartReady,
}: KLineChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const legendSymbolRef = useRef<HTMLSpanElement | null>(null);
  const legendOhlcRef = useRef<HTMLSpanElement | null>(null);
  const legendVolRef = useRef<HTMLSpanElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const markerApiRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const overlaySeriesRef = useRef<OverlaySeriesMap>({});
  const macdSeriesRef = useRef<MacdSeriesGroup | null>(null);
  const activePriceLinesRef = useRef<IPriceLine[]>([]);
  const ema200StateRef = useRef<EmaLiveState | null>(null);
  const macdStateRef = useRef<MacdLiveState | null>(null);
  const barsRef = useRef<KLineBar[]>([]);
  const barsBySecRef = useRef<Map<number, KLineBar>>(new Map());
  const latestBarRef = useRef<KLineBar | null>(null);
  const latestBarSecRef = useRef<number>(0);
  const symbolRef = useRef<string>(symbol);
  const intervalRef = useRef<KLineInterval>(interval);
  const indicatorsRef = useRef<KLineIndicatorsState>(indicators);
  const onChartReadyRef = useRef(onChartReady);
  const themeRef = useRef<ChartTheme>(getChartTheme());
  const lastFitTargetRef = useRef<string>("");
  const pricePrecisionRef = useRef<number>(2);

  symbolRef.current = symbol;
  intervalRef.current = interval;
  indicatorsRef.current = indicators;
  onChartReadyRef.current = onChartReady;

  const applyPricePrecision = useCallback((refPrice: number | null | undefined) => {
    const nextPrecision = getPricePrecision(refPrice);
    if (nextPrecision === pricePrecisionRef.current) return;
    pricePrecisionRef.current = nextPrecision;
    const fmt = buildPriceFormat(nextPrecision);
    candleSeriesRef.current?.applyOptions({ priceFormat: fmt });
    for (const overlay of Object.values(overlaySeriesRef.current)) {
      overlay?.applyOptions({ priceFormat: fmt });
    }
    const macdGroup = macdSeriesRef.current;
    if (macdGroup) {
      macdGroup.hist.applyOptions({ priceFormat: fmt });
      macdGroup.dif.applyOptions({ priceFormat: fmt });
      macdGroup.dea.applyOptions({ priceFormat: fmt });
    }
  }, []);

  const renderLegend = useCallback((bar: KLineBar | null) => {
    const symNode = legendSymbolRef.current;
    const ohlcNode = legendOhlcRef.current;
    const volNode = legendVolRef.current;
    if (!symNode || !ohlcNode || !volNode) return;
    const symLabel = symbolRef.current.replace("/", "").toUpperCase();
    const ivLabel = intervalRef.current;
    symNode.textContent = `${symLabel} · ${ivLabel}`;
    if (!bar) {
      ohlcNode.textContent = "O --  H --  L --  C --";
      ohlcNode.style.color = themeRef.current.textSecondary;
      volNode.textContent = "V --";
      return;
    }
    ohlcNode.textContent = `O ${formatPrice(bar.open)}  H ${formatPrice(bar.high)}  L ${formatPrice(bar.low)}  C ${formatPrice(bar.close)}`;
    ohlcNode.style.color = bar.close >= bar.open ? themeRef.current.up : themeRef.current.down;
    volNode.textContent = `V ${formatVolume(bar.volume)}`;
  }, []);

  // 初始化图表实例与卸载销毁
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const theme = getChartTheme();
    themeRef.current = theme;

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
        scaleMargins: { top: 0.08, bottom: 0.22 },
      },
      timeScale: {
        borderColor: theme.borderBase,
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: formatChartTickMark,
      },
      width: el.clientWidth || 600,
      height: el.clientHeight || 360,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: theme.up,
      downColor: theme.down,
      borderUpColor: theme.up,
      borderDownColor: theme.down,
      wickUpColor: theme.up,
      wickDownColor: theme.down,
    });

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "vol",
      priceLineVisible: false,
      lastValueVisible: false,
    });
    chart.priceScale("vol").applyOptions({
      scaleMargins: { top: 0.8, bottom: 0.0 },
    });

    const markerApi = createSeriesMarkers(candleSeries, []);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volSeriesRef.current = volSeries;
    markerApiRef.current = markerApi;

    const handle: KLineChartHandle = {
      chart,
      candleSeries,
      focusRange: (fromTsMs: number, toTsMs: number, intervalMs?: number) => {
        const currentBars = barsRef.current;
        if (currentBars.length < 2) return;
        const firstSec = toUtcSec(currentBars[0].ts);
        const lastSec = toUtcSec(currentBars[currentBars.length - 1].ts);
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
    };
    onChartReadyRef.current?.(handle);

    chart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        renderLegend(latestBarRef.current);
        return;
      }
      const hovered = barsBySecRef.current.get(Number(param.time));
      renderLegend(hovered ?? latestBarRef.current);
    });

    const rafId = window.requestAnimationFrame(() => {
      if (!chart.autoSizeActive() && el.clientWidth > 0 && el.clientHeight > 0) {
        chart.resize(Math.floor(el.clientWidth), Math.floor(el.clientHeight));
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      onChartReadyRef.current?.(null);
      overlaySeriesRef.current = {};
      macdSeriesRef.current = null;
      ema200StateRef.current = null;
      macdStateRef.current = null;
      activePriceLinesRef.current = [];
      markerApiRef.current = null;
      candleSeriesRef.current = null;
      volSeriesRef.current = null;
      chartRef.current = null;
      pricePrecisionRef.current = 2;
      chart.remove();
    };
  }, [renderLegend]);

  // 1) K 线与成交量主体数据
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const volSeries = volSeriesRef.current;
    if (!chart || !candleSeries || !volSeries) return;

    barsRef.current = bars.slice();
    const nextMap = new Map<number, KLineBar>();
    const candleData = bars.map((b) => {
      const t = toUtcSec(b.ts);
      nextMap.set(t, b);
      return {
        time: t,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
      };
    });
    barsBySecRef.current = nextMap;
    const tail = bars.length > 0 ? bars[bars.length - 1] : null;
    const refBar =
      tail && tail.close > 0
        ? tail
        : [...bars].reverse().find((b) => b.close > 0) ?? null;
    applyPricePrecision(refBar?.close);
    latestBarRef.current = tail;
    latestBarSecRef.current = tail ? toUtcSec(tail.ts) : 0;
    renderLegend(latestBarRef.current);
    candleSeries.setData(candleData);
    volSeries.setData(
      bars.map((b) => ({
        time: toUtcSec(b.ts),
        value: b.volume,
        color: b.close >= b.open ? "rgba(14, 203, 129, 0.32)" : "rgba(246, 70, 93, 0.32)",
      }))
    );

    const fitKey = `${market ?? "any"}:${symbol.replace("/", "").toUpperCase()}:${interval}:${fitTriggerKey ?? ""}`;
    if (bars.length > 0 && lastFitTargetRef.current !== fitKey) {
      lastFitTargetRef.current = fitKey;
      chart.timeScale().fitContent();
    }
  }, [bars, symbol, market, interval, fitTriggerKey, renderLegend, applyPricePrecision]);

  // 2) 成交量显隐切换（不重建 K 线与副图）
  useEffect(() => {
    const chart = chartRef.current;
    const volSeries = volSeriesRef.current;
    if (!chart || !volSeries) return;
    volSeries.applyOptions({ visible: indicators.volume });
    chart.priceScale("right").applyOptions({
      scaleMargins: { top: 0.08, bottom: indicators.volume ? 0.22 : 0.08 },
    });
  }, [indicators.volume]);

  // 3) 主图叠加指标序列（独立生命周期，避免重置 MACD 副图高度）
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const theme = themeRef.current;

    for (const old of Object.values(overlaySeriesRef.current)) {
      if (!old) continue;
      try {
        chart.removeSeries(old);
      } catch {
        // 忽略已移除序列
      }
    }
    const nextOverlays: OverlaySeriesMap = {};

    const addLine = (
      data: Array<{ time: UTCTimestamp; value: number }>,
      color: string,
      lineWidth: 1 | 2 = 1,
      style: LineStyle = LineStyle.Solid
    ): ISeriesApi<"Line"> | undefined => {
      if (!data.length) return undefined;
      const s = chart.addSeries(LineSeries, {
        color,
        lineWidth,
        lineStyle: style,
        priceFormat: buildPriceFormat(pricePrecisionRef.current),
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      s.setData(data);
      return s;
    };

    const srcBars = barsRef.current.length > 0 ? barsRef.current : bars;

    if (indicators.ma) {
      nextOverlays.ma7 = addLine(calcSMA(srcBars, 7), theme.warn, 1);
      nextOverlays.ma25 = addLine(calcSMA(srcBars, 25), theme.ma25, 1);
      nextOverlays.ma99 = addLine(calcSMA(srcBars, 99), theme.accent, 1);
    }
    if (indicators.ema200) {
      const ema = calcEMAWithState(srcBars, 200);
      ema200StateRef.current = ema.state;
      nextOverlays.ema200 = addLine(ema.data, theme.warn, 2);
    } else {
      ema200StateRef.current = null;
    }
    if (indicators.boll) {
      const bb = calcBollingerBands(srcBars, 20, 2);
      nextOverlays.bbUpper = addLine(bb.upper, theme.accentSoft, 1, LineStyle.Dashed);
      nextOverlays.bbMiddle = addLine(bb.middle, theme.textSecondary, 1);
      nextOverlays.bbLower = addLine(bb.lower, theme.accentSoft, 1, LineStyle.Dashed);
    }
    if (indicators.dc20) {
      const dc = calcDonchian(srcBars, 20);
      nextOverlays.dcHigh = addLine(dc.high, theme.up, 1, LineStyle.Dotted);
      nextOverlays.dcLow = addLine(dc.low, theme.down, 1, LineStyle.Dotted);
    }
    overlaySeriesRef.current = nextOverlays;
  }, [bars, indicators.ma, indicators.ema200, indicators.boll, indicators.dc20]);

  // 4) MACD 独立副图 Pane（数据更新时复用现有序列，保留用户拖拽后的高度）
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const theme = themeRef.current;

    if (indicators.macd) {
      const srcBars = barsRef.current.length > 0 ? barsRef.current : bars;
      const macd = calcMACDWithState(srcBars);
      macdStateRef.current = macd.state;
      if (macdSeriesRef.current) {
        macdSeriesRef.current.hist.setData(macd.hist);
        macdSeriesRef.current.dif.setData(macd.dif);
        macdSeriesRef.current.dea.setData(macd.dea);
      } else {
        const macdPriceFormat = buildPriceFormat(pricePrecisionRef.current);
        const histS = chart.addSeries(
          HistogramSeries,
          { priceFormat: macdPriceFormat, priceLineVisible: false, lastValueVisible: false },
          1
        );
        histS.setData(macd.hist);
        const difS = chart.addSeries(
          LineSeries,
          {
            color: theme.warn,
            lineWidth: 1,
            priceFormat: macdPriceFormat,
            priceLineVisible: false,
            lastValueVisible: false,
          },
          1
        );
        difS.setData(macd.dif);
        const deaS = chart.addSeries(
          LineSeries,
          {
            color: theme.accent,
            lineWidth: 1,
            priceFormat: macdPriceFormat,
            priceLineVisible: false,
            lastValueVisible: false,
          },
          1
        );
        deaS.setData(macd.dea);
        macdSeriesRef.current = { hist: histS, dif: difS, dea: deaS };
        const panes = chart.panes();
        panes[0]?.setStretchFactor(0.74);
        panes[1]?.setStretchFactor(0.26);
      }
      return;
    }

    macdStateRef.current = null;
    if (macdSeriesRef.current) {
      const { hist, dif, dea } = macdSeriesRef.current;
      macdSeriesRef.current = null;
      for (const s of [hist, dif, dea]) {
        try {
          chart.removeSeries(s);
        } catch {
          // 忽略已移除序列
        }
      }
    }
    if (chart.panes().length > 1) {
      try {
        chart.removePane(1);
      } catch {
        // 忽略空副图清理异常
      }
    }
  }, [bars, indicators.macd]);

  // 买卖信号打标
  useEffect(() => {
    const api = markerApiRef.current;
    if (!api) return;
    if (!indicators.showMarkers || !markers.length) {
      api.setMarkers([]);
      return;
    }
    const theme = themeRef.current;
    const formatted: Array<SeriesMarker<Time>> = markers
      .slice()
      .sort((a, b) => a.ts - b.ts)
      .map((m) => {
        const upperSide = m.side.toUpperCase();
        const isBull =
          upperSide === "OPEN_LONG" ||
          upperSide === "CLOSE_SHORT" ||
          upperSide === "PARTIAL_SHORT" ||
          upperSide === "BUY";
        return {
          time: toUtcSec(m.ts),
          position: isBull ? "belowBar" : "aboveBar",
          color: isBull ? theme.up : theme.down,
          shape: isBull ? "arrowUp" : "arrowDown",
          text: formatMarkerText(m.side),
        };
      });
    api.setMarkers(formatted);
  }, [markers, indicators.showMarkers]);

  // 动态持仓均价 / 止盈 / 止损 / 挂单价格线
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;
    for (const old of activePriceLinesRef.current) {
      series.removePriceLine(old);
    }
    activePriceLinesRef.current = [];
    if (!indicators.showPriceLines) return;

    for (const line of priceLines) {
      if (!Number.isFinite(line.price) || line.price <= 0) continue;
      const style =
        line.lineStyle === "solid"
          ? LineStyle.Solid
          : line.lineStyle === "dotted"
            ? LineStyle.Dotted
            : LineStyle.Dashed;
      const pl = series.createPriceLine({
        price: line.price,
        color: line.color,
        lineWidth: 1,
        lineStyle: style,
        axisLabelVisible: true,
        title: line.title,
      });
      activePriceLinesRef.current.push(pl);
    }
  }, [priceLines, indicators.showPriceLines]);

  // 高频实时 Tick 经 eventBus 直通 series.update()，同步刷新启用指标尾点
  useEffect(() => {
    if (!live) return;
    const normSym = symbol.replace("/", "").toUpperCase();
    return eventBus.on("kline:update", (evt) => {
      if (evt.symbol.replace("/", "").toUpperCase() !== normSym || evt.interval !== interval) return;
      if (market && evt.market && evt.market.toLowerCase() !== market.toLowerCase()) return;
      const candleSeries = candleSeriesRef.current;
      const volSeries = volSeriesRef.current;
      if (!candleSeries) return;
      const t = toUtcSec(evt.bar.ts);
      if (latestBarSecRef.current > 0 && t < latestBarSecRef.current) return;

      const workingBars = barsRef.current;
      const lastExisting = workingBars[workingBars.length - 1];
      if (lastExisting && toUtcSec(lastExisting.ts) === t) {
        workingBars[workingBars.length - 1] = evt.bar;
      } else {
        workingBars.push(evt.bar);
        if (workingBars.length > MAX_LIVE_BARS) {
          const dropped = workingBars.shift();
          if (dropped) barsBySecRef.current.delete(toUtcSec(dropped.ts));
        }
      }

      barsBySecRef.current.set(t, evt.bar);
      applyPricePrecision(evt.bar.close);
      latestBarRef.current = evt.bar;
      latestBarSecRef.current = t;
      renderLegend(evt.bar);

      try {
        candleSeries.update({
          time: t,
          open: evt.bar.open,
          high: evt.bar.high,
          low: evt.bar.low,
          close: evt.bar.close,
        });
        if (volSeries && indicatorsRef.current.volume) {
          volSeries.update({
            time: t,
            value: evt.bar.volume,
            color: evt.bar.close >= evt.bar.open ? "rgba(14, 203, 129, 0.32)" : "rgba(246, 70, 93, 0.32)",
          });
        }

        const overlays = overlaySeriesRef.current;
        if (overlays.ma7) {
          const pt = calcSMATail(workingBars, 7);
          if (pt) overlays.ma7.update(pt);
        }
        if (overlays.ma25) {
          const pt = calcSMATail(workingBars, 25);
          if (pt) overlays.ma25.update(pt);
        }
        if (overlays.ma99) {
          const pt = calcSMATail(workingBars, 99);
          if (pt) overlays.ma99.update(pt);
        }
        if (overlays.ema200) {
          if (ema200StateRef.current) {
            overlays.ema200.update(stepEmaState(ema200StateRef.current, t, evt.bar.close, 200));
          } else if (workingBars.length >= 200) {
            const ema = calcEMAWithState(workingBars, 200);
            ema200StateRef.current = ema.state;
            overlays.ema200.setData(ema.data);
          }
        }
        if (overlays.bbUpper || overlays.bbMiddle || overlays.bbLower) {
          const bb = calcBollingerTail(workingBars, 20, 2);
          if (bb) {
            if (overlays.bbUpper) overlays.bbUpper.update(bb.upper);
            if (overlays.bbMiddle) overlays.bbMiddle.update(bb.middle);
            if (overlays.bbLower) overlays.bbLower.update(bb.lower);
          }
        }
        if (overlays.dcHigh || overlays.dcLow) {
          const dc = calcDonchianTail(workingBars, 20);
          if (dc) {
            if (overlays.dcHigh) overlays.dcHigh.update(dc.high);
            if (overlays.dcLow) overlays.dcLow.update(dc.low);
          }
        }

        const macdGroup = macdSeriesRef.current;
        if (macdGroup && indicatorsRef.current.macd) {
          if (macdStateRef.current) {
            const step = stepMacdState(macdStateRef.current, t, evt.bar.close);
            macdGroup.hist.update(step.hist);
            macdGroup.dif.update(step.dif);
            macdGroup.dea.update(step.dea);
          } else if (workingBars.length >= 35) {
            const macd = calcMACDWithState(workingBars);
            macdStateRef.current = macd.state;
            macdGroup.hist.setData(macd.hist);
            macdGroup.dif.setData(macd.dif);
            macdGroup.dea.setData(macd.dea);
          }
        }
      } catch {
        // 忽略图表切换瞬间的乱序时间戳异常
      }
    });
  }, [live, symbol, market, interval, renderLegend, applyPricePrecision]);

  return (
    <div className="relative h-full w-full min-h-[180px] overflow-hidden">
      <div className="pointer-events-none absolute left-2.5 top-2 z-10 flex items-center gap-2 rounded bg-canvas/75 px-2 py-1 font-mono text-xs tabular-nums text-muted backdrop-blur-[2px]">
        <span ref={legendSymbolRef} className="text-muted" />
        <span ref={legendOhlcRef} />
        <span ref={legendVolRef} className="text-muted" />
      </div>
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
