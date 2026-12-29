use crate::drift_monitor::PerformanceDriftMonitor;
use crate::market_state::MarketState;
use crate::order_coordinator::OrderCoordinator;
use bot_core::{
    check_entry_risk, evaluate_s1_entry, evaluate_s1_trailing_sl, evaluate_s2a_entry,
    evaluate_s2b_entry, RiskState, S1Params, S2Params, StrategyPositionState,
};
use bot_domain::config::BotConfig;
use bot_domain::decimal_util::{dec_from_f64, dec_to_f64};
use bot_domain::{STRATEGY_S1_ID, STRATEGY_S2A_ID, STRATEGY_S2B_ID};
use bot_exchange::{gen_client_order_id, BinanceRestClient, ExecutionAdapter, OrderRequest};
use bot_storage::{now_ms, SqliteRepository};
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;
use tokio::sync::RwLock;
use tracing::{info, warn};

pub struct StrategyScanner {
    repo: SqliteRepository,
    market_state: MarketState,
    coordinator: OrderCoordinator,
    risk_state: Arc<RwLock<RiskState>>,
    cooldowns: Arc<RwLock<HashMap<String, i64>>>,
    last_s1_bar_key: AtomicI64,
    last_s2_bar_key: AtomicI64,
    last_scan_ts: AtomicI64,
}

impl StrategyScanner {
    pub fn new(
        repo: SqliteRepository,
        market_state: MarketState,
        coordinator: OrderCoordinator,
        risk_state: Arc<RwLock<RiskState>>,
        cooldowns: Arc<RwLock<HashMap<String, i64>>>,
    ) -> Self {
        Self {
            repo,
            market_state,
            coordinator,
            risk_state,
            cooldowns,
            last_s1_bar_key: AtomicI64::new(-1),
            last_s2_bar_key: AtomicI64::new(-1),
            last_scan_ts: AtomicI64::new(0),
        }
    }

    pub fn last_scan_ts(&self) -> i64 {
        self.last_scan_ts.load(Ordering::Relaxed)
    }

