import { create } from "zustand";
import type {
  AccountBalance,
  KillSwitchState,
  Order,
  Position,
  StrategyLogItem,
  StrategyStatus,
  TradingMode,
  TradingSnapshot,
} from "@/types/trading";

const MAX_LOGS = 500;

interface TradingState {
  mode: TradingMode;
  balance: AccountBalance;
  positions: Position[];
  openOrders: Order[];
  strategies: StrategyStatus[];
  killSwitchState: KillSwitchState;
  logs: StrategyLogItem[];
  applySnapshot: (snap: TradingSnapshot) => void;
  appendLog: (log: StrategyLogItem) => void;
}

const DEFAULT_BALANCE: AccountBalance = {
  walletBalance: 500,
  availableBalance: 500,
  usedMargin: 0,
  unrealizedPnl: 0,
  totalEquity: 500,
  todayPnl: 0,
};

const DEFAULT_KILL_SWITCH: KillSwitchState = {
  peakEquity: 500,
  dailyStartEquity: 500,
  dailyLossPct: 0,
  drawdownPct: 0,
  dailyBreakerActive: false,
  systemHalted: false,
  haltReason: "",
};

export const useTradingStore = create<TradingState>()((set) => ({
  mode: "PAPER",
  balance: DEFAULT_BALANCE,
  positions: [],
  openOrders: [],
  strategies: [],
  killSwitchState: DEFAULT_KILL_SWITCH,
  logs: [],
  applySnapshot: (snap) =>
    set({
      mode: snap.mode,
      balance: snap.balance,
      positions: snap.positions,
      openOrders: snap.openOrders,
      strategies: snap.strategies,
      killSwitchState: snap.killSwitchState,
    }),
  appendLog: (log) =>
    set((state) => {
      const next = [log, ...state.logs];
      if (next.length > MAX_LOGS) next.length = MAX_LOGS;
      return { logs: next };
    }),
}));
