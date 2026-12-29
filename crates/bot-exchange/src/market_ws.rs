use crate::proxy_ws::{connect_proxied_ws, ws_text};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc, RwLock};
use tokio_tungstenite::tungstenite::Message;
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};

pub const SPOT_WS_BASE: &str = "wss://stream.binance.com:9443/stream?streams=";
pub const FUTURES_MAINNET_WS_BASE: &str = "wss://fstream.binance.com/market/stream?streams=";
pub const FUTURES_TESTNET_WS_BASE: &str = "wss://stream.binancefuture.com/stream?streams=";

#[derive(Debug, Clone)]
pub enum MarketWsEvent {
    MarkPrices(Vec<Value>),
    Ticker {
        market: String,
        symbol: String,
        data: Value,
        event_ms: i64,
    },
    Kline {
        market: String,
        symbol: String,
        interval: String,
        bar: Value,
        closed: bool,
        event_ms: i64,
    },
    AggTrade {
        market: String,
        symbol: String,
        price: f64,
        event_ms: i64,
    },
    Status {
        market: String,
        status: String,
    },
}

#[derive(Clone)]
pub struct BinanceMarketWs {
    mode: String,
    proxy: Option<String>,
    futures_streams: Arc<RwLock<HashSet<String>>>,
    spot_streams: Arc<RwLock<HashSet<String>>>,
    reload_tx_fut: mpsc::Sender<(bool, Vec<String>)>,
    reload_tx_spot: mpsc::Sender<(bool, Vec<String>)>,
    event_tx: mpsc::Sender<MarketWsEvent>,
}

impl BinanceMarketWs {
    pub fn spawn(
        mode: String,
        proxy: Option<String>,
        event_tx: mpsc::Sender<MarketWsEvent>,
        cancel: CancellationToken,
    ) -> Self {
        let mut init_fut = HashSet::new();
        init_fut.insert("!markPrice@arr@1s".to_string());
        let futures_streams = Arc::new(RwLock::new(init_fut));
        let spot_streams = Arc::new(RwLock::new(HashSet::new()));
        let (fut_tx, fut_rx) = mpsc::channel(64);
        let (spot_tx, spot_rx) = mpsc::channel(64);

        let fut_url = if mode.eq_ignore_ascii_case("TESTNET") {
            FUTURES_TESTNET_WS_BASE
        } else {
            FUTURES_MAINNET_WS_BASE
        };
        tokio::spawn(run_stream_loop(
            "futures".to_string(),
            fut_url.to_string(),
            proxy.clone(),
            futures_streams.clone(),
            fut_rx,
            event_tx.clone(),
            cancel.clone(),
        ));
        tokio::spawn(run_stream_loop(
            "spot".to_string(),
            SPOT_WS_BASE.to_string(),
            proxy.clone(),
            spot_streams.clone(),
            spot_rx,
            event_tx.clone(),
            cancel,
        ));

        Self {
            mode,
            proxy,
            futures_streams,
            spot_streams,
            reload_tx_fut: fut_tx,
            reload_tx_spot: spot_tx,
            event_tx,
        }
    }

    pub fn mode(&self) -> &str {
        &self.mode
    }

    pub fn proxy(&self) -> Option<&str> {
        self.proxy.as_deref()
    }

    pub async fn subscribe_kline(&self, market: &str, symbol: &str, interval: &str) {
        let s = symbol.to_ascii_lowercase();
        let params = vec![format!("{s}@kline_{interval}"), format!("{s}@ticker")];
        if market.eq_ignore_ascii_case("spot") {
            let mut g = self.spot_streams.write().await;
            let added: Vec<String> = params.into_iter().filter(|p| g.insert(p.clone())).collect();
            drop(g);
            if !added.is_empty() {
                let _ = self.reload_tx_spot.send((true, added)).await;
            }
        } else {
            let mut g = self.futures_streams.write().await;
            let added: Vec<String> = params.into_iter().filter(|p| g.insert(p.clone())).collect();
            drop(g);
            if !added.is_empty() {
                let _ = self.reload_tx_fut.send((true, added)).await;
            }
        }
    }

