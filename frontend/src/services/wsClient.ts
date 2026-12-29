import { eventBus } from "./eventBus";
import { tickerKey, useMarketStore } from "@/stores/useMarketStore";
import { useSystemStore } from "@/stores/useSystemStore";
import { useTradingStore } from "@/stores/useTradingStore";
import type { TickerData } from "@/types/market";
import type { TradingSnapshot } from "@/types/trading";
import type { WsClientMessage, WsServerMessage } from "@/types/ws";

interface MockWsEngineLike {
  start: () => void;
  stop: () => void;
}

class TradingWsClient {
  private ws: WebSocket | null = null;
  private mockEngine: MockWsEngineLike | null = null;
  private channelRefs = new Map<string, number>();
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private staleTimer: number | null = null;
  private flushTimer: number | null = null;
  private backoffMs = 1000;
  private intentionallyClosed = false;
  private hasConnectedOnce = false;
  private pendingSnapshotSync = false;
  private isMock = false;
  private lastMessageTs = 0;
  private startToken = 0;
  private visibilityAttached = false;
  private onReconnectCallback: (() => void) | null = null;

  // 高频数据内存缓冲，100ms 批量提交 Zustand
  private pendingTickers: Record<string, TickerData> = {};
  private pendingSnapshot: TradingSnapshot | null = null;

  private handleVisibilityChange = (): void => {
    if (
      typeof document !== "undefined" &&
      document.visibilityState === "visible" &&
      !this.isMock &&
      !this.intentionallyClosed &&
      this.ws &&
      this.ws.readyState === WebSocket.OPEN
    ) {
      this.lastMessageTs = Date.now();
      this.send({ type: "PING", ts: Date.now() });
    }
  };

  setOnReconnect(cb: () => void): void {
    this.onReconnectCallback = cb;
  }

  start(): void {
    const sys = useSystemStore.getState();
    this.isMock = sys.mockMode;
    this.intentionallyClosed = false;
    const token = ++this.startToken;

    if (this.isMock) {
      this.stopRealSocket();
      this.detachVisibilityListener();
      this.clearStaleWatcher();
      this.startFlushLoop();
      void import("@/api/mock/mockWsEngine").then(({ MockWsEngine }) => {
        if (this.startToken !== token || this.intentionallyClosed || !this.isMock) return;
        if (!this.mockEngine) {
          this.mockEngine = new MockWsEngine();
        }
        this.mockEngine.start();
      });
      return;
    }

    this.mockEngine?.stop();
    this.attachVisibilityListener();
    this.startFlushLoop();
    this.startStaleWatcher();
    this.connectRealSocket(sys.wsUrl);
  }

