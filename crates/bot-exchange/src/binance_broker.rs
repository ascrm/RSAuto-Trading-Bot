use crate::broker::{
    gen_client_order_id, AccountSnapshot, ExecutionAdapter, OrderRequest, OrderResult,
    ProtectionResult, SymbolRules,
};
use crate::rest::BinanceRestClient;
use async_trait::async_trait;
use bot_domain::decimal_util::{
    dec_to_f64, floor_step, format_decimal_norm, parse_decimal, quantize_usdt, round_tick,
};
use bot_domain::dto::{AccountBalanceDto, OrderDto, PositionDto};
use bot_domain::error::{BotError, BotResult};
use bot_storage::{now_ms, FillInsert, OrderRecord, SqliteRepository};
use dashmap::DashSet;
use hmac::{Hmac, Mac};
use reqwest::{Client, Method};
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde_json::{json, Value};
use sha2::Sha256;
use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use tokio::sync::Mutex;
use tracing::warn;

type HmacSha256 = Hmac<Sha256>;
const TAKER_EST_FEE_RATE: Decimal = dec!(0.0005);

struct CachedSnapshot {
    at: Instant,
    snap: AccountSnapshot,
}

pub struct BinanceBroker {
    client: Client,
    repo: SqliteRepository,
    rest: Arc<BinanceRestClient>,
    mode: String,
    base_url: String,
    api_key: String,
    api_secret: String,
    leverage: AtomicI64,
    time_offset_ms: AtomicI64,
    margin_ready: DashSet<String>,
    snapshot_cache: Mutex<Option<CachedSnapshot>>,
    last_rules: RwLock<HashMap<String, SymbolRules>>,
}

/// Returns true when an Algo order placement error is ambiguous (timeout, network error, or `-4116` duplicate `clientAlgoId`).
pub fn is_ambiguous_algo_error(msg: &str) -> bool {
    msg.contains("-4116")
        || msg.contains("网络")
        || msg.contains("timeout")
        || msg.contains("timed out")
}

/// Looks up an existing Algo order ID matching `client_algo_id` in `/fapi/v1/openAlgoOrders`.
pub fn match_open_algo_id(open_algos: &[Value], client_algo_id: &str) -> Option<String> {
    for oa in open_algos {
        if oa["clientAlgoId"].as_str().unwrap_or("") == client_algo_id {
            let aid = oa["algoId"]
                .as_i64()
                .map(|i| i.to_string())
                .or_else(|| oa["algoId"].as_str().map(|s| s.to_string()))
                .unwrap_or_else(|| client_algo_id.to_string());
            return Some(aid);
        }
    }
    None
}

