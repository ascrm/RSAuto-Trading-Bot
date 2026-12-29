use axum::extract::ws::{Message, WebSocket};
use bot_bus::{
    BusAdapter, PUB_ACCOUNT, PUB_BACKTEST, PUB_KLINE, PUB_LOG, PUB_OPTIMIZER, PUB_RISK, PUB_TICKER,
    SNAP_ACCOUNT, SNAP_HEALTH, SNAP_TICKERS,
};
use bot_storage::now_ms;
use dashmap::DashMap;
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{Mutex, Notify, RwLock};
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

pub const WS_QUEUE_CAP: usize = 256;

/// Dual-priority bounded queue per WebSocket client (P0-05):
/// `priority` queue is strictly drained before `market` queue so RISK_ALERT & PONG are never starved.
pub struct ClientQueues {
    priority: Mutex<VecDeque<Value>>,
    market: Mutex<VecDeque<Value>>,
    notify: Notify,
}

impl Default for ClientQueues {
    fn default() -> Self {
        Self::new()
    }
}

impl ClientQueues {
    pub fn new() -> Self {
        Self {
            priority: Mutex::new(VecDeque::with_capacity(64)),
            market: Mutex::new(VecDeque::with_capacity(64)),
            notify: Notify::new(),
        }
    }

    pub async fn push(&self, frame: Value, droppable: bool) {
        if !droppable {
            let mut q = self.priority.lock().await;
            if q.len() >= WS_QUEUE_CAP {
                // Evict oldest non-critical (prefer ACCOUNT_UPDATE over RISK_ALERT/PONG)
                if let Some(pos) = q
                    .iter()
                    .position(|v| v["type"].as_str() == Some("ACCOUNT_UPDATE"))
                {
                    q.remove(pos);
                } else if q.iter().any(|v| v["type"].as_str() == Some("RISK_ALERT")) {
                    // Preserve RISK_ALERT even under extreme pressure
                } else {
                    q.pop_front();
                }
            }
            q.push_back(frame);
        } else {
            let mut q = self.market.lock().await;
            if q.len() >= WS_QUEUE_CAP {
                q.pop_front();
            }
            q.push_back(frame);
        }
        self.notify.notify_one();
    }

    pub async fn pop_next(&self) -> Value {
        loop {
            if let Some(v) = self.priority.lock().await.pop_front() {
                return v;
            }
            if let Some(v) = self.market.lock().await.pop_front() {
                return v;
            }
            self.notify.notified().await;
        }
    }
}

struct ClientState {
    subs: RwLock<HashSet<String>>,
    queues: Arc<ClientQueues>,
}

/// Normalize legacy `kline:{SYM}:{interval}` / `ticker:{SYM}` channels to canonical market-prefixed form.
pub fn canonical_channel(raw: &str) -> String {
    let parts: Vec<&str> = raw.split(':').collect();
    if parts.len() == 3 && parts[0] == "kline" {
        return format!(
            "kline:futures:{}:{}",
            parts[1].to_ascii_uppercase(),
            parts[2]
        );
    }
    if parts.len() == 4 && parts[0] == "kline" {
        return format!(
            "kline:{}:{}:{}",
            parts[1].to_ascii_lowercase(),
            parts[2].to_ascii_uppercase(),
            parts[3]
        );
    }
    if parts.len() == 2 && parts[0] == "ticker" {
        return format!("ticker:futures:{}", parts[1].to_ascii_uppercase());
    }
    if parts.len() == 3 && parts[0] == "ticker" {
        return format!(
            "ticker:{}:{}",
            parts[1].to_ascii_lowercase(),
            parts[2].to_ascii_uppercase()
        );
    }
    raw.to_string()
}

pub struct WsHub {
    bus: Arc<dyn BusAdapter>,
    clients: Arc<DashMap<String, Arc<ClientState>>>,
    kline_refs: Arc<DashMap<String, usize>>,
    pending_unsubs: Arc<DashMap<String, JoinHandle<()>>>,
    pending_tickers: Arc<Mutex<HashMap<String, Value>>>,
}

