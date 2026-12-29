use rand::Rng;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

#[derive(Debug)]
struct LimiterState {
    weight_limit: f64,
    used_weight: f64,
    tokens: f64,
    last_refill: Instant,
    window_start: Instant,
    banned_until: Option<Instant>,
}

#[derive(Clone)]
pub struct BinanceRateLimiter {
    inner: Arc<Mutex<LimiterState>>,
}

impl Default for BinanceRateLimiter {
    fn default() -> Self {
        Self::new(2400)
    }
}

impl BinanceRateLimiter {
    pub fn new(weight_limit_per_min: u32) -> Self {
        let limit = weight_limit_per_min.max(60) as f64;
        let now = Instant::now();
        Self {
            inner: Arc::new(Mutex::new(LimiterState {
                weight_limit: limit,
                used_weight: 0.0,
                tokens: limit,
                last_refill: now,
                window_start: now,
                banned_until: None,
            })),
        }
    }

    pub async fn update_used_weight(&self, header_val: &str) {
        let Ok(w) = header_val.trim().parse::<f64>() else {
            return;
        };
        if !w.is_finite() || w < 0.0 {
            return;
        }
        let mut st = self.inner.lock().await;
        let now = Instant::now();
        if now.duration_since(st.window_start) >= Duration::from_secs(60) || w < st.used_weight {
            st.window_start = now;
            st.used_weight = w;
        } else {
            st.used_weight = st.used_weight.max(w);
        }
        let remain = (st.weight_limit - st.used_weight).max(0.0);
        st.tokens = st.tokens.min(remain);
    }

    pub async fn record_ban(&self, retry_after_sec: f64) {
        let secs = retry_after_sec.clamp(5.0, 3600.0);
        let mut st = self.inner.lock().await;
        st.banned_until = Some(Instant::now() + Duration::from_secs_f64(secs));
    }

    pub async fn acquire(&self, weight: u32, high_priority: bool) -> Result<(), String> {
        let w = weight.max(1) as f64;
        let sleep_dur = {
            let mut st = self.inner.lock().await;
            let now = Instant::now();

            if let Some(until) = st.banned_until {
                if now < until {
                    let remain = until.duration_since(now);
                    if !high_priority {
                        return Err(format!(
                            "触发币安 IP 封禁 (418)，剩余 {:.1} 秒",
                            remain.as_secs_f64()
                        ));
                    }
                    return Ok(());
                }
                st.banned_until = None;
            }

            let elapsed = now.duration_since(st.last_refill).as_secs_f64();
            let refill_rate = st.weight_limit / 60.0;
            st.tokens = (st.tokens + elapsed * refill_rate).min(st.weight_limit);
            st.last_refill = now;

            if now.duration_since(st.window_start) >= Duration::from_secs(60) {
                st.window_start = now;
                st.used_weight = 0.0;
            }

            if high_priority {
                st.tokens = (st.tokens - w).max(0.0);
                st.used_weight += w;
                return Ok(());
            }

            let usage_ratio = st.used_weight / st.weight_limit;
            let wait_sec = if usage_ratio >= 0.90 {
                let win_elapsed = now.duration_since(st.window_start).as_secs_f64();
                let jitter: f64 = rand::thread_rng().gen_range(0.05..0.35);
                (60.0 - win_elapsed).max(1.0) + jitter
            } else if usage_ratio >= 0.75 {
                ((usage_ratio - 0.70) * 5.0).min(1.5)
            } else if st.tokens < w {
                ((w - st.tokens) / refill_rate).max(0.05)
            } else {
                0.0
            };

            st.tokens = (st.tokens - w).max(0.0);
            st.used_weight += w;
            Duration::from_secs_f64(wait_sec.max(0.0))
        };

        if sleep_dur > Duration::ZERO {
            tokio::time::sleep(sleep_dur).await;
        }
        Ok(())
    }
}
