use crate::market_state::MarketState;
use crate::notifier::AlertNotifier;
use bot_bus::{BusAdapter, PUB_RISK};
use bot_core::{check_funding_rate_filter, RiskState};
use bot_domain::config::BotConfig;
use bot_domain::decimal_util::{dec_from_f64, dec_to_f64, quantize_usdt};
use bot_exchange::{ExecutionAdapter, OrderRequest, OrderResult};
use bot_storage::{now_ms, FillInsert, OrderRecord, PositionRecord, SqliteRepository};
use rust_decimal::Decimal;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use tokio::sync::{Mutex, RwLock};
use tracing::warn;

#[derive(Clone)]
pub struct OrderCoordinator {
    pub entry_lock: Arc<Mutex<()>>,
    repo: SqliteRepository,
    bus: Arc<dyn BusAdapter>,
    market_state: MarketState,
    notifier: AlertNotifier,
    risk_state: Arc<RwLock<RiskState>>,
    cooldowns: Arc<RwLock<HashMap<String, i64>>>,
}

impl OrderCoordinator {
    pub fn new(
        repo: SqliteRepository,
        bus: Arc<dyn BusAdapter>,
        market_state: MarketState,
        notifier: AlertNotifier,
        risk_state: Arc<RwLock<RiskState>>,
        cooldowns: Arc<RwLock<HashMap<String, i64>>>,
    ) -> Self {
        Self {
            entry_lock: Arc::new(Mutex::new(())),
            repo,
            bus,
            market_state,
            notifier,
            risk_state,
            cooldowns,
        }
    }