impl WsHub {
    pub fn new(bus: Arc<dyn BusAdapter>) -> Arc<Self> {
        Arc::new(Self {
            bus,
            clients: Arc::new(DashMap::new()),
            kline_refs: Arc::new(DashMap::new()),
            pending_unsubs: Arc::new(DashMap::new()),
            pending_tickers: Arc::new(Mutex::new(HashMap::new())),
        })
    }

    pub fn spawn_fanout(self: &Arc<Self>, cancel: CancellationToken) {
        // Bus subscriber fan-out task
        let me = self.clone();
        let c1 = cancel.clone();
        tokio::spawn(async move {
            let sub = me.bus.subscribe(&[
                PUB_KLINE,
                PUB_TICKER,
                PUB_ACCOUNT,
                PUB_LOG,
                PUB_RISK,
                PUB_BACKTEST,
                PUB_OPTIMIZER,
            ]);
            loop {
                tokio::select! {
                    _ = c1.cancelled() => break,
                    (ch, payload) = sub.recv() => {
                        match ch.as_str() {
                            PUB_TICKER => {
                                let mkt = payload["market"].as_str().unwrap_or("futures");
                                let sym = payload["symbol"].as_str().unwrap_or("");
                                if !sym.is_empty() {
                                    me.pending_tickers.lock().await.insert(format!("{mkt}:{sym}"), payload);
                                }
                            }
                            PUB_KLINE => {
                                let mkt = payload["market"].as_str().unwrap_or("futures");
                                let sym = payload["symbol"].as_str().unwrap_or("");
                                let iv = payload["interval"].as_str().unwrap_or("15m");
                                let ch_full = format!("kline:{mkt}:{sym}:{iv}");
                                let ch_legacy = format!("kline:{sym}:{iv}");
                                let frame = json!({
                                    "type": "KLINE_UPDATE",
                                    "symbol": sym,
                                    "market": mkt,
                                    "interval": iv,
                                    "data": payload["data"],
                                });
                                me.broadcast_matching(&frame, true, |s| {
                                    s.contains(&ch_full) || (mkt == "futures" && s.contains(&ch_legacy))
                                }).await;
                            }
                            PUB_ACCOUNT => {
                                let frame = json!({"type": "ACCOUNT_UPDATE", "data": payload});
                                me.broadcast_matching(&frame, false, |s| s.contains("account")).await;
                            }
                            PUB_LOG => {
                                let frame = json!({"type": "STRATEGY_LOG", "data": payload});
                                me.broadcast_matching(&frame, true, |s| s.contains("logs")).await;
                            }
                            PUB_RISK => {
                                // Broadcast RISK_ALERT to ALL connected clients unconditionally
                                let frame = json!({"type": "RISK_ALERT", "data": payload});
                                me.broadcast_matching(&frame, false, |_| true).await;
                            }
                            PUB_BACKTEST => {
                                let frame = json!({"type": "BACKTEST_PROGRESS", "data": payload});
                                me.broadcast_matching(&frame, false, |s| s.contains("backtest")).await;
                            }
                            PUB_OPTIMIZER => {
                                let frame = json!({"type": "OPTIMIZER_PROGRESS", "data": payload});
                                me.broadcast_matching(&frame, false, |s| s.contains("optimizer")).await;
                            }
                            _ => {}
                        }
                    }
                }
            }
        });

        // 10 Hz ticker coalescer flush (every 100ms)
        let me_t = self.clone();
        tokio::spawn(async move {
            let mut iv = tokio::time::interval(Duration::from_millis(100));
            loop {
                tokio::select! {
                    _ = cancel.cancelled() => break,
                    _ = iv.tick() => {
                        let batch = {
                            let mut g = me_t.pending_tickers.lock().await;
                            if g.is_empty() {
                                continue;
                            }
                            std::mem::take(&mut *g)
                        };
                        for (key, payload) in batch {
                            let Some((mkt, sym)) = key.split_once(':') else {
                                continue;
                            };
                            let ch_full = format!("ticker:{mkt}:{sym}");
                            let ch_legacy = format!("ticker:{sym}");
                            let frame = json!({"type": "TICKER_UPDATE", "data": payload});
                            me_t.broadcast_matching(&frame, true, |s| {
                                s.contains(&ch_full) || (mkt == "futures" && s.contains(&ch_legacy))
                            }).await;
                        }
                    }
                }
            }
        });
    }

