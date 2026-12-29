import { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts/core";
import { BarChart, HeatmapChart, LineChart } from "echarts/charts";
import {
  GridComponent,
  TitleComponent,
  TooltipComponent,
  VisualMapComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  OptimizerCostBreakdown,
  OptimizerNeighborhood,
  OptimizerRegimeStat,
  OptimizerRound,
  OptimizerSymbolStat,
  OptimizerTrial,
} from "@/types/optimizer";
import { getChartTheme } from "@/utils/chartTheme";
import { escapeHtml, formatTime } from "@/utils/format";

echarts.use([
  BarChart,
  HeatmapChart,
  LineChart,
  GridComponent,
  TitleComponent,
  TooltipComponent,
  VisualMapComponent,
  CanvasRenderer,
]);

const PARAM_LABELS: Record<string, string> = {
  dc_entry_period: "DC入场周期",
  adx_threshold: "ADX阈值",
  init_sl_atr_mult: "初始止损(ATR)",
  trailing_atr_mult: "追踪止盈(ATR)",
};

function useEChart() {
  const ref = useRef<HTMLDivElement | null>(null);
  const inst = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: "canvas" });
    inst.current = chart;
    let rafId = 0;
    const obs = new ResizeObserver(() => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        chart.resize();
      });
    });
    obs.observe(el);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      obs.disconnect();
      inst.current = null;
      chart.dispose();
    };
  }, []);

  return { ref, inst };
}