    pub async fn place_manual_order(
        &self,
        broker: &Arc<dyn ExecutionAdapter>,
        cfg: &BotConfig,
        payload: &Value,
    ) -> Result<Value, (&'static str, String)> {
        let market = payload["market"].as_str().unwrap_or("futures");
        if market.eq_ignore_ascii_case("spot") {
            return Err((
                "SPOT_ORDER_UNSUPPORTED",
                "当前执行引擎仅支持永续合约下单".to_string(),
            ));
        }
        let symbol = payload["symbol"]
            .as_str()
            .unwrap_or("")
            .to_ascii_uppercase();
        let side = payload["side"]
            .as_str()
            .unwrap_or("BUY")
            .to_ascii_uppercase();
        let order_type = payload["type"]
            .as_str()
            .unwrap_or("MARKET")
            .to_ascii_uppercase();
        let qty = payload["quantity"].as_f64().unwrap_or(0.0);
        let client_order_id = payload["clientOrderId"].as_str().unwrap_or("").to_string();
        let reduce_only = payload["reduceOnly"].as_bool().unwrap_or(false);
        let lim_px = payload["price"].as_f64().filter(|&v| v > 0.0);
        let sl_px = payload["slPrice"].as_f64().filter(|&v| v > 0.0);
        let tp_px = payload["tpPrice"].as_f64().filter(|&v| v > 0.0);

        if symbol.is_empty() || qty <= 0.0 || !qty.is_finite() {
            return Err(("ORDER_REJECTED", "交易对或下单数量无效".to_string()));
        }

        let mark = self
            .market_state
            .mark_price(&symbol)
            .await
            .map(dec_to_f64)
            .filter(|&v| v > 0.0)
            .or(lim_px)
            .unwrap_or(0.0);
        if mark <= 0.0 {
            return Err(("ORDER_REJECTED", format!("暂无 {symbol} 有效标记价格")));
        }
        let order_px = if order_type == "LIMIT" {
            lim_px.unwrap_or(mark)
        } else {
            mark
        };
        let is_buy = side == "BUY" || side == "LONG";

        // Validate SL/TP direction
        if let Some(sl) = sl_px {
            let valid = if is_buy { sl < order_px } else { sl > order_px };
            if !valid {
                return Err(("INVALID_PROTECTION", "止损价方向与开仓方向矛盾".to_string()));
            }
        }
        if let Some(tp) = tp_px {
            let valid = if is_buy { tp > order_px } else { tp < order_px };
            if !valid {
                return Err(("INVALID_PROTECTION", "止盈价方向与开仓方向矛盾".to_string()));
            }
        }

        // P1-03: reduce_only is exempt from max_single_order_usdt cap
        if !reduce_only && order_px * qty > cfg.max_single_order_usdt {
            return Err((
                "RISK_LOCKED",
                format!(
                    "单笔名义金额 {:.2} USDT 超过上限 {:.2} USDT",
                    order_px * qty,
                    cfg.max_single_order_usdt
                ),
            ));
        }

        let _entry_guard = if !reduce_only {
            Some(self.entry_lock.lock().await)
        } else {
            None
        };

        if !reduce_only {
            let rs = self.risk_state.read().await.clone();
            if rs.system_halted {
                return Err(("RISK_HALTED", "系统已触发 Kill Switch 熔断停机".to_string()));
            }
            if rs.daily_breaker_active {
                return Err((
                    "DAILY_BREAKER_ACTIVE",
                    "当日亏损已触发熔断，禁止开新仓".to_string(),
                ));
            }
            let positions = self
                .repo
                .get_positions(broker.mode())
                .await
                .unwrap_or_default();
            let pos_side = if is_buy { "LONG" } else { "SHORT" };
            if let Some(ex) = positions.iter().find(|p| p.symbol == symbol) {
                if ex.side != pos_side {
                    return Err(("POSITION_SIDE_CONFLICT", format!("{symbol} 已持有反向仓位")));
                }
            } else if positions.len() >= cfg.max_concurrent_positions {
                return Err((
                    "MAX_POSITIONS_REACHED",
                    format!("已达并发持仓上限 ({})", cfg.max_concurrent_positions),
                ));
            }
            let fm = self.market_state.funding_meta(&symbol).await;
            let (ok_f, f_msg) = check_funding_rate_filter(
                pos_side,
                fm.as_ref().map(|x| x.funding_rate),
                fm.as_ref().map(|x| x.next_funding_ms),
                now_ms(),
                -0.002,
            );
            if !ok_f {
                return Err(("FUNDING_BLOCKED", f_msg));
            }
        }

        let req = OrderRequest {
            client_order_id,
            symbol: symbol.clone(),
            side: if is_buy { "BUY" } else { "SELL" }.to_string(),
            order_type,
            quantity: dec_from_f64(qty),
            price: lim_px.map(dec_from_f64),
            signal_price: Some(dec_from_f64(mark)),
            sl_price: sl_px.map(dec_from_f64),
            tp_price: tp_px.map(dec_from_f64),
            reduce_only,
            strategy: "manual".to_string(),
            reason: "手动下单".to_string(),
            meta: json!({}),
        };

        let res: OrderResult = broker
            .place_order(req, dec_from_f64(mark))
            .await
            .map_err(|e| ("ORDER_REJECTED", e.to_string()))?;
        if !res.ok {
            return Err(("ORDER_REJECTED", res.error_message));
        }

        if cfg.notify_on_fill && res.filled_qty > Decimal::ZERO {
            let _ = self
                .notifier
                .send(
                    "ORDER_FILLED",
                    &format!("{} {} {} @ {}", broker.mode(), symbol, side, res.fill_price),
                )
                .await;
        }

        Ok(json!({
            "orderId": res.order_id,
            "status": res.status,
            "price": dec_to_f64(res.fill_price),
        }))
    }