    async fn broadcast_matching<F>(&self, frame: &Value, droppable: bool, pred: F)
    where
        F: Fn(&HashSet<String>) -> bool,
    {
        let targets: Vec<Arc<ClientQueues>> = {
            let mut out = Vec::new();
            for e in self.clients.iter() {
                let subs = e.value().subs.read().await;
                if pred(&subs) {
                    out.push(e.value().queues.clone());
                }
            }
            out
        };
        for q in targets {
            q.push(frame.clone(), droppable).await;
        }
    }

    async fn on_kline_subscribe(self: &Arc<Self>, canon: &str) {
        if let Some((_, handle)) = self.pending_unsubs.remove(canon) {
            handle.abort();
        }
        let mut notify = false;
        self.kline_refs
            .entry(canon.to_string())
            .and_modify(|c| *c += 1)
            .or_insert_with(|| {
                notify = true;
                1
            });
        if notify {
            let parts: Vec<&str> = canon.split(':').collect();
            if parts.len() == 4 {
                let bus = self.bus.clone();
                let payload = json!({
                    "market": parts[1],
                    "symbol": parts[2],
                    "interval": parts[3],
                });
                tokio::spawn(async move {
                    let _ = bus.send_command("SUBSCRIBE_CHANNEL", payload, 3000).await;
                });
            }
        }
    }

    async fn on_kline_unsubscribe(self: &Arc<Self>, canon: &str) {
        let mut hit_zero = false;
        if let Some(mut entry) = self.kline_refs.get_mut(canon) {
            if *entry <= 1 {
                *entry = 0;
                hit_zero = true;
            } else {
                *entry -= 1;
            }
        }
        if hit_zero {
            self.kline_refs.remove(canon);
            let bus = self.bus.clone();
            let c_str = canon.to_string();
            let refs = self.kline_refs.clone();
            let pend = self.pending_unsubs.clone();
            // 30s delayed unsubscribe to avoid thrashing Binance WS on quick page switches
            let h = tokio::spawn(async move {
                tokio::time::sleep(Duration::from_secs(30)).await;
                pend.remove(&c_str);
                if refs.get(&c_str).is_some_and(|v| *v > 0) {
                    return;
                }
                let parts: Vec<&str> = c_str.split(':').collect();
                if parts.len() == 4 {
                    let _ = bus
                        .send_command(
                            "UNSUBSCRIBE_CHANNEL",
                            json!({
                                "market": parts[1],
                                "symbol": parts[2],
                                "interval": parts[3],
                            }),
                            3000,
                        )
                        .await;
                }
            });
            self.pending_unsubs.insert(canon.to_string(), h);
        }
    }

