export type MarketType = "spot" | "futures";

export type KLineInterval = "1m" | "5m" | "15m" | "1h" | "4h" | "1d" | "1w" | "1M";

export interface KLineBar {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface TickerData {
  symbol: string;
  market: string;
  last: number;
  bid: number;
  ask: number;
  changePct: number;
  high: number;
  low: number;
  volume: number;
  markPrice?: number | null;
  fundingRate?: number | null;
  nextFundingTs?: number | null;
  ts: number;
}

export interface SignalMarker {
  ts: number;
  side: string;
  price: number;
  quantity: number;
  pnl?: number | null;
  reason: string;
}

export type TagColorKey =
  | "blue"
  | "green"
  | "yellow"
  | "red"
  | "purple"
  | "cyan"
  | "slate";

export interface WatchlistTag {
  id: string;
  name: string;
  color: TagColorKey;
  order: number;
}

export interface WatchlistItem {
  symbol: string;
  market: MarketType;
  label: string;
  tagIds: string[];
  addedAtTs: number;
}

export interface MarketSymbolItem {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  market: MarketType;
  lastPrice?: number | null;
  changePct24h?: number | null;
  quoteVolume24h?: number | null;
}

export interface WatchlistSymbolRef {
  symbol: string;
  market: MarketType;
}

export interface WatchlistGroup {
  id: string;
  name: string;
  isDefault?: boolean;
  items: WatchlistSymbolRef[];
}

export interface WatchlistStateResponse {
  items: WatchlistItem[];
  tags: WatchlistTag[];
  groups?: WatchlistGroup[];
  engineSynced?: boolean;
  syncWarning?: string;
}

export type WsConnectionStatus = "CONNECTED" | "CONNECTING" | "STALE" | "DISCONNECTED";

export interface HealthResponse {
  status: "OK" | "STALE" | "DISCONNECTED";
  mode: "PAPER" | "TESTNET" | "LIVE";
  serverTs: number;
  binanceRttMs: number | null;
  clockDriftMs: number | null;
  wsSpot: string;
  wsFutures: string;
  wsPrivate: string;
  engineAlive: boolean;
  lastEngineHeartbeatTs: number;
}
