use crate::broker::{
    AccountSnapshot, ExecutionAdapter, OrderRequest, OrderResult, ProtectionResult, SymbolRules,
};
use crate::rest::BinanceRestClient;
use async_trait::async_trait;
use bot_domain::decimal_util::{
    dec_from_f64, dec_to_f64, floor_step, format_decimal_norm, parse_decimal, quantize_usdt,
    round_tick,
};
use bot_domain::dto::{AccountBalanceDto, OrderDto, PositionDto};
use bot_domain::error::BotResult;
use bot_storage::{now_ms, FillInsert, OrderRecord, PositionRecord, SqliteRepository};
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PaperOpenOrder {
    order_id: String,
    client_order_id: String,
    symbol: String,
    side: String,
    order_type: String,
    price: Decimal,
    quantity: Decimal,
    reduce_only: bool,
    sl_price: Decimal,
    tp_price: Decimal,
    strategy: String,
    reason: String,
    created_at_ms: i64,
}

#[derive(Debug, Clone)]
struct RuntimeParams {
    leverage: i32,
    fee_rate: Decimal,
    slippage_rate: Decimal,
}

pub struct PaperBroker {
    repo: SqliteRepository,
    rest: Arc<BinanceRestClient>,
    params: RwLock<RuntimeParams>,
    initial_usdt: Decimal,
    lock: Mutex<()>,
}

impl PaperBroker {
    pub fn new(
        repo: SqliteRepository,
        rest: Arc<BinanceRestClient>,
        initial_usdt: f64,
        leverage: i32,
        fee_rate: f64,
        slippage_rate: f64,
    ) -> Self {
        Self {
            repo,
            rest,
            params: RwLock::new(RuntimeParams {
                leverage: leverage.clamp(1, 10),
                fee_rate: dec_from_f64(fee_rate).max(Decimal::ZERO),
                slippage_rate: dec_from_f64(slippage_rate).max(Decimal::ZERO),
            }),
            initial_usdt: dec_from_f64(initial_usdt).max(dec!(10)),
            lock: Mutex::new(()),
        }
    }

    fn rp(&self) -> RuntimeParams {
        self.params
            .read()
            .map(|g| g.clone())
            .unwrap_or(RuntimeParams {
                leverage: 3,
                fee_rate: dec!(0.0005),
                slippage_rate: dec!(0.0008),
            })
    }

    async fn load_wallet(&self) -> BotResult<(Decimal, Vec<PaperOpenOrder>)> {
        let Some(val) = self.repo.get_kv("paper_wallet").await? else {
            self.save_wallet(self.initial_usdt, &[]).await?;
            return Ok((self.initial_usdt, Vec::new()));
        };
        let bal = match &val["wallet_balance"] {
            Value::String(s) => parse_decimal(s, self.initial_usdt),
            Value::Number(n) => dec_from_f64(n.as_f64().unwrap_or(dec_to_f64(self.initial_usdt))),
            _ => self.initial_usdt,
        };
        let orders: Vec<PaperOpenOrder> = val
            .get("open_orders")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default();
        Ok((bal, orders))
    }

    async fn save_wallet(&self, bal: Decimal, orders: &[PaperOpenOrder]) -> BotResult<()> {
        let v = json!({
            "wallet_balance": format_decimal_norm(quantize_usdt(bal)),
            "open_orders": orders,
        });
        self.repo.set_kv("paper_wallet", &v).await
    }

    async fn rules(&self, symbol: &str) -> SymbolRules {
        self.rest
            .get_cached_rule(symbol)
            .await
            .unwrap_or_else(|| SymbolRules {
                symbol: symbol.to_string(),
                tick_size: dec!(0.0001),
                step_size: dec!(0.000001),
                min_notional: dec!(10),
                min_qty: dec!(0.000001),
            })
    }

    fn apply_slip(price: Decimal, pos_side: &str, is_open: bool, slip: Decimal) -> Decimal {
        let is_long = pos_side == "LONG";
        let factor = if is_open {
            if is_long {
                Decimal::ONE + slip
            } else {
                Decimal::ONE - slip
            }
        } else if is_long {
            Decimal::ONE - slip
        } else {
            Decimal::ONE + slip
        };
        price * factor
    }

    fn liq_price(entry: Decimal, pos_side: &str, lev: i32) -> Decimal {
        let l = Decimal::from(lev.max(1));
        let mmr = dec!(0.005);
        if pos_side == "LONG" {
            (entry * (Decimal::ONE - (Decimal::ONE / l) + mmr)).max(Decimal::ZERO)
        } else {
            entry * (Decimal::ONE + (Decimal::ONE / l) - mmr)
        }
    }