export function WfaEvolutionCharts({
  trial,
  rounds,
  modeLabel,
  earlyStopLabel,
}: {
  trial: OptimizerTrial | null;
  rounds: OptimizerRound[];
  modeLabel?: string;
  earlyStopLabel?: string;
}) {
  const eqChart = useEChart();
  const rndChart = useEChart();

  useEffect(() => {
    const chart = eqChart.inst.current;
    if (!chart) return;
    const theme = getChartTheme();
    const curve = trial?.equityCurve ?? [];
    if (!curve.length) {
      chart.clear();
      chart.setOption({
        title: {
          text: "暂无 WFA 拼接样本外曲线",
          left: "center",
          top: "middle",
          textStyle: { color: theme.textSecondary, fontSize: 13, fontWeight: "normal" },
        },
      });
      return;
    }

    let peak = curve[0].equity;
    const drawdowns = curve.map((pt) => {
      peak = Math.max(peak, pt.equity);
      return peak > 0 ? Number((-((peak - pt.equity) / peak) * 100).toFixed(2)) : 0;
    });

    const xLabels = curve.map((c) =>
      Number.isFinite(c.ts) && c.ts > 0 ? formatTime(c.ts) : c.time.slice(5, 16)
    );

    chart.setOption(
      {
        backgroundColor: "transparent",
        tooltip: {
          trigger: "axis",
          backgroundColor: theme.bgElevated,
          borderColor: theme.borderBase,
          textStyle: { color: theme.textPrimary, fontSize: 12 },
        },
        grid: [
          { left: 60, right: 20, top: 28, height: "46%" },
          { left: 60, right: 20, top: "71%", height: "19%" },
        ],
        xAxis: [
          {
            type: "category",
            data: xLabels,
            axisLabel: { show: false },
            axisLine: { lineStyle: { color: theme.borderBase } },
          },
          {
            type: "category",
            gridIndex: 1,
            data: xLabels,
            axisLabel: { color: theme.textSecondary, fontSize: 10 },
            axisLine: { lineStyle: { color: theme.borderBase } },
          },
        ],
        yAxis: [
          {
            type: "value",
            name: "OOS 净值 (USDT)",
            scale: true,
            nameTextStyle: { color: theme.textSecondary, fontSize: 11 },
            axisLabel: { color: theme.textSecondary, fontSize: 11 },
            splitLine: { lineStyle: { color: theme.borderSubtle } },
          },
          {
            type: "value",
            gridIndex: 1,
            name: "回撤%",
            nameGap: 6,
            splitNumber: 2,
            max: 0,
            nameTextStyle: { color: theme.textSecondary, fontSize: 10 },
            axisLabel: { color: theme.textSecondary, fontSize: 10 },
            splitLine: { lineStyle: { color: theme.borderSubtle } },
          },
        ],
        series: [
          {
            name: "OOS 净值",
            type: "line",
            showSymbol: false,
            data: curve.map((c) => c.equity),
            lineStyle: { color: theme.up, width: 2 },
            areaStyle: { color: "rgba(14, 203, 129, 0.12)" },
          },
          {
            name: "水下回撤(%)",
            type: "line",
            xAxisIndex: 1,
            yAxisIndex: 1,
            showSymbol: false,
            data: drawdowns,
            lineStyle: { color: theme.down, width: 1.5 },
            areaStyle: { color: "rgba(246, 70, 93, 0.22)" },
          },
        ],
      },
      true
    );
  }, [trial, eqChart.inst]);

  useEffect(() => {
    const chart = rndChart.inst.current;
    if (!chart) return;
    const theme = getChartTheme();
    if (!rounds.length) {
      chart.clear();
      chart.setOption({
        title: {
          text: "暂无轮次演进数据",
          left: "center",
          top: "middle",
          textStyle: { color: theme.textSecondary, fontSize: 13, fontWeight: "normal" },
        },
      });
      return;
    }

    chart.setOption(
      {
        backgroundColor: "transparent",
        tooltip: {
          trigger: "axis",
          backgroundColor: theme.bgElevated,
          borderColor: theme.borderBase,
          textStyle: { color: theme.textPrimary, fontSize: 12 },
        },
        grid: { left: 52, right: 52, top: 34, bottom: 32 },
        xAxis: {
          type: "category",
          data: rounds.map((r) => `R${r.roundIndex + 1}`),
          axisLabel: { color: theme.textSecondary, fontSize: 11 },
          axisLine: { lineStyle: { color: theme.borderBase } },
        },
        yAxis: [
          {
            type: "value",
            name: "综合/高原分",
            nameTextStyle: { color: theme.textSecondary, fontSize: 11 },
            axisLabel: { color: theme.textSecondary, fontSize: 11 },
            splitLine: { lineStyle: { color: theme.borderSubtle } },
          },
          {
            type: "value",
            name: "OOS 收益%",
            nameTextStyle: { color: theme.textSecondary, fontSize: 11 },
            axisLabel: { color: theme.textSecondary, fontSize: 11 },
            splitLine: { show: false },
          },
        ],
        series: [
          {
            name: "高原综合分",
            type: "bar",
            barMaxWidth: 28,
            data: rounds.map((r) => Number((r.bestScore ?? 0).toFixed(3))),
            itemStyle: { color: theme.accent, borderRadius: [2, 2, 0, 0] },
          },
          {
            name: "邻域均值分",
            type: "line",
            data: rounds.map((r) => Number((r.plateauScore ?? 0).toFixed(3))),
            lineStyle: { color: theme.warn, width: 2 },
            itemStyle: { color: theme.warn },
          },
          {
            name: "OOS 收益(%)",
            type: "line",
            yAxisIndex: 1,
            data: rounds.map((r) => Number((r.oosReturnPct ?? 0).toFixed(2))),
            lineStyle: { color: theme.up, width: 2, type: "dashed" },
            itemStyle: { color: theme.up },
          },
        ],
      },
      true
    );
  }, [rounds, rndChart.inst]);

  return (
    <div className="inspector-grid-2">
      <div className="rounded-md border border-line bg-panel p-3">
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-ink">WFA 拼接样本外净值与回撤</span>
          <span className="num truncate text-[11px] text-muted">
            {modeLabel ? `${modeLabel} · ` : ""}
            {trial?.trialId || "--"}
          </span>
        </div>
        <div ref={eqChart.ref} className="h-[290px] w-full" />
      </div>
      <div className="rounded-md border border-line bg-panel p-3">
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-ink">轮次迭代演进（综合分 / 高原均值 / OOS收益）</span>
          <span className="num shrink-0 text-[11px] text-muted">
            {rounds.length} 轮{earlyStopLabel ? ` · ${earlyStopLabel}` : ""}
          </span>
        </div>
        <div ref={rndChart.ref} className="h-[290px] w-full" />
      </div>
    </div>
  );
}

