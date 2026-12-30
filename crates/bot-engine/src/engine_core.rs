use crate::command_handler::dispatch_command;
use crate::drift_monitor::{DriftBaseline, PerformanceDriftMonitor};
use crate::health_monitor::HealthMonitor;
use crate::market_state::MarketState;
use crate::notifier::AlertNotifier;
use crate::order_coordinator::OrderCoordinator;
use crate::reconciler::PositionReconciler;
use crate::risk_monitor::RiskMonitor;
use crate::strategy_scanner::StrategyScanner;
use bot_bus::{
    BusAdapter, PUB_ACCOUNT, PUB_KLINE, PUB_RISK, PUB_TICKER, SNAP_ACCOUNT, SNAP_TICKERS,
};
use bot_core::{RiskState, S1Params, S2Params};
use bot_domain::config::{AppPaths, BotConfig, EnvSettings};
use bot_domain::dto::{StrategyStatusDto, TickerData};
use bot_domain::enums::RunMode;
use bot_domain::{
    STRATEGY_S1_ID, STRATEGY_S1_NAME, STRATEGY_S2A_ID, STRATEGY_S2A_NAME, STRATEGY_S2B_ID,
    STRATEGY_S2B_NAME,
};
use bot_exchange::{
    BinanceBroker, BinanceMarketWs, BinanceRateLimiter, BinanceRestClient, BinanceUserDataWs,
    ExecutionAdapter, MarketWsEvent, PaperBroker, UserWsEvent,
};
use bot_storage::{now_ms, SqliteRepository};
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, RwLock};
use tokio_util::sync::CancellationToken;
use tracing::{error, info, warn};

type HmacSha256 = Hmac<Sha256>;

fn load_or_create_signing_secret(data_dir: &Path) -> String {
    if let Ok(s) = std::env::var("PROFILE_SIGNING_SECRET") {
        if !s.trim().is_empty() {
            return s.trim().to_string();
        }
    }
    let key_path = data_dir.join(".profile_hmac.key");
    if let Ok(existing) = std::fs::read_to_string(&key_path) {
        let t = existing.trim();
        if !t.is_empty() {
            return t.to_string();
        }
    }
    let secret = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let _ = std::fs::create_dir_all(data_dir);
    let _ = std::fs::write(&key_path, &secret);
    secret
}

/// Canonical JSON bytes sorted recursively by object key (matches Python `json.dumps(..., sort_keys=True, separators=(",", ":"))`).
pub fn canonical_json_bytes(val: &Value) -> Vec<u8> {
    fn sort_value(v: &Value) -> Value {
        match v {
            Value::Object(map) => {
                let mut keys: Vec<&String> = map.keys().collect();
                keys.sort();
                let mut out = serde_json::Map::new();
                for k in keys {
                    if let Some(child) = map.get(k) {
                        out.insert(k.clone(), sort_value(child));
                    }
                }
                Value::Object(out)
            }
            Value::Array(arr) => Value::Array(arr.iter().map(sort_value).collect()),
            other => other.clone(),
        }
    }
    serde_json::to_vec(&sort_value(val)).unwrap_or_default()
}

