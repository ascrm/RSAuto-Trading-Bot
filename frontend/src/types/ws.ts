import type { BacktestProgress } from "./backtest";
import type { KLineBar, MarketType, TickerData } from "./market";
import type { OptimizerProgress } from "./optimizer";
import type { RiskAlertItem, StrategyLogItem, TradingSnapshot } from "./trading";

export type WsClientMessage =
  | { type: "PING"; ts: number }
  | { type: "SUBSCRIBE"; channels: string[] }
  | { type: "UNSUBSCRIBE"; channels: string[] };

export type WsServerMessage =
  | {
      type: "PONG";
      ts: number;
      serverTs: number;
      engineAlive?: boolean;
      healthStatus?: "OK" | "STALE" | "DISCONNECTED";
    }
  | {
      type: "KLINE_UPDATE";
      symbol: string;
      market?: MarketType;
      interval: string;
      data: KLineBar;
    }
  | { type: "TICKER_UPDATE"; data: TickerData }
  | { type: "ACCOUNT_UPDATE"; data: TradingSnapshot }
  | { type: "STRATEGY_LOG"; data: StrategyLogItem }
  | { type: "RISK_ALERT"; data: RiskAlertItem }
  | { type: "BACKTEST_PROGRESS"; data: BacktestProgress }
  | { type: "OPTIMIZER_PROGRESS"; data: OptimizerProgress };
