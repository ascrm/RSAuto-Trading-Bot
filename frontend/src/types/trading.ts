import type { MarketType, WatchlistItem, WatchlistTag } from "./market";

export type TradingMode = "PAPER" | "TESTNET" | "LIVE";

export interface AccountBalance {
  walletBalance: number;
  availableBalance: number;
  usedMargin: number;
  unrealizedPnl: number;
  totalEquity: number;
  todayPnl: number;
}

export interface Position {
  symbol: string;
  side: "LONG" | "SHORT";
  leverage: number;
  quantity: number;
  entryPrice: number;
  markPrice: number;
  liquidationPrice: number;
  margin: number;
  notional: number;
  unrealizedPnl: number;
  roePct: number;
  stopLoss?: number | null;
  takeProfit?: number | null;
  strategy: string;
  openedAtTs: number;
}

export interface Order {
  orderId: string;
  clientOrderId: string;
  symbol: string;
  side: string;
  type: string;
  price: number;
  quantity: number;
  filledQty: number;
  status: string;
  reduceOnly: boolean;
  strategy: string;
  createdAtTs: number;
  updatedAtTs: number;
}

export interface StrategyStatus {
  id: string;
  name: string;
  enabled: boolean;
  running: boolean;
  detail: string;
  lastScanTs: number;
}

export interface KillSwitchState {
  peakEquity: number;
  dailyStartEquity: number;
  dailyLossPct: number;
  drawdownPct: number;
  dailyBreakerActive: boolean;
  systemHalted: boolean;
  haltReason: string;
}

export interface TradingSnapshot {
  mode: TradingMode;
  balance: AccountBalance;
  positions: Position[];
  openOrders: Order[];
  strategies: StrategyStatus[];
  killSwitchState: KillSwitchState;
  watchlist: WatchlistItem[];
  watchlistTags?: WatchlistTag[];
  activeSymbol: string;
  activeMarket: MarketType;
  serverTs: number;
}

export interface OrderRequest {
  clientOrderId: string;
  symbol: string;
  market?: MarketType;
  side: "BUY" | "SELL" | "LONG" | "SHORT";
  type: "MARKET" | "LIMIT";
  quantity: number;
  price?: number;
  tpPrice?: number;
  slPrice?: number;
  reduceOnly?: boolean;
}

export interface UpdateProtectionRequest {
  symbol: string;
  side: "LONG" | "SHORT";
  stopLoss?: number | null;
  takeProfit?: number | null;
}

export interface ClosePositionRequest {
  symbol?: string;
  side?: "LONG" | "SHORT";
  closeAll?: boolean;
}

export interface StrategyControlRequest {
  action: "START" | "PAUSE" | "KILL_ALL" | "RESUME_HALT" | "SCAN_ONCE";
  strategyId?: string;
}

export type StrategyLogLevel = "INFO" | "SIGNAL" | "ORDER" | "RISK" | "ERROR";

export interface StrategyLogItem {
  id: string;
  ts: number;
  level: StrategyLogLevel;
  category?: string;
  symbol?: string;
  message: string;
}

export interface RiskAlertItem {
  code: string;
  level: "INFO" | "WARN" | "CRITICAL";
  message: string;
  ts?: number;
}
