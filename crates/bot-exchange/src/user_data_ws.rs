use crate::proxy_ws::connect_proxied_ws;
use crate::rate_limiter::BinanceRateLimiter;
use crate::rest::{FUTURES_MAINNET_URL, FUTURES_TESTNET_URL};
use futures_util::{SinkExt, StreamExt};
use reqwest::Client;
use serde_json::Value;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};

const PRIVATE_WS_MAINNET: &str = "wss://fstream.binance.com/private/ws/";
const PRIVATE_WS_TESTNET: &str = "wss://stream.binancefuture.com/ws/";

#[derive(Debug, Clone)]
pub enum UserWsEvent {
    Payload(Value),
    Status(String),
}

pub struct BinanceUserDataWs;

impl BinanceUserDataWs {
    pub fn spawn(
        mode: String,
        api_key: String,
        proxy: Option<String>,
        limiter: BinanceRateLimiter,
        event_tx: mpsc::Sender<UserWsEvent>,
        cancel: CancellationToken,
    ) {
        tokio::spawn(async move {
            let mut builder = Client::builder()
                .timeout(Duration::from_secs(15))
                .connect_timeout(Duration::from_secs(10));
            if let Some(px) = proxy.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                if let Ok(p) = reqwest::Proxy::all(px) {
                    builder = builder.proxy(p);
                }
            }
            let Ok(client) = builder.build() else {
                let _ = event_tx
                    .send(UserWsEvent::Status("error".to_string()))
                    .await;
                return;
            };
            let rest_base = if mode.eq_ignore_ascii_case("TESTNET") {
                FUTURES_TESTNET_URL
            } else {
                FUTURES_MAINNET_URL
            };
            let ws_base = if mode.eq_ignore_ascii_case("TESTNET") {
                PRIVATE_WS_TESTNET
            } else {
                PRIVATE_WS_MAINNET
            };
            let mut backoff = 1.0_f64;

            loop {
                if cancel.is_cancelled() {
                    break;
                }
                let _ = event_tx
                    .send(UserWsEvent::Status("connecting".to_string()))
                    .await;

                // Create listenKey through rate limiter (P1-03)
                let _ = limiter.acquire(1, true).await;
                let lk_res = client
                    .post(format!("{rest_base}/fapi/v1/listenKey"))
                    .header("X-MBX-APIKEY", &api_key)
                    .send()
                    .await;
                let listen_key = match lk_res {
                    Ok(r) if r.status().is_success() => r
                        .json::<Value>()
                        .await
                        .ok()
                        .and_then(|v| v["listenKey"].as_str().map(|s| s.to_string())),
                    _ => None,
                };
                let Some(lk) = listen_key else {
                    warn!("创建 Binance listenKey 失败，稍后重试");
                    let _ = event_tx
                        .send(UserWsEvent::Status("disconnected".to_string()))
                        .await;
                    tokio::select! {
                        _ = cancel.cancelled() => break,
                        _ = tokio::time::sleep(Duration::from_secs_f64(backoff)) => {}
                    }
                    backoff = (backoff * 2.0).min(15.0);
                    continue;
                };

                let ws_url = format!("{ws_base}{lk}");
                if let Ok(ws) = connect_proxied_ws(&ws_url, proxy.as_deref()).await {
                    info!("Binance UserDataWS connected");
                    backoff = 1.0;
                    let _ = event_tx
                        .send(UserWsEvent::Status("connected".to_string()))
                        .await;
                    let (mut sink, mut source) = ws.split();
                    let mut keepalive_iv = tokio::time::interval(Duration::from_secs(30 * 60));
                    keepalive_iv.tick().await;
                    let mut ping_iv = tokio::time::interval(Duration::from_secs(20));
                    ping_iv.tick().await;

                    loop {
                        tokio::select! {
                            _ = cancel.cancelled() => {
                                let _ = sink.close().await;
                                let _ = limiter.acquire(1, true).await;
                                let _ = client
                                    .delete(format!("{rest_base}/fapi/v1/listenKey?listenKey={lk}"))
                                    .header("X-MBX-APIKEY", &api_key)
                                    .send()
                                    .await;
                                return;
                            }
                            _ = ping_iv.tick() => {
                                if sink.send(Message::Ping(vec![].into())).await.is_err() {
                                    break;
                                }
                            }
                            _ = keepalive_iv.tick() => {
                                let _ = limiter.acquire(1, true).await;
                                let ok = client
                                    .put(format!("{rest_base}/fapi/v1/listenKey?listenKey={lk}"))
                                    .header("X-MBX-APIKEY", &api_key)
                                    .send()
                                    .await
                                    .map(|r| r.status().is_success())
                                    .unwrap_or(false);
                                if !ok {
                                    warn!("listenKey 保活失败，重建私有流");
                                    break;
                                }
                            }
                            frame = source.next() => {
                                match frame {
                                    Some(Ok(Message::Text(txt))) => {
                                        if let Ok(v) = serde_json::from_str::<Value>(&txt) {
                                            if v["e"].as_str() == Some("listenKeyExpired") {
                                                warn!("listenKeyExpired，重新申请");
                                                break;
                                            }
                                            let _ = event_tx.send(UserWsEvent::Payload(v)).await;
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
                    let _ = limiter.acquire(1, true).await;
                    let _ = client
                        .delete(format!("{rest_base}/fapi/v1/listenKey?listenKey={lk}"))
                        .header("X-MBX-APIKEY", &api_key)
                        .send()
                        .await;
                }

                let _ = event_tx
                    .send(UserWsEvent::Status("disconnected".to_string()))
                    .await;
                tokio::select! {
                    _ = cancel.cancelled() => break,
                    _ = tokio::time::sleep(Duration::from_secs_f64(backoff)) => {}
                }
                backoff = (backoff * 2.0).min(15.0);
            }
        });
    }
}
