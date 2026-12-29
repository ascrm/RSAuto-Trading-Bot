use crate::market_state::MarketState;
use crate::notifier::AlertNotifier;
use bot_bus::{BusAdapter, PUB_RISK};
use bot_core::{evaluate_drawdown_guards, RiskState};
use bot_domain::config::BotConfig;
use bot_domain::decimal_util::dec_from_f64;
use bot_exchange::ExecutionAdapter;
use bot_storage::{now_ms, SqliteRepository};
use chrono::Utc;
use serde_json::json;
use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;
use tracing::{error, warn};

/// Handles 1s risk monitoring, zero-equity glitch protection (P0-02), and Kill Switch execution.
pub struct RiskMonitor {
    repo: SqliteRepository,
    bus: Arc<dyn BusAdapter>,
    market_state: MarketState,
    notifier: AlertNotifier,
    risk_state: Arc<RwLock<RiskState>>,
    zero_eq_strikes: AtomicI64,
    last_anomaly_alert_ms: AtomicI64,
    exchange_prot_breach: Arc<RwLock<HashMap<String, Instant>>>,
}

impl RiskMonitor {
    pub fn new(
        repo: SqliteRepository,
        bus: Arc<dyn BusAdapter>,
        market_state: MarketState,
        notifier: AlertNotifier,
        risk_state: Arc<RwLock<RiskState>>,
    ) -> Self {
        Self {
            repo,
            bus,
            market_state,
            notifier,
            risk_state,
            zero_eq_strikes: AtomicI64::new(0),
            last_anomaly_alert_ms: AtomicI64::new(0),
            exchange_prot_breach: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    /// Evaluates equity with P0-02 zero-equity glitch guard.
    /// Returns `Some(true)` if Kill Switch MUST trigger now.
    pub async fn evaluate_equity_guard(
        &self,
        broker: &Arc<dyn ExecutionAdapter>,
        cfg: &BotConfig,
        price_map: &HashMap<String, rust_decimal::Decimal>,
    ) -> Result<(f64, usize, bool), String> {
        let mut snap = broker
            .fetch_account_snapshot(price_map, false)
            .await
            .map_err(|e| e.to_string())?;
        let prev_peak = self.risk_state.read().await.peak_equity;
        let cur_eq = snap.balance.total_equity;

        // P0-02: Zero-equity glitch guard — invalidate cache & force-refresh after 1s delay
        if cur_eq <= 0.0 && (!snap.positions.is_empty() || prev_peak > 0.0) {
            broker.invalidate_cache();
            tokio::time::sleep(Duration::from_secs(1)).await;
            snap = broker
                .fetch_account_snapshot(price_map, true)
                .await
                .map_err(|e| e.to_string())?;
            let retry_eq = snap.balance.total_equity;
            if retry_eq <= 0.0 && !snap.positions.is_empty() {
                // Open positions exist while equity reports 0 -> data anomaly, NEVER liquidate!
                let now = now_ms();
                let last = self.last_anomaly_alert_ms.load(Ordering::Relaxed);
                if now - last > 60_000 {
                    self.last_anomaly_alert_ms.store(now, Ordering::Relaxed);
                    let msg = format!(
                        "数据异常：存在 {} 个持仓但交易所返回净值 <= 0，已拦截 Kill Switch 误全平",
                        snap.positions.len()
                    );
                    error!("{msg}");
                    self.bus
                        .publish(
                            PUB_RISK,
                            json!({"code": "EQUITY_DATA_ANOMALY", "level": "CRITICAL", "message": msg, "ts": now}),
                        )
                        .await;
                    let _ = self.notifier.send("EQUITY_DATA_ANOMALY", &msg).await;
                }
                return Ok((0.0, snap.positions.len(), false));
            }
            if retry_eq <= 0.0 && snap.positions.is_empty() {
                let strikes = self.zero_eq_strikes.fetch_add(1, Ordering::Relaxed) + 1;
                if strikes <= 2 {
                    return Ok((0.0, 0, false));
                }
            } else {
                self.zero_eq_strikes.store(0, Ordering::Relaxed);
            }
        } else {
            self.zero_eq_strikes.store(0, Ordering::Relaxed);
        }

        let eff_eq = snap.balance.total_equity;
        let pos_count = snap.positions.len();
        let today = Utc::now().format("%Y-%m-%d").to_string();
        let updated = {
            let cur = self.risk_state.read().await.clone();
            evaluate_drawdown_guards(cfg, &cur, eff_eq, &today)
        };
        let trigger_ks = updated.kill_switch_triggered;
        *self.risk_state.write().await = updated.clone();
        if let Ok(v) = serde_json::to_value(&updated) {
            let _ = self
                .repo
                .set_kv(&format!("risk_state:{}", broker.mode()), &v)
                .await;
        }

        // Track 2.5s grace period when live exchange native SL/TP order exists (P1-03)
        let mut breach_map = self.exchange_prot_breach.write().await;
        breach_map.retain(|sym, _| snap.positions.iter().any(|p| &p.symbol == sym));
        for p in &snap.positions {
            if let Some(sl) = p.stop_loss.filter(|&v| v > 0.0) {
                let hit = (p.side == "LONG" && p.mark_price <= sl)
                    || (p.side == "SHORT" && p.mark_price >= sl);
                if hit {
                    let started = breach_map
                        .entry(p.symbol.clone())
                        .or_insert_with(Instant::now);
                    if broker.mode() == "PAPER" || started.elapsed() >= Duration::from_millis(2500)
                    {
                        warn!(symbol = %p.symbol, mark = p.mark_price, sl, "保护单宽限期已过，执行兜底市价平仓");
                        let _ = broker
                            .close_position(
                                &p.symbol,
                                dec_from_f64(p.mark_price),
                                "兜底止损触发",
                                rust_decimal::Decimal::ONE,
                            )
                            .await;
                    }
                } else {
                    breach_map.remove(&p.symbol);
                }
            }
        }
        drop(breach_map);

        Ok((eff_eq, pos_count, trigger_ks))
    }

    pub async fn trigger_kill_switch(&self, broker: &Arc<dyn ExecutionAdapter>, reason: &str) {
        let pmap = self.market_state.price_map().await;
        let _ = broker.cancel_all_orders(None).await;
        let _ = broker.close_all_positions(&pmap, reason).await;
        {
            let mut g = self.risk_state.write().await;
            g.system_halted = true;
            g.kill_switch_triggered = false;
            g.halt_reason = reason.to_string();
            if let Ok(v) = serde_json::to_value(&*g) {
                let _ = self
                    .repo
                    .set_kv(&format!("risk_state:{}", broker.mode()), &v)
                    .await;
            }
        }
        let _ = self.repo.set_kv("engine_running", &json!(false)).await;
        self.bus
            .publish(
                PUB_RISK,
                json!({
                    "code": "KILL_SWITCH",
                    "level": "CRITICAL",
                    "message": format!("Kill Switch 熔断停机: {reason}"),
                    "ts": now_ms(),
                }),
            )
            .await;
        let _ = self.notifier.send("KILL_SWITCH", reason).await;
    }
}