    pub async fn handle_socket(self: Arc<Self>, socket: WebSocket) {
        let client_id = Uuid::new_v4().simple().to_string();
        let state = Arc::new(ClientState {
            subs: RwLock::new(HashSet::new()),
            queues: Arc::new(ClientQueues::new()),
        });
        self.clients.insert(client_id.clone(), state.clone());

        let (mut sink, mut source) = socket.split();
        let q_writer = state.queues.clone();
        let writer = tokio::spawn(async move {
            loop {
                let frame = q_writer.pop_next().await;
                let text = frame.to_string();
                let res = tokio::time::timeout(
                    Duration::from_secs(2),
                    sink.send(Message::Text(text.into())),
                )
                .await;
                if !matches!(res, Ok(Ok(()))) {
                    break;
                }
            }
        });

        while let Some(Ok(msg)) = source.next().await {
            let Message::Text(raw) = msg else {
                continue;
            };
            let Ok(v) = serde_json::from_str::<Value>(&raw) else {
                continue;
            };
            let Some(mtype) = v["type"].as_str().map(|s| s.to_ascii_uppercase()) else {
                continue;
            };
            match mtype.as_str() {
                "PING" => {
                    let client_ts = v["ts"].as_i64().unwrap_or(0);
                    let now = now_ms();
                    let health = self.bus.get_snapshot(SNAP_HEALTH).await;
                    let hb = health
                        .as_ref()
                        .and_then(|h| h["lastEngineHeartbeatTs"].as_i64())
                        .unwrap_or(0);
                    let alive = hb > 0 && (now - hb) < 10_000;
                    let status = if alive {
                        health
                            .as_ref()
                            .and_then(|h| h["status"].as_str())
                            .unwrap_or("OK")
                    } else {
                        "DISCONNECTED"
                    };
                    state
                        .queues
                        .push(
                            json!({
                                "type": "PONG",
                                "ts": client_ts,
                                "serverTs": now,
                                "engineAlive": alive,
                                "healthStatus": status,
                            }),
                            false,
                        )
                        .await;
                }
                "SUBSCRIBE" => {
                    if let Some(arr) = v["channels"].as_array() {
                        for item in arr {
                            let Some(raw_ch) = item.as_str() else {
                                continue;
                            };
                            let canon = canonical_channel(raw_ch);
                            let is_new = {
                                let mut g = state.subs.write().await;
                                g.insert(raw_ch.to_string());
                                g.insert(canon.clone())
                            };
                            if canon == "account" {
                                if let Some(snap) = self.bus.get_snapshot(SNAP_ACCOUNT).await {
                                    state
                                        .queues
                                        .push(
                                            json!({"type": "ACCOUNT_UPDATE", "data": snap}),
                                            false,
                                        )
                                        .await;
                                }
                            } else if canon.starts_with("ticker:") {
                                let parts: Vec<&str> = canon.split(':').collect();
                                if parts.len() == 3 {
                                    let field = format!("{}:{}", parts[1], parts[2]);
                                    let mut snap =
                                        self.bus.get_hash_field(SNAP_TICKERS, &field).await;
                                    if snap.is_none() && parts[1] == "futures" {
                                        snap =
                                            self.bus.get_hash_field(SNAP_TICKERS, parts[2]).await;
                                    }
                                    if let Some(tk) = snap {
                                        state
                                            .queues
                                            .push(
                                                json!({"type": "TICKER_UPDATE", "data": tk}),
                                                true,
                                            )
                                            .await;
                                    }
                                }
                            } else if canon.starts_with("kline:") && is_new {
                                self.on_kline_subscribe(&canon).await;
                            }
                        }
                    }
                }
                "UNSUBSCRIBE" => {
                    if let Some(arr) = v["channels"].as_array() {
                        for item in arr {
                            let Some(raw_ch) = item.as_str() else {
                                continue;
                            };
                            let canon = canonical_channel(raw_ch);
                            let removed = {
                                let mut g = state.subs.write().await;
                                g.remove(raw_ch);
                                g.remove(&canon)
                            };
                            if canon.starts_with("kline:") && removed {
                                self.on_kline_unsubscribe(&canon).await;
                            }
                        }
                    }
                }
                _ => {}
            }
        }

        // Cleanup client & release kline refs
        writer.abort();
        if let Some((_, removed)) = self.clients.remove(&client_id) {
            let klines: Vec<String> = removed
                .subs
                .read()
                .await
                .iter()
                .filter(|s| s.starts_with("kline:") && s.split(':').count() == 4)
                .cloned()
                .collect();
            for k in klines {
                self.on_kline_unsubscribe(&k).await;
            }
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn ws_queue_preserves_risk_alert_and_pong_under_ticker_flood() {
        let q = ClientQueues::new();
        for i in 0..300 {
            q.push(json!({"type": "TICKER_UPDATE", "seq": i}), true)
                .await;
        }
        q.push(
            json!({"type": "RISK_ALERT", "data": {"code": "KILL_SWITCH", "level": "CRITICAL"}}),
            false,
        )
        .await;
        q.push(json!({"type": "PONG", "ts": 123}), false).await;

        let first = q.pop_next().await;
        let second = q.pop_next().await;
        let third = q.pop_next().await;
        assert_eq!(first["type"], "RISK_ALERT");
        assert_eq!(second["type"], "PONG");
        assert_eq!(third["type"], "TICKER_UPDATE");
    }
}
