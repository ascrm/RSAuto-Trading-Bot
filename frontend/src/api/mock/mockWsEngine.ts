import Decimal from "decimal.js";
import {
  createMockSnapshot,
  createMockTicker,
  generateMockKLines,
  MOCK_WATCHLIST_GROUPS,
} from "./mockData";
import { eventBus } from "@/services/eventBus";
import { tickerKey, useMarketStore } from "@/stores/useMarketStore";
import { useSystemStore, type MockDisconnectMode } from "@/stores/useSystemStore";
import { useTradingStore } from "@/stores/useTradingStore";
import { useWatchlistStore } from "@/stores/useWatchlistStore";
import type { KLineBar, KLineInterval, MarketType } from "@/types/market";
import type { StrategyLogLevel } from "@/types/trading";
import { INTERVAL_MS_MAP } from "@/utils/constants";
import { calcRoePct, calcUnrealizedPnl, sumDecimals, toDec } from "@/utils/math";

const LOG_TEMPLATES: Array<{ level: StrategyLogLevel; msg: string }> = [
  { level: "INFO", msg: "[S1] 扫描候选池 15 币，等待 1h 收盘触发突破信号" },
  { level: "SIGNAL", msg: "[2A] ANTUSDT 15m OI 增幅 +4.2%，接近轧空触发阈值" },
  { level: "INFO", msg: "[Health] 行情延迟正常，本地模拟账户对账一致" },
  { level: "RISK", msg: "[Risk] 当前全账户持仓 2/3，单日回撤 0.00% / 上限 6%" },
];

export class MockWsEngine {
  private timer: number | null = null;
  private barCache = new Map<string, KLineBar>();
  private tickCount = 0;
  private prevDisconnectMode: MockDisconnectMode = "ONLINE";

  start(): void {
    if (this.timer !== null) return;
    this.barCache.clear();
    this.prevDisconnectMode = useSystemStore.getState().mockDisconnectMode;
    const market = useMarketStore.getState();
    const trading = useTradingStore.getState();
    const snap = createMockSnapshot();
    const wlStore = useWatchlistStore.getState();
    wlStore.loadMockCache(MOCK_WATCHLIST_GROUPS);
    const wlItems = useWatchlistStore.getState().items;
    market.clearTickers();
    trading.applySnapshot({
      ...snap,
      watchlist: wlItems,
    });

    const initialBatch: Record<string, ReturnType<typeof createMockTicker>> = {};
    for (const item of wlItems) {
      const sym = item.symbol.replace("/", "").toUpperCase();
      initialBatch[tickerKey(item.market, sym)] = createMockTicker(sym, undefined, item.market);
    }
    market.upsertTickers(initialBatch);

    market.setWsStatus("CONNECTED", 18);

    this.timer = window.setInterval(() => {
      this.step();
    }, 1000);
  }

  stop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  private getOrSeedBar(market: MarketType, symbol: string, interval: KLineInterval): KLineBar {
    const key = `${market}:${symbol}:${interval}`;
    let bar = this.barCache.get(key);
    if (!bar) {
      const seeded = generateMockKLines(symbol, interval, 120);
      bar = seeded[seeded.length - 1];
      this.barCache.set(key, bar);
    }
    return bar;
  }

