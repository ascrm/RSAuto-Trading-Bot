import type { MarketType, WatchlistItem, WatchlistTag } from "./market";
import type { TradingMode } from "./trading";

export type RecordTab = "fills" | "closed_pnl" | "funding" | "transfers";

export interface FillRecord {
  id: number;
  order_id: number | null;
  client_order_id: string;
  symbol: string;
  side: string;
  price: number;
  quantity: number;
  quote_amount: number;
  role: string;
  fee: number;
  fee_asset: string;
  strategy: string;
  ts_ms: number;
}

export interface ClosedPnlRecord {
  id: number;
  symbol: string;
  side: string;
  strategy: string;
  open_ts_ms: number;
  close_ts_ms: number;
  hold_sec: number;
  entry_price: number;
  exit_price: number;
  quantity: number;
  gross_pnl: number;
  fee_total: number;
  net_pnl: number;
  return_pct: number;
  close_reason: string;
}

export interface FundingFeeRecord {
  id: number;
  symbol: string;
  side: string;
  notional: number;
  funding_rate: number;
  amount: number;
  ts_ms: number;
}

export interface TransferRecord {
  id: number;
  transfer_type: string;
  asset: string;
  amount: number;
  balance_after: number;
  status: string;
  note: string;
  ts_ms: number;
}

export type AnyLedgerRow = FillRecord | ClosedPnlRecord | FundingFeeRecord | TransferRecord;

export interface RecordsSummary {
  totalEquity: number;
  availableBalance: number;
  todayPnl: number;
  pnl7d: number;
  pnl30d: number;
  totalFees: number;
  totalFundingFees: number;
}

export interface RecordsListResponse<T = AnyLedgerRow> {
  tab: RecordTab;
  total: number;
  page: number;
  pageSize: number;
  items: T[];
}

export interface BotConfigDTO {
  mode: TradingMode;
  symbol: string;
  market: MarketType;
  timeframe: string;
  watchlist: WatchlistItem[];
  watchlist_tags?: WatchlistTag[];
  paper_initial_usdt: number;
  leverage: number;
  risk_per_trade_pct: number;
  max_notional_equity_ratio: number;
  max_concurrent_positions: number;
  daily_max_loss_pct: number;
  max_drawdown_pct: number;
  max_single_order_usdt: number;
  fat_finger_confirm_usdt: number;
  fee_rate: number;
  slippage_rate: number;
  enable_s1_donchian: boolean;
  s1_enable_short: boolean;
  s1_min_quote_volume: number;
  enable_s2a_squeeze_long: boolean;
  enable_s2b_exhaustion_short: boolean;
  s2_min_quote_volume: number;
  include_watchlist_in_scan: boolean;
  s1_pool: string[];
  active_s1_profile_id?: string | null;
  poll_interval_sec: number;
  notify_on_fill: boolean;
  notify_on_stop_loss: boolean;
  notify_on_disconnect: boolean;
  notify_on_error: boolean;
  notify_sound: boolean;
}

export interface SettingsResponse {
  mode: TradingMode;
  config: BotConfigDTO;
  apiKeyMasked: string;
  apiSecretMasked: string;
  testnetApiKeyMasked: string;
  testnetApiSecretMasked: string;
  proxy: string;
  notifyWebhookUrlMasked: string;
  optLlmBaseUrl?: string;
  optLlmApiKeyMasked?: string;
  optLlmModel?: string;
  optLlmTimeoutSec?: number;
  redisUrl: string;
  gatewayHost: string;
  gatewayPort: number;
  engineSynced?: boolean;
  syncWarning?: string;
}

export interface SettingsUpdateRequest {
  config?: Partial<BotConfigDTO>;
  mode?: TradingMode;
  confirmLiveText?: string;
  apiKey?: string;
  apiSecret?: string;
  testnetApiKey?: string;
  testnetApiSecret?: string;
  proxy?: string;
  notifyWebhookUrl?: string;
  optLlmBaseUrl?: string;
  optLlmApiKey?: string;
  optLlmModel?: string;
  optLlmTimeoutSec?: number;
}

export interface TestConnectionResponse {
  ok: boolean;
  proxy: string;
  binanceRttMs: number | null;
  clockDriftMs: number | null;
  apiAuthOk: boolean | null;
  webhookOk: boolean | null;
  messages: string[];
}

export interface TestLlmResponse {
  ok: boolean;
  baseUrl: string;
  model: string;
  rttMs: number | null;
  message: string;
}