impl BinanceBroker {
    pub fn new(
        repo: SqliteRepository,
        rest: Arc<BinanceRestClient>,
        mode: &str,
        api_key: String,
        api_secret: String,
        leverage: i32,
        proxy: Option<String>,
    ) -> BotResult<Self> {
        let base_url = rest.futures_base_url().to_string();
        Self::new_with_base_url(
            repo, rest, mode, base_url, api_key, api_secret, leverage, proxy,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn new_with_base_url(
        repo: SqliteRepository,
        rest: Arc<BinanceRestClient>,
        mode: &str,
        base_url: String,
        api_key: String,
        api_secret: String,
        leverage: i32,
        proxy: Option<String>,
    ) -> BotResult<Self> {
        let mut builder = Client::builder()
            .timeout(Duration::from_secs(15))
            .connect_timeout(Duration::from_secs(10));
        if let Some(px) = proxy.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let p = reqwest::Proxy::all(px)
                .map_err(|e| BotError::Http(format!("代理配置无效: {e}")))?;
            builder = builder.proxy(p);
        }
        let client = builder
            .build()
            .map_err(|e| BotError::Http(format!("创建 BinanceBroker 客户端失败: {e}")))?;
        Ok(Self {
            client,
            repo,
            rest,
            mode: mode.to_ascii_uppercase(),
            base_url,
            api_key,
            api_secret,
            leverage: AtomicI64::new(leverage.clamp(1, 10) as i64),
            time_offset_ms: AtomicI64::new(0),
            margin_ready: DashSet::new(),
            snapshot_cache: Mutex::new(None),
            last_rules: RwLock::new(HashMap::new()),
        })
    }

    fn sign(&self, query: &str) -> BotResult<String> {
        let mut mac = HmacSha256::new_from_slice(self.api_secret.as_bytes())
            .map_err(|e| BotError::Internal(format!("HMAC init failed: {e}")))?;
        mac.update(query.as_bytes());
        Ok(hex::encode(mac.finalize().into_bytes()))
    }

    pub async fn sync_time_offset(&self) -> BotResult<i64> {
        let (server_ms, rtt_ms) = self.rest.fetch_server_time().await?;
        let local_ms = now_ms();
        let offset = (server_ms as f64 - (local_ms as f64 - rtt_ms / 2.0)) as i64;
        self.time_offset_ms.store(offset, Ordering::Relaxed);
        Ok(offset)
    }

    async fn signed_request(
        &self,
        method: Method,
        path: &str,
        params: &[(String, String)],
        weight: u32,
        high_priority: bool,
    ) -> BotResult<Value> {
        let is_idempotent = method == Method::GET
            || method == Method::DELETE
            || params
                .iter()
                .any(|(k, _)| k == "newClientOrderId" || k == "clientAlgoId");
        let mut backoff = 0.6_f64;
        let mut synced_time = false;

        for attempt in 0..3 {
            self.rest
                .limiter
                .acquire(weight, high_priority)
                .await
                .map_err(BotError::Http)?;

            let ts = now_ms() + self.time_offset_ms.load(Ordering::Relaxed);
            let mut query_parts: Vec<String> = params
                .iter()
                .map(|(k, v)| {
                    format!(
                        "{k}={}",
                        url::form_urlencoded::byte_serialize(v.as_bytes()).collect::<String>()
                    )
                })
                .collect();
            query_parts.push(format!("timestamp={ts}"));
            query_parts.push("recvWindow=5000".to_string());
            let qs = query_parts.join("&");
            let sig = self.sign(&qs)?;
            let full_url = format!("{}{path}?{qs}&signature={sig}", self.base_url);

            let resp = match self
                .client
                .request(method.clone(), &full_url)
                .header("X-MBX-APIKEY", &self.api_key)
                .send()
                .await
            {
                Ok(r) => r,
                Err(e) => {
                    if is_idempotent && attempt < 2 {
                        tokio::time::sleep(Duration::from_secs_f64(backoff)).await;
                        backoff *= 2.0;
                        continue;
                    }
                    return Err(BotError::Http(format!("币安签名请求 {path} 网络异常: {e}")));
                }
            };

            if let Some(w_hdr) = resp
                .headers()
                .get("x-mbx-used-weight-1m")
                .and_then(|v| v.to_str().ok())
            {
                self.rest.limiter.update_used_weight(w_hdr).await;
            }
            let status = resp.status().as_u16();
            if status == 418 {
                let ra = resp
                    .headers()
                    .get("retry-after")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.parse::<f64>().ok())
                    .unwrap_or(120.0);
                self.rest.limiter.record_ban(ra).await;
                return Err(BotError::Http("币安返回 418 IP 封禁".to_string()));
            }
            if status == 429 && is_idempotent && attempt < 2 {
                let ra = resp
                    .headers()
                    .get("retry-after")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.parse::<f64>().ok())
                    .unwrap_or(backoff)
                    .clamp(0.2, 10.0);
                tokio::time::sleep(Duration::from_secs_f64(ra)).await;
                backoff *= 2.0;
                continue;
            }
            let text = resp.text().await.unwrap_or_default();
            if status >= 400 {
                if text.contains("-1021") && !synced_time {
                    synced_time = true;
                    let _ = self.sync_time_offset().await;
                    continue;
                }
                return Err(BotError::Http(format!(
                    "币安 API {path} HTTP {status}: {text}"
                )));
            }
            return serde_json::from_str::<Value>(&text)
                .map_err(|e| BotError::Http(format!("解析币安响应 JSON 失败: {e}")));
        }
        Err(BotError::Http(format!("币安签名请求 {path} 重试耗尽")))
    }

    pub async fn test_auth(&self) -> BotResult<bool> {
        let _ = self
            .signed_request(Method::GET, "/fapi/v2/balance", &[], 5, true)
            .await?;
        Ok(true)
    }

    pub async fn initialize_account(&self) -> BotResult<()> {
        let _ = self.sync_time_offset().await;
        let res = self
            .signed_request(
                Method::POST,
                "/fapi/v1/positionSide/dual",
                &[("dualSidePosition".to_string(), "false".to_string())],
                1,
                true,
            )
            .await;
        if let Err(e) = res {
            if !e.to_string().contains("-4059") {
                warn!(error = %e, "设置单向持仓模式警告");
            }
        }
        Ok(())
    }

    async fn ensure_margin_and_leverage(&self, symbol: &str) {
        if self.margin_ready.contains(symbol) {
            return;
        }
        let mt = self
            .signed_request(
                Method::POST,
                "/fapi/v1/marginType",
                &[
                    ("symbol".to_string(), symbol.to_string()),
                    ("marginType".to_string(), "ISOLATED".to_string()),
                ],
                1,
                true,
            )
            .await;
        if let Err(e) = mt {
            if !e.to_string().contains("-4046") {
                warn!(symbol, error = %e, "设置逐仓模式失败");
            }
        }
        let lev = self.leverage.load(Ordering::Relaxed);
        let _ = self
            .signed_request(
                Method::POST,
                "/fapi/v1/leverage",
                &[
                    ("symbol".to_string(), symbol.to_string()),
                    ("leverage".to_string(), lev.to_string()),
                ],
                1,
                true,
            )
            .await;
        self.margin_ready.insert(symbol.to_string());
    }

    async fn rules(&self, symbol: &str) -> SymbolRules {
        if let Some(r) = self.rest.get_cached_rule(symbol).await {
            return r;
        }
        if let Ok(g) = self.last_rules.read() {
            if let Some(r) = g.get(symbol) {
                return r.clone();
            }
        }
        if let Ok(map) = self.rest.fetch_exchange_info(false).await {
            if let Ok(mut g) = self.last_rules.write() {
                *g = map.clone();
            }
            if let Some(r) = map.get(symbol) {
                return r.clone();
            }
        }
        SymbolRules {
            symbol: symbol.to_string(),
            ..SymbolRules::default()
        }
    }

    /// Submit one 2026 Algo conditional order with fixed `clientAlgoId` and timeout/`-4116` reconciliation (P0-04).
    async fn place_single_algo_order(
        &self,
        symbol: &str,
        order_side: &str,
        order_type: &str,
        trigger_price: Decimal,
        qty: Decimal,
    ) -> Result<String, String> {
        let client_algo_id = gen_client_order_id(
            "prot",
            if order_type == "STOP_MARKET" {
                "sl"
            } else {
                "tp"
            },
        );
        let mut last_err = String::new();

        for attempt in 0..3_u64 {
            let params = vec![
                ("algoType".to_string(), "CONDITIONAL".to_string()),
                ("symbol".to_string(), symbol.to_string()),
                ("side".to_string(), order_side.to_string()),
                ("type".to_string(), order_type.to_string()),
                (
                    "triggerPrice".to_string(),
                    format_decimal_norm(trigger_price),
                ),
                ("quantity".to_string(), format_decimal_norm(qty)),
                ("workingType".to_string(), "MARK_PRICE".to_string()),
                ("reduceOnly".to_string(), "true".to_string()),
                ("clientAlgoId".to_string(), client_algo_id.clone()),
            ];
            match self
                .signed_request(Method::POST, "/fapi/v1/algoOrder", &params, 1, true)
                .await
            {
                Ok(v) => {
                    let aid = v["algoId"]
                        .as_i64()
                        .map(|i| i.to_string())
                        .or_else(|| v["algoId"].as_str().map(|s| s.to_string()))
                        .unwrap_or_else(|| client_algo_id.clone());
                    return Ok(aid);
                }
                Err(e) => {
                    let msg = e.to_string();
                    last_err = msg.clone();
                    // P0-04: ALWAYS check openAlgoOrders on timeout or -4116 duplicate clientAlgoId!
                    if is_ambiguous_algo_error(&msg) {
                        if let Ok(open_algos) = self.fetch_open_algo_orders(Some(symbol)).await {
                            if let Some(aid) = match_open_algo_id(&open_algos, &client_algo_id) {
                                return Ok(aid);
                            }
                        }
                    }
                    if attempt < 2 {
                        tokio::time::sleep(Duration::from_millis(500 * (attempt + 1))).await;
                    }
                }
            }
        }
        Err(last_err)
    }

    fn reprice_snapshot(
        mut snap: AccountSnapshot,
        price_map: &HashMap<String, Decimal>,
    ) -> AccountSnapshot {
        let mut unrealized = dec!(0);
        for p in &mut snap.positions {
            if let Some(&live_px) = price_map.get(&p.symbol) {
                if live_px > Decimal::ZERO {
                    let mp = dec_to_f64(live_px);
                    p.mark_price = mp;
                    let upnl = if p.side == "LONG" {
                        (mp - p.entry_price) * p.quantity
                    } else {
                        (p.entry_price - mp) * p.quantity
                    };
                    p.unrealized_pnl = upnl;
                    p.notional = mp * p.quantity;
                    p.roe_pct = if p.margin > 0.0 {
                        upnl / p.margin * 100.0
                    } else {
                        0.0
                    };
                }
            }
            unrealized += Decimal::from_f64_retain(p.unrealized_pnl).unwrap_or(Decimal::ZERO);
        }
        let u_f = dec_to_f64(unrealized);
        snap.balance.unrealized_pnl = u_f;
        snap.balance.total_equity = snap.balance.wallet_balance + u_f;
        snap
    }
}