    /// Handle Binance `ORDER_TRADE_UPDATE` with `(mode, symbol, exchange_trade_id)` dedup
    /// and full-size Algo protection attachment as partial fills accumulate (P0-03).
    pub async fn handle_user_order_trade_update(
        &self,
        broker: &Arc<dyn ExecutionAdapter>,
        mode: &str,
        payload: &Value,
    ) {
        let o = &payload["o"];
        if !o.is_object() {
            return;
        }
        let symbol = o["s"].as_str().unwrap_or("").to_ascii_uppercase();
        let cid = o["c"].as_str().unwrap_or("").to_string();
        let ex_oid = o["i"]
            .as_i64()
            .map(|i| i.to_string())
            .or_else(|| o["i"].as_str().map(|s| s.to_string()))
            .unwrap_or_default();
        let side = o["S"].as_str().unwrap_or("").to_ascii_uppercase();
        let otype = o["o"].as_str().unwrap_or("").to_ascii_uppercase();
        let exec_type = o["x"].as_str().unwrap_or("");
        let ord_status_raw = o["X"].as_str().unwrap_or("");
        let status = match ord_status_raw {
            "NEW" => "OPEN",
            "PARTIALLY_FILLED" => "PARTIAL",
            "FILLED" => "FILLED",
            "CANCELED" | "EXPIRED" => "CANCELED",
            "REJECTED" => "FAILED",
            other => other,
        };
        let reduce_only = o["R"].as_bool().unwrap_or(false);
        let parse_d = |k: &str| {
            o[k].as_str()
                .and_then(|s| s.parse::<Decimal>().ok())
                .unwrap_or(Decimal::ZERO)
        };
        let cum_qty = parse_d("z");
        let last_qty = parse_d("l");
        let last_px = parse_d("L");
        let avg_px = parse_d("ap");
        let orig_qty = parse_d("q");
        let fee = parse_d("n");
        let fee_asset = o["N"].as_str().unwrap_or("USDT").to_string();
        let realized_pnl = parse_d("rp");
        let trade_id = o["t"]
            .as_i64()
            .map(|i| i.to_string())
            .or_else(|| o["t"].as_str().map(|s| s.to_string()))
            .unwrap_or_default();
        let ts = o["T"].as_i64().unwrap_or_else(now_ms);

        // Preserve native sl_price / tp_price / strategy from DB
        let existing_ord = self.repo.get_order_by_client_id(&cid).await.ok().flatten();
        let (sl_price, tp_price, strategy, signal_price, prev_filled) = existing_ord
            .as_ref()
            .map(|r| {
                (
                    r.sl_price,
                    r.tp_price,
                    r.strategy.clone(),
                    r.signal_price,
                    r.filled_qty,
                )
            })
            .unwrap_or((
                Decimal::ZERO,
                Decimal::ZERO,
                String::new(),
                avg_px,
                Decimal::ZERO,
            ));

        let new_high = prev_filled.max(cum_qty);
        let ord_id = self
            .repo
            .upsert_order(&OrderRecord {
                id: 0,
                client_order_id: cid.clone(),
                exchange_order_id: ex_oid.clone(),
                symbol: symbol.clone(),
                side: side.clone(),
                order_type: otype.clone(),
                price: if avg_px > Decimal::ZERO {
                    avg_px
                } else {
                    last_px
                },
                signal_price,
                quantity: orig_qty,
                filled_qty: new_high,
                sl_price,
                tp_price,
                meta_json: existing_ord
                    .as_ref()
                    .map(|r| r.meta_json.clone())
                    .unwrap_or_else(|| "{}".to_string()),
                status: status.to_string(),
                reduce_only,
                strategy: strategy.clone(),
                reason: existing_ord
                    .as_ref()
                    .map(|r| r.reason.clone())
                    .unwrap_or_default(),
                mode: mode.to_string(),
                created_at_ms: existing_ord.as_ref().map(|r| r.created_at_ms).unwrap_or(ts),
                updated_at_ms: ts,
            })
            .await
            .ok();

        if exec_type == "TRADE" && last_qty > Decimal::ZERO && !trade_id.is_empty() {
            let inserted = self
                .repo
                .insert_fill_idempotent(&FillInsert {
                    order_id: ord_id,
                    client_order_id: cid.clone(),
                    exchange_trade_id: trade_id.clone(),
                    symbol: symbol.clone(),
                    side: side.clone(),
                    price: last_px,
                    quantity: last_qty,
                    quote_amount: quantize_usdt(last_qty * last_px),
                    role: if o["m"].as_bool().unwrap_or(false) {
                        "MAKER"
                    } else {
                        "TAKER"
                    }
                    .to_string(),
                    fee,
                    fee_asset: fee_asset.clone(),
                    strategy: strategy.clone(),
                    mode: mode.to_string(),
                    ts_ms: ts,
                })
                .await
                .unwrap_or(false);
            if !inserted {
                let _ = self
                    .repo
                    .update_fill_fee(mode, &symbol, &trade_id, fee, &fee_asset)
                    .await;
            }

            let is_closing = reduce_only
                || otype == "STOP_MARKET"
                || otype == "TAKE_PROFIT_MARKET"
                || !realized_pnl.is_zero();

            if is_closing {
                if !realized_pnl.is_zero() {
                    let net = realized_pnl - fee;
                    let entry_px = existing_ord
                        .as_ref()
                        .map(|r| r.signal_price)
                        .filter(|&v| v > Decimal::ZERO)
                        .unwrap_or(last_px);
                    let pos_side = if side == "SELL" { "LONG" } else { "SHORT" };
                    let _ = self
                        .repo
                        .insert_closed_pnl(
                            &symbol,
                            pos_side,
                            &strategy,
                            ts,
                            ts,
                            entry_px,
                            last_px,
                            last_qty,
                            realized_pnl,
                            fee,
                            net,
                            Decimal::ZERO,
                            &format!("WS:{otype}"),
                            mode,
                        )
                        .await;
                    if net < Decimal::ZERO && (otype == "STOP_MARKET" || otype == "LIQUIDATION") {
                        let grp = if strategy == "s1_donchian" {
                            "s1"
                        } else if strategy == "s2b_exhaustion_short" {
                            "s2b"
                        } else {
                            ""
                        };
                        if !grp.is_empty() {
                            let dur = if grp == "s1" {
                                4 * 3_600_000
                            } else {
                                12 * 3_600_000
                            };
                            self.cooldowns
                                .write()
                                .await
                                .insert(format!("{grp}:{symbol}:{pos_side}"), now_ms() + dur);
                        }
                    }
                }
            } else if sl_price > Decimal::ZERO || tp_price > Decimal::ZERO {
                // P0-03: Attach/update protection orders to FULL latest accumulated qty (`new_high`)
                let pos_side = if side == "BUY" { "LONG" } else { "SHORT" };
                let existing_pos = self.repo.get_position(mode, &symbol).await.ok().flatten();
                let (old_sl, old_tp) = existing_pos
                    .as_ref()
                    .map(|p| (p.stop_order_id.clone(), p.take_profit_order_id.clone()))
                    .unwrap_or_default();
                let sl_opt = (sl_price > Decimal::ZERO).then_some(sl_price);
                let tp_opt = (tp_price > Decimal::ZERO).then_some(tp_price);
                let prot = broker
                    .set_protection_orders(
                        &symbol, pos_side, new_high, sl_opt, tp_opt, &old_sl, &old_tp,
                    )
                    .await;
                if let Ok(pr) = prot {
                    if !pr.ok && sl_price > Decimal::ZERO {
                        warn!(symbol = %symbol, err = %pr.error_message, "WS 成交后补挂止损失败");
                        self.bus
                            .publish(
                                PUB_RISK,
                                json!({
                                    "code": "PROTECTION_FAILED",
                                    "level": "CRITICAL",
                                    "message": format!("{symbol} 异步成交后补挂止损失败: {}", pr.error_message),
                                    "ts": now_ms(),
                                }),
                            )
                            .await;
                    } else {
                        let pos_rec = PositionRecord {
                            mode: mode.to_string(),
                            symbol: symbol.clone(),
                            side: pos_side.to_string(),
                            strategy,
                            entry_price: if avg_px > Decimal::ZERO {
                                avg_px
                            } else {
                                last_px
                            },
                            qty: new_high,
                            margin: Decimal::ZERO,
                            leverage: 3,
                            stop_loss: sl_price,
                            init_stop_loss: sl_price,
                            take_profit: tp_price,
                            stop_order_id: pr.stop_order_id,
                            take_profit_order_id: pr.tp_order_id,
                            peak_price: last_px,
                            trough_price: last_px,
                            entry_fee_share: fee,
                            opened_at_ms: existing_pos.map(|p| p.opened_at_ms).unwrap_or(ts),
                            partial_closed: false,
                            trailing_activated: false,
                            extra_json: "{}".to_string(),
                            updated_at_ms: ts,
                        };
                        let _ = self.repo.upsert_position(&pos_rec).await;
                    }
                }
            }
        }
        broker.invalidate_cache();
        let _ = HashSet::<String>::new();
    }
}
