use bot_domain::decimal_util::dec_from_f64;
use bot_domain::dto::TickerData;
use rust_decimal::Decimal;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Default)]
pub struct FundingMeta {
    pub funding_rate: f64,
    pub next_funding_ms: i64,
    pub event_ms: i64,
}

#[derive(Debug, Clone, Default)]
pub struct MarketSnapshotMem {
    pub mark_prices: HashMap<String, Decimal>,
    pub funding_meta: HashMap<String, FundingMeta>,
    pub tickers: HashMap<String, TickerData>,
    pub last_ws_spot_msg_ms: i64,
    pub last_ws_futures_msg_ms: i64,
    pub last_ws_private_msg_ms: i64,
    pub ws_spot_status: String,
    pub ws_futures_status: String,
    pub ws_private_status: String,
    pub oi_cache: HashMap<String, (i64, f64)>,
}

#[derive(Clone, Default)]
pub struct MarketState {
    inner: Arc<RwLock<MarketSnapshotMem>>,
}

impl MarketState {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(RwLock::new(MarketSnapshotMem {
                ws_spot_status: "idle".to_string(),
                ws_futures_status: "idle".to_string(),
                ws_private_status: "idle".to_string(),
                ..MarketSnapshotMem::default()
            })),
        }
    }

    pub async fn update_mark_price(
        &self,
        sym: &str,
        mark: f64,
        funding: f64,
        next_ms: i64,
        ev_ms: i64,
    ) {
        let mut g = self.inner.write().await;
        if mark > 0.0 && mark.is_finite() {
            g.mark_prices
                .insert(sym.to_ascii_uppercase(), dec_from_f64(mark));
        }
        g.funding_meta.insert(
            sym.to_ascii_uppercase(),
            FundingMeta {
                funding_rate: funding,
                next_funding_ms: next_ms,
                event_ms: ev_ms,
            },
        );
        g.last_ws_futures_msg_ms = ev_ms;
    }

    pub async fn update_ticker(&self, market: &str, sym: &str, ticker: TickerData, ev_ms: i64) {
        let mut g = self.inner.write().await;
        let key = format!("{market}:{sym}");
        if ticker.last > 0.0 && market.eq_ignore_ascii_case("futures") {
            g.mark_prices
                .entry(sym.to_ascii_uppercase())
                .or_insert_with(|| dec_from_f64(ticker.last));
        }
        g.tickers.insert(key, ticker);
        if market.eq_ignore_ascii_case("spot") {
            g.last_ws_spot_msg_ms = ev_ms;
        } else {
            g.last_ws_futures_msg_ms = ev_ms;
        }
    }

    pub async fn set_ws_status(&self, channel: &str, status: &str) {
        let mut g = self.inner.write().await;
        match channel {
            "spot" => g.ws_spot_status = status.to_string(),
            "futures" => g.ws_futures_status = status.to_string(),
            "private" => g.ws_private_status = status.to_string(),
            _ => {}
        }
    }

    pub async fn price_map(&self) -> HashMap<String, Decimal> {
        self.inner.read().await.mark_prices.clone()
    }

    pub async fn mark_price(&self, sym: &str) -> Option<Decimal> {
        self.inner
            .read()
            .await
            .mark_prices
            .get(&sym.to_ascii_uppercase())
            .copied()
    }

    pub async fn funding_meta(&self, sym: &str) -> Option<FundingMeta> {
        self.inner
            .read()
            .await
            .funding_meta
            .get(&sym.to_ascii_uppercase())
            .cloned()
    }

    pub async fn ws_snapshot(&self) -> (String, String, String, i64, i64, i64) {
        let g = self.inner.read().await;
        (
            g.ws_spot_status.clone(),
            g.ws_futures_status.clone(),
            g.ws_private_status.clone(),
            g.last_ws_spot_msg_ms,
            g.last_ws_futures_msg_ms,
            g.last_ws_private_msg_ms,
        )
    }

    pub async fn mark_spot_msg(&self, ts_ms: i64) {
        self.inner.write().await.last_ws_spot_msg_ms = ts_ms;
    }

    pub async fn mark_futures_msg(&self, ts_ms: i64) {
        self.inner.write().await.last_ws_futures_msg_ms = ts_ms;
    }

    pub async fn mark_private_msg(&self, ts_ms: i64) {
        self.inner.write().await.last_ws_private_msg_ms = ts_ms;
    }

    pub async fn get_cached_oi(&self, sym: &str) -> Option<(i64, f64)> {
        self.inner.read().await.oi_cache.get(sym).copied()
    }

    pub async fn set_cached_oi(&self, sym: &str, ts_ms: i64, oi: f64) {
        self.inner
            .write()
            .await
            .oi_cache
            .insert(sym.to_string(), (ts_ms, oi));
    }
}