export function PlateauHeatmapCharts({
  neighborhood,
  trials,
}: {
  neighborhood: OptimizerNeighborhood | undefined;
  trials: OptimizerTrial[];
}) {
  const keys = Object.keys(PARAM_LABELS);
  const [paramX, setParamX] = useState(keys[0]);
  const [paramY, setParamY] = useState(keys[1]);
  const heatChart = useEChart();
  const sensChart = useEChart();

  const samplePoints = useMemo(() => {
    const merged: Array<{ x: number; y: number; score: number; ret: number; dd: number }> = [];
    for (const t of trials) {
      const xv = t.params?.[paramX];
      const yv = t.params?.[paramY];
      const sc = t.compositeScore ?? t.singleScore;
      if (xv !== undefined && yv !== undefined && sc !== null && sc !== undefined) {
        merged.push({
          x: xv,
          y: yv,
          score: Number(sc.toFixed(3)),
          ret: t.oosMetrics?.totalReturnPct ?? 0,
          dd: t.oosMetrics?.maxDrawdownPct ?? 0,
        });
      }
    }
    for (const p of neighborhood?.points ?? []) {
      const xv = p.params?.[paramX];
      const yv = p.params?.[paramY];
      if (xv !== undefined && yv !== undefined) {
        merged.push({
          x: xv,
          y: yv,
          score: Number(p.singleScore.toFixed(3)),
          ret: p.oosReturnPct,
          dd: p.oosMaxDdPct,
        });
      }
    }
    return merged;
  }, [trials, neighborhood, paramX, paramY]);

  useEffect(() => {
    const chart = heatChart.inst.current;
    if (!chart) return;
    const theme = getChartTheme();
    if (!samplePoints.length) {
      chart.clear();
      chart.setOption({
        title: {
          text: "暂无邻域热力图数据",
          left: "center",
          top: "middle",
          textStyle: { color: theme.textSecondary, fontSize: 13, fontWeight: "normal" },
        },
      });
      return;
    }

    const xs = Array.from(new Set(samplePoints.map((p) => p.x))).sort((a, b) => a - b);
    const ys = Array.from(new Set(samplePoints.map((p) => p.y))).sort((a, b) => a - b);
    const cellMap = new Map<string, { sum: number; cnt: number; ret: number; dd: number }>();
    for (const p of samplePoints) {
      const k = `${p.x}|${p.y}`;
      const prev = cellMap.get(k) ?? { sum: 0, cnt: 0, ret: 0, dd: 0 };
      cellMap.set(k, {
        sum: prev.sum + p.score,
        cnt: prev.cnt + 1,
        ret: prev.ret + p.ret,
        dd: prev.dd + p.dd,
      });
    }
    const data: Array<[number, number, number]> = [];
    let minV = Infinity;
    let maxV = -Infinity;
    xs.forEach((x, xi) => {
      ys.forEach((y, yi) => {
        const entry = cellMap.get(`${x}|${y}`);
        if (entry) {
          const avg = Number((entry.sum / entry.cnt).toFixed(3));
          data.push([xi, yi, avg]);
          minV = Math.min(minV, avg);
          maxV = Math.max(maxV, avg);
        }
      });
    });
    if (!Number.isFinite(minV)) {
      minV = -1;
      maxV = 1;
    }
    if (minV === maxV) maxV = minV + 0.1;

    chart.setOption(
      {
        backgroundColor: "transparent",
        tooltip: {
          backgroundColor: theme.bgElevated,
          borderColor: theme.borderBase,
          textStyle: { color: theme.textPrimary, fontSize: 12 },
          formatter: (params: { value?: [number, number, number] }) => {
            const v = params.value;
            if (!v) return "";
            const xv = xs[v[0]];
            const yv = ys[v[1]];
            const e = cellMap.get(`${xv}|${yv}`);
            const avgRet = e ? (e.ret / e.cnt).toFixed(2) : "--";
            const avgDd = e ? (e.dd / e.cnt).toFixed(2) : "--";
            return `${escapeHtml(PARAM_LABELS[paramX] ?? paramX)}: <b>${xv}</b><br/>${escapeHtml(PARAM_LABELS[paramY] ?? paramY)}: <b>${yv}</b><br/>综合效用分: <b>${v[2]}</b><br/>OOS 收益: ${avgRet}% · 回撤: ${avgDd}%`;
          },
        },
        grid: { left: 58, right: 20, top: 24, bottom: 68 },
        xAxis: {
          type: "category",
          name: PARAM_LABELS[paramX] ?? paramX,
          nameLocation: "middle",
          nameGap: 26,
          nameTextStyle: { color: theme.textSecondary, fontSize: 11 },
          data: xs.map(String),
          axisLabel: { color: theme.textSecondary, fontSize: 11 },
        },
        yAxis: {
          type: "category",
          name: PARAM_LABELS[paramY] ?? paramY,
          nameTextStyle: { color: theme.textSecondary, fontSize: 11 },
          data: ys.map(String),
          axisLabel: { color: theme.textSecondary, fontSize: 11 },
        },
        visualMap: {
          min: minV,
          max: maxV,
          orient: "horizontal",
          left: "center",
          bottom: 4,
          itemWidth: 10,
          itemHeight: 150,
          textStyle: { color: theme.textSecondary, fontSize: 10 },
          inRange: { color: [theme.down, theme.heatDownMid, theme.bgElevated, theme.heatUpMid, theme.up] },
        },
        series: [
          {
            type: "heatmap",
            data,
            label: {
              show: data.length <= 42,
              color: theme.textPrimary,
              fontSize: 10,
              formatter: (p: { value?: [number, number, number] }) =>
                p.value ? String(p.value[2]) : "",
            },
            itemStyle: { borderColor: theme.bgCanvas, borderWidth: 1.5 },
          },
        ],
      },
      true
    );
  }, [samplePoints, paramX, paramY, heatChart.inst]);

  useEffect(() => {
    const chart = sensChart.inst.current;
    if (!chart) return;
    const theme = getChartTheme();
    const sens = neighborhood?.paramSensitivity ?? {};
    const names = Object.keys(sens);
    if (!names.length) {
      chart.clear();
      chart.setOption({
        title: {
          text: "暂无单轴 ±15% 敏感度数据",
          left: "center",
          top: "middle",
          textStyle: { color: theme.textSecondary, fontSize: 13, fontWeight: "normal" },
        },
      });
      return;
    }

    chart.setOption(
      {
        backgroundColor: "transparent",
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: theme.bgElevated,
          borderColor: theme.borderBase,
          textStyle: { color: theme.textPrimary, fontSize: 12 },
        },
        grid: { left: 52, right: 20, top: 34, bottom: 36 },
        xAxis: {
          type: "category",
          data: names.map((n) => PARAM_LABELS[n] ?? n),
          axisLabel: { color: theme.textSecondary, fontSize: 11 },
        },
        yAxis: {
          type: "value",
          name: "效用分 U(θ)",
          nameTextStyle: { color: theme.textSecondary, fontSize: 11 },
          axisLabel: { color: theme.textSecondary, fontSize: 11 },
          splitLine: { lineStyle: { color: theme.borderSubtle } },
        },
        series: [
          {
            name: "-15% 扰动",
            type: "bar",
            data: names.map((n) => sens[n]?.minus15Pct ?? 0),
            itemStyle: { color: "rgba(240, 185, 11, 0.78)" },
          },
          {
            name: "中心点",
            type: "bar",
            data: names.map((n) => sens[n]?.center ?? 0),
            itemStyle: { color: theme.up },
          },
          {
            name: "+15% 扰动",
            type: "bar",
            data: names.map((n) => sens[n]?.plus15Pct ?? 0),
            itemStyle: { color: "rgba(127, 164, 255, 0.85)" },
          },
        ],
      },
      true
    );
  }, [neighborhood, sensChart.inst]);

  return (
    <div className="inspector-grid-2">
      <div className="rounded-md border border-line bg-panel p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-ink">2D 参数高原热力图（优选平坦高地）</span>
          <div className="flex items-center gap-2">
            <Select
              value={paramX}
              onValueChange={(nextX) => {
                if (nextX === paramY) {
                  setParamY(paramX);
                }
                setParamX(nextX);
              }}
            >
              <SelectTrigger className="h-7 w-[124px] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {keys.map((k) => (
                  <SelectItem key={k} value={k}>
                    X: {PARAM_LABELS[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={paramY}
              onValueChange={(nextY) => {
                if (nextY === paramX) {
                  setParamX(paramY);
                }
                setParamY(nextY);
              }}
            >
              <SelectTrigger className="h-7 w-[124px] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {keys.map((k) => (
                  <SelectItem key={k} value={k}>
                    Y: {PARAM_LABELS[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div ref={heatChart.ref} className="h-[290px] w-full" />
      </div>
      <div className="rounded-md border border-line bg-panel p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold text-ink">单轴 ±15% 邻域平滑度对比（拒绝孤岛尖峰）</span>
          <span className="num text-[11px] text-muted">
            正期望率 {((neighborhood?.neighborPositiveRatio ?? 0) * 100).toFixed(1)}% · 尖峰惩罚{" "}
            {(neighborhood?.spikePenalty ?? 0).toFixed(3)}
          </span>
        </div>
        <div ref={sensChart.ref} className="h-[290px] w-full" />
      </div>
    </div>
  );
}

export function AttributionCharts({
  regimes,
  symbols,
  cost,
}: {
  regimes: OptimizerRegimeStat[];
  symbols: OptimizerSymbolStat[];
  cost: OptimizerCostBreakdown | undefined;
}) {
  const regChart = useEChart();
  const symChart = useEChart();
  const costChart = useEChart();

  useEffect(() => {
    const chart = regChart.inst.current;
    if (!chart) return;
    const theme = getChartTheme();
    if (!regimes.length) {
      chart.clear();
      chart.setOption({
        title: {
          text: "暂无行情状态归因数据",
          left: "center",
          top: "middle",
          textStyle: { color: theme.textSecondary, fontSize: 13, fontWeight: "normal" },
        },
      });
      return;
    }
    const labelMap: Record<string, string> = {
      UPTREND: "单边上涨",
      DOWNTREND: "单边下跌",
      SIDEWAYS: "横盘震荡",
    };
    chart.setOption(
      {
        backgroundColor: "transparent",
        tooltip: {
          trigger: "axis",
          backgroundColor: theme.bgElevated,
          borderColor: theme.borderBase,
          textStyle: { color: theme.textPrimary, fontSize: 12 },
        },
        grid: { left: 56, right: 44, top: 32, bottom: 28 },
        xAxis: {
          type: "category",
          data: regimes.map((r) => labelMap[r.regime] ?? r.regime),
          axisLabel: { color: theme.textSecondary, fontSize: 11 },
        },
        yAxis: [
          {
            type: "value",
            name: "净盈亏 (USDT)",
            nameTextStyle: { color: theme.textSecondary, fontSize: 11 },
            axisLabel: { color: theme.textSecondary, fontSize: 11 },
            splitLine: { lineStyle: { color: theme.borderSubtle } },
          },
          {
            type: "value",
            name: "亏损占比%",
            max: 100,
            nameTextStyle: { color: theme.textSecondary, fontSize: 11 },
            axisLabel: { color: theme.textSecondary, fontSize: 11 },
            splitLine: { show: false },
          },
        ],
        series: [
          {
            name: "净盈亏 (USDT)",
            type: "bar",
            barMaxWidth: 32,
            data: regimes.map((r) => ({
              value: r.netPnlUsdt,
              itemStyle: { color: r.netPnlUsdt >= 0 ? theme.up : theme.down },
            })),
          },
          {
            name: "总亏损占比(%)",
            type: "line",
            yAxisIndex: 1,
            data: regimes.map((r) => r.lossSharePct),
            lineStyle: { color: theme.warn, width: 2 },
            itemStyle: { color: theme.warn },
          },
        ],
      },
      true
    );
  }, [regimes, regChart.inst]);

  useEffect(() => {
    const chart = symChart.inst.current;
    if (!chart) return;
    const theme = getChartTheme();
    if (!symbols.length) {
      chart.clear();
      chart.setOption({
        title: {
          text: "暂无跨币种分布数据",
          left: "center",
          top: "middle",
          textStyle: { color: theme.textSecondary, fontSize: 13, fontWeight: "normal" },
        },
      });
      return;
    }
    chart.setOption(
      {
        backgroundColor: "transparent",
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: theme.bgElevated,
          borderColor: theme.borderBase,
          textStyle: { color: theme.textPrimary, fontSize: 12 },
        },
        grid: { left: 72, right: 20, top: 20, bottom: 26 },
        xAxis: {
          type: "value",
          axisLabel: { color: theme.textSecondary, fontSize: 10 },
          splitLine: { lineStyle: { color: theme.borderSubtle } },
        },
        yAxis: {
          type: "category",
          inverse: true,
          data: symbols.map((s) => s.symbol.replace("USDT", "")),
          axisLabel: { color: theme.textSecondary, fontSize: 11 },
        },
        series: [
          {
            name: "净盈亏 (USDT)",
            type: "bar",
            data: symbols.map((s) => ({
              value: Number(s.netPnlUsdt.toFixed(2)),
              itemStyle: { color: s.netPnlUsdt >= 0 ? theme.up : theme.down },
            })),
          },
        ],
      },
      true
    );
  }, [symbols, symChart.inst]);

  useEffect(() => {
    const chart = costChart.inst.current;
    if (!chart) return;
    const theme = getChartTheme();
    if (!cost) {
      chart.clear();
      chart.setOption({
        title: {
          text: "暂无摩擦成本拆解数据",
          left: "center",
          top: "middle",
          textStyle: { color: theme.textSecondary, fontSize: 13, fontWeight: "normal" },
        },
      });
      return;
    }
    const items = [
      { name: "毛盈亏", val: cost.grossPnlUsdt, color: theme.accentSoft },
      { name: "手续费", val: -Math.abs(cost.feeUsdt), color: theme.down },
      { name: "滑点损耗", val: -Math.abs(cost.slippageUsdt), color: theme.warn },
      { name: "资金费率净额", val: cost.fundingNetUsdt, color: cost.fundingNetUsdt >= 0 ? theme.up : theme.down },
      { name: "净盈亏", val: cost.netPnlUsdt, color: cost.netPnlUsdt >= 0 ? theme.up : theme.down },
    ];
    chart.setOption(
      {
        backgroundColor: "transparent",
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: theme.bgElevated,
          borderColor: theme.borderBase,
          textStyle: { color: theme.textPrimary, fontSize: 12 },
        },
        grid: { left: 52, right: 20, top: 24, bottom: 28 },
        xAxis: {
          type: "category",
          data: items.map((i) => i.name),
          axisLabel: { color: theme.textSecondary, fontSize: 11 },
        },
        yAxis: {
          type: "value",
          axisLabel: { color: theme.textSecondary, fontSize: 11 },
          splitLine: { lineStyle: { color: theme.borderSubtle } },
        },
        series: [
          {
            type: "bar",
            barMaxWidth: 34,
            data: items.map((i) => ({
              value: Number(i.val.toFixed(2)),
              itemStyle: { color: i.color },
            })),
          },
        ],
      },
      true
    );
  }, [cost, costChart.inst]);

  return (
    <div className="inspector-grid-3">
      <div className="rounded-md border border-line bg-panel p-3">
        <div className="mb-1 text-xs font-semibold text-ink">行情状态归因（OOS）</div>
        <div ref={regChart.ref} className="h-[260px] w-full" />
      </div>
      <div className="rounded-md border border-line bg-panel p-3">
        <div className="mb-1 text-xs font-semibold text-ink">跨币种泛化分布（OOS 净盈亏）</div>
        <div ref={symChart.ref} className="h-[260px] w-full" />
      </div>
      <div className="rounded-md border border-line bg-panel p-3">
        <div className="mb-1 flex items-center justify-between">
          <span className="text-xs font-semibold text-ink">实盘摩擦成本拆解（USDT）</span>
          <span className="num text-[11px] text-muted">
            费占比 {cost?.feeShareOfGrossPct?.toFixed(1) ?? "0.0"}%
          </span>
        </div>
        <div ref={costChart.ref} className="h-[260px] w-full" />
      </div>
    </div>
  );
}
