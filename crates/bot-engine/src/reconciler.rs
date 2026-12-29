use crate::market_state::MarketState;
use crate::notifier::AlertNotifier;
use bot_bus::{BusAdapter, PUB_RISK};
use bot_domain::decimal_util::dec_to_f64;
use bot_exchange::ExecutionAdapter;
use bot_storage::{now_ms, SqliteRepository};
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde_json::json;
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};

pub struct PositionReconciler;

impl PositionReconciler {
    pub fn spawn(
        mode: String,
        broker: Arc<dyn ExecutionAdapter>,
        repo: SqliteRepository,
        bus: Arc<dyn BusAdapter>,
        market_state: MarketState,
        notifier: AlertNotifier,
        cancel: CancellationToken,
    ) {
        if mode == "PAPER" {
            return;
        }
        tokio::spawn(async move {
            let mut iv = tokio::time::interval(Duration::from_secs(30));
            iv.tick().await;
            loop {
                tokio::select! {
                    _ = cancel.cancelled() => break,
                    _ = iv.tick() => {
                        Self::reconcile_once(&mode, &broker, &repo, &bus, &market_state, &notifier).await;
                    }
                }
            }
        });
    }

    pub async fn reconcile_once(
        mode: &str,
        broker: &Arc<dyn ExecutionAdapter>,
        repo: &SqliteRepository,
        bus: &Arc<dyn BusAdapter>,
        market_state: &MarketState,
        notifier: &AlertNotifier,
    ) {
        let pmap = market_state.price_map().await;
        let Ok(snap) = broker.fetch_account_snapshot(&pmap, true).await else {
            return;
        };
        let open_algos = broker
            .fetch_open_algo_orders(None)
            .await
            .unwrap_or_default();
        let live_syms: HashSet<String> = snap.positions.iter().map(|p| p.symbol.clone()).collect();

        // 1. Clean up disappeared local positions
        if let Ok(local_positions) = repo.get_positions(mode).await {
            for lp in local_positions {
                if !live_syms.contains(&lp.symbol) {
                    warn!(symbol = %lp.symbol, "对账发现本地持仓在交易所已消失，执行清理");
                    let _ = repo.delete_position(mode, &lp.symbol).await;
                    let msg = format!(
                        "对账发现 {} 本地持仓已在交易所平仓/消失，已清理本地记录",
                        lp.symbol
                    );
                    bus.publish(
                        PUB_RISK,
                        json!({"code": "RECONCILE_DRIFT", "level": "WARN", "message": msg, "ts": now_ms()}),
                    )
                    .await;
                }
            }
        }

        // 2. Verify STOP_MARKET coverage sum(sl.qty) >= 0.99 * pos.qty (P1-03)
        for pos in &snap.positions {
            let mut sl_qty_sum = 0.0_f64;
            let mut has_close_pos = false;
            let mut existing_sl_ids = Vec::new();
            for oa in &open_algos {
                if oa["symbol"].as_str() != Some(pos.symbol.as_str()) {
                    continue;
                }
                let otype = oa["orderType"]
                    .as_str()
                    .or_else(|| oa["type"].as_str())
                    .unwrap_or("");
                if otype == "STOP_MARKET" {
                    let q = oa["quantity"]
                        .as_str()
                        .and_then(|s| s.parse::<f64>().ok())
                        .or_else(|| oa["quantity"].as_f64())
                        .unwrap_or(0.0);
                    sl_qty_sum += q;
                    if oa["closePosition"].as_bool().unwrap_or(false) {
                        has_close_pos = true;
                    }
                    if let Some(id) = oa["algoId"]
                        .as_i64()
                        .map(|i| i.to_string())
                        .or_else(|| oa["algoId"].as_str().map(|s| s.to_string()))
                    {
                        existing_sl_ids.push(id);
                    }
                }
            }

            if has_close_pos || sl_qty_sum >= pos.quantity * 0.99 {
                continue;
            }

            let mark = pmap
                .get(&pos.symbol)
                .copied()
                .map(dec_to_f64)
                .filter(|&v| v > 0.0)
                .unwrap_or(pos.mark_price);
            let fallback_sl = if pos.side == "LONG" {
                pos.entry_price.min(mark) * 0.97
            } else {
                pos.entry_price.max(mark) * 1.03
            };
            let target_sl = pos
                .stop_loss
                .filter(|&s| {
                    s > 0.0
                        && ((pos.side == "LONG" && s < mark * 0.999)
                            || (pos.side == "SHORT" && s > mark * 1.001))
                })
                .unwrap_or(fallback_sl);

            let qty_dec = Decimal::from_f64_retain(pos.quantity).unwrap_or(Decimal::ZERO);
            let sl_dec = Decimal::from_f64_retain(target_sl).unwrap_or(dec!(0));
            match broker
                .set_protection_orders(&pos.symbol, &pos.side, qty_dec, Some(sl_dec), None, "", "")
                .await
            {
                Ok(res) if res.ok => {
                    for old_id in existing_sl_ids {
                        if old_id != res.stop_order_id {
                            let _ = broker.cancel_algo_order(&pos.symbol, &old_id).await;
                        }
                    }
                    let msg = format!(
                        "对账发现 {} 裸露/覆盖不足，已补挂 STOP_MARKET @ {target_sl:.4}",
                        pos.symbol
                    );
                    info!("{msg}");
                    bus.publish(
                        PUB_RISK,
                        json!({"code": "NAKED_POSITION_PROTECTED", "level": "WARN", "message": msg, "ts": now_ms()}),
                    )
                    .await;
                    let _ = notifier.send("NAKED_POSITION_PROTECTED", &msg).await;
                }
                _ => {
                    let msg = format!(
                        "CRITICAL: 对账补挂 {} 止损保护单失败，请立即人工检查！",
                        pos.symbol
                    );
                    bus.publish(
                        PUB_RISK,
                        json!({"code": "NAKED_POSITION_PROTECTED", "level": "CRITICAL", "message": msg, "ts": now_ms()}),
                    )
                    .await;
                    let _ = notifier.send("NAKED_POSITION_FAILED", &msg).await;
                }
            }
        }

        // 3. Cancel orphan algo orders for symbols with no live position
        let mut orphan_syms = HashSet::new();
        for oa in &open_algos {
            if let Some(sym) = oa["symbol"].as_str() {
                if !live_syms.contains(sym) {
                    orphan_syms.insert(sym.to_string());
                }
            }
        }
        for sym in orphan_syms {
            let _ = broker.cancel_all_algo_orders(&sym).await;
        }
    }
}
