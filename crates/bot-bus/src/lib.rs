use async_trait::async_trait;
use chrono::Utc;
use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::sync::Arc;
use tokio::sync::{mpsc, oneshot, Mutex, Notify};
use uuid::Uuid;

pub const PUB_KLINE: &str = "bot:pub:kline";
pub const PUB_TICKER: &str = "bot:pub:ticker";
pub const PUB_ACCOUNT: &str = "bot:pub:account";
pub const PUB_LOG: &str = "bot:pub:log";
pub const PUB_RISK: &str = "bot:pub:risk";
pub const PUB_BACKTEST: &str = "bot:pub:backtest";
pub const PUB_OPTIMIZER: &str = "bot:pub:optimizer";

pub const SNAP_ACCOUNT: &str = "bot:snap:account";
pub const SNAP_HEALTH: &str = "bot:snap:health";
pub const SNAP_TICKERS: &str = "bot:snap:tickers";
pub const SNAP_DRIFT: &str = "bot:snap:drift";

pub const PRIORITY_QUEUE_CAP: usize = 512;
pub const MARKET_QUEUE_CAP: usize = 256;

pub fn is_priority_channel(channel: &str) -> bool {
    matches!(
        channel,
        PUB_RISK | PUB_ACCOUNT | PUB_BACKTEST | PUB_OPTIMIZER
    )
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BusCommand {
    pub cmd_id: String,
    pub action: String,
    pub payload: Value,
    pub created_at_ms: i64,
    pub expires_at_ms: i64,
}

impl BusCommand {
    pub fn new(action: impl Into<String>, payload: Value, timeout_ms: i64) -> Self {
        let now = Utc::now().timestamp_millis();
        Self {
            cmd_id: Uuid::new_v4().simple().to_string(),
            action: action.into(),
            payload,
            created_at_ms: now,
            expires_at_ms: now + timeout_ms.max(0) + 2000,
        }
    }

    pub fn is_expired(&self) -> bool {
        self.expires_at_ms > 0 && Utc::now().timestamp_millis() > self.expires_at_ms
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BusReply {
    pub cmd_id: String,
    pub ok: bool,
    pub data: Value,
    pub error_code: String,
    pub error_message: String,
}

impl BusReply {
    pub fn ok(cmd_id: impl Into<String>, data: Value) -> Self {
        Self {
            cmd_id: cmd_id.into(),
            ok: true,
            data,
            error_code: String::new(),
            error_message: String::new(),
        }
    }

    pub fn err(cmd_id: impl Into<String>, code: impl Into<String>, msg: impl Into<String>) -> Self {
        Self {
            cmd_id: cmd_id.into(),
            ok: false,
            data: json!({}),
            error_code: code.into(),
            error_message: msg.into(),
        }
    }
}

/// Dual-queue subscriber handle that strictly prioritizes control/risk/account events over market floods.
pub struct DualQueueSubscriber {
    pub id: String,
    channels: Vec<String>,
    inner: Arc<SubscriberQueues>,
    registry: Arc<DashMap<String, SubscriberEntry>>,
}

struct SubscriberQueues {
    priority: Mutex<VecDeque<(String, Value)>>,
    market: Mutex<VecDeque<(String, Value)>>,
    notify: Notify,
}

struct SubscriberEntry {
    channels: Vec<String>,
    queues: Arc<SubscriberQueues>,
}

impl DualQueueSubscriber {
    pub async fn recv(&self) -> (String, Value) {
        loop {
            if let Some(item) = self.inner.priority.lock().await.pop_front() {
                return item;
            }
            if let Some(item) = self.inner.market.lock().await.pop_front() {
                return item;
            }
            self.inner.notify.notified().await;
        }
    }

    pub fn channels(&self) -> &[String] {
        &self.channels
    }
}

impl Drop for DualQueueSubscriber {
    fn drop(&mut self) {
        self.registry.remove(&self.id);
    }
}

#[async_trait]
pub trait BusAdapter: Send + Sync {
    async fn publish(&self, channel: &str, payload: Value);
    fn subscribe(&self, channels: &[&str]) -> DualQueueSubscriber;

    async fn set_snapshot(&self, key: &str, payload: Value);
    async fn get_snapshot(&self, key: &str) -> Option<Value>;

    async fn set_hash_field(&self, key: &str, field: &str, payload: Value);
    async fn get_hash_field(&self, key: &str, field: &str) -> Option<Value>;
    async fn get_all_hash(&self, key: &str) -> std::collections::HashMap<String, Value>;

    async fn send_command(&self, action: &str, payload: Value, timeout_ms: u64) -> BusReply;
    fn take_command_receiver(&self) -> Option<mpsc::Receiver<BusCommand>>;
    async fn reply_command(&self, reply: BusReply);
}

pub struct InMemoryBus {
    subscribers: Arc<DashMap<String, SubscriberEntry>>,
    snapshots: DashMap<String, Value>,
    hashes: DashMap<String, DashMap<String, Value>>,
    pending_replies: DashMap<String, oneshot::Sender<BusReply>>,
    cmd_tx: mpsc::Sender<BusCommand>,
    cmd_rx: std::sync::Mutex<Option<mpsc::Receiver<BusCommand>>>,
}

impl Default for InMemoryBus {
    fn default() -> Self {
        Self::new()
    }
}

impl InMemoryBus {
    pub fn new() -> Self {
        let (tx, rx) = mpsc::channel(256);
        Self {
            subscribers: Arc::new(DashMap::new()),
            snapshots: DashMap::new(),
            hashes: DashMap::new(),
            pending_replies: DashMap::new(),
            cmd_tx: tx,
            cmd_rx: std::sync::Mutex::new(Some(rx)),
        }
    }
}

#[async_trait]
impl BusAdapter for InMemoryBus {
    async fn publish(&self, channel: &str, payload: Value) {
        let targets: Vec<Arc<SubscriberQueues>> = self
            .subscribers
            .iter()
            .filter(|entry| entry.channels.iter().any(|c| c == channel))
            .map(|entry| entry.queues.clone())
            .collect();

        let high = is_priority_channel(channel);
        for q in targets {
            if high {
                let mut guard = q.priority.lock().await;
                if guard.len() >= PRIORITY_QUEUE_CAP {
                    guard.pop_front();
                }
                guard.push_back((channel.to_string(), payload.clone()));
            } else {
                let mut guard = q.market.lock().await;
                if guard.len() >= MARKET_QUEUE_CAP {
                    guard.pop_front();
                }
                guard.push_back((channel.to_string(), payload.clone()));
            }
            q.notify.notify_one();
        }
    }

    fn subscribe(&self, channels: &[&str]) -> DualQueueSubscriber {
        let id = Uuid::new_v4().simple().to_string();
        let chans: Vec<String> = channels.iter().map(|s| (*s).to_string()).collect();
        let queues = Arc::new(SubscriberQueues {
            priority: Mutex::new(VecDeque::with_capacity(64)),
            market: Mutex::new(VecDeque::with_capacity(64)),
            notify: Notify::new(),
        });
        self.subscribers.insert(
            id.clone(),
            SubscriberEntry {
                channels: chans.clone(),
                queues: queues.clone(),
            },
        );
        DualQueueSubscriber {
            id,
            channels: chans,
            inner: queues,
            registry: self.subscribers.clone(),
        }
    }

    async fn set_snapshot(&self, key: &str, payload: Value) {
        self.snapshots.insert(key.to_string(), payload);
    }

    async fn get_snapshot(&self, key: &str) -> Option<Value> {
        self.snapshots.get(key).map(|v| v.clone())
    }

    async fn set_hash_field(&self, key: &str, field: &str, payload: Value) {
        let inner = self.hashes.entry(key.to_string()).or_default();
        inner.insert(field.to_string(), payload);
    }

    async fn get_hash_field(&self, key: &str, field: &str) -> Option<Value> {
        self.hashes
            .get(key)
            .and_then(|m| m.get(field).map(|v| v.clone()))
    }

    async fn get_all_hash(&self, key: &str) -> std::collections::HashMap<String, Value> {
        let mut out = std::collections::HashMap::new();
        if let Some(m) = self.hashes.get(key) {
            for e in m.iter() {
                out.insert(e.key().clone(), e.value().clone());
            }
        }
        out
    }

    async fn send_command(&self, action: &str, payload: Value, timeout_ms: u64) -> BusReply {
        let cmd = BusCommand::new(action, payload, timeout_ms as i64);
        let cmd_id = cmd.cmd_id.clone();
        let (tx, rx) = oneshot::channel();
        self.pending_replies.insert(cmd_id.clone(), tx);

        if self.cmd_tx.send(cmd).await.is_err() {
            self.pending_replies.remove(&cmd_id);
            return BusReply::err(cmd_id, "ENGINE_OFFLINE", "交易引擎命令通道已关闭");
        }

        match tokio::time::timeout(std::time::Duration::from_millis(timeout_ms.max(100)), rx).await
        {
            Ok(Ok(reply)) => reply,
            Ok(Err(_)) => {
                self.pending_replies.remove(&cmd_id);
                BusReply::err(cmd_id, "ENGINE_ERROR", "交易引擎未返回响应")
            }
            Err(_) => {
                self.pending_replies.remove(&cmd_id);
                BusReply::err(cmd_id, "ENGINE_TIMEOUT", "等待交易引擎响应超时")
            }
        }
    }

    fn take_command_receiver(&self) -> Option<mpsc::Receiver<BusCommand>> {
        self.cmd_rx.lock().ok().and_then(|mut g| g.take())
    }

    async fn reply_command(&self, reply: BusReply) {
        if let Some((_, tx)) = self.pending_replies.remove(&reply.cmd_id) {
            let _ = tx.send(reply);
        }
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn priority_queue_drains_before_market_flood() {
        let bus = InMemoryBus::new();
        let sub = bus.subscribe(&[PUB_TICKER, PUB_RISK]);
        for i in 0..300 {
            bus.publish(PUB_TICKER, json!({"seq": i})).await;
        }
        bus.publish(
            PUB_RISK,
            json!({"code": "KILL_SWITCH", "level": "CRITICAL"}),
        )
        .await;

        let (ch, msg) = sub.recv().await;
        assert_eq!(ch, PUB_RISK);
        assert_eq!(msg["code"], "KILL_SWITCH");
    }

    #[tokio::test]
    async fn command_rpc_roundtrip() {
        let bus = Arc::new(InMemoryBus::new());
        let mut rx = bus.take_command_receiver().unwrap();
        let bus_c = bus.clone();
        tokio::spawn(async move {
            if let Some(cmd) = rx.recv().await {
                assert_eq!(cmd.action, "PING");
                bus_c
                    .reply_command(BusReply::ok(cmd.cmd_id, json!({"pong": true})))
                    .await;
            }
        });
        let reply = bus.send_command("PING", json!({}), 2000).await;
        assert!(reply.ok);
        assert_eq!(reply.data["pong"], true);
    }
}
