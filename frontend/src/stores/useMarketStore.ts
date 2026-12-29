import { create } from "zustand";
import type {
  HealthResponse,
  KLineInterval,
  MarketType,
  TickerData,
  WsConnectionStatus,
} from "@/types/market";

export function tickerKey(market: string | undefined, symbol: string): string {
  const m = (market || "futures").toLowerCase();
  const s = symbol.replace("/", "").toUpperCase();
  return `${m}:${s}`;
}

export function isUpstreamDegraded(
  wsStatus: WsConnectionStatus,
  health: HealthResponse | null,
  mockMode: boolean
): boolean {
  if (wsStatus === "DISCONNECTED" || wsStatus === "STALE") return true;
  if (mockMode) return false;
  if (!health) return false;
  return health.status !== "OK" || !health.engineAlive;
}

interface MarketState {
  activeSymbol: string;
  activeMarket: MarketType;
  interval: KLineInterval;
  tickers: Record<string, TickerData>;
  wsStatus: WsConnectionStatus;
  latencyMs: number | null;
  health: HealthResponse | null;
  setActiveInstrument: (symbol: string, market?: MarketType) => void;
  setInterval: (interval: KLineInterval) => void;
  upsertTickers: (batch: Record<string, TickerData>) => void;
  clearTickers: () => void;
  setWsStatus: (status: WsConnectionStatus, latencyMs?: number | null) => void;
  setHealth: (health: HealthResponse | null) => void;
}

export const useMarketStore = create<MarketState>()((set) => ({
  activeSymbol: "ETHUSDT",
  activeMarket: "futures",
  interval: "1h",
  tickers: {},
  wsStatus: "CONNECTING",
  latencyMs: null,
  health: null,
  setActiveInstrument: (symbol, market) =>
    set((state) => ({
      activeSymbol: symbol.replace("/", "").toUpperCase(),
      activeMarket: market ?? state.activeMarket,
    })),
  setInterval: (interval) => set({ interval }),
  upsertTickers: (batch) =>
    set((state) => ({
      tickers: { ...state.tickers, ...batch },
    })),
  clearTickers: () => set({ tickers: {} }),
  setWsStatus: (wsStatus, latencyMs) =>
    set((state) => ({
      wsStatus,
      latencyMs: latencyMs !== undefined ? latencyMs : state.latencyMs,
    })),
  setHealth: (health) => set({ health }),
}));