    fn side_to_pos(side: &str) -> &'static str {
        match side.to_ascii_uppercase().as_str() {
            "BUY" | "LONG" => "LONG",
            _ => "SHORT",
        }
    }

    async fn fill_open_position(
        &self,
        wallet: &mut Decimal,
        req: &OrderRequest,
        fill_price: Decimal,
        qty: Decimal,
        role: &str,
    ) -> BotResult<OrderResult> {
        let rp = self.rp();
        let pos_side = Self::side_to_pos(&req.side);
        let notional = quantize_usdt(fill_price * qty);
        let margin = quantize_usdt(notional / Decimal::from(rp.leverage));
        let fee = quantize_usdt(notional * rp.fee_rate);

        let positions = self.repo.get_positions("PAPER").await?;
        let used_margin: Decimal = positions.iter().map(|p| p.margin).sum();
        if *wallet - used_margin < margin + fee {
            return Ok(OrderResult {
                ok: false,
                order_id: String::new(),
                client_order_id: req.client_order_id.clone(),
                status: "FAILED".to_string(),
                fill_price: Decimal::ZERO,
                filled_qty: Decimal::ZERO,
                error_message: "模拟盘可用保证金不足".to_string(),
            });
        }

        *wallet -= fee;
        let ts = now_ms();
        let oid = format!("P{}", ts);
        let ord_id = self
            .repo
            .upsert_order(&OrderRecord {
                id: 0,
                client_order_id: req.client_order_id.clone(),
                exchange_order_id: oid.clone(),
                symbol: req.symbol.clone(),
                side: req.side.to_ascii_uppercase(),
                order_type: req.order_type.to_ascii_uppercase(),
                price: fill_price,
                signal_price: req.signal_price.unwrap_or(fill_price),
                quantity: qty,
                filled_qty: qty,
                sl_price: req.sl_price.unwrap_or(Decimal::ZERO),
                tp_price: req.tp_price.unwrap_or(Decimal::ZERO),
                meta_json: req.meta.to_string(),
                status: "FILLED".to_string(),
                reduce_only: false,
                strategy: req.strategy.clone(),
                reason: req.reason.clone(),
                mode: "PAPER".to_string(),
                created_at_ms: ts,
                updated_at_ms: ts,
            })
            .await?;

        self.repo
            .insert_fill_idempotent(&FillInsert {
                order_id: Some(ord_id),
                client_order_id: req.client_order_id.clone(),
                exchange_trade_id: format!(
                    "PT_{ts}_{}",
                    req.client_order_id.chars().take(6).collect::<String>()
                ),
                symbol: req.symbol.clone(),
                side: req.side.to_ascii_uppercase(),
                price: fill_price,
                quantity: qty,
                quote_amount: notional,
                role: role.to_string(),
                fee,
                fee_asset: "USDT".to_string(),
                strategy: req.strategy.clone(),
                mode: "PAPER".to_string(),
                ts_ms: ts,
            })
            .await?;

        let existing = self.repo.get_position("PAPER", &req.symbol).await?;
        let pos_rec = if let Some(mut ex) = existing {
            if ex.side == pos_side {
                let new_qty = ex.qty + qty;
                let avg_entry = (ex.entry_price * ex.qty + fill_price * qty) / new_qty;
                ex.entry_price = avg_entry;
                ex.qty = new_qty;
                ex.margin += margin;
                ex.entry_fee_share += fee;
                if let Some(sl) = req.sl_price.filter(|&v| v > Decimal::ZERO) {
                    ex.stop_loss = sl;
                    ex.init_stop_loss = sl;
                }
                if let Some(tp) = req.tp_price.filter(|&v| v > Decimal::ZERO) {
                    ex.take_profit = tp;
                }
                ex.updated_at_ms = ts;
                ex
            } else {
                return Ok(OrderResult {
                    ok: false,
                    order_id: String::new(),
                    client_order_id: req.client_order_id.clone(),
                    status: "FAILED".to_string(),
                    fill_price: Decimal::ZERO,
                    filled_qty: Decimal::ZERO,
                    error_message: "已有反向持仓，禁止直接对冲".to_string(),
                });
            }
        } else {
            let sl = req.sl_price.unwrap_or(Decimal::ZERO);
            let tp = req.tp_price.unwrap_or(Decimal::ZERO);
            PositionRecord {
                mode: "PAPER".to_string(),
                symbol: req.symbol.clone(),
                side: pos_side.to_string(),
                strategy: req.strategy.clone(),
                entry_price: fill_price,
                qty,
                margin,
                leverage: rp.leverage,
                stop_loss: sl,
                init_stop_loss: sl,
                take_profit: tp,
                stop_order_id: if sl > Decimal::ZERO {
                    "PAPER-SL".to_string()
                } else {
                    String::new()
                },
                take_profit_order_id: if tp > Decimal::ZERO {
                    "PAPER-TP".to_string()
                } else {
                    String::new()
                },
                peak_price: fill_price,
                trough_price: fill_price,
                entry_fee_share: fee,
                opened_at_ms: ts,
                partial_closed: false,
                trailing_activated: false,
                extra_json: req.meta.to_string(),
                updated_at_ms: ts,
            }
        };
        self.repo.upsert_position(&pos_rec).await?;

        Ok(OrderResult {
            ok: true,
            order_id: oid,
            client_order_id: req.client_order_id.clone(),
            status: "FILLED".to_string(),
            fill_price,
            filled_qty: qty,
            error_message: String::new(),
        })
    }

    #[allow(clippy::too_many_arguments)]
    async fn fill_close_position_inner(
        &self,
        wallet: &mut Decimal,
        mut pos: PositionRecord,
        fill_price: Decimal,
        close_ratio: Decimal,
        reason: &str,
        client_order_id: &str,
        role: &str,
    ) -> BotResult<OrderResult> {
        let rp = self.rp();
        let ratio = close_ratio.clamp(dec!(0.05), Decimal::ONE);
        let is_full = ratio >= dec!(0.999);
        let close_qty = if is_full { pos.qty } else { pos.qty * ratio };
        let notional = quantize_usdt(fill_price * close_qty);
        let close_fee = quantize_usdt(notional * rp.fee_rate);
        let gross_pnl = quantize_usdt(if pos.side == "LONG" {
            (fill_price - pos.entry_price) * close_qty
        } else {
            (pos.entry_price - fill_price) * close_qty
        });
        let entry_fee_part = quantize_usdt(pos.entry_fee_share * ratio);
        let net_pnl = gross_pnl - close_fee - entry_fee_part;
        let ret_pct = if pos.margin * ratio > Decimal::ZERO {
            net_pnl / (pos.margin * ratio) * dec!(100)
        } else {
            Decimal::ZERO
        };

        *wallet = (*wallet + gross_pnl - close_fee).max(Decimal::ZERO);
        let ts = now_ms();
        let oid = format!("PC{ts}");
        let side_label = if is_full {
            if pos.side == "LONG" {
                "CLOSE_LONG"
            } else {
                "CLOSE_SHORT"
            }
        } else if pos.side == "LONG" {
            "PARTIAL_LONG"
        } else {
            "PARTIAL_SHORT"
        };

        let ord_id = self
            .repo
            .upsert_order(&OrderRecord {
                id: 0,
                client_order_id: client_order_id.to_string(),
                exchange_order_id: oid.clone(),
                symbol: pos.symbol.clone(),
                side: side_label.to_string(),
                order_type: if role == "MAKER" { "LIMIT" } else { "MARKET" }.to_string(),
                price: fill_price,
                signal_price: fill_price,
                quantity: close_qty,
                filled_qty: close_qty,
                sl_price: Decimal::ZERO,
                tp_price: Decimal::ZERO,
                meta_json: "{}".to_string(),
                status: "FILLED".to_string(),
                reduce_only: true,
                strategy: pos.strategy.clone(),
                reason: reason.to_string(),
                mode: "PAPER".to_string(),
                created_at_ms: ts,
                updated_at_ms: ts,
            })
            .await?;

        self.repo
            .insert_fill_idempotent(&FillInsert {
                order_id: Some(ord_id),
                client_order_id: client_order_id.to_string(),
                exchange_trade_id: format!(
                    "PTC_{ts}_{}",
                    client_order_id.chars().take(6).collect::<String>()
                ),
                symbol: pos.symbol.clone(),
                side: side_label.to_string(),
                price: fill_price,
                quantity: close_qty,
                quote_amount: notional,
                role: role.to_string(),
                fee: close_fee,
                fee_asset: "USDT".to_string(),
                strategy: pos.strategy.clone(),
                mode: "PAPER".to_string(),
                ts_ms: ts,
            })
            .await?;

        self.repo
            .insert_closed_pnl(
                &pos.symbol,
                &pos.side,
                &pos.strategy,
                pos.opened_at_ms,
                ts,
                pos.entry_price,
                fill_price,
                close_qty,
                gross_pnl,
                close_fee + entry_fee_part,
                net_pnl,
                ret_pct,
                reason,
                "PAPER",
            )
            .await?;

        if is_full {
            self.repo.delete_position("PAPER", &pos.symbol).await?;
        } else {
            pos.qty -= close_qty;
            pos.margin -= pos.margin * ratio;
            pos.entry_fee_share -= entry_fee_part;
            pos.partial_closed = true;
            pos.updated_at_ms = ts;
            self.repo.upsert_position(&pos).await?;
        }

        Ok(OrderResult {
            ok: true,
            order_id: oid,
            client_order_id: client_order_id.to_string(),
            status: "FILLED".to_string(),
            fill_price,
            filled_qty: close_qty,
            error_message: String::new(),
        })
    }

    /// Match resting paper LIMIT orders against live mark prices (P1-05 guards enforced).
    pub async fn check_pending_orders(
        &self,
        price_map: &HashMap<String, Decimal>,
        can_open: bool,
        max_positions: usize,
    ) -> BotResult<Vec<OrderResult>> {
        let _guard = self.lock.lock().await;
        let (mut wallet, orders) = self.load_wallet().await?;
        if orders.is_empty() {
            return Ok(Vec::new());
        }
        let mut remaining = Vec::with_capacity(orders.len());
        let mut filled = Vec::new();
        for o in orders {
            let Some(&mark) = price_map.get(&o.symbol) else {
                remaining.push(o);
                continue;
            };
            if mark <= Decimal::ZERO {
                remaining.push(o);
                continue;
            }
            if o.reduce_only {
                let Some(pos) = self.repo.get_position("PAPER", &o.symbol).await? else {
                    // Position already closed; cancel orphan reduce_only limit order
                    continue;
                };
                let hit = (pos.side == "LONG" && mark >= o.price)
                    || (pos.side == "SHORT" && mark <= o.price);
                if hit {
                    let ratio = if pos.qty > Decimal::ZERO {
                        (o.quantity / pos.qty).min(Decimal::ONE)
                    } else {
                        Decimal::ONE
                    };
                    let res = self
                        .fill_close_position_inner(
                            &mut wallet,
                            pos,
                            o.price,
                            ratio,
                            "限价止盈/减仓成交",
                            &o.client_order_id,
                            "MAKER",
                        )
                        .await?;
                    filled.push(res);
                } else {
                    remaining.push(o);
                }
            } else {
                if !can_open {
                    remaining.push(o);
                    continue;
                }
                let open_cnt = self.repo.get_positions("PAPER").await?.len();
                if open_cnt >= max_positions {
                    remaining.push(o);
                    continue;
                }
                let pos_side = Self::side_to_pos(&o.side);
                let hit = (pos_side == "LONG" && mark <= o.price)
                    || (pos_side == "SHORT" && mark >= o.price);
                if hit {
                    let req = OrderRequest {
                        client_order_id: o.client_order_id.clone(),
                        symbol: o.symbol.clone(),
                        side: o.side.clone(),
                        order_type: "LIMIT".to_string(),
                        quantity: o.quantity,
                        price: Some(o.price),
                        signal_price: Some(o.price),
                        sl_price: (o.sl_price > Decimal::ZERO).then_some(o.sl_price),
                        tp_price: (o.tp_price > Decimal::ZERO).then_some(o.tp_price),
                        reduce_only: false,
                        strategy: o.strategy.clone(),
                        reason: o.reason.clone(),
                        meta: json!({}),
                    };
                    let res = self
                        .fill_open_position(&mut wallet, &req, o.price, o.quantity, "MAKER")
                        .await?;
                    if res.ok {
                        filled.push(res);
                    }
                } else {
                    remaining.push(o);
                }
            }
        }
        self.save_wallet(wallet, &remaining).await?;
        Ok(filled)
    }

    pub async fn apply_funding_settlement(
        &self,
        symbol: &str,
        mark_price: Decimal,
        funding_rate: Decimal,
    ) -> BotResult<()> {
        let _guard = self.lock.lock().await;
        let Some(pos) = self.repo.get_position("PAPER", symbol).await? else {
            return Ok(());
        };
        let (mut wallet, orders) = self.load_wallet().await?;
        let notional = quantize_usdt(pos.qty * mark_price);
        let raw_fee = quantize_usdt(notional * funding_rate);
        let delta = if pos.side == "LONG" {
            -raw_fee
        } else {
            raw_fee
        };
        wallet = (wallet + delta).max(Decimal::ZERO);
        self.save_wallet(wallet, &orders).await?;
        self.repo
            .insert_funding_fee(
                symbol,
                &pos.side,
                notional,
                funding_rate,
                delta,
                "PAPER",
                now_ms(),
            )
            .await?;
        Ok(())
    }
}

