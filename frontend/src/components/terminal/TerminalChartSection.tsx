import { useEffect, useMemo, useState } from "react";
import {
  KLineChart,
  type ChartPriceLine,
  type KLineIndicatorsState,
} from "@/components/charts/KLineChart";
import { wsClient } from "@/services/wsClient";
import { useMarketStore } from "@/stores/useMarketStore";
import { useSystemStore } from "@/stores/useSystemStore";
import { useTradingStore } from "@/stores/useTradingStore";
import type { KLineBar, MarketType, SignalMarker } from "@/types/market";
import { getChartTheme } from "@/utils/chartTheme";
import { formatOrderSide } from "@/utils/format";

export function TerminalChartSection({
  activeSymbol,
  activeMarket,
  bars,
  indicators,
}: {
  activeSymbol: string;
  activeMarket: MarketType;
  bars: KLineBar[];
  indicators: KLineIndicatorsState;
}) {
  const interval = useMarketStore((s) => s.interval);
  const positions = useTradingStore((s) => s.positions);
  const openOrders = useTradingStore((s) => s.openOrders);
  const mockMode = useSystemStore((s) => s.mockMode);

  useEffect(() => {
    const chs = [`kline:${activeMarket}:${activeSymbol}:${interval}`];
    wsClient.subscribe(chs);
    return () => {
      wsClient.unsubscribe(chs);
    };
  }, [activeMarket, activeSymbol, interval]);

  const [terminalMarkers, setTerminalMarkers] = useState<SignalMarker[]>([]);

  useEffect(() => {
    if (!mockMode || !indicators.showMarkers || bars.length === 0) {
      setTerminalMarkers([]);
      return;
    }
    let cancelled = false;
    void import("@/api/mock/mockData").then(({ generateMockTerminalMarkers }) => {
      if (!cancelled) {
        setTerminalMarkers(generateMockTerminalMarkers(bars));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [mockMode, indicators.showMarkers, bars]);

  const priceLines = useMemo<ChartPriceLine[]>(() => {
    const theme = getChartTheme();
    const lines: ChartPriceLine[] = [];
    for (const pos of positions) {
      if (pos.symbol !== activeSymbol) continue;
      lines.push({
        price: pos.entryPrice,
        title: `${pos.side === "LONG" ? "多" : "空"}均价`,
        color: theme.accent,
        lineStyle: "dashed",
      });
      if (pos.stopLoss) {
        lines.push({
          price: pos.stopLoss,
          title: "止损 SL",
          color: theme.down,
          lineStyle: "dashed",
        });
      }
      if (pos.takeProfit) {
        lines.push({
          price: pos.takeProfit,
          title: "止盈 TP",
          color: theme.up,
          lineStyle: "dashed",
        });
      }
    }
    for (const od of openOrders) {
      if (od.symbol === activeSymbol && od.price > 0) {
        lines.push({
          price: od.price,
          title: `挂单 ${formatOrderSide(od.side).label}`,
          color: theme.warn,
          lineStyle: "dotted",
        });
      }
    }
    return lines;
  }, [positions, openOrders, activeSymbol]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div className="min-h-0 flex-1">
        <KLineChart
          symbol={activeSymbol}
          market={activeMarket}
          interval={interval}
          bars={bars}
          indicators={indicators}
          priceLines={priceLines}
          markers={terminalMarkers}
          live
        />
      </div>
    </div>
  );
}
