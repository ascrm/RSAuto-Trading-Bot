use crate::market_state::MarketState;
use bot_bus::{BusAdapter, PUB_RISK, SNAP_HEALTH};
use bot_exchange::BinanceRestClient;
use bot_storage::now_ms;
use serde_json::json;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;
use tokio_util::sync::CancellationToken;

#[derive(Clone)]
pub struct HealthMonitor {
    mode: Arc<RwLock<String>>,
    rest: Arc<RwLock<Arc<BinanceRestClient>>>,
    bus: Arc<dyn BusAdapter>,
    market_state: MarketState,
    #[allow(clippy::type_complexity)]
    metrics: Arc<RwLock<(Option<f64>, Option<f64>, Option<Instant>)>>,
}

impl HealthMonitor {
    pub fn new(
        mode: String,
        rest: Arc<BinanceRestClient>,
        bus: Arc<dyn BusAdapter>,
        market_state: MarketState,
    ) -> Self {
        Self {
            mode: Arc::new(RwLock::new(mode)),
            rest: Arc::new(RwLock::new(rest)),
            bus,
            market_state,
            metrics: Arc::new(RwLock::new((None, None, None))),
        }
    }

    pub async fn rebind(&self, mode: String, rest: Arc<BinanceRestClient>) {
        *self.mode.write().await = mode;
        *self.rest.write().await = rest;
    }

    pub fn spawn(&self, cancel: CancellationToken) {
        let me_hb = self.clone();
        let c1 = cancel.clone();
        tokio::spawn(async move {
            let mut iv = tokio::time::interval(Duration::from_secs(2));
            loop {
                tokio::select! {
                    _ = c1.cancelled() => break,
                    _ = iv.tick() => {
                        me_hb.publish_heartbeat().await;
                    }
                }
            }
        });

        let me_ts = self.clone();
        tokio::spawn(async move {
            let mut iv = tokio::time::interval(Duration::from_secs(30));
            loop {
                tokio::select! {
                    _ = cancel.cancelled() => break,
                    _ = iv.tick() => {
                        me_ts.check_time_drift().await;
                    }
                }
            }
        });
    }

    async fn publish_heartbeat(&self) {
        let now = now_ms();
        let mode = self.mode.read().await.clone();
        let (ws_spot, ws_fut, ws_priv, _s_ts, f_ts, _p_ts) = self.market_state.ws_snapshot().await;
        let (rtt, drift, mut disc_at) = *self.metrics.read().await;

        let status = if ws_fut == "connected" {
            disc_at = None;
            if f_ts > 0 && now - f_ts > 5000 {
                "STALE"
            } else {
                "OK"
            }
        } else {
            let at = disc_at.get_or_insert_with(Instant::now);
            if at.elapsed() < Duration::from_secs(3) {
                "STALE"
            } else {
                "DISCONNECTED"
            }
        };
        self.metrics.write().await.2 = disc_at;

        let snap = json!({
            "status": status,
            "mode": mode,
            "serverTs": now,
            "binanceRttMs": rtt,
            "clockDriftMs": drift,
            "wsSpot": ws_spot,
            "wsFutures": ws_fut,
            "wsPrivate": ws_priv,
            "engineAlive": true,
            "lastEngineHeartbeatTs": now,
        });
        self.bus.set_snapshot(SNAP_HEALTH, snap).await;
    }

    async fn check_time_drift(&self) {
        let rest = self.rest.read().await.clone();
        if let Ok((server_ms, rtt_ms)) = rest.fetch_server_time().await {
            let local_ms = now_ms();
            let drift = (server_ms as f64 - (local_ms as f64 - rtt_ms / 2.0)).round();
            let mut g = self.metrics.write().await;
            g.0 = Some((rtt_ms * 100.0).round() / 100.0);
            g.1 = Some(drift);
            drop(g);
            if drift.abs() > 500.0 {
                self.bus
                    .publish(
                        PUB_RISK,
                        json!({
                            "code": "CLOCK_DRIFT",
                            "level": "WARN",
                            "message": format!("本机与币安时钟偏移 {drift:+.0}ms，请校准系统时间"),
                            "ts": local_ms,
                        }),
                    )
                    .await;
            }
        }
    }
}