    /// Runs independent S1 trailing SL management even when strategy is paused or L3 (P1-03).
    pub async fn manage_s1_trailing_stops(
        &self,
        rest: &Arc<BinanceRestClient>,
        broker: &Arc<dyn ExecutionAdapter>,
        s1_params: &S1Params,
        s1_timeframe: &str,
    ) {
        let positions = match self.repo.get_positions(broker.mode()).await {
            Ok(p) => p,
            Err(_) => return,
        };
        for pos in positions {
            if pos.strategy != STRATEGY_S1_ID {
                continue;
            }
            let Ok(candles) = rest
                .fetch_klines(&pos.symbol, s1_timeframe, 250, "futures", None, None)
                .await
            else {
                continue;
            };
            if candles.len() < 220 {
                continue;
            }
            let state = StrategyPositionState {
                strategy: pos.strategy.clone(),
                side: pos.side.clone(),
                entry_price: dec_to_f64(pos.entry_price),
                stop_loss: dec_to_f64(pos.stop_loss),
                init_stop_loss: dec_to_f64(pos.init_stop_loss),
                take_profit: dec_to_f64(pos.take_profit),
                peak_price: dec_to_f64(pos.peak_price),
                trough_price: dec_to_f64(pos.trough_price),
                opened_at_ms: pos.opened_at_ms,
                partial_closed: pos.partial_closed,
                trailing_activated: pos.trailing_activated,
                trailing_activation: 0.0,
                trailing_callback_pct: 0.0,
                peak_oi: 0.0,
            };
            let dec = evaluate_s1_trailing_sl(&state, &candles, -2, None, s1_params);
            if dec.action == "UPDATE_SL" {
                if let Some(new_sl) = dec.new_sl {
                    let res = broker
                        .set_protection_orders(
                            &pos.symbol,
                            &pos.side,
                            pos.qty,
                            Some(dec_from_f64(new_sl)),
                            None,
                            &pos.stop_order_id,
                            &pos.take_profit_order_id,
                        )
                        .await;
                    if let Ok(pr) = res {
                        if pr.ok {
                            info!(symbol = %pos.symbol, new_sl, reason = %dec.reason, "S1 追踪止损已更新");
                        }
                    }
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn scan_once(
        &self,
        rest: &Arc<BinanceRestClient>,
        broker: &Arc<dyn ExecutionAdapter>,
        cfg: &BotConfig,
        s1_params: &S1Params,
        s1_timeframe: &str,
        s2_params: &S2Params,
        drift: &PerformanceDriftMonitor,
        running: bool,
        force: bool,
    ) {
        let now_sec = now_ms() / 1000;
        let s1_step = if s1_timeframe == "4h" { 14_400 } else { 3_600 };
        let s1_key = (now_sec - 15) / s1_step;
        let prev_s1 = self.last_s1_bar_key.load(Ordering::Relaxed);
        if force || s1_key > prev_s1 {
            self.last_s1_bar_key.store(s1_key, Ordering::Relaxed);
            // P1-03: always run trailing SL management regardless of running/L3 state
            self.manage_s1_trailing_stops(rest, broker, s1_params, s1_timeframe)
                .await;
            if running && cfg.enable_s1_donchian {
                let rs = self.risk_state.read().await.clone();
                if !rs.system_halted && !rs.daily_breaker_active {
                    self.scan_s1_pool(rest, broker, cfg, s1_params, s1_timeframe, drift)
                        .await;
                }
            }
        }

        let s2_key = (now_sec - 15) / 900;
        let prev_s2 = self.last_s2_bar_key.load(Ordering::Relaxed);
        if running
            && (cfg.enable_s2a_squeeze_long || cfg.enable_s2b_exhaustion_short)
            && (force || s2_key > prev_s2)
        {
            self.last_s2_bar_key.store(s2_key, Ordering::Relaxed);
            let rs = self.risk_state.read().await.clone();
            if !rs.system_halted && !rs.daily_breaker_active {
                self.scan_s2_pool(rest, broker, cfg, s2_params).await;
            }
        }
        self.last_scan_ts.store(now_ms(), Ordering::Relaxed);
    }

    async fn scan_s1_pool(
        &self,
        rest: &Arc<BinanceRestClient>,
        broker: &Arc<dyn ExecutionAdapter>,
        cfg: &BotConfig,
        s1_params: &S1Params,
        s1_timeframe: &str,
        drift: &PerformanceDriftMonitor,
    ) {
        let drift_scale = drift.risk_scale().await;
        if drift_scale <= 0.0 {
            return;
        }
        let mut pool: HashSet<String> = cfg.s1_pool.iter().cloned().collect();
        if cfg.include_watchlist_in_scan {
            for w in &cfg.watchlist {
                if w.market.eq_ignore_ascii_case("futures") {
                    pool.insert(w.symbol.to_ascii_uppercase());
                }
            }
        }
        let mut signals = Vec::new();
        for sym in pool {
            let Ok(candles) = rest
                .fetch_klines(&sym, s1_timeframe, 250, "futures", None, None)
                .await
            else {
                continue;
            };
            if candles.len() < s1_params.warmup_bars() + 5 {
                continue;
            }
            let sig = evaluate_s1_entry(&sym, &candles, cfg.s1_enable_short, -2, None, s1_params);
            if sig.action == "OPEN_LONG" || sig.action == "OPEN_SHORT" {
                let adx = sig.meta["adx14"].as_f64().unwrap_or(0.0);
                signals.push((adx, sym, sig));
            }
        }
        signals.sort_by(|a, b| {
            b.0.partial_cmp(&a.0)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.1.cmp(&b.1))
        });

        let mut scaled_cfg = cfg.clone();
        scaled_cfg.risk_per_trade_pct = (cfg.risk_per_trade_pct * drift_scale).max(0.2);
        scaled_cfg.max_notional_equity_ratio =
            (cfg.max_notional_equity_ratio * drift_scale).max(0.1);

        for (_adx, sym, sig) in signals {
            let _guard = self.coordinator.entry_lock.lock().await;
            let pmap = self.market_state.price_map().await;
            let Ok(snap) = broker.fetch_account_snapshot(&pmap, false).await else {
                break;
            };
            let open_syms: HashSet<String> =
                snap.positions.iter().map(|p| p.symbol.clone()).collect();
            let live_px = self
                .market_state
                .mark_price(&sym)
                .await
                .map(dec_to_f64)
                .filter(|&v| v > 0.0)
                .unwrap_or(sig.entry_price);
            let side = if sig.action == "OPEN_LONG" {
                "LONG"
            } else {
                "SHORT"
            };
            let sl_pct = (live_px - sig.stop_loss).abs() / live_px;
            if sl_pct > s1_params.max_sl_pct / 100.0
                || (side == "LONG" && sig.stop_loss >= live_px)
                || (side == "SHORT" && sig.stop_loss <= live_px)
            {
                continue;
            }
            let fm = self.market_state.funding_meta(&sym).await;
            let rs = self.risk_state.read().await.clone();
            let cds = self.cooldowns.read().await.clone();
            let sizing = check_entry_risk(
                &scaled_cfg,
                &rs,
                &open_syms,
                &sym,
                side,
                live_px,
                sig.stop_loss,
                snap.balance.total_equity,
                snap.balance.available_balance,
                now_ms(),
                "s1",
                &cds,
                fm.as_ref().map(|x| x.funding_rate),
                fm.as_ref().map(|x| x.next_funding_ms),
                -0.002,
            );
            if !sizing.ok {
                continue;
            }
            let qty = dec_to_f64(sizing.notional) / live_px;
            let req = OrderRequest {
                client_order_id: gen_client_order_id("s1", "ent"),
                symbol: sym.clone(),
                side: if side == "LONG" { "BUY" } else { "SELL" }.to_string(),
                order_type: "MARKET".to_string(),
                quantity: dec_from_f64(qty),
                price: None,
                signal_price: Some(dec_from_f64(live_px)),
                sl_price: Some(dec_from_f64(sig.stop_loss)),
                tp_price: None,
                reduce_only: false,
                strategy: STRATEGY_S1_ID.to_string(),
                reason: sig.reason,
                meta: sig.meta,
            };
            if let Err(e) = broker.place_order(req, dec_from_f64(live_px)).await {
                warn!(symbol = %sym, error = %e, "S1 自动开仓失败");
            }
        }
    }

    async fn scan_s2_pool(
        &self,
        rest: &Arc<BinanceRestClient>,
        broker: &Arc<dyn ExecutionAdapter>,
        cfg: &BotConfig,
        s2_params: &S2Params,
    ) {
        let Ok(syms) = rest.fetch_market_symbols("futures").await else {
            return;
        };
        let mut volatile: Vec<_> = syms
            .into_iter()
            .filter(|s| s.quote_volume_24h.unwrap_or(0.0) >= cfg.s2_min_quote_volume)
            .collect();
        volatile.sort_by(|a, b| {
            b.change_pct_24h
                .unwrap_or(0.0)
                .abs()
                .partial_cmp(&a.change_pct_24h.unwrap_or(0.0).abs())
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        for meta in volatile.into_iter().take(20) {
            let Ok(bars) = rest
                .fetch_klines(&meta.symbol, "15m", 110, "futures", None, None)
                .await
            else {
                continue;
            };
            if bars.len() < 100 {
                continue;
            }
            let oi_recs = rest
                .fetch_oi_hist(&meta.symbol, "5m", 30, None, None)
                .await
                .unwrap_or_default();
            let ratio_recs = rest
                .fetch_taker_ratio_hist(&meta.symbol, "5m", 12, None, None)
                .await
                .unwrap_or_default();
            let prem = rest.fetch_premium_index(&meta.symbol).await.ok();
            let funding_rate = prem.as_ref().map(|p| p.funding_rate).unwrap_or(0.0);
            let oi_vals: Vec<f64> = oi_recs.iter().map(|r| r.value).collect();
            let oi_ts: Vec<i64> = oi_recs.iter().map(|r| r.ts).collect();
            let r_vals: Vec<f64> = ratio_recs.iter().map(|r| r.ratio).collect();
            let r_ts: Vec<i64> = ratio_recs.iter().map(|r| r.ts).collect();

            let mut picked = None;
            if cfg.enable_s2a_squeeze_long {
                let d = evaluate_s2a_entry(
                    &meta.symbol,
                    &bars,
                    &oi_vals,
                    &r_vals,
                    funding_rate,
                    -2,
                    None,
                    Some(&oi_ts),
                    Some(&r_ts),
                    s2_params,
                    900_000,
                );
                if d.action == "OPEN_LONG" {
                    picked = Some(d);
                }
            }
            if picked.is_none() && cfg.enable_s2b_exhaustion_short {
                let d = evaluate_s2b_entry(
                    &meta.symbol,
                    &bars,
                    &oi_vals,
                    &r_vals,
                    funding_rate,
                    meta.change_pct_24h.unwrap_or(0.0),
                    meta.quote_volume_24h.unwrap_or(0.0),
                    -2,
                    None,
                    cfg.s2_min_quote_volume,
                    Some(&oi_ts),
                    Some(&r_ts),
                    s2_params,
                    900_000,
                );
                if d.action == "OPEN_SHORT" {
                    picked = Some(d);
                }
            }
            let Some(sig) = picked else {
                continue;
            };
            let _guard = self.coordinator.entry_lock.lock().await;
            let pmap = self.market_state.price_map().await;
            let Ok(snap) = broker.fetch_account_snapshot(&pmap, false).await else {
                break;
            };
            let open_syms: HashSet<String> =
                snap.positions.iter().map(|p| p.symbol.clone()).collect();
            let side = if sig.action == "OPEN_LONG" {
                "LONG"
            } else {
                "SHORT"
            };
            let grp = if sig.strategy == STRATEGY_S2B_ID {
                "s2b"
            } else {
                "s2a"
            };
            let rs = self.risk_state.read().await.clone();
            let cds = self.cooldowns.read().await.clone();
            let sizing = check_entry_risk(
                cfg,
                &rs,
                &open_syms,
                &meta.symbol,
                side,
                sig.entry_price,
                sig.stop_loss,
                snap.balance.total_equity,
                snap.balance.available_balance,
                now_ms(),
                grp,
                &cds,
                Some(funding_rate),
                prem.as_ref().map(|p| p.next_funding_ms),
                -0.002,
            );
            if !sizing.ok {
                continue;
            }
            let qty = dec_to_f64(sizing.notional) / sig.entry_price;
            let req = OrderRequest {
                client_order_id: gen_client_order_id(grp, "ent"),
                symbol: meta.symbol.clone(),
                side: if side == "LONG" { "BUY" } else { "SELL" }.to_string(),
                order_type: "MARKET".to_string(),
                quantity: dec_from_f64(qty),
                price: None,
                signal_price: Some(dec_from_f64(sig.entry_price)),
                sl_price: Some(dec_from_f64(sig.stop_loss)),
                tp_price: None,
                reduce_only: false,
                strategy: if sig.strategy == STRATEGY_S2B_ID {
                    STRATEGY_S2B_ID
                } else {
                    STRATEGY_S2A_ID
                }
                .to_string(),
                reason: sig.reason,
                meta: json!(sig.meta),
            };
            let _ = broker.place_order(req, dec_from_f64(sig.entry_price)).await;
        }
    }
}