#[async_trait]
impl ExecutionAdapter for BinanceBroker {
    fn mode(&self) -> &'static str {
        if self.mode == "TESTNET" {
            "TESTNET"
        } else {
            "LIVE"
        }
    }

    fn invalidate_cache(&self) {
        if let Ok(mut g) = self.snapshot_cache.try_lock() {
            *g = None;
        }
    }

    fn update_runtime_params(&self, leverage: i32, _fee_rate: Decimal, _slippage_rate: Decimal) {
        let new_lev = leverage.clamp(1, 10) as i64;
        let prev = self.leverage.swap(new_lev, Ordering::Relaxed);
        if prev != new_lev {
            // P1-03: clear margin_ready so next order re-applies updated leverage
            self.margin_ready.clear();
        }
    }

    async fn place_order(&self, req: OrderRequest, mark_price: Decimal) -> BotResult<OrderResult> {
        // Idempotency check
        if let Some(ex) = self
            .repo
            .get_order_by_client_id(&req.client_order_id)
            .await?
        {
            if ex.status == "FILLED" || ex.status == "OPEN" {
                return Ok(OrderResult {
                    ok: true,
                    order_id: ex.exchange_order_id,
                    client_order_id: ex.client_order_id,
                    status: ex.status,
                    fill_price: ex.price,
                    filled_qty: ex.filled_qty,
                    error_message: String::new(),
                });
            }
        }

        let rules = self.rules(&req.symbol).await;
        let qty = floor_step(req.quantity, rules.step_size);
        if qty < rules.min_qty || qty <= Decimal::ZERO {
            return Ok(OrderResult {
                ok: false,
                order_id: String::new(),
                client_order_id: req.client_order_id,
                status: "FAILED".to_string(),
                fill_price: Decimal::ZERO,
                filled_qty: Decimal::ZERO,
                error_message: "数量低于交易对最小步进限制".to_string(),
            });
        }
        let order_type = req.order_type.to_ascii_uppercase();
        let order_side = match req.side.to_ascii_uppercase().as_str() {
            "LONG" => "BUY".to_string(),
            "SHORT" => "SELL".to_string(),
            other => other.to_string(),
        };
        let check_px = if order_type == "LIMIT" {
            round_tick(req.price.unwrap_or(mark_price), rules.tick_size)
        } else {
            mark_price
        };
        if !req.reduce_only && check_px * qty < rules.min_notional.max(dec!(10)) {
            return Ok(OrderResult {
                ok: false,
                order_id: String::new(),
                client_order_id: req.client_order_id,
                status: "FAILED".to_string(),
                fill_price: Decimal::ZERO,
                filled_qty: Decimal::ZERO,
                error_message: "名义金额低于交易对最小限制".to_string(),
            });
        }

        self.ensure_margin_and_leverage(&req.symbol).await;

        let ts = now_ms();
        let db_ord_id = self
            .repo
            .upsert_order(&OrderRecord {
                id: 0,
                client_order_id: req.client_order_id.clone(),
                exchange_order_id: String::new(),
                symbol: req.symbol.clone(),
                side: order_side.clone(),
                order_type: order_type.clone(),
                price: if order_type == "LIMIT" {
                    check_px
                } else {
                    Decimal::ZERO
                },
                signal_price: req.signal_price.unwrap_or(mark_price),
                quantity: qty,
                filled_qty: Decimal::ZERO,
                sl_price: req.sl_price.unwrap_or(Decimal::ZERO),
                tp_price: req.tp_price.unwrap_or(Decimal::ZERO),
                meta_json: req.meta.to_string(),
                status: "PENDING".to_string(),
                reduce_only: req.reduce_only,
                strategy: req.strategy.clone(),
                reason: req.reason.clone(),
                mode: self.mode().to_string(),
                created_at_ms: ts,
                updated_at_ms: ts,
            })
            .await?;

        let mut params = vec![
            ("symbol".to_string(), req.symbol.clone()),
            ("side".to_string(), order_side.clone()),
            ("type".to_string(), order_type.clone()),
            ("quantity".to_string(), format_decimal_norm(qty)),
            ("newClientOrderId".to_string(), req.client_order_id.clone()),
        ];
        if order_type == "MARKET" {
            params.push(("newOrderRespType".to_string(), "RESULT".to_string()));
        } else {
            params.push(("timeInForce".to_string(), "GTC".to_string()));
            params.push(("price".to_string(), format_decimal_norm(check_px)));
        }
        if req.reduce_only {
            params.push(("reduceOnly".to_string(), "true".to_string()));
        }

        let mut resp = match self
            .signed_request(Method::POST, "/fapi/v1/order", &params, 1, req.reduce_only)
            .await
        {
            Ok(v) => v,
            Err(e) => {
                // Recheck by clientOrderId before marking FAILED
                if let Ok(Some(found)) = self
                    .fetch_order_by_client_id(&req.symbol, &req.client_order_id)
                    .await
                {
                    found
                } else {
                    if let Ok(Some(mut rec)) =
                        self.repo.get_order_by_client_id(&req.client_order_id).await
                    {
                        rec.status = "FAILED".to_string();
                        let _ = self.repo.upsert_order(&rec).await;
                    }
                    return Ok(OrderResult {
                        ok: false,
                        order_id: String::new(),
                        client_order_id: req.client_order_id,
                        status: "FAILED".to_string(),
                        fill_price: Decimal::ZERO,
                        filled_qty: Decimal::ZERO,
                        error_message: e.to_string(),
                    });
                }
            }
        };

        let mut ex_oid = resp["orderId"]
            .as_i64()
            .map(|i| i.to_string())
            .or_else(|| resp["orderId"].as_str().map(|s| s.to_string()))
            .unwrap_or_default();
        let mut status = resp["status"].as_str().unwrap_or("OPEN").to_string();
        let mut filled_qty =
            parse_decimal(resp["executedQty"].as_str().unwrap_or("0"), Decimal::ZERO);
        let mut avg_price = parse_decimal(resp["avgPrice"].as_str().unwrap_or("0"), check_px);

        if order_type == "MARKET" && filled_qty <= Decimal::ZERO {
            for _ in 0..3 {
                tokio::time::sleep(Duration::from_millis(300)).await;
                if let Ok(Some(polled)) = self
                    .fetch_order_by_client_id(&req.symbol, &req.client_order_id)
                    .await
                {
                    resp = polled;
                    ex_oid = resp["orderId"]
                        .as_i64()
                        .map(|i| i.to_string())
                        .unwrap_or(ex_oid);
                    status = resp["status"].as_str().unwrap_or(&status).to_string();
                    filled_qty =
                        parse_decimal(resp["executedQty"].as_str().unwrap_or("0"), filled_qty);
                    avg_price = parse_decimal(resp["avgPrice"].as_str().unwrap_or("0"), avg_price);
                    if filled_qty > Decimal::ZERO {
                        break;
                    }
                }
            }
        }
        if avg_price <= Decimal::ZERO {
            avg_price = check_px;
        }

        let prev_filled = self
            .repo
            .get_order_by_client_id(&req.client_order_id)
            .await?
            .map(|o| o.filled_qty)
            .unwrap_or(Decimal::ZERO);
        let new_high = prev_filled.max(filled_qty);
        let sync_delta = (filled_qty - prev_filled).max(Decimal::ZERO);

        self.repo
            .upsert_order(&OrderRecord {
                id: db_ord_id,
                client_order_id: req.client_order_id.clone(),
                exchange_order_id: ex_oid.clone(),
                symbol: req.symbol.clone(),
                side: order_side.clone(),
                order_type: order_type.clone(),
                price: avg_price,
                signal_price: req.signal_price.unwrap_or(mark_price),
                quantity: qty,
                filled_qty: new_high,
                sl_price: req.sl_price.unwrap_or(Decimal::ZERO),
                tp_price: req.tp_price.unwrap_or(Decimal::ZERO),
                meta_json: req.meta.to_string(),
                status: status.clone(),
                reduce_only: req.reduce_only,
                strategy: req.strategy.clone(),
                reason: req.reason.clone(),
                mode: self.mode().to_string(),
                created_at_ms: ts,
                updated_at_ms: now_ms(),
            })
            .await?;

        if sync_delta > Decimal::ZERO {
            let quote = quantize_usdt(sync_delta * avg_price);
            let est_fee = quantize_usdt(quote * TAKER_EST_FEE_RATE);
            let _ = self
                .repo
                .insert_fill_idempotent(&FillInsert {
                    order_id: Some(db_ord_id),
                    client_order_id: req.client_order_id.clone(),
                    exchange_trade_id: format!("sync_{}_{}", ex_oid, format_decimal_norm(new_high)),
                    symbol: req.symbol.clone(),
                    side: order_side.clone(),
                    price: avg_price,
                    quantity: sync_delta,
                    quote_amount: quote,
                    role: if order_type == "LIMIT" {
                        "MAKER"
                    } else {
                        "TAKER"
                    }
                    .to_string(),
                    fee: est_fee,
                    fee_asset: "USDT".to_string(),
                    strategy: req.strategy.clone(),
                    mode: self.mode().to_string(),
                    ts_ms: now_ms(),
                })
                .await;
        }

        // P0-03: Attach SL/TP independently for ANY opening fill; only emergency-close if SL fails!
        if !req.reduce_only
            && filled_qty > Decimal::ZERO
            && (req.sl_price.is_some() || req.tp_price.is_some())
        {
            let pos_side = if order_side == "BUY" { "LONG" } else { "SHORT" };
            let prot = self
                .set_protection_orders(
                    &req.symbol,
                    pos_side,
                    filled_qty,
                    req.sl_price,
                    req.tp_price,
                    "",
                    "",
                )
                .await?;
            if !prot.ok && req.sl_price.is_some_and(|v| v > Decimal::ZERO) {
                warn!(symbol = %req.symbol, err = %prot.error_message, "止损保护单挂载失败，执行紧急市价平仓");
                let _ = self
                    .close_position(&req.symbol, avg_price, "止损挂单失败紧急平仓", Decimal::ONE)
                    .await;
                self.invalidate_cache();
                return Ok(OrderResult {
                    ok: false,
                    order_id: ex_oid,
                    client_order_id: req.client_order_id,
                    status: "FAILED".to_string(),
                    fill_price: avg_price,
                    filled_qty,
                    error_message: format!("止损保护单挂载失败已紧急平仓: {}", prot.error_message),
                });
            }
        }

        if req.reduce_only && filled_qty >= qty * dec!(0.999) {
            let _ = self.cancel_all_algo_orders(&req.symbol).await;
        }

        self.invalidate_cache();
        Ok(OrderResult {
            ok: true,
            order_id: ex_oid,
            client_order_id: req.client_order_id,
            status,
            fill_price: avg_price,
            filled_qty,
            error_message: String::new(),
        })
    }

    async fn cancel_order(&self, symbol: &str, order_id: &str) -> BotResult<bool> {
        if let Some(algo_id) = order_id.strip_prefix("ALGO-") {
            return self.cancel_algo_order(symbol, algo_id).await;
        }
        let params = vec![
            ("symbol".to_string(), symbol.to_string()),
            ("orderId".to_string(), order_id.to_string()),
        ];
        match self
            .signed_request(Method::DELETE, "/fapi/v1/order", &params, 1, true)
            .await
        {
            Ok(_) => {
                self.invalidate_cache();
                Ok(true)
            }
            Err(e) if e.to_string().contains("-2011") => {
                self.cancel_algo_order(symbol, order_id).await
            }
            Err(e) => Err(e),
        }
    }

    async fn cancel_all_orders(&self, symbol: Option<&str>) -> BotResult<i64> {
        let syms = if let Some(s) = symbol.filter(|x| !x.trim().is_empty()) {
            vec![s.to_ascii_uppercase()]
        } else {
            let open = self
                .signed_request(Method::GET, "/fapi/v1/openOrders", &[], 1, true)
                .await
                .unwrap_or_else(|_| json!([]));
            let mut set = std::collections::HashSet::new();
            if let Some(arr) = open.as_array() {
                for o in arr {
                    if let Some(s) = o["symbol"].as_str() {
                        set.insert(s.to_string());
                    }
                }
            }
            set.into_iter().collect()
        };
        let mut cnt = 0_i64;
        for s in syms {
            if self
                .signed_request(
                    Method::DELETE,
                    "/fapi/v1/allOpenOrders",
                    &[("symbol".to_string(), s.clone())],
                    1,
                    true,
                )
                .await
                .is_ok()
            {
                cnt += 1;
            }
            let _ = self.cancel_all_algo_orders(&s).await;
        }
        self.invalidate_cache();
        Ok(cnt)
    }

    async fn close_position(
        &self,
        symbol: &str,
        mark_price: Decimal,
        reason: &str,
        close_ratio: Decimal,
    ) -> BotResult<OrderResult> {
        let snap = self.fetch_account_snapshot(&HashMap::new(), true).await?;
        let Some(pos) = snap.positions.into_iter().find(|p| p.symbol == symbol) else {
            return Ok(OrderResult {
                ok: false,
                order_id: String::new(),
                client_order_id: String::new(),
                status: "FAILED".to_string(),
                fill_price: Decimal::ZERO,
                filled_qty: Decimal::ZERO,
                error_message: format!("交易所无持仓: {symbol}"),
            });
        };
        let pos_qty = Decimal::from_f64_retain(pos.quantity).unwrap_or(Decimal::ZERO);
        let qty = if close_ratio >= dec!(0.999) {
            pos_qty
        } else {
            pos_qty * close_ratio.clamp(dec!(0.05), Decimal::ONE)
        };
        let side = if pos.side == "LONG" { "SELL" } else { "BUY" };
        let req = OrderRequest {
            client_order_id: gen_client_order_id(&pos.strategy, "cls"),
            symbol: symbol.to_string(),
            side: side.to_string(),
            order_type: "MARKET".to_string(),
            quantity: qty,
            price: None,
            signal_price: Some(mark_price),
            sl_price: None,
            tp_price: None,
            reduce_only: true,
            strategy: pos.strategy,
            reason: reason.to_string(),
            meta: json!({}),
        };
        let res = self.place_order(req, mark_price).await?;
        if res.ok && close_ratio >= dec!(0.999) {
            let _ = self.repo.delete_position(self.mode(), symbol).await;
            let _ = self.cancel_all_algo_orders(symbol).await;
        }
        Ok(res)
    }

    async fn close_all_positions(
        &self,
        price_map: &HashMap<String, Decimal>,
        reason: &str,
    ) -> BotResult<i64> {
        let snap = self.fetch_account_snapshot(price_map, true).await?;
        let mut closed = 0_i64;
        for p in snap.positions {
            let px = price_map
                .get(&p.symbol)
                .copied()
                .filter(|&v| v > Decimal::ZERO)
                .unwrap_or_else(|| Decimal::from_f64_retain(p.mark_price).unwrap_or(dec!(1)));
            if self
                .close_position(&p.symbol, px, reason, Decimal::ONE)
                .await
                .is_ok_and(|r| r.ok)
            {
                closed += 1;
            }
        }
        Ok(closed)
    }

    async fn fetch_account_snapshot(
        &self,
        price_map: &HashMap<String, Decimal>,
        force: bool,
    ) -> BotResult<AccountSnapshot> {
        if !force {
            let g = self.snapshot_cache.lock().await;
            if let Some(c) = g.as_ref() {
                if c.at.elapsed() < Duration::from_secs(5) {
                    return Ok(Self::reprice_snapshot(c.snap.clone(), price_map));
                }
            }
        }

        let acc = self
            .signed_request(Method::GET, "/fapi/v2/account", &[], 5, false)
            .await?;
        let risks = self
            .signed_request(Method::GET, "/fapi/v2/positionRisk", &[], 5, false)
            .await?;
        let open_std = self
            .signed_request(Method::GET, "/fapi/v1/openOrders", &[], 1, false)
            .await
            .unwrap_or_else(|_| json!([]));
        let open_algo = self.fetch_open_algo_orders(None).await.unwrap_or_default();

        let pf = |v: &Value, k: &str| -> f64 {
            v[k].as_str()
                .and_then(|s| s.parse::<f64>().ok())
                .or_else(|| v[k].as_f64())
                .unwrap_or(0.0)
        };
        let wallet = pf(&acc, "totalWalletBalance");
        let avail = pf(&acc, "availableBalance");
        let used_margin = pf(&acc, "totalPositionInitialMargin");
        let upnl = pf(&acc, "totalUnrealizedProfit");
        let equity = pf(&acc, "totalMarginBalance");

        let local_pos: HashMap<String, _> = self
            .repo
            .get_positions(self.mode())
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|p| (p.symbol.clone(), p))
            .collect();

        let mut positions = Vec::new();
        if let Some(arr) = risks.as_array() {
            for r in arr {
                let amt = pf(r, "positionAmt");
                if amt.abs() < 1e-12 {
                    continue;
                }
                let sym = r["symbol"].as_str().unwrap_or("").to_string();
                let side = if amt > 0.0 { "LONG" } else { "SHORT" }.to_string();
                let qty = amt.abs();
                let entry = pf(r, "entryPrice");
                let mark = pf(r, "markPrice");
                let liq = pf(r, "liquidationPrice");
                let lev = r["leverage"]
                    .as_str()
                    .and_then(|s| s.parse::<i32>().ok())
                    .or_else(|| r["leverage"].as_i64().map(|i| i as i32))
                    .unwrap_or(3);
                let margin = pf(r, "isolatedMargin");
                let u_p = pf(r, "unRealizedProfit");
                let notional = mark * qty;
                let roe = if margin > 0.0 {
                    u_p / margin * 100.0
                } else {
                    0.0
                };
                let lp = local_pos.get(&sym);
                positions.push(PositionDto {
                    symbol: sym,
                    side,
                    leverage: lev,
                    quantity: qty,
                    entry_price: entry,
                    mark_price: mark,
                    liquidation_price: liq,
                    margin,
                    notional,
                    unrealized_pnl: u_p,
                    roe_pct: roe,
                    stop_loss: lp
                        .filter(|p| p.stop_loss > Decimal::ZERO)
                        .map(|p| dec_to_f64(p.stop_loss)),
                    take_profit: lp
                        .filter(|p| p.take_profit > Decimal::ZERO)
                        .map(|p| dec_to_f64(p.take_profit)),
                    strategy: lp.map(|p| p.strategy.clone()).unwrap_or_default(),
                    opened_at_ts: lp.map(|p| p.opened_at_ms).unwrap_or(0),
                });
            }
        }

        let mut open_orders = Vec::new();
        if let Some(arr) = open_std.as_array() {
            for o in arr {
                open_orders.push(OrderDto {
                    order_id: o["orderId"]
                        .as_i64()
                        .map(|i| i.to_string())
                        .unwrap_or_default(),
                    client_order_id: o["clientOrderId"].as_str().unwrap_or("").to_string(),
                    symbol: o["symbol"].as_str().unwrap_or("").to_string(),
                    side: o["side"].as_str().unwrap_or("").to_string(),
                    order_type: o["type"].as_str().unwrap_or("").to_string(),
                    price: pf(o, "price"),
                    quantity: pf(o, "origQty"),
                    filled_qty: pf(o, "executedQty"),
                    status: o["status"].as_str().unwrap_or("OPEN").to_string(),
                    reduce_only: o["reduceOnly"].as_bool().unwrap_or(false),
                    strategy: String::new(),
                    created_at_ts: o["time"].as_i64().unwrap_or(0),
                    updated_at_ts: o["updateTime"].as_i64().unwrap_or(0),
                });
            }
        }
        for oa in open_algo {
            let aid = oa["algoId"]
                .as_i64()
                .map(|i| i.to_string())
                .or_else(|| oa["algoId"].as_str().map(|s| s.to_string()))
                .unwrap_or_default();
            open_orders.push(OrderDto {
                order_id: format!("ALGO-{aid}"),
                client_order_id: oa["clientAlgoId"].as_str().unwrap_or("").to_string(),
                symbol: oa["symbol"].as_str().unwrap_or("").to_string(),
                side: oa["side"].as_str().unwrap_or("").to_string(),
                order_type: oa["orderType"]
                    .as_str()
                    .or_else(|| oa["type"].as_str())
                    .unwrap_or("CONDITIONAL")
                    .to_string(),
                price: pf(&oa, "triggerPrice"),
                quantity: pf(&oa, "quantity"),
                filled_qty: 0.0,
                status: oa["algoStatus"].as_str().unwrap_or("NEW").to_string(),
                reduce_only: true,
                strategy: String::new(),
                created_at_ts: oa["createTime"].as_i64().unwrap_or(0),
                updated_at_ts: oa["updateTime"].as_i64().unwrap_or(0),
            });
        }

        let snap = AccountSnapshot {
            balance: AccountBalanceDto {
                wallet_balance: wallet,
                available_balance: avail,
                used_margin,
                unrealized_pnl: upnl,
                total_equity: equity,
                today_pnl: 0.0,
            },
            positions,
            open_orders,
        };
        let mut g = self.snapshot_cache.lock().await;
        *g = Some(CachedSnapshot {
            at: Instant::now(),
            snap: snap.clone(),
        });
        Ok(Self::reprice_snapshot(snap, price_map))
    }

    async fn set_protection_orders(
        &self,
        symbol: &str,
        pos_side: &str,
        qty: Decimal,
        stop_loss: Option<Decimal>,
        take_profit: Option<Decimal>,
        old_stop_order_id: &str,
        old_tp_order_id: &str,
    ) -> BotResult<ProtectionResult> {
        let rules = self.rules(symbol).await;
        let q = floor_step(qty, rules.step_size);
        let close_side = if pos_side == "LONG" { "SELL" } else { "BUY" };
        let mut new_sl_id = old_stop_order_id.to_string();
        let mut new_tp_id = old_tp_order_id.to_string();
        let mut err_msg = String::new();
        let mut ok = true;

        // Place-new-before-cancel-old (zero-gap SL/TP move)
        if let Some(sl) = stop_loss {
            if sl <= Decimal::ZERO {
                if !old_stop_order_id.is_empty() {
                    let _ = self.cancel_algo_order(symbol, old_stop_order_id).await;
                }
                new_sl_id.clear();
            } else {
                let sl_px = round_tick(sl, rules.tick_size);
                match self
                    .place_single_algo_order(symbol, close_side, "STOP_MARKET", sl_px, q)
                    .await
                {
                    Ok(id) => {
                        if !old_stop_order_id.is_empty() && old_stop_order_id != id {
                            let _ = self.cancel_algo_order(symbol, old_stop_order_id).await;
                        }
                        new_sl_id = id;
                    }
                    Err(e) => {
                        ok = false;
                        err_msg = e;
                    }
                }
            }
        }

        if let Some(tp) = take_profit {
            if tp <= Decimal::ZERO {
                if !old_tp_order_id.is_empty() {
                    let _ = self.cancel_algo_order(symbol, old_tp_order_id).await;
                }
                new_tp_id.clear();
            } else {
                let tp_px = round_tick(tp, rules.tick_size);
                match self
                    .place_single_algo_order(symbol, close_side, "TAKE_PROFIT_MARKET", tp_px, q)
                    .await
                {
                    Ok(id) => {
                        if !old_tp_order_id.is_empty() && old_tp_order_id != id {
                            let _ = self.cancel_algo_order(symbol, old_tp_order_id).await;
                        }
                        new_tp_id = id;
                    }
                    Err(e) => {
                        if err_msg.is_empty() {
                            err_msg = e;
                        }
                        // P0-03: TP failure does NOT trigger SL emergency close when SL succeeded
                    }
                }
            }
        }

        if let Ok(Some(mut pos)) = self.repo.get_position(self.mode(), symbol).await {
            if let Some(sl) = stop_loss {
                pos.stop_loss = sl.max(Decimal::ZERO);
                pos.stop_order_id = new_sl_id.clone();
            }
            if let Some(tp) = take_profit {
                pos.take_profit = tp.max(Decimal::ZERO);
                pos.take_profit_order_id = new_tp_id.clone();
            }
            let _ = self.repo.upsert_position(&pos).await;
        }

        Ok(ProtectionResult {
            ok,
            stop_order_id: new_sl_id,
            tp_order_id: new_tp_id,
            error_message: err_msg,
        })
    }

    async fn fetch_order_by_client_id(
        &self,
        symbol: &str,
        client_order_id: &str,
    ) -> BotResult<Option<Value>> {
        let params = vec![
            ("symbol".to_string(), symbol.to_string()),
            ("origClientOrderId".to_string(), client_order_id.to_string()),
        ];
        match self
            .signed_request(Method::GET, "/fapi/v1/order", &params, 1, true)
            .await
        {
            Ok(v) => Ok(Some(v)),
            Err(e) if e.to_string().contains("-2013") => Ok(None),
            Err(e) => Err(e),
        }
    }

    async fn fetch_open_algo_orders(&self, symbol: Option<&str>) -> BotResult<Vec<Value>> {
        let mut params = Vec::new();
        if let Some(s) = symbol.filter(|x| !x.trim().is_empty()) {
            params.push(("symbol".to_string(), s.to_ascii_uppercase()));
        }
        let v = self
            .signed_request(Method::GET, "/fapi/v1/openAlgoOrders", &params, 1, true)
            .await?;
        if let Some(arr) = v.as_array() {
            return Ok(arr.clone());
        }
        if let Some(arr) = v["orders"].as_array() {
            return Ok(arr.clone());
        }
        Ok(Vec::new())
    }

    async fn cancel_algo_order(&self, symbol: &str, algo_id: &str) -> BotResult<bool> {
        let clean = algo_id.strip_prefix("ALGO-").unwrap_or(algo_id);
        let params = vec![
            ("symbol".to_string(), symbol.to_string()),
            ("algoId".to_string(), clean.to_string()),
        ];
        match self
            .signed_request(Method::DELETE, "/fapi/v1/algoOrder", &params, 1, true)
            .await
        {
            Ok(_) => Ok(true),
            Err(e) => {
                warn!(symbol, algo_id = clean, error = %e, "撤销 Algo 条件单失败");
                Ok(false)
            }
        }
    }

    async fn cancel_all_algo_orders(&self, symbol: &str) -> BotResult<bool> {
        let params = vec![("symbol".to_string(), symbol.to_string())];
        let res = self
            .signed_request(Method::DELETE, "/fapi/v1/algoOpenOrders", &params, 1, true)
            .await;
        Ok(res.is_ok())
    }
}
