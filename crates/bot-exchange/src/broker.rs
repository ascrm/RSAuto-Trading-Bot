use async_trait::async_trait;
use bot_domain::dto::{AccountBalanceDto, OrderDto, PositionDto};
use bot_domain::error::BotResult;
use chrono::Utc;
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SymbolRules {
    pub symbol: String,
    pub tick_size: Decimal,
    pub step_size: Decimal,
    pub min_notional: Decimal,
    pub min_qty: Decimal,
}

impl Default for SymbolRules {
    fn default() -> Self {
        Self {
            symbol: String::new(),
            tick_size: dec!(0.01),
            step_size: dec!(0.001),
            min_notional: dec!(10),
            min_qty: dec!(0.001),
        }
    }
}

pub fn gen_client_order_id(strategy: &str, action: &str) -> String {
    let clean = |s: &str, max: usize| -> String {
        s.chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .take(max)
            .collect()
    };
    let st = clean(strategy, 8);
    let act = clean(action, 4);
    let ts = Utc::now().timestamp_millis();
    let rnd = &Uuid::new_v4().simple().to_string()[..4];
    let raw = format!("b_{st}_{act}_{ts}_{rnd}");
    raw.chars().take(36).collect()
}

#[derive(Debug, Clone)]
pub struct OrderRequest {
    pub client_order_id: String,
    pub symbol: String,
    pub side: String,
    pub order_type: String,
    pub quantity: Decimal,
    pub price: Option<Decimal>,
    pub signal_price: Option<Decimal>,
    pub sl_price: Option<Decimal>,
    pub tp_price: Option<Decimal>,
    pub reduce_only: bool,
    pub strategy: String,
    pub reason: String,
    pub meta: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrderResult {
    pub ok: bool,
    pub order_id: String,
    pub client_order_id: String,
    pub status: String,
    pub fill_price: Decimal,
    pub filled_qty: Decimal,
    pub error_message: String,
}

#[derive(Debug, Clone)]
pub struct ProtectionResult {
    pub ok: bool,
    pub stop_order_id: String,
    pub tp_order_id: String,
    pub error_message: String,
}

#[derive(Debug, Clone)]
pub struct AccountSnapshot {
    pub balance: AccountBalanceDto,
    pub positions: Vec<PositionDto>,
    pub open_orders: Vec<OrderDto>,
}

#[async_trait]
pub trait ExecutionAdapter: Send + Sync {
    fn mode(&self) -> &'static str;
    fn invalidate_cache(&self);
    fn update_runtime_params(&self, leverage: i32, fee_rate: Decimal, slippage_rate: Decimal);

    async fn place_order(&self, req: OrderRequest, mark_price: Decimal) -> BotResult<OrderResult>;

    async fn cancel_order(&self, symbol: &str, order_id: &str) -> BotResult<bool>;
    async fn cancel_all_orders(&self, symbol: Option<&str>) -> BotResult<i64>;

    async fn close_position(
        &self,
        symbol: &str,
        mark_price: Decimal,
        reason: &str,
        close_ratio: Decimal,
    ) -> BotResult<OrderResult>;

    async fn close_all_positions(
        &self,
        price_map: &std::collections::HashMap<String, Decimal>,
        reason: &str,
    ) -> BotResult<i64>;

    async fn fetch_account_snapshot(
        &self,
        price_map: &std::collections::HashMap<String, Decimal>,
        force: bool,
    ) -> BotResult<AccountSnapshot>;

    #[allow(clippy::too_many_arguments)]
    async fn set_protection_orders(
        &self,
        symbol: &str,
        pos_side: &str,
        qty: Decimal,
        stop_loss: Option<Decimal>,
        take_profit: Option<Decimal>,
        old_stop_order_id: &str,
        old_tp_order_id: &str,
    ) -> BotResult<ProtectionResult>;

    async fn fetch_order_by_client_id(
        &self,
        symbol: &str,
        client_order_id: &str,
    ) -> BotResult<Option<Value>>;

    async fn fetch_open_algo_orders(&self, symbol: Option<&str>) -> BotResult<Vec<Value>>;
    async fn cancel_algo_order(&self, symbol: &str, algo_id: &str) -> BotResult<bool>;
    async fn cancel_all_algo_orders(&self, symbol: &str) -> BotResult<bool>;
}
