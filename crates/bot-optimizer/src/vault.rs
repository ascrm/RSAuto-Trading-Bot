use bot_domain::config::{timeframe_ms, to_binance_symbol};
use bot_domain::dto::KLineBar;
use bot_domain::error::{BotError, BotResult};
use bot_storage::{FundingRecord, MarketDataStore, SqliteRepository};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitSpec {
    pub strategy: String,
    pub timeframe: String,
    pub symbols: Vec<String>,
    pub step_ms: i64,
    pub start_ms: i64,
    pub dev_end_ms: i64,
    pub holdout_end_ms: i64,
    pub warmup_bars: usize,
    pub dataset_fingerprint: String,
}

impl SplitSpec {
    pub fn split(
        strategy: &str,
        timeframe: &str,
        symbols: &[String],
        start_ms: i64,
        end_ms: i64,
        holdout_ratio: f64,
        warmup_bars: usize,
    ) -> BotResult<Self> {
        let step_ms = timeframe_ms(timeframe)
            .ok_or_else(|| BotError::InvalidInput(format!("不支持的周期: {timeframe}")))?;
        if end_ms <= start_ms {
            return Err(BotError::InvalidInput(
                "结束时间必须大于开始时间".to_string(),
            ));
        }
        if !(0.10..=0.40).contains(&holdout_ratio) {
            return Err(BotError::InvalidInput(
                "Holdout 比例必须在 [0.10, 0.40] 之间".to_string(),
            ));
        }
        let total_span = end_ms - start_ms;
        if total_span < step_ms * (warmup_bars as i64 + 200) {
            return Err(BotError::InvalidInput(
                "回溯时间跨度不足以满足预热与评估要求".to_string(),
            ));
        }
        let mut syms: Vec<String> = symbols.iter().map(|s| to_binance_symbol(s)).collect();
        syms.sort();
        syms.dedup();
        if syms.is_empty() {
            return Err(BotError::InvalidInput("币种池不能为空".to_string()));
        }

        let dev_end_ms =
            ((start_ms + (total_span as f64 * (1.0 - holdout_ratio)) as i64) / step_ms) * step_ms;
        let holdout_end_ms = (end_ms / step_ms) * step_ms;
        if holdout_end_ms <= dev_end_ms + step_ms * 48 {
            return Err(BotError::InvalidInput("Holdout 锁箱区间过短".to_string()));
        }

        let canonical = json!({
            "dev_end_ms": dev_end_ms,
            "holdout_end_ms": holdout_end_ms,
            "start_ms": start_ms,
            "strategy": strategy,
            "symbols": syms,
            "timeframe": timeframe,
        });
        let raw = bot_engine::canonical_json_bytes(&canonical);
        let mut hasher = Sha256::new();
        hasher.update(&raw);
        let fp = hex::encode(hasher.finalize());

        Ok(Self {
            strategy: strategy.to_string(),
            timeframe: timeframe.to_string(),
            symbols: syms,
            step_ms,
            start_ms,
            dev_end_ms,
            holdout_end_ms,
            warmup_bars,
            dataset_fingerprint: fp,
        })
    }
}

/// Symmetric holdout overlap ratio (P0-06): prevents lengthening lookback to bypass >50% guard.
pub fn compute_holdout_overlap(start_a: i64, end_a: i64, start_b: i64, end_b: i64) -> f64 {
    let inter = (end_a.min(end_b) - start_a.max(start_b)).max(0) as f64;
    let span_a = (end_a - start_a).max(1) as f64;
    let span_b = (end_b - start_b).max(1) as f64;
    inter / span_a.min(span_b)
}

pub async fn check_and_seal_holdout(
    repo: &SqliteRepository,
    session_id: &str,
    spec: &SplitSpec,
) -> BotResult<()> {
    let existing = repo.list_holdout_audits_for_overlap(&spec.strategy).await?;
    for (fp, old_sess, old_dev_end, old_holdout_end, status) in existing {
        let ov = compute_holdout_overlap(
            spec.dev_end_ms,
            spec.holdout_end_ms,
            old_dev_end,
            old_holdout_end,
        );
        if ov > 0.50 {
            return Err(BotError::InvalidInput(format!(
                "Holdout 盲测区间与历史会话 {old_sess} (状态 {status}, fp={}...) 重叠率达 {:.1}% (>50%)，已拦截防过拟合",
                &fp[..fp.len().min(8)],
                ov * 100.0
            )));
        }
    }
    repo.create_or_reuse_sealed_audit(
        &spec.dataset_fingerprint,
        session_id,
        &spec.strategy,
        &spec.symbols,
        spec.dev_end_ms,
        spec.holdout_end_ms,
    )
    .await
}

/// Physical read boundary enforcer (P0-06: zero 1-bar leak between DEV and HOLDOUT).
pub struct VaultSealedMarketReader<'a> {
    store: &'a MarketDataStore,
    dev_end_ms: i64,
    step_ms: i64,
    holdout_mode: bool,
}

impl<'a> VaultSealedMarketReader<'a> {
    pub fn dev(store: &'a MarketDataStore, dev_end_ms: i64, step_ms: i64) -> Self {
        Self {
            store,
            dev_end_ms,
            step_ms,
            holdout_mode: false,
        }
    }

    pub fn holdout(store: &'a MarketDataStore, dev_end_ms: i64, step_ms: i64) -> Self {
        Self {
            store,
            dev_end_ms,
            step_ms,
            holdout_mode: true,
        }
    }

    pub fn load_klines(
        &self,
        symbol: &str,
        timeframe: &str,
        start_ms: i64,
        end_ms: i64,
    ) -> BotResult<Vec<KLineBar>> {
        let eff_end = if self.holdout_mode {
            end_ms
        } else {
            end_ms.min(self.dev_end_ms - 1)
        };
        let rows = self
            .store
            .load_klines(symbol, timeframe, start_ms, eff_end, "futures")?;
        if self.holdout_mode {
            Ok(rows)
        } else {
            // Strict DEV filter: bar MUST close at or before dev_end_ms (excludes bar opening at dev_end_ms!)
            Ok(rows
                .into_iter()
                .filter(|b| b.ts + self.step_ms <= self.dev_end_ms)
                .collect())
        }
    }

    pub fn load_funding_rates(
        &self,
        symbol: &str,
        start_ms: i64,
        end_ms: i64,
    ) -> BotResult<Vec<FundingRecord>> {
        let eff_end = if self.holdout_mode {
            end_ms
        } else {
            end_ms.min(self.dev_end_ms - 1)
        };
        let rows = self.store.load_funding_rates(symbol, start_ms, eff_end)?;
        if self.holdout_mode {
            Ok(rows)
        } else {
            Ok(rows
                .into_iter()
                .filter(|r| r.ts < self.dev_end_ms)
                .collect())
        }
    }
}
