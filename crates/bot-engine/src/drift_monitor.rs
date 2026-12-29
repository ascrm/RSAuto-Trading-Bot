use bot_bus::{BusAdapter, PUB_RISK, SNAP_DRIFT};
use bot_storage::{now_ms, SqliteRepository};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::RwLock;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriftBaseline {
    pub expectancy_r: f64,
    pub std_r: f64,
    pub max_consecutive_losses: i64,
    pub assumed_slippage_rate: f64,
    pub profit_factor: f64,
}

impl Default for DriftBaseline {
    fn default() -> Self {
        Self {
            expectancy_r: 0.15,
            std_r: 1.2,
            max_consecutive_losses: 7,
            assumed_slippage_rate: 0.0010,
            profit_factor: 1.2,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriftState {
    pub level: String,
    pub risk_scale: f64,
    pub strategy: String,
    pub mode: String,
    pub triggers: Vec<String>,
    pub metrics: Value,
    pub baseline: DriftBaseline,
    pub updated_at_ts: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub l2_streak_losses: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reset_at_ts: Option<i64>,
}

impl DriftState {
    pub fn normal(
        mode: &str,
        strategy: &str,
        baseline: DriftBaseline,
        reset_at: Option<i64>,
    ) -> Self {
        Self {
            level: "NORMAL".to_string(),
            risk_scale: 1.0,
            strategy: strategy.to_string(),
            mode: mode.to_string(),
            triggers: Vec::new(),
            metrics: json!({}),
            baseline,
            updated_at_ts: now_ms(),
            l2_streak_losses: None,
            reset_at_ts: reset_at,
        }
    }
}

#[derive(Clone)]
pub struct PerformanceDriftMonitor {
    repo: SqliteRepository,
    bus: Arc<dyn BusAdapter>,
    mode: String,
    strategy: String,
    state: Arc<RwLock<DriftState>>,
}

impl PerformanceDriftMonitor {
    pub async fn new(
        repo: SqliteRepository,
        bus: Arc<dyn BusAdapter>,
        mode: String,
        strategy: String,
        baseline: DriftBaseline,
    ) -> Self {
        let key = format!("drift_state:{mode}:{strategy}");
        let loaded = repo
            .get_kv(&key)
            .await
            .ok()
            .flatten()
            .and_then(|v| serde_json::from_value::<DriftState>(v).ok())
            .filter(|s| s.mode == mode);
        let init_state =
            loaded.unwrap_or_else(|| DriftState::normal(&mode, &strategy, baseline, None));
        let me = Self {
            repo,
            bus,
            mode,
            strategy,
            state: Arc::new(RwLock::new(init_state)),
        };
        me.persist_and_publish().await;
        me
    }

    pub fn mode(&self) -> &str {
        &self.mode
    }

    pub async fn state(&self) -> DriftState {
        self.state.read().await.clone()
    }

    pub async fn risk_scale(&self) -> f64 {
        self.state.read().await.risk_scale
    }

    pub async fn set_baseline(&self, baseline: DriftBaseline) {
        {
            let mut g = self.state.write().await;
            g.baseline = baseline;
            g.level = "NORMAL".to_string();
            g.risk_scale = 1.0;
            g.triggers.clear();
            g.l2_streak_losses = None;
            g.reset_at_ts = Some(now_ms());
            g.updated_at_ts = now_ms();
        }
        self.persist_and_publish().await;
    }

    pub async fn reset(&self) -> DriftState {
        let b = self.state.read().await.baseline.clone();
        let next = DriftState::normal(&self.mode, &self.strategy, b, Some(now_ms()));
        *self.state.write().await = next.clone();
        self.persist_and_publish().await;
        next
    }

    async fn persist_and_publish(&self) {
        let st = self.state.read().await.clone();
        let key = format!("drift_state:{}:{}", self.mode, self.strategy);
        if let Ok(v) = serde_json::to_value(&st) {
            let _ = self.repo.set_kv(&key, &v).await;
            self.bus.set_snapshot(SNAP_DRIFT, v).await;
        }
    }

    pub fn spawn(self, cancel: CancellationToken) {
        tokio::spawn(async move {
            let mut iv = tokio::time::interval(Duration::from_secs(300));
            iv.tick().await;
            loop {
                tokio::select! {
                    _ = cancel.cancelled() => break,
                    _ = iv.tick() => {
                        let _ = self.evaluate_once().await;
                    }
                }
            }
        });
    }

    pub async fn evaluate_once(&self) -> DriftState {
        let (baseline, reset_at, prev_level, prev_l2_streak) = {
            let g = self.state.read().await;
            (
                g.baseline.clone(),
                g.reset_at_ts.unwrap_or(0),
                g.level.clone(),
                g.l2_streak_losses,
            )
        };

        let trades = self
            .repo
            .get_recent_closed_pnls_after(&self.mode, &self.strategy, reset_at, 40)
            .await
            .unwrap_or_default();
        let slips = self
            .repo
            .get_recent_market_slippages(&self.mode, &self.strategy, 10)
            .await
            .unwrap_or_default();
        let eq_base = self
            .repo
            .latest_equity_value(&self.mode)
            .await
            .ok()
            .flatten()
            .unwrap_or(500.0)
            .max(100.0);

        let avg_slip = if slips.is_empty() {
            0.0
        } else {
            slips.iter().sum::<f64>() / slips.len() as f64
        };

        // Consecutive losses (newest first)
        let mut consec_losses = 0_i64;
        for t in &trades {
            if t["netPnl"].as_f64().unwrap_or(0.0) < 0.0 {
                consec_losses += 1;
            } else {
                break;
            }
        }

        let calc_pf = |slice: &[Value]| -> f64 {
            let gw: f64 = slice
                .iter()
                .map(|t| t["netPnl"].as_f64().unwrap_or(0.0))
                .filter(|&x| x > 0.0)
                .sum();
            let gl: f64 = slice
                .iter()
                .map(|t| t["netPnl"].as_f64().unwrap_or(0.0))
                .filter(|&x| x < 0.0)
                .sum::<f64>()
                .abs();
            if gl > 0.0 {
                gw / gl
            } else if gw > 0.0 {
                9.99
            } else {
                1.0
            }
        };
        let pf_15 = calc_pf(&trades[..trades.len().min(15)]);
        let pf_20 = calc_pf(&trades[..trades.len().min(20)]);

        // Approx R sequence oldest -> newest
        let mut r_vals: Vec<f64> = trades
            .iter()
            .rev()
            .map(|t| {
                let net = t["netPnl"].as_f64().unwrap_or(0.0);
                let not = t["notional"].as_f64().unwrap_or(0.0);
                let risk_est = (not * 0.025).max(1.0);
                net / risk_est
            })
            .collect();

        // One-sided Page-Hinkley downward drift (P1-01)
        let delta = (baseline.expectancy_r - 0.15).max(0.0);
        let mut ph_sum = 0.0_f64;
        let mut ph_max = 0.0_f64;
        let mut ph_stat = 0.0_f64;
        for &r in &r_vals {
            ph_sum += baseline.expectancy_r - r - delta;
            ph_max = ph_max.max(ph_sum);
            ph_stat = ph_stat.max(ph_sum);
        }

        // Strategy drawdown vs real account equity base
        let mut cum = 0.0_f64;
        let mut peak = 0.0_f64;
        let mut max_dd_pct = 0.0_f64;
        for t in trades.iter().rev() {
            cum += t["netPnl"].as_f64().unwrap_or(0.0);
            peak = peak.max(cum);
            let dd = (peak - cum) / eq_base * 100.0;
            max_dd_pct = max_dd_pct.max(dd);
        }

        // One-sided t-stat on recent 30 trades
        let n_r = r_vals.len();
        if n_r > 30 {
            r_vals = r_vals[n_r - 30..].to_vec();
        }
        let n_t = r_vals.len();
        let avg_r = if n_t > 0 {
            r_vals.iter().sum::<f64>() / n_t as f64
        } else {
            0.0
        };
        let t_stat = if n_t >= 20 {
            let var = r_vals.iter().map(|r| (r - avg_r).powi(2)).sum::<f64>() / (n_t - 1) as f64;
            let std = var.sqrt();
            if std > 1e-9 {
                avg_r / (std / (n_t as f64).sqrt())
            } else {
                0.0
            }
        } else {
            0.0
        };
        // Normal approx threshold for one-sided p < 0.05 is t < -1.729 (df~19..29)
        let sig_neg = n_t >= 20 && avg_r < 0.0 && t_stat < -1.729;

        let mut triggers = Vec::new();
        let mut new_level = "NORMAL".to_string();
        let mut risk_scale = 1.0_f64;
        let mut l2_streak = prev_l2_streak;

        let l1_mcl = (1.1 * baseline.max_consecutive_losses as f64).ceil() as i64;
        let l2_mcl = (1.4 * baseline.max_consecutive_losses as f64).ceil() as i64;

        let hit_l3 = max_dd_pct > 15.0
            || sig_neg
            || (prev_level == "REDUCED_RISK"
                && prev_l2_streak.is_some_and(|s| consec_losses >= s + 3));
        let hit_l2 = (trades.len() >= 8 && pf_20 < 0.70)
            || consec_losses >= l2_mcl
            || (trades.len() >= 10 && ph_stat >= 4.5)
            || max_dd_pct > 12.0;
        let hit_l1 = (slips.len() >= 3 && avg_slip > 1.8 * baseline.assumed_slippage_rate)
            || consec_losses >= l1_mcl
            || (trades.len() >= 8 && pf_15 < 0.85);

        if prev_level == "PAUSED" || hit_l3 {
            new_level = "PAUSED".to_string();
            risk_scale = 0.0;
            if max_dd_pct > 15.0 {
                triggers.push(format!("策略回撤 {max_dd_pct:.2}% > 15%"));
            }
            if sig_neg {
                triggers.push(format!("近 {n_t} 笔显著负期望 (t={t_stat:.2})"));
            }
            if prev_level == "REDUCED_RISK"
                && prev_l2_streak.is_some_and(|s| consec_losses >= s + 3)
            {
                triggers.push(format!("降仓后连亏扩大至 {consec_losses} 笔"));
            }
        } else if prev_level == "REDUCED_RISK" || hit_l2 {
            new_level = "REDUCED_RISK".to_string();
            risk_scale = 0.5;
            if l2_streak.is_none() {
                l2_streak = Some(consec_losses);
            }
            if trades.len() >= 8 && pf_20 < 0.70 {
                triggers.push(format!("近20笔PF {pf_20:.2} < 0.70"));
            }
            if consec_losses >= l2_mcl {
                triggers.push(format!("连亏 {consec_losses} >= {l2_mcl}"));
            }
            if trades.len() >= 10 && ph_stat >= 4.5 {
                triggers.push(format!("Page-Hinkley {ph_stat:.2} >= 4.5"));
            }
            if max_dd_pct > 12.0 {
                triggers.push(format!("策略回撤 {max_dd_pct:.2}% > 12%"));
            }
        } else if hit_l1 {
            new_level = "WARN".to_string();
            risk_scale = 1.0;
            if slips.len() >= 3 && avg_slip > 1.8 * baseline.assumed_slippage_rate {
                triggers.push(format!("实盘平均滑点 {:.4}% 超基线 1.8x", avg_slip * 100.0));
            }
            if consec_losses >= l1_mcl {
                triggers.push(format!("连亏 {consec_losses} >= {l1_mcl}"));
            }
            if trades.len() >= 8 && pf_15 < 0.85 {
                triggers.push(format!("近15笔PF {pf_15:.2} < 0.85"));
            }
        }

        let updated = DriftState {
            level: new_level.clone(),
            risk_scale,
            strategy: self.strategy.clone(),
            mode: self.mode.clone(),
            triggers: triggers.clone(),
            metrics: json!({
                "tradeCount": trades.len(),
                "avgSlippageRate": avg_slip,
                "consecLosses": consec_losses,
                "pf15": pf_15,
                "pf20": pf_20,
                "pageHinkley": ph_stat,
                "stratDdPct": max_dd_pct,
                "avgR": avg_r,
                "tStat": t_stat,
            }),
            baseline,
            updated_at_ts: now_ms(),
            l2_streak_losses: l2_streak,
            reset_at_ts: (reset_at > 0).then_some(reset_at),
        };
        *self.state.write().await = updated.clone();
        self.persist_and_publish().await;

        if new_level != prev_level && new_level != "NORMAL" {
            let (code, lvl) = match new_level.as_str() {
                "PAUSED" => ("DRIFT_L3_PAUSED", "CRITICAL"),
                "REDUCED_RISK" => ("DRIFT_L2_REDUCED", "CRITICAL"),
                _ => ("DRIFT_L1_WARN", "WARN"),
            };
            self.bus
                .publish(
                    PUB_RISK,
                    json!({
                        "code": code,
                        "level": lvl,
                        "message": format!("[{}] 策略退化监控 {}: {}", self.mode, new_level, triggers.join("; ")),
                        "ts": now_ms(),
                    }),
                )
                .await;
        }
        updated
    }
}
