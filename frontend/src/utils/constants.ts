import type { KLineInterval } from "@/types/market";

export const DEFAULT_WATCHLIST_GROUP_ID = "default_futures";
export const DEFAULT_WATCHLIST_GROUP_NAME = "默认自选";

export const INTERVAL_MS_MAP: Record<KLineInterval, number> = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
  "1w": 7 * 86_400_000,
  "1M": 30 * 86_400_000,
};
