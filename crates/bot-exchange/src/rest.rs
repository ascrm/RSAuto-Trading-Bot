use crate::broker::SymbolRules;
use crate::rate_limiter::BinanceRateLimiter;
use bot_domain::config::normalize_market;
use bot_domain::decimal_util::parse_decimal;
use bot_domain::dto::{KLineBar, MarketSymbolDto};
use bot_domain::error::{BotError, BotResult};
use bot_storage::{FundingRecord, OiRecord, RatioRecord};
use chrono::Utc;
use reqwest::Client;
use rust_decimal::Decimal;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;

pub const SPOT_BASE_URL: &str = "https://api.binance.com";
pub const FUTURES_MAINNET_URL: &str = "https://fapi.binance.com";
pub const FUTURES_TESTNET_URL: &str = "https://testnet.binancefuture.com";

#[derive(Debug, Clone)]
pub struct PremiumIndex {
    pub mark_price: f64,
    pub funding_rate: f64,
    pub next_funding_ms: i64,
}

#[derive(Clone)]
pub struct BinanceRestClient {
    client: Client,
    pub mode: String,
    pub proxy: Option<String>,
    pub limiter: BinanceRateLimiter,
    #[allow(clippy::type_complexity)]
    rules_cache: Arc<RwLock<(Option<Instant>, HashMap<String, SymbolRules>)>>,
    symbols_cache: Arc<RwLock<(Option<Instant>, Vec<MarketSymbolDto>)>>,
}

