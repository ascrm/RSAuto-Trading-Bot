use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorResponse {
    pub code: String,
    pub message: String,
    #[serde(default)]
    pub detail: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthResponse {
    pub status: String,
    pub mode: String,
    pub server_ts: i64,
    #[serde(default)]
    pub binance_rtt_ms: Option<f64>,
    #[serde(default)]
    pub clock_drift_ms: Option<f64>,
    #[serde(default = "default_idle")]
    pub ws_spot: String,
    #[serde(default = "default_idle")]
    pub ws_futures: String,
    #[serde(default = "default_idle")]
    pub ws_private: String,
    #[serde(default)]
    pub engine_alive: bool,
    #[serde(default)]
    pub last_engine_heartbeat_ts: i64,
}

fn default_idle() -> String {
    "idle".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KLineBar {
    pub ts: i64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TickerData {
    pub symbol: String,
    #[serde(default = "default_futures")]
    pub market: String,
    pub last: f64,
    #[serde(default)]
    pub bid: f64,
    #[serde(default)]
    pub ask: f64,
    #[serde(default)]
    pub change_pct: f64,
    #[serde(default)]
    pub high: f64,
    #[serde(default)]
    pub low: f64,
    #[serde(default)]
    pub volume: f64,
    #[serde(default)]
    pub mark_price: Option<f64>,
    #[serde(default)]
    pub funding_rate: Option<f64>,
    #[serde(default)]
    pub next_funding_ts: Option<i64>,
    pub ts: i64,
}

fn default_futures() -> String {
    "futures".to_string()
}

fn default_spot() -> String {
    "spot".to_string()
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchlistTagDto {
    #[serde(default)]
    pub id: String,
    pub name: String,
    #[serde(default = "default_blue")]
    pub color: String,
    #[serde(default)]
    pub order: i32,
}

fn default_blue() -> String {
    "blue".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchlistItemDto {
    pub symbol: String,
    #[serde(default = "default_futures")]
    pub market: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub tag_ids: Vec<String>,
    #[serde(default)]
    pub added_at_ts: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchlistSymbolRefDto {
    pub symbol: String,
    #[serde(default = "default_futures")]
    pub market: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchlistGroupDto {
    #[serde(default)]
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub is_default: bool,
    #[serde(default)]
    pub items: Vec<WatchlistSymbolRefDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchlistStateResponse {
    pub items: Vec<WatchlistItemDto>,
    pub tags: Vec<WatchlistTagDto>,
    pub groups: Vec<WatchlistGroupDto>,
    #[serde(default = "default_true")]
    pub engine_synced: bool,
    #[serde(default)]
    pub sync_warning: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WatchlistStateUpdateRequest {
    #[serde(default)]
    pub items: Vec<WatchlistItemDto>,
    #[serde(default)]
    pub tags: Vec<WatchlistTagDto>,
    #[serde(default)]
    pub groups: Option<Vec<WatchlistGroupDto>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketSymbolDto {
    pub symbol: String,
    pub base_asset: String,
    #[serde(default = "default_usdt")]
    pub quote_asset: String,
    pub market: String,
    #[serde(default)]
    pub last_price: Option<f64>,
    #[serde(default)]
    pub change_pct_24h: Option<f64>,
    #[serde(default)]
    pub quote_volume_24h: Option<f64>,
}

fn default_usdt() -> String {
    "USDT".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AccountBalanceDto {
    pub wallet_balance: f64,
    pub available_balance: f64,
    pub used_margin: f64,
    pub unrealized_pnl: f64,
    pub total_equity: f64,
    #[serde(default)]
    pub today_pnl: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PositionDto {
    pub symbol: String,
    pub side: String,
    #[serde(default = "default_leverage")]
    pub leverage: i32,
    pub quantity: f64,
    pub entry_price: f64,
    pub mark_price: f64,
    #[serde(default)]
    pub liquidation_price: f64,
    pub margin: f64,
    pub notional: f64,
    pub unrealized_pnl: f64,
    pub roe_pct: f64,
    #[serde(default)]
    pub stop_loss: Option<f64>,
    #[serde(default)]
    pub take_profit: Option<f64>,
    #[serde(default)]
    pub strategy: String,
    #[serde(default)]
    pub opened_at_ts: i64,
}

fn default_leverage() -> i32 {
    3
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OrderDto {
    pub order_id: String,
    pub client_order_id: String,
    pub symbol: String,
    pub side: String,
    #[serde(rename = "type")]
    pub order_type: String,
    pub price: f64,
    pub quantity: f64,
    #[serde(default)]
    pub filled_qty: f64,
    pub status: String,
    #[serde(default)]
    pub reduce_only: bool,
    #[serde(default)]
    pub strategy: String,
    #[serde(default)]
    pub created_at_ts: i64,
    #[serde(default)]
    pub updated_at_ts: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StrategyStatusDto {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub running: bool,
    #[serde(default)]
    pub detail: String,
    #[serde(default)]
    pub last_scan_ts: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct KillSwitchStateDto {
    pub peak_equity: f64,
    pub daily_start_equity: f64,
    pub daily_loss_pct: f64,
    pub drawdown_pct: f64,
    pub daily_breaker_active: bool,
    pub system_halted: bool,
    #[serde(default)]
    pub halt_reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradingSnapshotDto {
    pub mode: String,
    pub balance: AccountBalanceDto,
    pub positions: Vec<PositionDto>,
    pub open_orders: Vec<OrderDto>,
    pub strategies: Vec<StrategyStatusDto>,
    pub kill_switch_state: KillSwitchStateDto,
    #[serde(default)]
    pub watchlist: Vec<WatchlistItemDto>,
    #[serde(default)]
    pub watchlist_tags: Vec<WatchlistTagDto>,
    #[serde(default)]
    pub watchlist_groups: Vec<WatchlistGroupDto>,
    #[serde(default = "default_btc_sym")]
    pub active_symbol: String,
    #[serde(default = "default_spot")]
    pub active_market: String,
    #[serde(default)]
    pub server_ts: i64,
}

fn default_btc_sym() -> String {
    "BTC/USDT".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaceOrderRequest {
    pub client_order_id: String,
    pub symbol: String,
    #[serde(default = "default_futures")]
    pub market: String,
    pub side: String,
    #[serde(rename = "type", default = "default_market_type")]
    pub order_type: String,
    pub quantity: f64,
    #[serde(default)]
    pub price: Option<f64>,
    #[serde(default)]
    pub tp_price: Option<f64>,
    #[serde(default)]
    pub sl_price: Option<f64>,
    #[serde(default)]
    pub reduce_only: bool,
}

fn default_market_type() -> String {
    "MARKET".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaceOrderResponseDto {
    pub order_id: String,
    pub status: String,
    pub price: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CancelOrderResponseDto {
    pub ok: bool,
    pub order_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CancelAllOrdersResponseDto {
    pub canceled: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosePositionRequest {
    #[serde(default)]
    pub symbol: Option<String>,
    #[serde(default)]
    pub side: Option<String>,
    #[serde(default)]
    pub close_all: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosePositionResponseDto {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub closed: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub order_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub price: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProtectionRequest {
    pub symbol: String,
    pub side: String,
    #[serde(default)]
    pub stop_loss: Option<f64>,
    #[serde(default)]
    pub take_profit: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StrategyControlRequest {
    pub action: String,
    #[serde(default)]
    pub strategy_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StrategyTermDto {
    pub term: String,
    pub desc: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BacktestStrategyMeta {
    pub id: String,
    pub name: String,
    pub timeframe: String,
    pub markets: Vec<String>,
    pub summary: String,
    pub params_schema: Vec<Value>,
    pub terms: Vec<StrategyTermDto>,
}

/// CamelCase API DTO for S1 backtest overrides.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct S1BacktestParamsDto {
    pub ema_period: usize,
    pub dc_entry_period: usize,
    pub dc_exit_period: usize,
    pub atr_period: usize,
    pub adx_period: usize,
    pub adx_threshold: f64,
    pub vol_ma_period: usize,
    pub vol_multiplier: f64,
    pub max_stretch_atr: f64,
    pub init_sl_atr_mult: f64,
    pub min_sl_pct: f64,
    pub max_sl_pct: f64,
    pub breakeven_r: f64,
    pub trailing_atr_mult: f64,
    pub cooldown_hours: f64,
}

impl Default for S1BacktestParamsDto {
    fn default() -> Self {
        Self {
            ema_period: 200,
            dc_entry_period: 20,
            dc_exit_period: 0,
            atr_period: 14,
            adx_period: 14,
            adx_threshold: 20.0,
            vol_ma_period: 20,
            vol_multiplier: 1.2,
            max_stretch_atr: 8.0,
            init_sl_atr_mult: 2.0,
            min_sl_pct: 1.5,
            max_sl_pct: 8.0,
            breakeven_r: 1.5,
            trailing_atr_mult: 2.5,
            cooldown_hours: 4.0,
        }
    }
}

/// CamelCase API DTO for S2 backtest overrides (35 fields matching Python `S2BacktestParams`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct S2BacktestParamsDto {
    pub atr_period: usize,
    pub min_quote_volume_24h: f64,
    pub s2a_oi_15m_min_pct: f64,
    pub s2a_oi_1h_min_pct: f64,
    pub s2a_gain_min_pct: f64,
    pub s2a_gain_max_pct: f64,
    pub s2a_breakout_lookback: usize,
    pub s2a_taker_ratio_min: f64,
    pub s2a_funding_max_pct: f64,
    pub s2a_sl_atr_mult: f64,
    pub s2a_min_sl_pct: f64,
    pub s2a_max_sl_pct: f64,
    pub s2a_trailing_act_pct: f64,
    pub s2a_trailing_callback_pct: f64,
    pub s2a_oi_exit_drop_pct: f64,
    pub s2a_oi_exit_min_profit_pct: f64,
    pub s2a_max_hold_hours: f64,
    pub s2a_time_stop_min_profit_pct: f64,
    pub s2b_change_24h_min_pct: f64,
    pub s2b_stall_bars: usize,
    pub s2b_break_low_lookback: usize,
    pub s2b_drop_min_pct: f64,
    pub s2b_drop_max_pct: f64,
    pub s2b_oi_drop_min_pct: f64,
    pub s2b_taker_ratio_max: f64,
    pub s2b_funding_min_pct: f64,
    pub s2b_sl_atr_mult: f64,
    pub s2b_max_sl_pct: f64,
    pub s2b_partial_r: f64,
    pub s2b_partial_ratio_pct: f64,
    pub s2b_trailing_act_pct: f64,
    pub s2b_trailing_callback_pct: f64,
    pub s2b_max_hold_hours: f64,
    pub s2b_time_stop_min_profit_pct: f64,
    pub s2b_cooldown_hours: f64,
}

impl Default for S2BacktestParamsDto {
    fn default() -> Self {
        Self {
            atr_period: 14,
            min_quote_volume_24h: 30_000_000.0,
            s2a_oi_15m_min_pct: 5.0,
            s2a_oi_1h_min_pct: 10.0,
            s2a_gain_min_pct: 1.5,
            s2a_gain_max_pct: 5.0,
            s2a_breakout_lookback: 12,
            s2a_taker_ratio_min: 1.30,
            s2a_funding_max_pct: 0.01,
            s2a_sl_atr_mult: 1.5,
            s2a_min_sl_pct: 1.2,
            s2a_max_sl_pct: 3.5,
            s2a_trailing_act_pct: 3.0,
            s2a_trailing_callback_pct: 1.8,
            s2a_oi_exit_drop_pct: 4.0,
            s2a_oi_exit_min_profit_pct: 1.0,
            s2a_max_hold_hours: 4.0,
            s2a_time_stop_min_profit_pct: 0.5,
            s2b_change_24h_min_pct: 25.0,
            s2b_stall_bars: 2,
            s2b_break_low_lookback: 4,
            s2b_drop_min_pct: 3.0,
            s2b_drop_max_pct: 8.0,
            s2b_oi_drop_min_pct: 3.0,
            s2b_taker_ratio_max: 0.80,
            s2b_funding_min_pct: -0.10,
            s2b_sl_atr_mult: 2.0,
            s2b_max_sl_pct: 4.0,
            s2b_partial_r: 2.0,
            s2b_partial_ratio_pct: 50.0,
            s2b_trailing_act_pct: 6.0,
            s2b_trailing_callback_pct: 2.5,
            s2b_max_hold_hours: 12.0,
            s2b_time_stop_min_profit_pct: 1.0,
            s2b_cooldown_hours: 12.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BacktestRunRequest {
    pub strategy: String,
    pub symbol: String,
    pub market: String,
    pub timeframe: String,
    pub limit: usize,
    pub days: u32,
    pub start_ts: Option<i64>,
    pub end_ts: Option<i64>,
    pub initial_usdt: f64,
    pub fee_rate: Option<f64>,
    pub slippage_rate: Option<f64>,
    pub leverage: Option<i32>,
    pub risk_per_trade_pct: Option<f64>,
    pub max_notional_equity_ratio: Option<f64>,
    pub enable_drawdown_guard: bool,
    pub daily_max_loss_pct: Option<f64>,
    pub max_drawdown_pct: Option<f64>,
    pub short_funding_block_pct: f64,
    pub enable_short: bool,
    pub enable_2a: bool,
    pub enable_2b: bool,
    pub s1_params: Option<S1BacktestParamsDto>,
    pub s2_params: Option<S2BacktestParamsDto>,
    pub async_mode: bool,
}

impl Default for BacktestRunRequest {
    fn default() -> Self {
        Self {
            strategy: "s1_donchian".to_string(),
            symbol: "ETHUSDT".to_string(),
            market: "futures".to_string(),
            timeframe: "1h".to_string(),
            limit: 720,
            days: 7,
            start_ts: None,
            end_ts: None,
            initial_usdt: 500.0,
            fee_rate: None,
            slippage_rate: None,
            leverage: None,
            risk_per_trade_pct: None,
            max_notional_equity_ratio: None,
            enable_drawdown_guard: true,
            daily_max_loss_pct: None,
            max_drawdown_pct: None,
            short_funding_block_pct: -0.20,
            enable_short: true,
            enable_2a: true,
            enable_2b: true,
            s1_params: None,
            s2_params: None,
            async_mode: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BacktestMetricsDto {
    pub initial_usdt: f64,
    pub final_equity: f64,
    pub total_return_pct: f64,
    pub annualized_return_pct: f64,
    pub buy_and_hold_pct: f64,
    pub max_drawdown_pct: f64,
    pub sharpe_ratio: f64,
    pub sortino_ratio: f64,
    pub win_rate_pct: f64,
    pub profit_factor: f64,
    pub max_consecutive_losses: usize,
    pub trade_count: usize,
    pub closed_trades: usize,
    pub win_trades: usize,
    pub loss_trades: usize,
    pub total_fees: f64,
    pub slippage_loss: f64,
    pub funding_pnl: f64,
    pub bar_count: usize,
    pub start_time: String,
    pub end_time: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub oi_points: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ratio_points: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub calmar_ratio: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payoff_ratio: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expectancy_r: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BacktestMarkerDto {
    pub ts: i64,
    pub side: String,
    pub price: f64,
    pub quantity: f64,
    #[serde(default)]
    pub pnl: Option<f64>,
    #[serde(default)]
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EquityPointDto {
    pub ts: i64,
    pub time: String,
    pub equity: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub benchmark: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawdownPointDto {
    pub ts: i64,
    pub time: String,
    pub drawdown_pct: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BacktestTradeDto {
    pub ts: i64,
    pub time: String,
    pub side: String,
    pub price: f64,
    pub amount: f64,
    pub cost: f64,
    pub fee: f64,
    #[serde(default)]
    pub pnl: Option<f64>,
    #[serde(default)]
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BacktestResultDto {
    pub run_id: String,
    #[serde(default)]
    pub job_id: String,
    pub status: String,
    pub config: Value,
    pub metrics: BacktestMetricsDto,
    pub klines: Vec<KLineBar>,
    pub markers: Vec<BacktestMarkerDto>,
    pub equity_curve: Vec<EquityPointDto>,
    pub drawdown_curve: Vec<DrawdownPointDto>,
    pub monthly_returns: Vec<Value>,
    pub pnl_distribution: Vec<Value>,
    pub holding_scatter: Vec<Value>,
    pub trades: Vec<BacktestTradeDto>,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub created_at_ts: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BacktestHistoryItemDto {
    pub run_id: String,
    pub strategy: String,
    pub symbol: String,
    pub market: String,
    pub timeframe: String,
    pub config: Value,
    pub metrics: Value,
    pub created_at_ts: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RecordsSummaryDto {
    pub total_equity: f64,
    pub available_balance: f64,
    pub today_pnl: f64,
    pub pnl_7d: f64,
    pub pnl_30d: f64,
    pub total_fees: f64,
    pub total_funding_fees: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordsListResponse {
    pub tab: String,
    pub total: i64,
    pub page: i64,
    pub page_size: i64,
    pub items: Vec<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsResponse {
    pub mode: String,
    pub config: Value,
    pub api_key_masked: String,
    pub api_secret_masked: String,
    pub testnet_api_key_masked: String,
    pub testnet_api_secret_masked: String,
    pub proxy: String,
    pub notify_webhook_url_masked: String,
    pub opt_llm_base_url: String,
    pub opt_llm_api_key_masked: String,
    pub opt_llm_model: String,
    pub opt_llm_timeout_sec: u64,
    pub redis_url: String,
    pub gateway_host: String,
    pub gateway_port: u16,
    #[serde(default = "default_true")]
    pub engine_synced: bool,
    #[serde(default)]
    pub sync_warning: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SettingsUpdateRequest {
    #[serde(default)]
    pub config: Option<Value>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub confirm_live_text: Option<String>,
    #[serde(default)]
    pub api_key: Option<String>,
    #[serde(default)]
    pub api_secret: Option<String>,
    #[serde(default)]
    pub testnet_api_key: Option<String>,
    #[serde(default)]
    pub testnet_api_secret: Option<String>,
    #[serde(default)]
    pub proxy: Option<String>,
    #[serde(default)]
    pub notify_webhook_url: Option<String>,
    #[serde(default)]
    pub opt_llm_base_url: Option<String>,
    #[serde(default)]
    pub opt_llm_api_key: Option<String>,
    #[serde(default)]
    pub opt_llm_model: Option<String>,
    #[serde(default)]
    pub opt_llm_timeout_sec: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsAuditItemDto {
    pub id: i64,
    pub source: String,
    pub diff: Value,
    pub created_at_ts: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestConnectionResponse {
    pub ok: bool,
    #[serde(default)]
    pub proxy: String,
    #[serde(default)]
    pub binance_rtt_ms: Option<f64>,
    #[serde(default)]
    pub clock_drift_ms: Option<f64>,
    #[serde(default)]
    pub api_auth_ok: Option<bool>,
    #[serde(default)]
    pub webhook_ok: Option<bool>,
    #[serde(default)]
    pub messages: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestLlmResponse {
    pub ok: bool,
    pub base_url: String,
    pub model: String,
    #[serde(default)]
    pub rtt_ms: Option<f64>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncS2ArchiveRequest {
    pub symbol: String,
    #[serde(default = "default_sync_days")]
    pub days: u32,
}

fn default_sync_days() -> u32 {
    90
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncS2ArchiveResponse {
    pub symbol: String,
    pub days: u32,
    pub oi_rows_added: usize,
    pub ratio_rows_added: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchSpaceRangeDto {
    pub min: f64,
    pub max: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionRiskOverrideDto {
    #[serde(default)]
    pub risk_per_trade_pct: Option<f64>,
    #[serde(default)]
    pub max_concurrent_positions: Option<usize>,
}

impl SessionRiskOverrideDto {
    pub fn is_empty(&self) -> bool {
        self.risk_per_trade_pct.is_none() && self.max_concurrent_positions.is_none()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct S1FixedParamsOverrideDto {
    #[serde(default)]
    pub dc_exit_period: Option<usize>,
    #[serde(default)]
    pub max_stretch_atr: Option<f64>,
    #[serde(default)]
    pub breakeven_r: Option<f64>,
    #[serde(default)]
    pub vol_multiplier: Option<f64>,
}

impl S1FixedParamsOverrideDto {
    pub fn is_empty(&self) -> bool {
        self.dc_exit_period.is_none()
            && self.max_stretch_atr.is_none()
            && self.breakeven_r.is_none()
            && self.vol_multiplier.is_none()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CreateOptimizerSessionRequest {
    pub strategy: String,
    pub symbols: Option<Vec<String>>,
    pub timeframe: String,
    pub lookback_months: u32,
    pub max_rounds: u32,
    pub trials_per_round: usize,
    pub is_days: u32,
    pub oos_days: u32,
    pub embargo_days: u32,
    pub min_oos_trades: usize,
    pub enable_short: bool,
    pub initial_usdt: f64,
    pub search_space_override: Option<HashMap<String, SearchSpaceRangeDto>>,
    #[serde(default)]
    pub risk_override: Option<SessionRiskOverrideDto>,
    #[serde(default)]
    pub fixed_params_override: Option<S1FixedParamsOverrideDto>,
    pub thread_id: Option<String>,
}

impl Default for CreateOptimizerSessionRequest {
    fn default() -> Self {
        Self {
            strategy: "s1_donchian".to_string(),
            symbols: None,
            timeframe: "1h".to_string(),
            lookback_months: 12,
            max_rounds: 4,
            trials_per_round: 24,
            is_days: 90,
            oos_days: 30,
            embargo_days: 0,
            min_oos_trades: 80,
            enable_short: true,
            initial_usdt: 500.0,
            search_space_override: None,
            risk_override: None,
            fixed_params_override: None,
            thread_id: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateOptimizerSessionResponse {
    pub session_id: String,
    pub status: String,
    pub dataset_fingerprint: String,
    pub symbols: Vec<String>,
    pub max_rounds: u32,
    pub search_space: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizerMetaResponseDto {
    pub mode: String,
    pub strategy: String,
    pub supported_timeframes: Vec<String>,
    pub tunable_param_specs: Value,
    pub locked_risk_invariants: Value,
    pub optimizer_capabilities: Value,
    pub strategies_enabled: HashMap<String, bool>,
    pub runtime_risk_config: Value,
    pub active_s1_profile_id: String,
    pub active_s1_profile_status: String,
    pub active_s1_params: Value,
    pub default_pool: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizerSessionSummaryDto {
    pub session_id: String,
    pub strategy: String,
    pub timeframe: String,
    pub symbols: Vec<String>,
    pub status: String,
    pub dataset_fingerprint: String,
    pub dev_start_ms: i64,
    pub dev_end_ms: i64,
    pub holdout_end_ms: i64,
    pub current_round: i64,
    pub max_rounds: i64,
    pub best_trial_id: String,
    #[serde(default)]
    pub best_score: Option<f64>,
    #[serde(default)]
    pub gate_result: Value,
    #[serde(default)]
    pub promoted_profile_id: String,
    #[serde(default)]
    pub error_message: String,
    #[serde(default)]
    pub live_progress: Option<Value>,
    pub created_at_ts: i64,
    pub updated_at_ts: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizerSessionDetailDto {
    #[serde(flatten)]
    pub summary: OptimizerSessionSummaryDto,
    pub config: Value,
    pub rounds: Vec<Value>,
    pub trials: Vec<Value>,
    pub best_trial: Option<Value>,
    pub wfa_folds: Vec<Value>,
    pub worst_trades: Vec<Value>,
    pub best_trades: Vec<Value>,
    pub holdout_audit: Option<Value>,
    pub active_s1_params: Value,
    pub locked_risk_invariants: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CancelOptimizerSessionResponse {
    pub canceled: bool,
    pub session_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteOptimizerSessionResponse {
    pub deleted: bool,
    pub session_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StrategyProfileDto {
    pub profile_id: String,
    pub strategy: String,
    pub version: i64,
    pub status: String,
    #[serde(default)]
    pub integrity_ok: Option<bool>,
    pub session_id: String,
    pub trial_id: String,
    pub dataset_fingerprint: String,
    pub params: Value,
    pub oos_baseline: Value,
    pub holdout_summary: Value,
    pub sha256: String,
    pub created_at_ts: i64,
    #[serde(default)]
    pub activated_at_ts: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnsealHoldoutResponseDto {
    pub session_id: String,
    pub passed: bool,
    pub reject_reasons: Vec<String>,
    pub holdout_metrics: Value,
    pub holdout_stress: Value,
    pub holdout_equity: Vec<Value>,
    pub profile: Option<StrategyProfileDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivateProfileResponseDto {
    pub profile: StrategyProfileDto,
    #[serde(default = "default_true")]
    pub engine_synced: bool,
    #[serde(default)]
    pub sync_warning: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriftStatusDto {
    pub level: String,
    pub risk_scale: f64,
    pub strategy: String,
    pub mode: String,
    #[serde(default)]
    pub triggers: Vec<String>,
    #[serde(default)]
    pub metrics: Value,
    #[serde(default)]
    pub baseline: Value,
    #[serde(default)]
    pub updated_at_ts: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub l2_streak_losses: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reset_at_ts: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AgentChatContextDto {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub route: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub symbol: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub linked_session_ids: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateAgentThreadRequest {
    #[serde(default = "default_thread_title")]
    pub title: String,
    #[serde(default)]
    pub context: Value,
}

fn default_thread_title() -> String {
    "新量化对话".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PatchAgentThreadRequest {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub context: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkSessionRequest {
    pub session_id: String,
    #[serde(default = "default_true")]
    pub append_card: bool,
    #[serde(default = "default_card_type")]
    pub card_type: String,
    #[serde(default)]
    pub summary: String,
}

fn default_card_type() -> String {
    "session_linked".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentChatRequest {
    #[serde(default)]
    pub thread_id: Option<String>,
    pub message: String,
    #[serde(default)]
    pub context: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentChatThreadDto {
    pub thread_id: String,
    pub title: String,
    pub context: Value,
    pub created_at_ts: i64,
    pub updated_at_ts: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentChatMessageDto {
    pub id: i64,
    pub thread_id: String,
    pub role: String,
    pub content: String,
    pub tool_calls: Vec<Value>,
    pub metadata: Value,
    pub model: String,
    pub created_at_ts: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkSessionResponseDto {
    pub thread: Option<AgentChatThreadDto>,
    pub card_message: Option<AgentChatMessageDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteThreadResponseDto {
    pub deleted: bool,
    pub thread_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentChatReplyDto {
    pub thread_id: String,
    pub user_message: AgentChatMessageDto,
    pub assistant_message: AgentChatMessageDto,
}
