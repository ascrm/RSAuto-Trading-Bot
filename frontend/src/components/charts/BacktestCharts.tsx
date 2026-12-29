import { useEffect, useRef } from "react";
import * as echarts from "echarts/core";
import { BarChart, HeatmapChart, ScatterChart } from "echarts/charts";
import {
  GridComponent,
  TitleComponent,
  TooltipComponent,
  VisualMapComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { HoldingPoint, MonthlyReturn, PnlBucket } from "@/types/backtest";
import { getChartTheme } from "@/utils/chartTheme";
import { cn } from "@/utils/cn";
import { escapeHtml, formatOrderSide, formatSignedUsdt } from "@/utils/format";

echarts.use([
  BarChart,
  HeatmapChart,
  ScatterChart,
  GridComponent,
  TitleComponent,
  TooltipComponent,
  VisualMapComponent,
  CanvasRenderer,
]);

export type BacktestDiagnosticTab = "pnl" | "holding" | "monthly";

interface BacktestChartsProps {
  activeChart: BacktestDiagnosticTab;
  monthlyReturns: MonthlyReturn[];
  pnlDistribution: PnlBucket[];
  holdingScatter: HoldingPoint[];
  className?: string;
}

export function BacktestCharts({
  activeChart,
  monthlyReturns,
  pnlDistribution,
  holdingScatter,
  className,
}: BacktestChartsProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = echarts.init(el, undefined, { renderer: "canvas" });
    instanceRef.current = chart;

    const observer = new ResizeObserver(() => {
      chart.resize();
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      instanceRef.current = null;
      chart.dispose();
    };
  }, []);

  useEffect(() => {
    const chart = instanceRef.current;
    if (!chart) return;
    const theme = getChartTheme();

    const baseText = {
      color: theme.textSecondary,
      fontFamily: theme.fontMono,
      fontSize: 12,
    };

    if (activeChart === "monthly") {
      if (!monthlyReturns.length) {
        chart.clear();
        chart.setOption({
          title: {
            text: "回测周期不足，暂无月度收益统计",
            left: "center",
            top: "middle",
            textStyle: { color: theme.textSecondary, fontSize: 13, fontWeight: "normal" },
          },
        });
        return;
      }

      const years = Array.from(
        new Set(monthlyReturns.map((m) => m.month.slice(0, 4)))
      ).sort();
      const months = [
        "01", "02", "03", "04", "05", "06",
        "07", "08", "09", "10", "11", "12",
      ];
      const cells: Array<[number, number, number]> = [];
      let absMax = 1;
      for (const item of monthlyReturns) {
        const yIdx = years.indexOf(item.month.slice(0, 4));
        const mIdx = months.indexOf(item.month.slice(5, 7));
        if (yIdx >= 0 && mIdx >= 0) {
          cells.push([mIdx, yIdx, Number(item.returnPct.toFixed(2))]);
          absMax = Math.max(absMax, Math.abs(item.returnPct));
        }
      }

      chart.setOption(
        {
          backgroundColor: "transparent",
          tooltip: {
            position: "top",
            backgroundColor: theme.bgElevated,
            borderColor: theme.borderBase,
            textStyle: { color: theme.textPrimary, fontSize: 12 },
            formatter: (params: { value?: [number, number, number] }) => {
              const v = params.value;
              if (!v) return "";
              const label = escapeHtml(`${years[v[1]] ?? ""}-${months[v[0]] ?? ""}`);
              return `${label}<br/>月收益率: <b>${escapeHtml(`${v[2] >= 0 ? "+" : ""}${v[2].toFixed(2)}%`)}</b>`;
            },
          },
          grid: { left: 56, right: 20, top: 38, bottom: 68 },
          xAxis: {
            type: "category",
            data: months.map((m) => `${m}月`),
            axisLabel: baseText,
            axisLine: { lineStyle: { color: theme.borderBase } },
            splitArea: { show: false },
          },
          yAxis: {
            type: "category",
            name: "年份",
            nameGap: 12,
            nameTextStyle: baseText,
            data: years,
            axisLabel: baseText,
            axisLine: { lineStyle: { color: theme.borderBase } },
          },
          visualMap: {
            min: -Math.ceil(absMax),
            max: Math.ceil(absMax),
            calculable: false,
            orient: "horizontal",
            left: "center",
            bottom: 6,
            text: [`+${Math.ceil(absMax)}%`, `-${Math.ceil(absMax)}%`],
            itemWidth: 10,
            itemHeight: 140,
            textStyle: { color: theme.textSecondary, fontSize: 11 },
            inRange: {
              color: [theme.down, theme.heatDownMid, theme.bgElevated, theme.heatUpMid, theme.up],
            },
          },
          series: [
            {
              name: "月收益率(%)",
              type: "heatmap",
              data: cells,
              label: {
                show: true,
                color: theme.textPrimary,
                fontSize: 11,
                formatter: (p: { value?: [number, number, number] }) => {
                  const v = p.value?.[2];
                  if (v === undefined) return "";
                  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
                },
              },
              itemStyle: { borderColor: theme.bgCanvas, borderWidth: 2 },
            },
          ],
        },
        true
      );
      return;
    }

    if (activeChart === "pnl") {
      if (!pnlDistribution.length) {
        chart.clear();
        chart.setOption({
          title: {
            text: "暂无单笔盈亏分布数据",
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
            formatter: (params: Array<{ name?: string; value?: number }>) => {
              const first = params[0];
              if (!first) return "";
              return `盈亏区间: ${escapeHtml(String(first.name ?? ""))} USDT<br/>交易笔数: <b>${escapeHtml(String(first.value ?? 0))}</b>`;
            },
          },
          grid: { left: 54, right: 20, top: 38, bottom: 52 },
          xAxis: {
            type: "category",
            name: "单笔盈亏区间 (USDT)",
            nameLocation: "middle",
            nameGap: 32,
            nameTextStyle: baseText,
            data: pnlDistribution.map((b) => b.range),
            axisLabel: { ...baseText, rotate: pnlDistribution.length > 6 ? 20 : 0 },
            axisLine: { lineStyle: { color: theme.borderBase } },
          },
          yAxis: {
            type: "value",
            name: "笔数",
            nameGap: 12,
            nameTextStyle: baseText,
            axisLabel: baseText,
            splitLine: { lineStyle: { color: theme.borderSubtle } },
          },
          series: [
            {
              type: "bar",
              data: pnlDistribution.map((b) => {
                const isNeg = b.range.trim().startsWith("-");
                return {
                  value: b.count,
                  itemStyle: {
                    color: isNeg ? "rgba(246, 70, 93, 0.8)" : "rgba(14, 203, 129, 0.8)",
                    borderRadius: [2, 2, 0, 0],
                  },
                };
              }),
              barMaxWidth: 36,
            },
          ],
        },
        true
      );
      return;
    }

    if (!holdingScatter.length) {
      chart.clear();
      chart.setOption({
        title: {
          text: "暂无持仓时长散点数据",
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
          trigger: "item",
          backgroundColor: theme.bgElevated,
          borderColor: theme.borderBase,
          textStyle: { color: theme.textPrimary, fontSize: 12 },
          formatter: (p: { value?: [number, number, string] }) => {
            const v = p.value;
            if (!v) return "";
            const sideLabel = escapeHtml(formatOrderSide(v[2]).label);
            const pnlLabel = escapeHtml(formatSignedUsdt(v[1]));
            return `方向: ${sideLabel}<br/>持仓时长: ${v[0].toFixed(2)} 小时<br/>净盈亏: <b>${pnlLabel} USDT</b>`;
          },
        },
        grid: { left: 64, right: 24, top: 38, bottom: 50 },
        xAxis: {
          type: "value",
          name: "持仓时长 (小时)",
          nameLocation: "middle",
          nameGap: 28,
          nameTextStyle: baseText,
          axisLabel: baseText,
          splitLine: { lineStyle: { color: theme.borderSubtle } },
        },
        yAxis: {
          type: "value",
          name: "盈亏 (USDT)",
          nameGap: 12,
          nameTextStyle: baseText,
          axisLabel: baseText,
          splitLine: { lineStyle: { color: theme.borderSubtle } },
        },
        series: [
          {
            type: "scatter",
            symbolSize: 8,
            data: holdingScatter.map((pt) => ({
              value: [pt.hours, pt.pnl, pt.side],
              itemStyle: {
                color: pt.pnl >= 0 ? "rgba(14, 203, 129, 0.85)" : "rgba(246, 70, 93, 0.85)",
              },
            })),
          },
        ],
      },
      true
    );
  }, [activeChart, monthlyReturns, pnlDistribution, holdingScatter]);

  return (
    <div className={cn("relative w-full p-1", className)}>
      {activeChart === "monthly" && monthlyReturns.length === 1 ? (
        <span className="pointer-events-none absolute right-4 top-2.5 z-10 rounded bg-elevated/90 px-2 py-0.5 text-[11px] text-muted">
          当前回测仅覆盖 1 个自然月，建议拉长时间范围查看跨月分布
        </span>
      ) : null}
      <div ref={containerRef} className="h-[260px] w-full" />
    </div>
  );
}