    pub async fn unsubscribe_kline(&self, market: &str, symbol: &str, interval: &str) {
        let s = symbol.to_ascii_lowercase();
        let st = format!("{s}@kline_{interval}");
        if market.eq_ignore_ascii_case("spot") {
            if self.spot_streams.write().await.remove(&st) {
                let _ = self.reload_tx_spot.send((false, vec![st])).await;
            }
        } else if self.futures_streams.write().await.remove(&st) {
            let _ = self.reload_tx_fut.send((false, vec![st])).await;
        }
    }

    pub async fn sync_watchlist(&self, items: &[(String, String)]) {
        let mut want_fut = HashSet::new();
        want_fut.insert("!markPrice@arr@1s".to_string());
        let mut want_spot = HashSet::new();
        for (sym, mkt) in items {
            let s = sym.to_ascii_lowercase();
            let target = if mkt.eq_ignore_ascii_case("spot") {
                &mut want_spot
            } else {
                &mut want_fut
            };
            target.insert(format!("{s}@aggTrade"));
            target.insert(format!("{s}@ticker"));
        }
        {
            let mut g = self.futures_streams.write().await;
            let add: Vec<String> = want_fut.difference(&*g).cloned().collect();
            for a in &add {
                g.insert(a.clone());
            }
            drop(g);
            if !add.is_empty() {
                let _ = self.reload_tx_fut.send((true, add)).await;
            }
        }
        {
            let mut g = self.spot_streams.write().await;
            let add: Vec<String> = want_spot.difference(&*g).cloned().collect();
            for a in &add {
                g.insert(a.clone());
            }
            drop(g);
            if !add.is_empty() {
                let _ = self.reload_tx_spot.send((true, add)).await;
            }
        }
    }

    pub fn event_sender(&self) -> mpsc::Sender<MarketWsEvent> {
        self.event_tx.clone()
    }
}

async fn run_stream_loop(
    market: String,
    base_url: String,
    proxy: Option<String>,
    streams: Arc<RwLock<HashSet<String>>>,
    mut reload_rx: mpsc::Receiver<(bool, Vec<String>)>,
    event_tx: mpsc::Sender<MarketWsEvent>,
    cancel: CancellationToken,
) {
    let mut backoff = 1.0_f64;
    let mut req_id = 1_u64;

    loop {
        if cancel.is_cancelled() {
            break;
        }
        let stream_list: Vec<String> = streams.read().await.iter().cloned().collect();
        if stream_list.is_empty() {
            let _ = event_tx
                .send(MarketWsEvent::Status {
                    market: market.clone(),
                    status: "idle".to_string(),
                })
                .await;
            tokio::select! {
                _ = cancel.cancelled() => break,
                _ = reload_rx.recv() => continue,
            }
        }

        let url = format!("{base_url}{}", stream_list.join("/"));
        let _ = event_tx
            .send(MarketWsEvent::Status {
                market: market.clone(),
                status: "connecting".to_string(),
            })
            .await;

        match connect_proxied_ws(&url, proxy.as_deref()).await {
            Ok(ws) => {
                info!(market = %market, streams = stream_list.len(), "Binance MarketWS connected");
                backoff = 1.0;
                let _ = event_tx
                    .send(MarketWsEvent::Status {
                        market: market.clone(),
                        status: "connected".to_string(),
                    })
                    .await;
                let (mut sink, mut source) = ws.split();
                let mut ping_iv = tokio::time::interval(Duration::from_secs(20));
                ping_iv.tick().await;

                loop {
                    tokio::select! {
                        _ = cancel.cancelled() => {
                            let _ = sink.close().await;
                            return;
                        }
                        _ = ping_iv.tick() => {
                            if sink.send(Message::Ping(vec![].into())).await.is_err() {
                                break;
                            }
                        }
                        Some((sub, params)) = reload_rx.recv() => {
                            let method = if sub { "SUBSCRIBE" } else { "UNSUBSCRIBE" };
                            let msg = json!({"method": method, "params": params, "id": req_id});
                            req_id += 1;
                            if sink.send(ws_text(msg.to_string())).await.is_err() {
                                break;
                            }
                        }
                        frame = source.next() => {
                            match frame {
                                Some(Ok(Message::Text(txt))) => {
                                    if let Ok(v) = serde_json::from_str::<Value>(&txt) {
                                        if v.get("error").is_some() {
                                            warn!(market = %market, err = %v, "MarketWS error frame, reconnecting");
                                            break;
                                        }
                                        dispatch_market_frame(&market, &v, &event_tx).await;
                                    }
                                }
                                Some(Ok(Message::Ping(p))) => {
                                    let _ = sink.send(Message::Pong(p)).await;
                                }
                                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                                _ => {}
                            }
                        }
                    }
                }
            }
            Err(e) => {
                warn!(market = %market, error = %e, "MarketWS connect failed");
            }
        }

        let _ = event_tx
            .send(MarketWsEvent::Status {
                market: market.clone(),
                status: "disconnected".to_string(),
            })
            .await;

        tokio::select! {
            _ = cancel.cancelled() => break,
            _ = tokio::time::sleep(Duration::from_secs_f64(backoff)) => {}
        }
        backoff = (backoff * 2.0).min(15.0);
    }
}

