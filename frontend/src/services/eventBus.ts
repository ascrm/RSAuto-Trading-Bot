import type { BacktestProgress } from "@/types/backtest";
import type { KLineBar, MarketType } from "@/types/market";
import type { OptimizerProgress } from "@/types/optimizer";
import type { RiskAlertItem } from "@/types/trading";

export interface EventMap {
  "kline:update": { market?: MarketType; symbol: string; interval: string; bar: KLineBar };
  "risk:alert": RiskAlertItem;
  "backtest:progress": BacktestProgress;
  "optimizer:progress": OptimizerProgress;
  "ws:reconnected": { ts: number };
}

type Listener<T> = (payload: T) => void;

class EventBus {
  private listeners = new Map<keyof EventMap, Set<Listener<unknown>>>();

  on<K extends keyof EventMap>(event: K, listener: Listener<EventMap[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    const wrapped = listener as Listener<unknown>;
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  }

  emit<K extends keyof EventMap>(event: K, payload: EventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return;
    for (const listener of set) {
      listener(payload);
    }
  }
}

export const eventBus = new EventBus();