impl BinanceRestClient {
    pub fn new(mode: &str, proxy: Option<String>, limiter: BinanceRateLimiter) -> BotResult<Self> {
        let mut builder = Client::builder()
            .timeout(Duration::from_secs(20))
            .connect_timeout(Duration::from_secs(10));
        if let Some(px) = proxy.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let p = reqwest::Proxy::all(px)
                .map_err(|e| BotError::Http(format!("代理配置无效: {e}")))?;
            builder = builder.proxy(p);
        }
        let client = builder
            .build()
            .map_err(|e| BotError::Http(format!("创建 Binance REST 客户端失败: {e}")))?;
        Ok(Self {
            client,
            mode: mode.to_ascii_uppercase(),
            proxy,
            limiter,
            rules_cache: Arc::new(RwLock::new((None, HashMap::new()))),
            symbols_cache: Arc::new(RwLock::new((None, Vec::new()))),
        })
    }

    pub fn futures_base_url(&self) -> &'static str {
        if self.mode == "TESTNET" {
            FUTURES_TESTNET_URL
        } else {
            FUTURES_MAINNET_URL
        }
    }

    pub fn client(&self) -> &Client {
        &self.client
    }

    async fn get_json(
        &self,
        url: &str,
        params: &[(&str, String)],
        weight: u32,
        high_priority: bool,
    ) -> BotResult<Value> {
        let mut backoff = 0.5_f64;
        for attempt in 0..4 {
            self.limiter
                .acquire(weight, high_priority)
                .await
                .map_err(BotError::Http)?;
            let resp_res = self.client.get(url).query(params).send().await;
            let resp = match resp_res {
                Ok(r) => r,
                Err(e) => {
                    if attempt < 3 {
                        tokio::time::sleep(Duration::from_secs_f64(backoff)).await;
                        backoff *= 2.0;
                        continue;
                    }
                    return Err(BotError::Http(format!("请求 {url} 失败: {e}")));
                }
            };
            if let Some(w_hdr) = resp
                .headers()
                .get("x-mbx-used-weight-1m")
                .and_then(|v| v.to_str().ok())
            {
                self.limiter.update_used_weight(w_hdr).await;
            }
            let status = resp.status().as_u16();
            if status == 418 {
                let ra = resp
                    .headers()
                    .get("retry-after")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.parse::<f64>().ok())
                    .unwrap_or(120.0);
                self.limiter.record_ban(ra).await;
                return Err(BotError::Http(format!(
                    "币安 IP 封禁 (418)，Retry-After={ra}s"
                )));
            }
            if status == 429 && attempt < 3 {
                let ra = resp
                    .headers()
                    .get("retry-after")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.parse::<f64>().ok())
                    .unwrap_or(backoff)
                    .min(10.0);
                tokio::time::sleep(Duration::from_secs_f64(ra)).await;
                backoff *= 2.0;
                continue;
            }
            if status >= 400 {
                let body = resp.text().await.unwrap_or_default();
                return Err(BotError::Http(format!("币安 REST HTTP {status}: {body}")));
            }
            return resp
                .json::<Value>()
                .await
                .map_err(|e| BotError::Http(format!("解析 JSON 失败: {e}")));
        }
        Err(BotError::Http(format!("请求 {url} 重试耗尽")))
    }

    pub async fn fetch_server_time(&self) -> BotResult<(i64, f64)> {
        let url = format!("{}/fapi/v1/time", self.futures_base_url());
        let start = Instant::now();
        let data = self.get_json(&url, &[], 1, true).await?;
        let rtt_ms = start.elapsed().as_secs_f64() * 1000.0;
        let server_ts = data["serverTime"]
            .as_i64()
            .unwrap_or_else(|| Utc::now().timestamp_millis());
        Ok((server_ts, rtt_ms))
    }

    pub async fn get_cached_rule(&self, symbol: &str) -> Option<SymbolRules> {
        let guard = self.rules_cache.read().await;
        guard.1.get(&symbol.to_ascii_uppercase()).cloned()
    }

    pub async fn fetch_exchange_info(
        &self,
        force: bool,
    ) -> BotResult<HashMap<String, SymbolRules>> {
        if !force {
            let guard = self.rules_cache.read().await;
            if let Some(ts) = guard.0 {
                if ts.elapsed() < Duration::from_secs(86_400) && !guard.1.is_empty() {
                    return Ok(guard.1.clone());
                }
            }
        }
        let url = format!("{}/fapi/v1/exchangeInfo", self.futures_base_url());
        let data = self.get_json(&url, &[], 1, false).await?;
        let mut map = HashMap::new();
        if let Some(syms) = data["symbols"].as_array() {
            for s in syms {
                let sym = s["symbol"].as_str().unwrap_or("").to_ascii_uppercase();
                if sym.is_empty() {
                    continue;
                }
                let mut rule = SymbolRules {
                    symbol: sym.clone(),
                    ..SymbolRules::default()
                };
                if let Some(filters) = s["filters"].as_array() {
                    for f in filters {
                        match f["filterType"].as_str().unwrap_or("") {
                            "PRICE_FILTER" => {
                                if let Some(t) = f["tickSize"].as_str() {
                                    rule.tick_size = parse_decimal(t, rule.tick_size);
                                }
                            }
                            "LOT_SIZE" => {
                                if let Some(st) = f["stepSize"].as_str() {
                                    rule.step_size = parse_decimal(st, rule.step_size);
                                }
                                if let Some(mq) = f["minQty"].as_str() {
                                    rule.min_qty = parse_decimal(mq, rule.min_qty);
                                }
                            }
                            "MIN_NOTIONAL" | "NOTIONAL" => {
                                if let Some(n) =
                                    f["notional"].as_str().or_else(|| f["minNotional"].as_str())
                                {
                                    rule.min_notional =
                                        parse_decimal(n, rule.min_notional).max(Decimal::from(5));
                                }
                            }
                            _ => {}
                        }
                    }
                }
                map.insert(sym, rule);
            }
        }
        let mut w = self.rules_cache.write().await;
        *w = (Some(Instant::now()), map.clone());
        Ok(map)
    }

    pub async fn fetch_klines(
        &self,
        symbol: &str,
        interval: &str,
        limit: usize,
        market: &str,
        start_time: Option<i64>,
        end_time: Option<i64>,
    ) -> BotResult<Vec<KLineBar>> {
        let mkt = normalize_market(market);
        let (url, eff_limit) = if mkt == "spot" {
            (
                format!("{SPOT_BASE_URL}/api/v3/klines"),
                limit.clamp(1, 1000),
            )
        } else {
            (
                format!("{}/fapi/v1/klines", self.futures_base_url()),
                limit.clamp(1, 1500),
            )
        };
        let mut params = vec![
            ("symbol", symbol.to_ascii_uppercase()),
            ("interval", interval.to_string()),
            ("limit", eff_limit.to_string()),
        ];
        if let Some(s) = start_time {
            params.push(("startTime", s.to_string()));
        }
        if let Some(e) = end_time {
            params.push(("endTime", e.to_string()));
        }
        let weight = if eff_limit <= 500 { 2 } else { 5 };
        let data = self.get_json(&url, &params, weight, false).await?;
        let mut out = Vec::new();
        if let Some(arr) = data.as_array() {
            for row in arr {
                let Some(items) = row.as_array() else {
                    continue;
                };
                if items.len() < 6 {
                    continue;
                }
                let parse_f = |v: &Value| -> f64 {
                    v.as_str()
                        .and_then(|s| s.parse::<f64>().ok())
                        .or_else(|| v.as_f64())
                        .unwrap_or(0.0)
                };
                out.push(KLineBar {
                    ts: items[0].as_i64().unwrap_or(0),
                    open: parse_f(&items[1]),
                    high: parse_f(&items[2]),
                    low: parse_f(&items[3]),
                    close: parse_f(&items[4]),
                    volume: parse_f(&items[5]),
                });
            }
        }
        Ok(out)
    }

    pub async fn fetch_ticker_24hr(&self, symbol: Option<&str>, market: &str) -> BotResult<Value> {
        let mkt = normalize_market(market);
        let url = if mkt == "spot" {
            format!("{SPOT_BASE_URL}/api/v3/ticker/24hr")
        } else {
            format!("{}/fapi/v1/ticker/24hr", self.futures_base_url())
        };
        let (params, weight) = if let Some(s) = symbol {
            (vec![("symbol", s.to_ascii_uppercase())], 1)
        } else {
            (Vec::new(), 40)
        };
        self.get_json(&url, &params, weight, false).await
    }

    pub async fn fetch_premium_index(&self, symbol: &str) -> BotResult<PremiumIndex> {
        let url = format!("{}/fapi/v1/premiumIndex", self.futures_base_url());
        let data = self
            .get_json(&url, &[("symbol", symbol.to_ascii_uppercase())], 1, false)
            .await?;
        let pf = |k: &str| -> f64 {
            data[k]
                .as_str()
                .and_then(|s| s.parse::<f64>().ok())
                .or_else(|| data[k].as_f64())
                .unwrap_or(0.0)
        };
        Ok(PremiumIndex {
            mark_price: pf("markPrice"),
            funding_rate: pf("lastFundingRate"),
            next_funding_ms: data["nextFundingTime"].as_i64().unwrap_or(0),
        })
    }

    pub async fn fetch_funding_rate_hist(
        &self,
        symbol: &str,
        limit: usize,
        start_time: Option<i64>,
        end_time: Option<i64>,
    ) -> BotResult<Vec<FundingRecord>> {
        let url = format!("{}/fapi/v1/fundingRate", self.futures_base_url());
        let mut params = vec![
            ("symbol", symbol.to_ascii_uppercase()),
            ("limit", limit.clamp(1, 1000).to_string()),
        ];
        if let Some(s) = start_time {
            params.push(("startTime", s.to_string()));
        }
        if let Some(e) = end_time {
            params.push(("endTime", e.to_string()));
        }
        let data = self.get_json(&url, &params, 1, false).await?;
        let mut out = Vec::new();
        if let Some(arr) = data.as_array() {
            for r in arr {
                let ts = r["fundingTime"].as_i64().unwrap_or(0);
                let rate = r["fundingRate"]
                    .as_str()
                    .and_then(|s| s.parse::<f64>().ok())
                    .or_else(|| r["fundingRate"].as_f64())
                    .unwrap_or(0.0);
                out.push(FundingRecord { ts, rate });
            }
        }
        Ok(out)
    }

    pub async fn fetch_oi_hist(
        &self,
        symbol: &str,
        period: &str,
        limit: usize,
        start_time: Option<i64>,
        end_time: Option<i64>,
    ) -> BotResult<Vec<OiRecord>> {
        let url = format!("{}/futures/data/openInterestHist", self.futures_base_url());
        let mut params = vec![
            ("symbol", symbol.to_ascii_uppercase()),
            ("period", period.to_string()),
            ("limit", limit.clamp(1, 500).to_string()),
        ];
        if let Some(s) = start_time {
            params.push(("startTime", s.to_string()));
        }
        if let Some(e) = end_time {
            params.push(("endTime", e.to_string()));
        }
        let data = self.get_json(&url, &params, 1, false).await?;
        let mut out = Vec::new();
        if let Some(arr) = data.as_array() {
            for r in arr {
                let ts = r["timestamp"].as_i64().unwrap_or(0);
                let val = r["sumOpenInterestValue"]
                    .as_str()
                    .and_then(|s| s.parse::<f64>().ok())
                    .or_else(|| r["sumOpenInterestValue"].as_f64())
                    .unwrap_or(0.0);
                out.push(OiRecord { ts, value: val });
            }
        }
        Ok(out)
    }

    pub async fn fetch_taker_ratio_hist(
        &self,
        symbol: &str,
        period: &str,
        limit: usize,
        start_time: Option<i64>,
        end_time: Option<i64>,
    ) -> BotResult<Vec<RatioRecord>> {
        let url = format!(
            "{}/futures/data/takerlongshortRatio",
            self.futures_base_url()
        );
        let mut params = vec![
            ("symbol", symbol.to_ascii_uppercase()),
            ("period", period.to_string()),
            ("limit", limit.clamp(1, 500).to_string()),
        ];
        if let Some(s) = start_time {
            params.push(("startTime", s.to_string()));
        }
        if let Some(e) = end_time {
            params.push(("endTime", e.to_string()));
        }
        let data = self.get_json(&url, &params, 1, false).await?;
        let mut out = Vec::new();
        if let Some(arr) = data.as_array() {
            for r in arr {
                let ts = r["timestamp"].as_i64().unwrap_or(0);
                let ratio = r["buySellRatio"]
                    .as_str()
                    .and_then(|s| s.parse::<f64>().ok())
                    .or_else(|| r["buySellRatio"].as_f64())
                    .unwrap_or(1.0);
                out.push(RatioRecord { ts, ratio });
            }
        }
        Ok(out)
    }

    pub async fn fetch_market_symbols(&self, market: &str) -> BotResult<Vec<MarketSymbolDto>> {
        let mkt = market.trim().to_ascii_lowercase();
        let all_cached = {
            let g = self.symbols_cache.read().await;
            if let Some(ts) = g.0 {
                if ts.elapsed() < Duration::from_secs(300) && !g.1.is_empty() {
                    Some(g.1.clone())
                } else {
                    None
                }
            } else {
                None
            }
        };

        let all = match all_cached {
            Some(v) => v,
            None => {
                let mut list = Vec::new();
                // Futures USDT perpetuals
                if let Ok(info) = self
                    .get_json(
                        &format!("{}/fapi/v1/exchangeInfo", self.futures_base_url()),
                        &[],
                        1,
                        false,
                    )
                    .await
                {
                    let ticker_map = self
                        .fetch_ticker_24hr(None, "futures")
                        .await
                        .ok()
                        .map(|v| {
                            let mut m = HashMap::new();
                            if let Some(arr) = v.as_array() {
                                for it in arr {
                                    if let Some(sym) = it["symbol"].as_str() {
                                        m.insert(sym.to_string(), it.clone());
                                    }
                                }
                            }
                            m
                        })
                        .unwrap_or_default();
                    if let Some(syms) = info["symbols"].as_array() {
                        for s in syms {
                            let status = s["status"].as_str().unwrap_or("");
                            let quote = s["quoteAsset"].as_str().unwrap_or("");
                            let ctype = s["contractType"].as_str().unwrap_or("");
                            if status == "TRADING"
                                && quote == "USDT"
                                && (ctype == "PERPETUAL"
                                    || ctype == "TRADIFI_PERPETUAL"
                                    || ctype == "PRE_IPO"
                                    || ctype.ends_with("_PERPETUAL"))
                            {
                                let sym = s["symbol"].as_str().unwrap_or("").to_string();
                                let base = s["baseAsset"].as_str().unwrap_or("").to_string();
                                let tk = ticker_map.get(&sym);
                                let pf = |k: &str| {
                                    tk.and_then(|t| {
                                        t[k].as_str()
                                            .and_then(|x| x.parse::<f64>().ok())
                                            .or_else(|| t[k].as_f64())
                                    })
                                };
                                list.push(MarketSymbolDto {
                                    symbol: sym,
                                    base_asset: base,
                                    quote_asset: "USDT".to_string(),
                                    market: "futures".to_string(),
                                    last_price: pf("lastPrice"),
                                    change_pct_24h: pf("priceChangePercent"),
                                    quote_volume_24h: pf("quoteVolume"),
                                });
                            }
                        }
                    }
                }
                // Spot USDT symbols (excluding leveraged tokens)
                if let Ok(info) = self
                    .get_json(
                        &format!("{SPOT_BASE_URL}/api/v3/exchangeInfo"),
                        &[("symbolStatus", "TRADING".to_string())],
                        20,
                        false,
                    )
                    .await
                {
                    let ticker_map = self
                        .fetch_ticker_24hr(None, "spot")
                        .await
                        .ok()
                        .map(|v| {
                            let mut m = HashMap::new();
                            if let Some(arr) = v.as_array() {
                                for it in arr {
                                    if let Some(sym) = it["symbol"].as_str() {
                                        m.insert(sym.to_string(), it.clone());
                                    }
                                }
                            }
                            m
                        })
                        .unwrap_or_default();
                    if let Some(syms) = info["symbols"].as_array() {
                        for s in syms {
                            let quote = s["quoteAsset"].as_str().unwrap_or("");
                            let sym = s["symbol"].as_str().unwrap_or("").to_string();
                            let base = s["baseAsset"].as_str().unwrap_or("").to_string();
                            if quote != "USDT"
                                || base.ends_with("UP")
                                || base.ends_with("DOWN")
                                || base.ends_with("BULL")
                                || base.ends_with("BEAR")
                            {
                                continue;
                            }
                            let tk = ticker_map.get(&sym);
                            let pf = |k: &str| {
                                tk.and_then(|t| {
                                    t[k].as_str()
                                        .and_then(|x| x.parse::<f64>().ok())
                                        .or_else(|| t[k].as_f64())
                                })
                            };
                            list.push(MarketSymbolDto {
                                symbol: sym,
                                base_asset: base,
                                quote_asset: "USDT".to_string(),
                                market: "spot".to_string(),
                                last_price: pf("lastPrice"),
                                change_pct_24h: pf("priceChangePercent"),
                                quote_volume_24h: pf("quoteVolume"),
                            });
                        }
                    }
                }
                list.sort_by(|a, b| {
                    b.quote_volume_24h
                        .unwrap_or(0.0)
                        .partial_cmp(&a.quote_volume_24h.unwrap_or(0.0))
                        .unwrap_or(std::cmp::Ordering::Equal)
                });
                let mut w = self.symbols_cache.write().await;
                *w = (Some(Instant::now()), list.clone());
                list
            }
        };

        Ok(match mkt.as_str() {
            "futures" => all.into_iter().filter(|s| s.market == "futures").collect(),
            "spot" => all.into_iter().filter(|s| s.market == "spot").collect(),
            _ => all,
        })
    }
}