async fn dispatch_market_frame(market: &str, frame: &Value, tx: &mpsc::Sender<MarketWsEvent>) {
    let stream = frame["stream"].as_str().unwrap_or("");
    let data = frame.get("data").unwrap_or(frame);

    if stream == "!markPrice@arr@1s" {
        if let Some(arr) = data.as_array() {
            let mut list = Vec::with_capacity(arr.len());
            let pf = |v: &Value| {
                v.as_str()
                    .and_then(|s| s.parse::<f64>().ok())
                    .or_else(|| v.as_f64())
                    .unwrap_or(0.0)
            };
            for it in arr {
                list.push(json!({
                    "symbol": it["s"].as_str().unwrap_or("").to_ascii_uppercase(),
                    "mark_price": pf(&it["p"]),
                    "funding_rate": pf(&it["r"]),
                    "next_funding_ms": it["T"].as_i64().unwrap_or(0),
                    "event_ms": it["E"].as_i64().unwrap_or(0),
                }));
            }
            let _ = tx.send(MarketWsEvent::MarkPrices(list)).await;
        }
        return;
    }

    let ev = data["e"].as_str().unwrap_or("");
    let pf = |v: &Value| {
        v.as_str()
            .and_then(|s| s.parse::<f64>().ok())
            .or_else(|| v.as_f64())
            .unwrap_or(0.0)
    };
    match ev {
        "aggTrade" => {
            let _ = tx
                .send(MarketWsEvent::AggTrade {
                    market: market.to_string(),
                    symbol: data["s"].as_str().unwrap_or("").to_ascii_uppercase(),
                    price: pf(&data["p"]),
                    event_ms: data["T"]
                        .as_i64()
                        .or_else(|| data["E"].as_i64())
                        .unwrap_or(0),
                })
                .await;
        }
        "24hrTicker" => {
            let _ = tx
                .send(MarketWsEvent::Ticker {
                    market: market.to_string(),
                    symbol: data["s"].as_str().unwrap_or("").to_ascii_uppercase(),
                    data: json!({
                        "last": pf(&data["c"]),
                        "bid": pf(&data["b"]),
                        "ask": pf(&data["a"]),
                        "changePct": pf(&data["P"]),
                        "high": pf(&data["h"]),
                        "low": pf(&data["l"]),
                        "volume": pf(data.get("q").unwrap_or(&data["v"])),
                    }),
                    event_ms: data["E"].as_i64().unwrap_or(0),
                })
                .await;
        }
        "kline" => {
            let k = &data["k"];
            let _ = tx
                .send(MarketWsEvent::Kline {
                    market: market.to_string(),
                    symbol: data["s"].as_str().unwrap_or("").to_ascii_uppercase(),
                    interval: k["i"].as_str().unwrap_or("").to_string(),
                    bar: json!({
                        "ts": k["t"].as_i64().unwrap_or(0),
                        "open": pf(&k["o"]),
                        "high": pf(&k["h"]),
                        "low": pf(&k["l"]),
                        "close": pf(&k["c"]),
                        "volume": pf(&k["v"]),
                    }),
                    closed: k["x"].as_bool().unwrap_or(false),
                    event_ms: data["E"].as_i64().or_else(|| k["T"].as_i64()).unwrap_or(0),
                })
                .await;
        }
        _ => {}
    }
}