#[async_trait]
impl ExecutionAdapter for PaperBroker {
    fn mode(&self) -> &'static str {
        "PAPER"
    }

    fn invalidate_cache(&self) {}

    fn update_runtime_params(&self, leverage: i32, fee_rate: Decimal, slippage_rate: Decimal) {
        if let Ok(mut g) = self.params.write() {
            g.leverage = leverage.clamp(1, 10);
            g.fee_rate = fee_rate.max(Decimal::ZERO);
            g.slippage_rate = slippage_rate.max(Decimal::ZERO);
        }
    }

    async fn place_order(&self, req: OrderRequest, mark_price: Decimal) -> BotResult<OrderResult> {
        let _guard = self.lock.lock().await;
        let rp = self.rp();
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
                error_message: "下单数量低于最小步进限制".to_string(),
            });
        }

        let (mut wallet, mut open_orders) = self.load_wallet().await?;
        let order_type = req.order_type.to_ascii_uppercase();
        let order_side = req.side.to_ascii_uppercase();

        // P1-05: reduce_only MUST be opposite to existing position side
        if req.reduce_only {
            let Some(pos) = self.repo.get_position("PAPER", &req.symbol).await? else {
                return Ok(OrderResult {
                    ok: false,
                    order_id: String::new(),
                    client_order_id: req.client_order_id,
                    status: "FAILED".to_string(),
                    fill_price: Decimal::ZERO,
                    filled_qty: Decimal::ZERO,
                    error_message: "当前无持仓可供 reduceOnly 平仓".to_string(),
                });
            };
            let is_opposite = (pos.side == "LONG"
                && (order_side == "SELL" || order_side == "SHORT"))
                || (pos.side == "SHORT" && (order_side == "BUY" || order_side == "LONG"));
            if !is_opposite {
                return Ok(OrderResult {
                    ok: false,
                    order_id: String::new(),
                    client_order_id: req.client_order_id,
                    status: "FAILED".to_string(),
                    fill_price: Decimal::ZERO,
                    filled_qty: Decimal::ZERO,
                    error_message: "reduceOnly 订单方向必须与当前持仓相反".to_string(),
                });
            }

            if order_type == "LIMIT" {
                let lim_px = round_tick(req.price.unwrap_or(mark_price), rules.tick_size);
                let marketable = (pos.side == "LONG" && mark_price >= lim_px)
                    || (pos.side == "SHORT" && mark_price <= lim_px);
                if !marketable {
                    // P1-05: route non-marketable reduce_only LIMIT to pending book
                    let ts = now_ms();
                    let oid = format!("PL{ts}");
                    open_orders.push(PaperOpenOrder {
                        order_id: oid.clone(),
                        client_order_id: req.client_order_id.clone(),
                        symbol: req.symbol.clone(),
                        side: order_side.clone(),
                        order_type: "LIMIT".to_string(),
                        price: lim_px,
                        quantity: qty.min(pos.qty),
                        reduce_only: true,
                        sl_price: Decimal::ZERO,
                        tp_price: Decimal::ZERO,
                        strategy: req.strategy.clone(),
                        reason: req.reason.clone(),
                        created_at_ms: ts,
                    });
                    self.save_wallet(wallet, &open_orders).await?;
                    self.repo
                        .upsert_order(&OrderRecord {
                            id: 0,
                            client_order_id: req.client_order_id.clone(),
                            exchange_order_id: oid.clone(),
                            symbol: req.symbol,
                            side: order_side,
                            order_type: "LIMIT".to_string(),
                            price: lim_px,
                            signal_price: mark_price,
                            quantity: qty.min(pos.qty),
                            filled_qty: Decimal::ZERO,
                            sl_price: Decimal::ZERO,
                            tp_price: Decimal::ZERO,
                            meta_json: "{}".to_string(),
                            status: "OPEN".to_string(),
                            reduce_only: true,
                            strategy: req.strategy,
                            reason: req.reason,
                            mode: "PAPER".to_string(),
                            created_at_ms: ts,
                            updated_at_ms: ts,
                        })
                        .await?;
                    return Ok(OrderResult {
                        ok: true,
                        order_id: oid,
                        client_order_id: req.client_order_id,
                        status: "OPEN".to_string(),
                        fill_price: lim_px,
                        filled_qty: Decimal::ZERO,
                        error_message: String::new(),
                    });
                }
            }

            let fill_px = round_tick(
                Self::apply_slip(mark_price, &pos.side, false, rp.slippage_rate),
                rules.tick_size,
            );
            let ratio = if pos.qty > Decimal::ZERO {
                (qty / pos.qty).min(Decimal::ONE)
            } else {
                Decimal::ONE
            };
            let res = self
                .fill_close_position_inner(
                    &mut wallet,
                    pos,
                    fill_px,
                    ratio,
                    &req.reason,
                    &req.client_order_id,
                    "TAKER",
                )
                .await?;
            self.save_wallet(wallet, &open_orders).await?;
            return Ok(res);
        }

        let pos_side = Self::side_to_pos(&order_side);
        let check_px = if order_type == "LIMIT" {
            round_tick(req.price.unwrap_or(mark_price), rules.tick_size)
        } else {
            mark_price
        };
        if check_px * qty < rules.min_notional.max(dec!(10)) {
            return Ok(OrderResult {
                ok: false,
                order_id: String::new(),
                client_order_id: req.client_order_id,
                status: "FAILED".to_string(),
                fill_price: Decimal::ZERO,
                filled_qty: Decimal::ZERO,
                error_message: "名义金额低于最小限制 10 USDT".to_string(),
            });
        }

        if order_type == "LIMIT" {
            let lim_px = check_px;
            let marketable = (pos_side == "LONG" && mark_price <= lim_px)
                || (pos_side == "SHORT" && mark_price >= lim_px);
            if !marketable {
                let ts = now_ms();
                let oid = format!("PL{ts}");
                open_orders.push(PaperOpenOrder {
                    order_id: oid.clone(),
                    client_order_id: req.client_order_id.clone(),
                    symbol: req.symbol.clone(),
                    side: order_side.clone(),
                    order_type: "LIMIT".to_string(),
                    price: lim_px,
                    quantity: qty,
                    reduce_only: false,
                    sl_price: req.sl_price.unwrap_or(Decimal::ZERO),
                    tp_price: req.tp_price.unwrap_or(Decimal::ZERO),
                    strategy: req.strategy.clone(),
                    reason: req.reason.clone(),
                    created_at_ms: ts,
                });
                self.save_wallet(wallet, &open_orders).await?;
                self.repo
                    .upsert_order(&OrderRecord {
                        id: 0,
                        client_order_id: req.client_order_id.clone(),
                        exchange_order_id: oid.clone(),
                        symbol: req.symbol,
                        side: order_side,
                        order_type: "LIMIT".to_string(),
                        price: lim_px,
                        signal_price: mark_price,
                        quantity: qty,
                        filled_qty: Decimal::ZERO,
                        sl_price: req.sl_price.unwrap_or(Decimal::ZERO),
                        tp_price: req.tp_price.unwrap_or(Decimal::ZERO),
                        meta_json: req.meta.to_string(),
                        status: "OPEN".to_string(),
                        reduce_only: false,
                        strategy: req.strategy,
                        reason: req.reason,
                        mode: "PAPER".to_string(),
                        created_at_ms: ts,
                        updated_at_ms: ts,
                    })
                    .await?;
                return Ok(OrderResult {
                    ok: true,
                    order_id: oid,
                    client_order_id: req.client_order_id,
                    status: "OPEN".to_string(),
                    fill_price: lim_px,
                    filled_qty: Decimal::ZERO,
                    error_message: String::new(),
                });
            }
            let slipped = Self::apply_slip(mark_price, pos_side, true, rp.slippage_rate);
            let capped = if pos_side == "LONG" {
                lim_px.min(slipped)
            } else {
                lim_px.max(slipped)
            };
            let fill_px = round_tick(capped, rules.tick_size);
            let res = self
                .fill_open_position(&mut wallet, &req, fill_px, qty, "TAKER")
                .await?;
            self.save_wallet(wallet, &open_orders).await?;
            return Ok(res);
        }

        let fill_px = round_tick(
            Self::apply_slip(mark_price, pos_side, true, rp.slippage_rate),
            rules.tick_size,
        );
        let res = self
            .fill_open_position(&mut wallet, &req, fill_px, qty, "TAKER")
            .await?;
        self.save_wallet(wallet, &open_orders).await?;
        Ok(res)
    }

    async fn cancel_order(&self, _symbol: &str, order_id: &str) -> BotResult<bool> {
        let _guard = self.lock.lock().await;
        let (wallet, mut orders) = self.load_wallet().await?;
        let before = orders.len();
        let mut canceled_cid = None;
        orders.retain(|o| {
            let match_id = o.order_id == order_id || o.client_order_id == order_id;
            if match_id {
                canceled_cid = Some(o.client_order_id.clone());
            }
            !match_id
        });
        let changed = orders.len() < before;
        if changed {
            self.save_wallet(wallet, &orders).await?;
            if let Some(cid) = canceled_cid {
                if let Some(mut rec) = self.repo.get_order_by_client_id(&cid).await? {
                    rec.status = "CANCELED".to_string();
                    let _ = self.repo.upsert_order(&rec).await;
                }
            }
        }
        Ok(changed)
    }

    async fn cancel_all_orders(&self, symbol: Option<&str>) -> BotResult<i64> {
        let _guard = self.lock.lock().await;
        let (wallet, mut orders) = self.load_wallet().await?;
        let before = orders.len();
        if let Some(sym) = symbol.filter(|s| !s.trim().is_empty()) {
            let s = sym.to_ascii_uppercase();
            orders.retain(|o| o.symbol != s);
        } else {
            orders.clear();
        }
        let canceled = (before - orders.len()) as i64;
        self.save_wallet(wallet, &orders).await?;
        Ok(canceled)
    }

    async fn close_position(
        &self,
        symbol: &str,
        mark_price: Decimal,
        reason: &str,
        close_ratio: Decimal,
    ) -> BotResult<OrderResult> {
        let _guard = self.lock.lock().await;
        let Some(pos) = self.repo.get_position("PAPER", symbol).await? else {
            return Ok(OrderResult {
                ok: false,
                order_id: String::new(),
                client_order_id: String::new(),
                status: "FAILED".to_string(),
                fill_price: Decimal::ZERO,
                filled_qty: Decimal::ZERO,
                error_message: format!("无持仓: {symbol}"),
            });
        };
        let rp = self.rp();
        let (mut wallet, orders) = self.load_wallet().await?;
        let fill_px = Self::apply_slip(mark_price, &pos.side, false, rp.slippage_rate);
        let cid = crate::broker::gen_client_order_id(&pos.strategy, "cls");
        let res = self
            .fill_close_position_inner(
                &mut wallet,
                pos,
                fill_px,
                close_ratio,
                reason,
                &cid,
                "TAKER",
            )
            .await?;
        self.save_wallet(wallet, &orders).await?;
        Ok(res)
    }

    async fn close_all_positions(
        &self,
        price_map: &HashMap<String, Decimal>,
        reason: &str,
    ) -> BotResult<i64> {
        let positions = self.repo.get_positions("PAPER").await?;
        let mut closed = 0_i64;
        for p in positions {
            let px = price_map
                .get(&p.symbol)
                .copied()
                .filter(|&v| v > Decimal::ZERO)
                .unwrap_or(p.entry_price);
            if self
                .close_position(&p.symbol, px, reason, Decimal::ONE)
                .await?
                .ok
            {
                closed += 1;
            }
        }
        Ok(closed)
    }

    async fn fetch_account_snapshot(
        &self,
        price_map: &HashMap<String, Decimal>,
        _force: bool,
    ) -> BotResult<AccountSnapshot> {
        let rp = self.rp();
        let (wallet, open_orders_raw) = self.load_wallet().await?;
        let pos_records = self.repo.get_positions("PAPER").await?;

        let mut used_margin = Decimal::ZERO;
        let mut unrealized = Decimal::ZERO;
        let mut pos_dtos = Vec::with_capacity(pos_records.len());

        for p in pos_records {
            let mark = price_map
                .get(&p.symbol)
                .copied()
                .filter(|&v| v > Decimal::ZERO)
                .unwrap_or(p.entry_price);
            let upnl = if p.side == "LONG" {
                (mark - p.entry_price) * p.qty
            } else {
                (p.entry_price - mark) * p.qty
            };
            let notional = mark * p.qty;
            let roe = if p.margin > Decimal::ZERO {
                upnl / p.margin * dec!(100)
            } else {
                Decimal::ZERO
            };
            used_margin += p.margin;
            unrealized += upnl;
            pos_dtos.push(PositionDto {
                symbol: p.symbol,
                side: p.side.clone(),
                leverage: p.leverage,
                quantity: dec_to_f64(p.qty),
                entry_price: dec_to_f64(p.entry_price),
                mark_price: dec_to_f64(mark),
                liquidation_price: dec_to_f64(Self::liq_price(p.entry_price, &p.side, p.leverage)),
                margin: dec_to_f64(p.margin),
                notional: dec_to_f64(notional),
                unrealized_pnl: dec_to_f64(upnl),
                roe_pct: dec_to_f64(roe),
                stop_loss: (p.stop_loss > Decimal::ZERO).then(|| dec_to_f64(p.stop_loss)),
                take_profit: (p.take_profit > Decimal::ZERO).then(|| dec_to_f64(p.take_profit)),
                strategy: p.strategy,
                opened_at_ts: p.opened_at_ms,
            });
        }

        let mut frozen_margin = Decimal::ZERO;
        let mut ord_dtos = Vec::with_capacity(open_orders_raw.len());
        for o in open_orders_raw {
            if !o.reduce_only {
                let n = o.price * o.quantity;
                frozen_margin += n / Decimal::from(rp.leverage) + n * rp.fee_rate;
            }
            ord_dtos.push(OrderDto {
                order_id: o.order_id,
                client_order_id: o.client_order_id,
                symbol: o.symbol,
                side: o.side,
                order_type: o.order_type,
                price: dec_to_f64(o.price),
                quantity: dec_to_f64(o.quantity),
                filled_qty: 0.0,
                status: "OPEN".to_string(),
                reduce_only: o.reduce_only,
                strategy: o.strategy,
                created_at_ts: o.created_at_ms,
                updated_at_ts: o.created_at_ms,
            });
        }

        let avail = (wallet - used_margin - frozen_margin).max(Decimal::ZERO);
        let equity = wallet + unrealized;

        Ok(AccountSnapshot {
            balance: AccountBalanceDto {
                wallet_balance: dec_to_f64(wallet),
                available_balance: dec_to_f64(avail),
                used_margin: dec_to_f64(used_margin),
                unrealized_pnl: dec_to_f64(unrealized),
                total_equity: dec_to_f64(equity),
                today_pnl: 0.0,
            },
            positions: pos_dtos,
            open_orders: ord_dtos,
        })
    }

    async fn set_protection_orders(
        &self,
        symbol: &str,
        _pos_side: &str,
        _qty: Decimal,
        stop_loss: Option<Decimal>,
        take_profit: Option<Decimal>,
        _old_stop_order_id: &str,
        _old_tp_order_id: &str,
    ) -> BotResult<ProtectionResult> {
        let Some(mut pos) = self.repo.get_position("PAPER", symbol).await? else {
            return Ok(ProtectionResult {
                ok: false,
                stop_order_id: String::new(),
                tp_order_id: String::new(),
                error_message: format!("无持仓: {symbol}"),
            });
        };
        if let Some(sl) = stop_loss {
            if sl <= Decimal::ZERO {
                pos.stop_loss = Decimal::ZERO;
                pos.stop_order_id.clear();
            } else {
                pos.stop_loss = sl;
                pos.stop_order_id = "PAPER-SL".to_string();
            }
        }
        if let Some(tp) = take_profit {
            if tp <= Decimal::ZERO {
                pos.take_profit = Decimal::ZERO;
                pos.take_profit_order_id.clear();
            } else {
                pos.take_profit = tp;
                pos.take_profit_order_id = "PAPER-TP".to_string();
            }
        }
        pos.updated_at_ms = now_ms();
        self.repo.upsert_position(&pos).await?;
        Ok(ProtectionResult {
            ok: true,
            stop_order_id: pos.stop_order_id,
            tp_order_id: pos.take_profit_order_id,
            error_message: String::new(),
        })
    }

    async fn fetch_order_by_client_id(
        &self,
        _symbol: &str,
        client_order_id: &str,
    ) -> BotResult<Option<Value>> {
        let rec = self.repo.get_order_by_client_id(client_order_id).await?;
        Ok(rec.map(|r| {
            json!({
                "orderId": r.exchange_order_id,
                "clientOrderId": r.client_order_id,
                "status": r.status,
                "executedQty": format_decimal_norm(r.filled_qty),
                "avgPrice": format_decimal_norm(r.price),
            })
        }))
    }

    async fn fetch_open_algo_orders(&self, _symbol: Option<&str>) -> BotResult<Vec<Value>> {
        Ok(Vec::new())
    }

    async fn cancel_algo_order(&self, _symbol: &str, _algo_id: &str) -> BotResult<bool> {
        Ok(true)
    }

    async fn cancel_all_algo_orders(&self, _symbol: &str) -> BotResult<bool> {
        Ok(true)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use crate::rate_limiter::BinanceRateLimiter;

    #[tokio::test]
    async fn paper_reduce_only_enforces_direction_and_limit_book() {
        let repo = SqliteRepository::connect_in_memory().await.unwrap();
        let rest =
            Arc::new(BinanceRestClient::new("PAPER", None, BinanceRateLimiter::default()).unwrap());
        let broker = PaperBroker::new(repo.clone(), rest, 500.0, 3, 0.0005, 0.0008);

        let open_res = broker
            .place_order(
                OrderRequest {
                    client_order_id: "test_open_1".to_string(),
                    symbol: "ETHUSDT".to_string(),
                    side: "BUY".to_string(),
                    order_type: "MARKET".to_string(),
                    quantity: dec!(0.1),
                    price: None,
                    signal_price: Some(dec!(3000)),
                    sl_price: Some(dec!(2900)),
                    tp_price: Some(dec!(3300)),
                    reduce_only: false,
                    strategy: "manual".to_string(),
                    reason: "test".to_string(),
                    meta: json!({}),
                },
                dec!(3000),
            )
            .await
            .unwrap();
        assert!(open_res.ok);

        // Same-direction reduceOnly must be rejected
        let bad = broker
            .place_order(
                OrderRequest {
                    client_order_id: "test_bad_ro".to_string(),
                    symbol: "ETHUSDT".to_string(),
                    side: "BUY".to_string(),
                    order_type: "MARKET".to_string(),
                    quantity: dec!(0.05),
                    price: None,
                    signal_price: None,
                    sl_price: None,
                    tp_price: None,
                    reduce_only: true,
                    strategy: "manual".to_string(),
                    reason: "bad".to_string(),
                    meta: json!({}),
                },
                dec!(3000),
            )
            .await
            .unwrap();
        assert!(!bad.ok);

        // Non-marketable reduceOnly LIMIT must rest in book, NOT instant-fill
        let ro_lim = broker
            .place_order(
                OrderRequest {
                    client_order_id: "test_ro_lim".to_string(),
                    symbol: "ETHUSDT".to_string(),
                    side: "SELL".to_string(),
                    order_type: "LIMIT".to_string(),
                    quantity: dec!(0.05),
                    price: Some(dec!(3200)),
                    signal_price: None,
                    sl_price: None,
                    tp_price: None,
                    reduce_only: true,
                    strategy: "manual".to_string(),
                    reason: "tp".to_string(),
                    meta: json!({}),
                },
                dec!(3000),
            )
            .await
            .unwrap();
        assert!(ro_lim.ok);
        assert_eq!(ro_lim.status, "OPEN");

        // Trigger limit fill at 3210
        let mut pmap = HashMap::new();
        pmap.insert("ETHUSDT".to_string(), dec!(3210));
        let filled = broker.check_pending_orders(&pmap, true, 3).await.unwrap();
        assert_eq!(filled.len(), 1);
    }
}