  stop(): void {
    this.startToken += 1;
    this.intentionallyClosed = true;
    this.mockEngine?.stop();
    this.stopRealSocket();
    if (this.flushTimer !== null) {
      window.clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    this.clearStaleWatcher();
    this.detachVisibilityListener();
    // 切换模式或停止连接时清空残留缓冲，避免旧行情/快照回写
    this.pendingTickers = {};
    this.pendingSnapshot = null;
    this.lastMessageTs = 0;
  }

  reconnectNow(): void {
    this.pendingSnapshotSync = true;
    this.stop();
    this.backoffMs = 1000;
    this.start();
  }

  subscribe(channels: string[]): void {
    const fresh: string[] = [];
    for (const ch of channels) {
      if (!ch) continue;
      const prev = this.channelRefs.get(ch) ?? 0;
      this.channelRefs.set(ch, prev + 1);
      if (prev === 0) {
        fresh.push(ch);
      }
    }
    if (fresh.length > 0 && !this.isMock) {
      this.send({ type: "SUBSCRIBE", channels: fresh });
    }
  }

  unsubscribe(channels: string[]): void {
    const removed: string[] = [];
    for (const ch of channels) {
      const prev = this.channelRefs.get(ch) ?? 0;
      if (prev <= 0) continue;
      if (prev === 1) {
        this.channelRefs.delete(ch);
        removed.push(ch);
      } else {
        this.channelRefs.set(ch, prev - 1);
      }
    }
    if (removed.length > 0 && !this.isMock) {
      this.send({ type: "UNSUBSCRIBE", channels: removed });
    }
  }

  private attachVisibilityListener(): void {
    if (typeof document === "undefined" || this.visibilityAttached) return;
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
    this.visibilityAttached = true;
  }

  private detachVisibilityListener(): void {
    if (typeof document === "undefined" || !this.visibilityAttached) return;
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    this.visibilityAttached = false;
  }

  private triggerReconnectSync(): void {
    if (this.onReconnectCallback) {
      this.onReconnectCallback();
    }
    eventBus.emit("ws:reconnected", { ts: Date.now() });
  }

  private send(msg: WsClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private clearStaleWatcher(): void {
    if (this.staleTimer !== null) {
      window.clearInterval(this.staleTimer);
      this.staleTimer = null;
    }
  }

  private stopRealSocket(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.close();
      this.ws = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.intentionallyClosed || this.isMock || this.reconnectTimer !== null) return;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, 15_000);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.intentionallyClosed && !this.isMock) {
        this.connectRealSocket(useSystemStore.getState().wsUrl);
      }
    }, delay);
  }

  private connectRealSocket(url: string): void {
    this.stopRealSocket();
    useMarketStore.getState().setWsStatus("CONNECTING");

    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      useMarketStore.getState().setWsStatus("DISCONNECTED", null);
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      const shouldSync = this.hasConnectedOnce || this.pendingSnapshotSync;
      this.hasConnectedOnce = true;
      this.pendingSnapshotSync = false;
      this.backoffMs = 1000;
      useMarketStore.getState().setWsStatus("CONNECTED");
      this.lastMessageTs = Date.now();

      if (this.channelRefs.size > 0) {
        this.send({ type: "SUBSCRIBE", channels: Array.from(this.channelRefs.keys()) });
      }
      this.startHeartbeat();
      if (shouldSync) {
        this.triggerReconnectSync();
      }
    };

    ws.onmessage = (evt: MessageEvent<string>) => {
      this.lastMessageTs = Date.now();
      let msg: WsServerMessage;
      try {
        msg = JSON.parse(evt.data) as WsServerMessage;
      } catch {
        return;
      }
      this.handleMessage(msg);
    };

    ws.onerror = () => {
      if (!this.intentionallyClosed) {
        useMarketStore.getState().setWsStatus("DISCONNECTED", null);
      }
    };

    ws.onclose = () => {
      if (this.heartbeatTimer !== null) {
        window.clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      if (this.intentionallyClosed || this.isMock) return;
      useMarketStore.getState().setWsStatus("DISCONNECTED", null);
      this.scheduleReconnect();
    };
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
    }
    this.send({ type: "PING", ts: Date.now() });
    this.heartbeatTimer = window.setInterval(() => {
      this.send({ type: "PING", ts: Date.now() });
    }, 2000);
  }

  private startStaleWatcher(): void {
    this.clearStaleWatcher();
    this.staleTimer = window.setInterval(() => {
      if (this.isMock || this.intentionallyClosed) return;
      const market = useMarketStore.getState();
      if (market.wsStatus === "CONNECTED" && this.lastMessageTs > 0) {
        // 放宽至约 3 个心跳周期，避免后台节流或短抖动误锁仓
        if (Date.now() - this.lastMessageTs > 6500) {
          market.setWsStatus("STALE");
        }
      }
    }, 1000);
  }

  private startFlushLoop(): void {
    if (this.flushTimer !== null) return;
    this.flushTimer = window.setInterval(() => {
      if (Object.keys(this.pendingTickers).length > 0) {
        const batch = this.pendingTickers;
        this.pendingTickers = {};
        useMarketStore.getState().upsertTickers(batch);
      }
      if (this.pendingSnapshot !== null) {
        const snap = this.pendingSnapshot;
        this.pendingSnapshot = null;
        useTradingStore.getState().applySnapshot(snap);
      }
    }, 100);
  }

  private handleMessage(msg: WsServerMessage): void {
    switch (msg.type) {
      case "PONG": {
        const hasValidTs = typeof msg.ts === "number" && Number.isFinite(msg.ts) && msg.ts > 0;
        const rtt = hasValidTs ? Math.max(0, Date.now() - msg.ts) : undefined;
        const market = useMarketStore.getState();
        const prevStatus = market.wsStatus;
        let nextStatus: "CONNECTED" | "STALE" | "DISCONNECTED" = "CONNECTED";
        if (msg.healthStatus === "STALE") {
          nextStatus = "STALE";
        } else if (msg.healthStatus === "DISCONNECTED" || msg.engineAlive === false) {
          nextStatus = "DISCONNECTED";
        }
        market.setWsStatus(nextStatus, nextStatus === "DISCONNECTED" ? null : rtt);
        if (market.health && msg.engineAlive !== undefined) {
          market.setHealth({
            ...market.health,
            engineAlive: msg.engineAlive,
            status: msg.healthStatus ?? market.health.status,
          });
        }
        if ((prevStatus === "STALE" || prevStatus === "DISCONNECTED") && nextStatus === "CONNECTED") {
          this.triggerReconnectSync();
        }
        break;
      }
      case "KLINE_UPDATE":
        eventBus.emit("kline:update", {
          market: msg.market,
          symbol: msg.symbol,
          interval: msg.interval,
          bar: msg.data,
        });
        break;
      case "TICKER_UPDATE":
        this.pendingTickers[tickerKey(msg.data.market, msg.data.symbol)] = msg.data;
        break;
      case "ACCOUNT_UPDATE":
        this.pendingSnapshot = msg.data;
        break;
      case "STRATEGY_LOG":
        useTradingStore.getState().appendLog(msg.data);
        break;
      case "RISK_ALERT": {
        const market = useMarketStore.getState();
        if (msg.data.code === "MARKET_STALE") {
          market.setWsStatus("STALE");
        } else if (msg.data.code === "WS_DISCONNECTED") {
          market.setWsStatus("DISCONNECTED", null);
        }
        eventBus.emit("risk:alert", msg.data);
        break;
      }
      case "BACKTEST_PROGRESS":
        eventBus.emit("backtest:progress", msg.data);
        break;
      case "OPTIMIZER_PROGRESS":
        eventBus.emit("optimizer:progress", msg.data);
        break;
    }
  }
}

export const wsClient = new TradingWsClient();