  private step(): void {
    const disconnectMode = useSystemStore.getState().mockDisconnectMode;
    const market = useMarketStore.getState();
    if (disconnectMode === "DISCONNECTED") {
      this.prevDisconnectMode = disconnectMode;
      market.setWsStatus("DISCONNECTED", null);
      return;
    }
    if (disconnectMode === "STALE") {
      this.prevDisconnectMode = disconnectMode;
      market.setWsStatus("STALE", null);
      return;
    }

    const now = Date.now();
    const recovered = this.prevDisconnectMode !== "ONLINE";
    this.prevDisconnectMode = disconnectMode;

    this.tickCount += 1;
    const trading = useTradingStore.getState();
    market.setWsStatus("CONNECTED", 12 + (this.tickCount % 15));
    if (recovered) {
      eventBus.emit("ws:reconnected", { ts: now });
    }

    const batch: Record<string, ReturnType<typeof createMockTicker>> = {};
    const livePrices: Record<string, number> = {};
    const wlItems = useWatchlistStore.getState().items;

    for (const item of wlItems) {
      const sym = item.symbol.replace("/", "").toUpperCase();
      const key = tickerKey(item.market, sym);
      const prev = market.tickers[key]?.last ?? createMockTicker(sym, undefined, item.market).last;
      const prevDec = toDec(prev);
      const move = prevDec.mul(Math.random() - 0.495).mul("0.0018");
      const digits = prev >= 1000 ? 2 : prev >= 1 ? 4 : 6;
      const nextPx = Number(Decimal.max(new Decimal("0.000001"), prevDec.plus(move)).toFixed(digits));
      livePrices[key] = nextPx;
      batch[key] = createMockTicker(sym, nextPx, item.market);
    }
    if (Object.keys(batch).length > 0) {
      market.upsertTickers(batch);
    }

    // 高频 K 线 Tick 经 eventBus 直通图表，不触发 React State 重渲染
    const activeSym = market.activeSymbol;
    const activeMkt = market.activeMarket;
    const iv = market.interval;
    const stepMs = INTERVAL_MS_MAP[iv];
    const bucketTs = Math.floor(now / stepMs) * stepMs;
    const prevBar = this.getOrSeedBar(activeMkt, activeSym, iv);
    const curPrice = livePrices[tickerKey(activeMkt, activeSym)] ?? prevBar.close;
    const updatedBar: KLineBar =
      bucketTs > prevBar.ts
        ? { ts: bucketTs, open: curPrice, high: curPrice, low: curPrice, close: curPrice, volume: 15 }
        : {
            ...prevBar,
            close: curPrice,
            high: Math.max(prevBar.high, curPrice),
            low: Math.min(prevBar.low, curPrice),
            volume: Number(toDec(prevBar.volume).plus(12 + Math.random() * 20).toFixed(2)),
          };
    this.barCache.set(`${activeMkt}:${activeSym}:${iv}`, updatedBar);
    eventBus.emit("kline:update", {
      market: activeMkt,
      symbol: activeSym,
      interval: iv,
      bar: updatedBar,
    });

    // 更新持仓浮盈（全程使用 decimal.js）
    if (trading.positions.length > 0) {
      const nextPositions = trading.positions.map((pos) => {
        const mark = livePrices[tickerKey("futures", pos.symbol)] ?? pos.markPrice;
        const upnl = calcUnrealizedPnl(pos.side, pos.entryPrice, mark, pos.quantity);
        const roe = calcRoePct(upnl, pos.margin);
        return {
          ...pos,
          markPrice: mark,
          notional: Number(toDec(mark).mul(pos.quantity).toFixed(2)),
          unrealizedPnl: Number(upnl.toFixed(2)),
          roePct: Number(roe.toFixed(2)),
        };
      });
      const totalUpnl = sumDecimals(nextPositions.map((p) => p.unrealizedPnl));
      const wallet = toDec(trading.balance.walletBalance);
      const totalEq = wallet.plus(totalUpnl);
      trading.applySnapshot({
        mode: trading.mode,
        balance: {
          ...trading.balance,
          unrealizedPnl: Number(totalUpnl.toFixed(2)),
          totalEquity: Number(totalEq.toFixed(2)),
        },
        positions: nextPositions,
        openOrders: trading.openOrders,
        strategies: trading.strategies,
        killSwitchState: trading.killSwitchState,
        watchlist: wlItems,
        activeSymbol: activeSym,
        activeMarket: activeMkt,
        serverTs: now,
      });
    }

    if (this.tickCount % 5 === 0) {
      const tpl = LOG_TEMPLATES[(this.tickCount / 5) % LOG_TEMPLATES.length | 0];
      trading.appendLog({
        id: `mock-log-${now}`,
        ts: now,
        level: tpl.level,
        message: tpl.msg,
      });
    }
  }
}