pub fn verify_profile_signature(profile: &Value, data_dir: &Path) -> bool {
    let sig = profile["sha256"].as_str().unwrap_or("").trim();
    if sig.is_empty() {
        return false;
    }
    let mut unsigned = profile.clone();
    if let Some(obj) = unsigned.as_object_mut() {
        obj.remove("sha256");
        obj.remove("status");
        obj.remove("activatedAtTs");
        obj.remove("integrityOk");
    }
    let payload = canonical_json_bytes(&unsigned);
    if let Some(expected_hex) = sig.strip_prefix("hmac:") {
        let secret = load_or_create_signing_secret(data_dir);
        let Ok(mut mac) = HmacSha256::new_from_slice(secret.as_bytes()) else {
            return false;
        };
        mac.update(&payload);
        let computed = hex::encode(mac.finalize().into_bytes());
        return constant_time_eq(computed.as_bytes(), expected_hex.as_bytes());
    }
    let mut hasher = Sha256::new();
    hasher.update(&payload);
    let computed = hex::encode(hasher.finalize());
    constant_time_eq(computed.as_bytes(), sig.as_bytes())
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0_u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub struct TradingEngine {
    pub paths: AppPaths,
    pub env: Arc<RwLock<EnvSettings>>,
    pub repo: SqliteRepository,
    pub bus: Arc<dyn BusAdapter>,
    pub config: Arc<RwLock<BotConfig>>,
    pub market_state: MarketState,
    pub coordinator: OrderCoordinator,
    pub scanner: StrategyScanner,
    pub risk_monitor: RiskMonitor,
    pub risk_state: Arc<RwLock<RiskState>>,
    pub cooldowns: Arc<RwLock<HashMap<String, i64>>>,
    pub health_monitor: HealthMonitor,
    pub drift_monitor: Arc<RwLock<PerformanceDriftMonitor>>,
    rest: Arc<RwLock<Arc<BinanceRestClient>>>,
    broker: Arc<RwLock<Arc<dyn ExecutionAdapter>>>,
    market_ws: Arc<RwLock<Option<BinanceMarketWs>>>,
    runtime_cancel: Arc<RwLock<CancellationToken>>,
    s1_params: Arc<RwLock<(S1Params, String)>>,
    s2_params: Arc<RwLock<S2Params>>,
    running: AtomicBool,
    last_published_account: Arc<RwLock<(Option<Instant>, String)>>,
}

impl TradingEngine {
    /// Cold-start constructor: loads authoritative SQLite `bot_settings` BEFORE building REST/Broker (P0-07).
    pub async fn create(
        paths: AppPaths,
        env_settings: EnvSettings,
        repo: SqliteRepository,
        bus: Arc<dyn BusAdapter>,
    ) -> Arc<Self> {
        let mut cfg = repo
            .ensure_bot_config_seeded(&env_settings.run_mode)
            .await
            .unwrap_or_else(|_| BotConfig {
                mode: env_settings.run_mode.clone(),
                ..BotConfig::default()
            });
        cfg.sanitize();
        let mode = cfg.run_mode();

        let limiter = BinanceRateLimiter::default();
        let rest = Arc::new(
            BinanceRestClient::new(mode.as_str(), env_settings.effective_proxy(), limiter)
                .unwrap_or_else(|_| {
                    BinanceRestClient::new("PAPER", None, BinanceRateLimiter::default())
                        .unwrap_or_else(|_| panic!("failed to init fallback rest client"))
                }),
        );
        let broker = Self::build_broker(&repo, &rest, &env_settings, &cfg).await;
        let market_state = MarketState::new();
        let notifier = AlertNotifier::new(
            env_settings.notify_webhook_url.clone(),
            env_settings.effective_proxy().as_deref(),
        );

        let loaded_rs: RiskState = repo
            .get_kv(&format!("risk_state:{}", mode.as_str()))
            .await
            .ok()
            .flatten()
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default();
        let risk_state = Arc::new(RwLock::new(loaded_rs));

        let loaded_cds: HashMap<String, i64> = repo
            .get_kv(&format!("cooldowns:{}", mode.as_str()))
            .await
            .ok()
            .flatten()
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default();
        let cooldowns = Arc::new(RwLock::new(loaded_cds));

        let coordinator = OrderCoordinator::new(
            repo.clone(),
            bus.clone(),
            market_state.clone(),
            notifier.clone(),
            risk_state.clone(),
            cooldowns.clone(),
        );
        let scanner = StrategyScanner::new(
            repo.clone(),
            market_state.clone(),
            coordinator.clone(),
            risk_state.clone(),
            cooldowns.clone(),
        );
        let risk_monitor = RiskMonitor::new(
            repo.clone(),
            bus.clone(),
            market_state.clone(),
            notifier,
            risk_state.clone(),
        );
        let health_monitor = HealthMonitor::new(
            mode.as_str().to_string(),
            rest.clone(),
            bus.clone(),
            market_state.clone(),
        );
        let drift_monitor = PerformanceDriftMonitor::new(
            repo.clone(),
            bus.clone(),
            mode.as_str().to_string(),
            STRATEGY_S1_ID.to_string(),
            DriftBaseline::default(),
        )
        .await;

        let persisted_running = repo
            .get_kv("engine_running")
            .await
            .ok()
            .flatten()
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        let engine = Arc::new(Self {
            paths,
            env: Arc::new(RwLock::new(env_settings)),
            repo,
            bus,
            config: Arc::new(RwLock::new(cfg)),
            market_state,
            coordinator,
            scanner,
            risk_monitor,
            risk_state,
            cooldowns,
            health_monitor,
            drift_monitor: Arc::new(RwLock::new(drift_monitor)),
            rest: Arc::new(RwLock::new(rest)),
            broker: Arc::new(RwLock::new(broker)),
            market_ws: Arc::new(RwLock::new(None)),
            runtime_cancel: Arc::new(RwLock::new(CancellationToken::new())),
            s1_params: Arc::new(RwLock::new((S1Params::default(), "1h".to_string()))),
            s2_params: Arc::new(RwLock::new(S2Params::default())),
            running: AtomicBool::new(persisted_running),
            last_published_account: Arc::new(RwLock::new((None, String::new()))),
        });
        engine.load_active_s1_profile().await;
        engine.load_active_s2_profile().await;
        engine
    }

    async fn build_broker(
        repo: &SqliteRepository,
        rest: &Arc<BinanceRestClient>,
        env_settings: &EnvSettings,
        cfg: &BotConfig,
    ) -> Arc<dyn ExecutionAdapter> {
        let mode = cfg.run_mode();
        if mode != RunMode::Paper {
            let (key, sec) = env_settings.active_credentials(mode);
            if !key.is_empty() && !sec.is_empty() {
                if let Ok(bb) = BinanceBroker::new(
                    repo.clone(),
                    rest.clone(),
                    mode.as_str(),
                    key.to_string(),
                    sec.to_string(),
                    cfg.leverage,
                    env_settings.effective_proxy(),
                ) {
                    let _ = bb.initialize_account().await;
                    return Arc::new(bb);
                }
            } else {
                warn!(
                    mode = mode.as_str(),
                    "未配置对应模式 API 密钥，回退为 PAPER Broker 保护"
                );
            }
        }
        Arc::new(PaperBroker::new(
            repo.clone(),
            rest.clone(),
            cfg.paper_initial_usdt,
            cfg.leverage,
            cfg.fee_rate,
            cfg.slippage_rate,
        ))
    }

    pub async fn current_config(&self) -> BotConfig {
        self.config.read().await.clone()
    }

    pub async fn current_broker(&self) -> Arc<dyn ExecutionAdapter> {
        self.broker.read().await.clone()
    }

    pub async fn current_rest(&self) -> Arc<BinanceRestClient> {
        self.rest.read().await.clone()
    }

    pub async fn set_running(&self, on: bool) {
        self.running.store(on, Ordering::Relaxed);
        let _ = self.repo.set_kv("engine_running", &json!(on)).await;
    }

    pub async fn is_running(&self) -> bool {
        self.running.load(Ordering::Relaxed)
    }

    pub async fn set_active_s1_params(
        &self,
        params: S1Params,
        timeframe: String,
        baseline: Option<DriftBaseline>,
    ) {
        *self.s1_params.write().await = (params, timeframe);
        if let Some(b) = baseline {
            self.drift_monitor.read().await.set_baseline(b).await;
        }
    }

    pub async fn active_s1_params(&self) -> (S1Params, String) {
        self.s1_params.read().await.clone()
    }

    pub async fn set_active_s2_params(&self, params: S2Params) {
        *self.s2_params.write().await = params;
    }

    pub async fn active_s2_params(&self) -> S2Params {
        self.s2_params.read().await.clone()
    }

    pub async fn load_active_s1_profile(&self) {
        let cfg = self.current_config().await;
        let Some(pid) = cfg.active_s1_profile_id.filter(|s| !s.trim().is_empty()) else {
            return;
        };
        if let Err((code, msg)) = self.activate_verified_profile(&pid).await {
            warn!(profile_id = %pid, code, msg, "启动校验 S1 参数包失败，已禁用 S1");
            let mut c = self.config.write().await;
            c.enable_s1_donchian = false;
            let _ = self
                .bus
                .publish(
                    PUB_RISK,
                    json!({"code": code, "level": "CRITICAL", "message": msg, "ts": now_ms()}),
                )
                .await;
        }
    }

    pub async fn load_active_s2_profile(&self) {
        let cfg = self.current_config().await;
        let Some(pid) = cfg.active_s2_profile_id.filter(|s| !s.trim().is_empty()) else {
            return;
        };
        if let Err((code, msg)) = self.activate_verified_profile(&pid).await {
            warn!(profile_id = %pid, code, msg, "启动校验 S2 参数包失败，已禁用 S2");
            let mut c = self.config.write().await;
            c.enable_s2a_squeeze_long = false;
            c.enable_s2b_exhaustion_short = false;
            let _ = self
                .bus
                .publish(
                    PUB_RISK,
                    json!({"code": code, "level": "CRITICAL", "message": msg, "ts": now_ms()}),
                )
                .await;
        }
    }

    pub async fn activate_verified_profile(
        &self,
        profile_id: &str,
    ) -> Result<String, (&'static str, String)> {
        let prof = self
            .repo
            .get_strategy_profile(profile_id)
            .await
            .ok()
            .flatten()
            .ok_or(("PROFILE_INVALID", format!("参数包不存在: {profile_id}")))?;
        let strat = prof["strategy"].as_str().unwrap_or("s1_donchian");
        let is_s2 = strat.starts_with("s2");
        if !verify_profile_signature(&prof, &self.paths.data_dir) {
            let mut c = self.config.write().await;
            if is_s2 {
                c.enable_s2a_squeeze_long = false;
                c.enable_s2b_exhaustion_short = false;
            } else {
                c.enable_s1_donchian = false;
            }
            drop(c);
            self.bus
                .publish(
                    PUB_RISK,
                    json!({
                        "code": "PROFILE_TAMPERED",
                        "level": "CRITICAL",
                        "message": if is_s2 {
                            format!("参数包 {profile_id} 签名校验失败，已拒绝加载并停用 S2")
                        } else {
                            format!("参数包 {profile_id} 签名校验失败，已拒绝加载并停用 S1")
                        },
                        "ts": now_ms(),
                    }),
                )
                .await;
            return Err((
                "PROFILE_TAMPERED",
                "参数包签名校验失败，可能已被篡改".to_string(),
            ));
        }
        if is_s2 {
            let params: S2Params = serde_json::from_value(prof["params"].clone())
                .map_err(|e| ("PROFILE_INVALID", format!("S2 参数格式无效: {e}")))?;
            let tf = prof["oosBaseline"]["timeframe"]
                .as_str()
                .unwrap_or("15m")
                .to_string();
            self.set_active_s2_params(params).await;
            return Ok(tf);
        }
        let params: S1Params = serde_json::from_value(prof["params"].clone())
            .map_err(|e| ("PROFILE_INVALID", format!("参数格式无效: {e}")))?;
        let tf = prof["oosBaseline"]["timeframe"]
            .as_str()
            .unwrap_or("1h")
            .to_string();
        let baseline = DriftBaseline {
            expectancy_r: prof["oosBaseline"]["expectancyR"].as_f64().unwrap_or(0.15),
            std_r: prof["oosBaseline"]["stdR"].as_f64().unwrap_or(1.2),
            max_consecutive_losses: prof["oosBaseline"]["maxConsecutiveLosses"]
                .as_i64()
                .unwrap_or(7),
            assumed_slippage_rate: prof["oosBaseline"]["assumedSlippageRate"]
                .as_f64()
                .unwrap_or(0.0010),
            profit_factor: prof["oosBaseline"]["profitFactor"].as_f64().unwrap_or(1.2),
        };
        self.set_active_s1_params(params, tf.clone(), Some(baseline))
            .await;
        Ok(tf)
    }

    pub async fn sync_watchlist_from_repo(&self) {
        if let Ok((items, _, _)) = self.repo.load_watchlist().await {
            if let Some(ws) = self.market_ws.read().await.clone() {
                let pairs: Vec<(String, String)> =
                    items.into_iter().map(|i| (i.symbol, i.market)).collect();
                ws.sync_watchlist(&pairs).await;
            }
        }
    }

    pub async fn subscribe_kline(&self, market: &str, symbol: &str, interval: &str) {
        if let Some(ws) = self.market_ws.read().await.clone() {
            ws.subscribe_kline(market, symbol, interval).await;
        }
    }

    pub async fn unsubscribe_kline(&self, market: &str, symbol: &str, interval: &str) {
        if let Some(ws) = self.market_ws.read().await.clone() {
            ws.unsubscribe_kline(market, symbol, interval).await;
        }
    }

    /// Hot mode switch rebuilding ALL runtime components including `drift_monitor` (P0-07).
    pub async fn reinit_runtime(&self, mut new_cfg: BotConfig, webhook_override: Option<&str>) {
        new_cfg.sanitize();
        let mode = new_cfg.run_mode();

        // Cancel previous runtime child tasks (WS, reconciler, drift)
        {
            let mut cur_tok = self.runtime_cancel.write().await;
            cur_tok.cancel();
            *cur_tok = CancellationToken::new();
        }
        let child_cancel = self.runtime_cancel.read().await.clone();

        let mut env_s = self.env.read().await.clone();
        env_s.run_mode = mode.as_str().to_string();
        if let Some(wh) = webhook_override {
            env_s.notify_webhook_url = wh.to_string();
        }
        *self.env.write().await = env_s.clone();

        let limiter = BinanceRateLimiter::default();
        if let Ok(new_rest) =
            BinanceRestClient::new(mode.as_str(), env_s.effective_proxy(), limiter)
        {
            let new_rest = Arc::new(new_rest);
            let new_broker = Self::build_broker(&self.repo, &new_rest, &env_s, &new_cfg).await;
            *self.rest.write().await = new_rest.clone();
            *self.broker.write().await = new_broker.clone();
            self.health_monitor
                .rebind(mode.as_str().to_string(), new_rest)
                .await;

            // Reload risk state & cooldowns for the new mode
            let rs: RiskState = self
                .repo
                .get_kv(&format!("risk_state:{}", mode.as_str()))
                .await
                .ok()
                .flatten()
                .and_then(|v| serde_json::from_value(v).ok())
                .unwrap_or_default();
            *self.risk_state.write().await = rs;
            let cds: HashMap<String, i64> = self
                .repo
                .get_kv(&format!("cooldowns:{}", mode.as_str()))
                .await
                .ok()
                .flatten()
                .and_then(|v| serde_json::from_value(v).ok())
                .unwrap_or_default();
            *self.cooldowns.write().await = cds;

            // P0-07: Rebuild PerformanceDriftMonitor for new mode!
            let new_drift = PerformanceDriftMonitor::new(
                self.repo.clone(),
                self.bus.clone(),
                mode.as_str().to_string(),
                STRATEGY_S1_ID.to_string(),
                DriftBaseline::default(),
            )
            .await;
            *self.drift_monitor.write().await = new_drift.clone();
            new_drift.spawn(child_cancel.clone());

            *self.config.write().await = new_cfg.clone();
            self.load_active_s1_profile().await;
            self.load_active_s2_profile().await;

            // Restart MarketWS / UserDataWS / Reconciler
            let notifier = AlertNotifier::new(
                env_s.notify_webhook_url.clone(),
                env_s.effective_proxy().as_deref(),
            );
            self.spawn_runtime_workers(child_cancel, new_broker, env_s, notifier)
                .await;
        }
        self.publish_account_snapshot(true).await;
    }

    pub async fn drift_mode(&self) -> String {
        self.drift_monitor.read().await.mode().to_string()
    }

    async fn spawn_runtime_workers(
        &self,
        cancel: CancellationToken,
        broker: Arc<dyn ExecutionAdapter>,
        env_s: EnvSettings,
        notifier: AlertNotifier,
    ) {
        let mode = broker.mode().to_string();
        let (mkt_tx, mut mkt_rx) = mpsc::channel(1024);
        let mws = BinanceMarketWs::spawn(
            mode.clone(),
            env_s.effective_proxy(),
            mkt_tx,
            cancel.clone(),
        );
        *self.market_ws.write().await = Some(mws);
        self.sync_watchlist_from_repo().await;

        let ms_c = self.market_state.clone();
        let bus_c = self.bus.clone();
        let c_mkt = cancel.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = c_mkt.cancelled() => break,
                    Some(ev) = mkt_rx.recv() => {
                        match ev {
                            MarketWsEvent::Status { market, status } => {
                                ms_c.set_ws_status(&market, &status).await;
                            }
                            MarketWsEvent::MarkPrices(list) => {
                                for it in list {
                                    let sym = it["symbol"].as_str().unwrap_or("");
                                    let mp = it["mark_price"].as_f64().unwrap_or(0.0);
                                    let fr = it["funding_rate"].as_f64().unwrap_or(0.0);
                                    let nt = it["next_funding_ms"].as_i64().unwrap_or(0);
                                    let ev_ms = it["event_ms"].as_i64().unwrap_or_else(now_ms);
                                    ms_c.update_mark_price(sym, mp, fr, nt, ev_ms).await;
                                }
                            }
                            MarketWsEvent::Ticker { market, symbol, data, event_ms } => {
                                let td = TickerData {
                                    symbol: symbol.clone(),
                                    market: market.clone(),
                                    last: data["last"].as_f64().unwrap_or(0.0),
                                    bid: data["bid"].as_f64().unwrap_or(0.0),
                                    ask: data["ask"].as_f64().unwrap_or(0.0),
                                    change_pct: data["changePct"].as_f64().unwrap_or(0.0),
                                    high: data["high"].as_f64().unwrap_or(0.0),
                                    low: data["low"].as_f64().unwrap_or(0.0),
                                    volume: data["volume"].as_f64().unwrap_or(0.0),
                                    mark_price: ms_c.mark_price(&symbol).await.and_then(|d| d.to_string().parse().ok()),
                                    funding_rate: ms_c.funding_meta(&symbol).await.map(|f| f.funding_rate),
                                    next_funding_ts: ms_c.funding_meta(&symbol).await.map(|f| f.next_funding_ms),
                                    ts: event_ms,
                                };
                                ms_c.update_ticker(&market, &symbol, td.clone(), event_ms).await;
                                if let Ok(v) = serde_json::to_value(&td) {
                                    bus_c.set_hash_field(SNAP_TICKERS, &format!("{market}:{symbol}"), v.clone()).await;
                                    if market == "futures" {
                                        bus_c.set_hash_field(SNAP_TICKERS, &symbol, v.clone()).await;
                                    }
                                    bus_c.publish(PUB_TICKER, v).await;
                                }
                            }
                            MarketWsEvent::Kline { market, symbol, interval, bar, closed: _, event_ms } => {
                                if market == "spot" {
                                    ms_c.mark_spot_msg(event_ms).await;
                                } else {
                                    ms_c.mark_futures_msg(event_ms).await;
                                }
                                bus_c.publish(PUB_KLINE, json!({
                                    "symbol": symbol,
                                    "market": market,
                                    "interval": interval,
                                    "data": bar,
                                })).await;
                            }
                            MarketWsEvent::AggTrade { market, event_ms, .. } => {
                                if market == "spot" {
                                    ms_c.mark_spot_msg(event_ms).await;
                                } else {
                                    ms_c.mark_futures_msg(event_ms).await;
                                }
                            }
                        }
                    }
                }
            }
        });

        if mode != "PAPER" {
            let rm = RunMode::parse_lossy(&mode);
            let (ak, _) = env_s.active_credentials(rm);
            if !ak.is_empty() {
                let (utx, mut urx) = mpsc::channel(256);
                let rest = self.current_rest().await;
                BinanceUserDataWs::spawn(
                    mode.clone(),
                    ak.to_string(),
                    env_s.effective_proxy(),
                    rest.limiter.clone(),
                    utx,
                    cancel.clone(),
                );
                let coord = self.coordinator.clone();
                let ms_u = self.market_state.clone();
                let b_u = broker.clone();
                let m_u = mode.clone();
                let c_u = cancel.clone();
                tokio::spawn(async move {
                    loop {
                        tokio::select! {
                            _ = c_u.cancelled() => break,
                            Some(ev) = urx.recv() => {
                                match ev {
                                    UserWsEvent::Status(s) => ms_u.set_ws_status("private", &s).await,
                                    UserWsEvent::Payload(v) => {
                                        ms_u.mark_private_msg(now_ms()).await;
                                        if v["e"].as_str() == Some("ORDER_TRADE_UPDATE") {
                                            coord.handle_user_order_trade_update(&b_u, &m_u, &v).await;
                                        }
                                    }
                                }
                            }
                        }
                    }
                });
            }
            PositionReconciler::spawn(
                mode,
                broker,
                self.repo.clone(),
                self.bus.clone(),
                self.market_state.clone(),
                notifier,
                cancel,
            );
        }
    }

    pub async fn start(self: &Arc<Self>, shutdown: CancellationToken) {
        let env_s = self.env.read().await.clone();
        let broker = self.current_broker().await;
        let notifier = AlertNotifier::new(
            env_s.notify_webhook_url.clone(),
            env_s.effective_proxy().as_deref(),
        );
        let child_cancel = self.runtime_cancel.read().await.clone();
        self.health_monitor.spawn(shutdown.clone());
        self.drift_monitor
            .read()
            .await
            .clone()
            .spawn(child_cancel.clone());
        self.spawn_runtime_workers(child_cancel, broker, env_s, notifier)
            .await;

        let _ = self.publish_account_snapshot(true).await;

        // Command loop
        if let Some(mut rx) = self.bus.take_command_receiver() {
            let me = self.clone();
            let c_cmd = shutdown.clone();
            tokio::spawn(async move {
                loop {
                    tokio::select! {
                        _ = c_cmd.cancelled() => break,
                        Some(cmd) = rx.recv() => {
                            let reply = dispatch_command(&me, cmd).await;
                            me.bus.reply_command(reply).await;
                        }
                    }
                }
            });
        }

        // 1s Risk monitor loop + 60s equity snapshot + 24h prune
        {
            let me = self.clone();
            let c_mon = shutdown.clone();
            tokio::spawn(async move {
                let mut iv = tokio::time::interval(Duration::from_secs(1));
                let mut last_snap = Instant::now();
                let mut last_prune = Instant::now();
                loop {
                    tokio::select! {
                        _ = c_mon.cancelled() => break,
                        _ = iv.tick() => {
                            let broker = me.current_broker().await;
                            let cfg = me.current_config().await;
                            let pmap = me.market_state.price_map().await;
                            if let Ok((eq, pos_cnt, trig)) = me.risk_monitor.evaluate_equity_guard(&broker, &cfg, &pmap).await {
                                if trig {
                                    me.set_running(false).await;
                                    me.risk_monitor.trigger_kill_switch(&broker, "触发峰值最大回撤熔断").await;
                                }
                                if last_snap.elapsed() >= Duration::from_secs(60) {
                                    last_snap = Instant::now();
                                    if let Ok(snap) = broker.fetch_account_snapshot(&pmap, false).await {
                                        let rs = me.risk_state.read().await.clone();
                                        let _ = me.repo.insert_equity_snapshot(
                                            broker.mode(),
                                            rust_decimal::Decimal::from_f64_retain(snap.balance.wallet_balance).unwrap_or_default(),
                                            rust_decimal::Decimal::from_f64_retain(snap.balance.available_balance).unwrap_or_default(),
                                            rust_decimal::Decimal::from_f64_retain(snap.balance.used_margin).unwrap_or_default(),
                                            rust_decimal::Decimal::from_f64_retain(snap.balance.unrealized_pnl).unwrap_or_default(),
                                            rust_decimal::Decimal::from_f64_retain(eq).unwrap_or_default(),
                                            rust_decimal::Decimal::from_f64_retain(rs.drawdown_pct).unwrap_or_default(),
                                            pos_cnt as i64,
                                        ).await;
                                    }
                                }
                                if last_prune.elapsed() >= Duration::from_secs(86_400) {
                                    last_prune = Instant::now();
                                    let _ = me.repo.prune_old_records(30).await;
                                }
                            }
                            let _ = me.publish_account_snapshot(false).await;
                        }
                    }
                }
            });
        }

        // Strategy scanner loop
        {
            let me = self.clone();
            let c_sc = shutdown.clone();
            tokio::spawn(async move {
                loop {
                    let cfg = me.current_config().await;
                    let sleep_sec = cfg.poll_interval_sec.max(10);
                    tokio::select! {
                        _ = c_sc.cancelled() => break,
                        _ = tokio::time::sleep(Duration::from_secs(sleep_sec)) => {
                            me.scan_now_inner(false).await;
                        }
                    }
                }
            });
        }
        info!("TradingEngine started");
    }

    pub async fn scan_now(&self) {
        self.scan_now_inner(true).await;
    }

    async fn scan_now_inner(&self, force: bool) {
        let rest = self.current_rest().await;
        let broker = self.current_broker().await;
        let cfg = self.current_config().await;
        let (s1p, s1_tf) = self.active_s1_params().await;
        let s2p = self.s2_params.read().await.clone();
        let drift = self.drift_monitor.read().await.clone();
        let running = self.is_running().await;
        self.scanner
            .scan_once(
                &rest, &broker, &cfg, &s1p, &s1_tf, &s2p, &drift, running, force,
            )
            .await;
    }

    pub async fn build_snapshot(&self) -> Value {
        let broker = self.current_broker().await;
        let cfg = self.current_config().await;
        let pmap = self.market_state.price_map().await;
        let snap = broker
            .fetch_account_snapshot(&pmap, false)
            .await
            .unwrap_or_else(|e| {
                error!(error = %e, "拉取账户快照失败");
                bot_exchange::AccountSnapshot {
                    balance: bot_domain::dto::AccountBalanceDto::default(),
                    positions: Vec::new(),
                    open_orders: Vec::new(),
                }
            });
        let rs = self.risk_state.read().await.clone();
        let running = self.is_running().await;
        let last_scan = self.scanner.last_scan_ts();
        let (items, tags, groups) = self.repo.load_watchlist().await.unwrap_or_default();
        let (_, s1_tf) = self.active_s1_params().await;
        let resolve_preset_name = |pid: &str| -> String {
            let short = if pid.len() > 12 {
                &pid[pid.len() - 6..]
            } else {
                pid
            };
            short.to_string()
        };
        let s1_preset_name = match cfg.active_s1_profile_id.as_deref().filter(|s| !s.trim().is_empty()) {
            Some(pid) => match self.repo.get_strategy_profile(pid).await.ok().flatten() {
                Some(prof) => prof["holdoutSummary"]["name"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .or_else(|| prof["holdoutSummary"]["note"].as_str().filter(|s| !s.trim().is_empty()))
                    .map(|s| s.trim().to_string())
                    .unwrap_or_else(|| resolve_preset_name(pid)),
                None => resolve_preset_name(pid),
            },
            None => String::new(),
        };
        let s2_preset_name = match cfg.active_s2_profile_id.as_deref().filter(|s| !s.trim().is_empty()) {
            Some(pid) => match self.repo.get_strategy_profile(pid).await.ok().flatten() {
                Some(prof) => prof["holdoutSummary"]["name"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .or_else(|| prof["holdoutSummary"]["note"].as_str().filter(|s| !s.trim().is_empty()))
                    .map(|s| s.trim().to_string())
                    .unwrap_or_else(|| resolve_preset_name(pid)),
                None => resolve_preset_name(pid),
            },
            None => String::new(),
        };
        let s1_detail = if s1_preset_name.is_empty() {
            format!("默认参数 · {} 币种", cfg.s1_pool.len())
        } else {
            format!("方案：{} · {} | {} 币种", s1_preset_name, s1_tf, cfg.s1_pool.len())
        };
        let s2a_detail = if s2_preset_name.is_empty() {
            "OI+放量轧空".to_string()
        } else {
            format!("方案：{s2_preset_name}")
        };
        let s2b_detail = if s2_preset_name.is_empty() {
            "高波滞涨撤退".to_string()
        } else {
            format!("方案：{s2_preset_name}")
        };
        let strategies = vec![
            StrategyStatusDto {
                id: STRATEGY_S1_ID.to_string(),
                name: STRATEGY_S1_NAME.to_string(),
                enabled: cfg.enable_s1_donchian,
                running: running && cfg.enable_s1_donchian,
                detail: s1_detail,
                last_scan_ts: last_scan,
            },
            StrategyStatusDto {
                id: STRATEGY_S2A_ID.to_string(),
                name: STRATEGY_S2A_NAME.to_string(),
                enabled: cfg.enable_s2a_squeeze_long,
                running: running && cfg.enable_s2a_squeeze_long,
                detail: s2a_detail,
                last_scan_ts: last_scan,
            },
            StrategyStatusDto {
                id: STRATEGY_S2B_ID.to_string(),
                name: STRATEGY_S2B_NAME.to_string(),
                enabled: cfg.enable_s2b_exhaustion_short,
                running: running && cfg.enable_s2b_exhaustion_short,
                detail: s2b_detail,
                last_scan_ts: last_scan,
            },
        ];

        json!({
            "mode": broker.mode(),
            "balance": snap.balance,
            "positions": snap.positions,
            "openOrders": snap.open_orders,
            "strategies": strategies,
            "killSwitchState": {
                "peakEquity": rs.peak_equity,
                "dailyStartEquity": rs.daily_start_equity,
                "dailyLossPct": rs.daily_loss_pct,
                "drawdownPct": rs.drawdown_pct,
                "dailyBreakerActive": rs.daily_breaker_active,
                "systemHalted": rs.system_halted,
                "haltReason": rs.halt_reason,
            },
            "watchlist": items,
            "watchlistTags": tags,
            "watchlistGroups": groups,
            "activeSymbol": cfg.symbol,
            "activeMarket": cfg.market,
            "serverTs": now_ms(),
        })
    }

    pub async fn publish_account_snapshot(&self, force: bool) -> Value {
        let dto = self.build_snapshot().await;
        let mut fp_val = dto.clone();
        if let Some(obj) = fp_val.as_object_mut() {
            obj.remove("serverTs");
        }
        let fp = serde_json::to_string(&fp_val).unwrap_or_default();
        let should_pub = {
            let mut g = self.last_published_account.write().await;
            let stale = g.0.is_none_or(|t| t.elapsed() >= Duration::from_secs(5));
            if force || stale || g.1 != fp {
                *g = (Some(Instant::now()), fp);
                true
            } else {
                false
            }
        };
        if should_pub {
            self.bus.set_snapshot(SNAP_ACCOUNT, dto.clone()).await;
            self.bus.publish(PUB_ACCOUNT, dto.clone()).await;
        }
        dto
    }

    pub async fn stop_workers(&self) {
        self.runtime_cancel.read().await.cancel();
        let _guard = self.coordinator.entry_lock.lock().await;
        let _ = self.publish_account_snapshot(true).await;
    }
}
