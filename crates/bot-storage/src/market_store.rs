use arrow::array::{Array, Float64Array, Int64Array};
use arrow::datatypes::{DataType, Field, Schema};
use arrow::record_batch::RecordBatch;
use bot_domain::config::{normalize_market, timeframe_ms, to_binance_symbol};
use bot_domain::dto::KLineBar;
use bot_domain::error::{BotError, BotResult};
use chrono::{DateTime, Datelike, Duration, NaiveDate, NaiveDateTime, Utc};
use dashmap::DashMap;
use fs2::FileExt;
use parquet::arrow::arrow_reader::ParquetRecordBatchReaderBuilder;
use parquet::arrow::ArrowWriter;
use parquet::file::properties::WriterProperties;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs::{File, OpenOptions};
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use tokio::sync::Semaphore;
use tracing::warn;
use uuid::Uuid;

pub const FIVE_MIN_MS: i64 = 300_000;
pub const EIGHT_HOUR_MS: i64 = 8 * 3_600_000;
const VISION_METRICS_BASE: &str = "https://data.binance.vision/data/futures/um/daily/metrics";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct OiRecord {
    pub ts: i64,
    pub value: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct RatioRecord {
    pub ts: i64,
    pub ratio: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct FundingRecord {
    pub ts: i64,
    pub rate: f64,
}

fn safe_interval(interval: &str) -> &str {
    let trimmed = interval.trim();
    if trimmed == "1M" {
        "1month"
    } else {
        trimmed
    }
}

fn month_key_utc(ts_ms: i64) -> String {
    DateTime::<Utc>::from_timestamp_millis(ts_ms.max(0))
        .map(|dt| format!("{:04}-{:02}", dt.year(), dt.month()))
        .unwrap_or_else(|| "1970-01".to_string())
}

fn month_stem_re() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^\d{4}-\d{2}$").ok())
        .as_ref()
}

fn list_relevant_parquet_files(base_dir: &Path, start_ms: i64, end_ms: i64) -> Vec<PathBuf> {
    if !base_dir.exists() {
        return Vec::new();
    }
    let start_ym = month_key_utc(start_ms);
    let end_ym = month_key_utc(end_ms);
    let re = month_stem_re();
    let Ok(entries) = std::fs::read_dir(base_dir) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            if p.extension().and_then(|s| s.to_str()) != Some("parquet") {
                return false;
            }
            let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("");
            let is_month = re.is_some_and(|r| r.is_match(stem));
            !is_month || (stem >= start_ym.as_str() && stem <= end_ym.as_str())
        })
        .collect();
    files.sort();
    files
}

fn extract_i64_col(batch: &RecordBatch, name: &str) -> BotResult<Vec<i64>> {
    let col = batch
        .column_by_name(name)
        .ok_or_else(|| BotError::Storage(format!("Parquet 缺少列: {name}")))?;
    if let Some(arr) = col.as_any().downcast_ref::<Int64Array>() {
        return Ok((0..arr.len()).map(|i| arr.value(i)).collect());
    }
    Err(BotError::Storage(format!("Parquet 列 {name} 不是 Int64")))
}

fn extract_f64_col(batch: &RecordBatch, name: &str) -> BotResult<Vec<f64>> {
    let col = batch
        .column_by_name(name)
        .ok_or_else(|| BotError::Storage(format!("Parquet 缺少列: {name}")))?;
    if let Some(arr) = col.as_any().downcast_ref::<Float64Array>() {
        return Ok((0..arr.len())
            .map(|i| if arr.is_null(i) { 0.0 } else { arr.value(i) })
            .collect());
    }
    Err(BotError::Storage(format!("Parquet 列 {name} 不是 Float64")))
}

fn parse_vision_ts_ms(raw: &str) -> Option<i64> {
    let text = raw.trim();
    if text.is_empty() {
        return None;
    }
    if text.bytes().all(|b| b.is_ascii_digit()) {
        let val = text.parse::<i64>().ok()?;
        return Some(if val >= 1_000_000_000_000 {
            val
        } else {
            val * 1000
        });
    }
    let slice = if text.len() >= 19 { &text[..19] } else { text };
    for fmt in ["%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S"] {
        if let Ok(ndt) = NaiveDateTime::parse_from_str(slice, fmt) {
            return Some(ndt.and_utc().timestamp_millis());
        }
    }
    None
}

pub fn parse_metrics_zip(raw_bytes: &[u8]) -> BotResult<(Vec<OiRecord>, Vec<RatioRecord>)> {
    let cursor = Cursor::new(raw_bytes);
    let mut archive = zip::ZipArchive::new(cursor)
        .map_err(|e| BotError::Storage(format!("解析 metrics ZIP 失败: {e}")))?;
    let mut csv_name: Option<String> = None;
    for i in 0..archive.len() {
        if let Ok(file) = archive.by_index(i) {
            let name = file.name().to_string();
            if name.to_ascii_lowercase().ends_with(".csv") {
                csv_name = Some(name);
                break;
            }
        }
    }
    let Some(name) = csv_name else {
        return Ok((Vec::new(), Vec::new()));
    };
    let mut entry = archive
        .by_name(&name)
        .map_err(|e| BotError::Storage(format!("打开 ZIP CSV 失败: {e}")))?;
    let mut content = String::new();
    entry
        .read_to_string(&mut content)
        .map_err(|e| BotError::Storage(format!("读取 CSV 失败: {e}")))?;

    let mut rdr = csv::ReaderBuilder::new()
        .has_headers(false)
        .flexible(true)
        .from_reader(content.as_bytes());
    let mut oi_rows = Vec::new();
    let mut ratio_rows = Vec::new();
    let mut ts_idx = 0_usize;
    let mut oi_idx = 3_usize;
    let mut ratio_idx: Option<usize> = None;

    for rec in rdr.records().flatten() {
        if rec.len() < 4 {
            continue;
        }
        let first = rec.get(0).unwrap_or("").trim().to_ascii_lowercase();
        if first == "create_time" || first == "timestamp" {
            for (idx, field) in rec.iter().enumerate() {
                let col = field.trim().to_ascii_lowercase();
                if col == first {
                    ts_idx = idx;
                } else if col == "sum_open_interest_value" {
                    oi_idx = idx;
                } else if col == "sum_taker_long_short_vol_ratio" {
                    ratio_idx = Some(idx);
                }
            }
            continue;
        }
        let Some(ts_ms) = rec.get(ts_idx).and_then(parse_vision_ts_ms) else {
            continue;
        };
        if let Some(v) = rec
            .get(oi_idx)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .and_then(|s| s.parse::<f64>().ok())
        {
            if v.is_finite() {
                oi_rows.push(OiRecord {
                    ts: ts_ms,
                    value: v,
                });
            }
        }
        let r_col = ratio_idx.unwrap_or(rec.len() - 1);
        if let Some(v) = rec
            .get(r_col)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .and_then(|s| s.parse::<f64>().ok())
        {
            if v.is_finite() {
                ratio_rows.push(RatioRecord {
                    ts: ts_ms,
                    ratio: v,
                });
            }
        }
    }

    Ok((oi_rows, ratio_rows))
}

pub fn find_missing_ranges(
    existing_ts: &[i64],
    start_ms: i64,
    end_ms: i64,
    step_ms: i64,
    gap_multiplier: f64,
    refresh_tail: bool,
) -> Vec<(i64, i64)> {
    if end_ms <= start_ms || step_ms <= 0 {
        return Vec::new();
    }
    if existing_ts.is_empty() {
        return vec![(start_ms, end_ms)];
    }
    let mut sorted = existing_ts.to_vec();
    sorted.sort_unstable();
    sorted.dedup();
    let max_gap = (step_ms as f64 * gap_multiplier).round() as i64;
    let mut raw: Vec<(i64, i64)> = Vec::new();

    if sorted[0] > start_ms + max_gap {
        raw.push((start_ms, sorted[0] - 1));
    }
    for win in sorted.windows(2) {
        if win[1] - win[0] > max_gap {
            raw.push((win[0] + 1, win[1] - 1));
        }
    }
    let last = sorted[sorted.len() - 1];
    if refresh_tail || last + max_gap < end_ms {
        let tail_start = if refresh_tail {
            (last - step_ms * 2).max(start_ms)
        } else {
            last + 1
        };
        if tail_start <= end_ms {
            raw.push((tail_start, end_ms));
        }
    }

    raw.sort_by_key(|r| r.0);
    let mut merged: Vec<(i64, i64)> = Vec::new();
    for (s, e) in raw {
        if e < s {
            continue;
        }
        if let Some(last_m) = merged.last_mut() {
            if s <= last_m.1 + 1 {
                last_m.1 = last_m.1.max(e);
                continue;
            }
        }
        merged.push((s, e));
    }
    merged
}

#[derive(Clone)]
pub struct MarketDataStore {
    market_dir: PathBuf,
    locks: Arc<DashMap<PathBuf, Arc<Mutex<()>>>>,
}

impl MarketDataStore {
    pub fn new(market_dir: PathBuf) -> Self {
        Self {
            market_dir,
            locks: Arc::new(DashMap::new()),
        }
    }

    pub fn market_dir(&self) -> &Path {
        &self.market_dir
    }

    fn dir(&self, dataset: &str, symbol: &str, interval: Option<&str>) -> PathBuf {
        let sym = to_binance_symbol(symbol);
        let mut p = self.market_dir.join(dataset).join(sym);
        if let Some(tf) = interval {
            p = p.join(safe_interval(tf));
        }
        p
    }

    fn with_file_lock<T, F>(&self, base_dir: &Path, ym: &str, f: F) -> BotResult<T>
    where
        F: FnOnce(&Path) -> BotResult<T>,
    {
        std::fs::create_dir_all(base_dir)
            .map_err(|e| BotError::Storage(format!("创建行情目录失败: {e}")))?;
        let lock_path = base_dir.join(format!(".{ym}.lock"));
        let mem_lock = self
            .locks
            .entry(lock_path.clone())
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone();
        let _guard = mem_lock
            .lock()
            .map_err(|_| BotError::Storage("行情线程锁异常".to_string()))?;
        let lock_file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(&lock_path)
            .map_err(|e| BotError::Storage(format!("打开行情锁文件失败: {e}")))?;
        lock_file
            .lock_exclusive()
            .map_err(|e| BotError::Storage(format!("获取跨进程行情锁失败: {e}")))?;
        let res = f(&base_dir.join(format!("{ym}.parquet")));
        let _ = lock_file.unlock();
        res
    }

    fn write_batch_atomic(target: &Path, batch: &RecordBatch) -> BotResult<()> {
        let file_name = target
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("part.parquet");
        let tmp = target.with_file_name(format!(
            "{file_name}.{}.{}.tmp",
            std::process::id(),
            &Uuid::new_v4().simple().to_string()[..8]
        ));
        {
            let file = File::create(&tmp)
                .map_err(|e| BotError::Storage(format!("创建临时 Parquet 失败: {e}")))?;
            let props = WriterProperties::builder().build();
            let mut writer = ArrowWriter::try_new(file, batch.schema(), Some(props))
                .map_err(|e| BotError::Storage(format!("初始化 Parquet Writer 失败: {e}")))?;
            writer
                .write(batch)
                .map_err(|e| BotError::Storage(format!("写入 Parquet 失败: {e}")))?;
            writer
                .close()
                .map_err(|e| BotError::Storage(format!("关闭 Parquet Writer 失败: {e}")))?;
        }
        if let Err(e) = std::fs::rename(&tmp, target) {
            let _ = std::fs::remove_file(&tmp);
            return Err(BotError::Storage(format!("原子替换 Parquet 失败: {e}")));
        }
        Ok(())
    }

    pub fn load_klines(
        &self,
        symbol: &str,
        timeframe: &str,
        start_ms: i64,
        end_ms: i64,
        market: &str,
    ) -> BotResult<Vec<KLineBar>> {
        let dataset = format!("klines_{}", normalize_market(market));
        let base_dir = self.dir(&dataset, symbol, Some(timeframe));
        let files = list_relevant_parquet_files(&base_dir, start_ms, end_ms);
        let mut dedup: BTreeMap<i64, KLineBar> = BTreeMap::new();
        for path in files {
            let file = File::open(&path)
                .map_err(|e| BotError::Storage(format!("打开 {:?} 失败: {e}", path)))?;
            let builder = ParquetRecordBatchReaderBuilder::try_new(file)
                .map_err(|e| BotError::Storage(format!("解析 Parquet {:?} 失败: {e}", path)))?;
            let reader = builder
                .build()
                .map_err(|e| BotError::Storage(format!("构建 Reader {:?} 失败: {e}", path)))?;
            for batch_res in reader {
                let batch = batch_res
                    .map_err(|e| BotError::Storage(format!("读取 Batch {:?} 失败: {e}", path)))?;
                let ts = extract_i64_col(&batch, "ts")?;
                let open = extract_f64_col(&batch, "open")?;
                let high = extract_f64_col(&batch, "high")?;
                let low = extract_f64_col(&batch, "low")?;
                let close = extract_f64_col(&batch, "close")?;
                let volume = extract_f64_col(&batch, "volume")?;
                for i in 0..ts.len() {
                    let t = ts[i];
                    if t >= start_ms && t <= end_ms {
                        dedup.insert(
                            t,
                            KLineBar {
                                ts: t,
                                open: open[i],
                                high: high[i],
                                low: low[i],
                                close: close[i],
                                volume: volume[i],
                            },
                        );
                    }
                }
            }
        }
        Ok(dedup.into_values().collect())
    }

    pub fn load_funding_rates(
        &self,
        symbol: &str,
        start_ms: i64,
        end_ms: i64,
    ) -> BotResult<Vec<FundingRecord>> {
        let base_dir = self.dir("funding_rate", symbol, None);
        let files = list_relevant_parquet_files(&base_dir, start_ms, end_ms);
        let mut dedup: BTreeMap<i64, FundingRecord> = BTreeMap::new();
        for path in files {
            let file = File::open(&path)
                .map_err(|e| BotError::Storage(format!("打开 {:?} 失败: {e}", path)))?;
            let reader = ParquetRecordBatchReaderBuilder::try_new(file)
                .map_err(|e| BotError::Storage(format!("解析 {:?} 失败: {e}", path)))?
                .build()
                .map_err(|e| BotError::Storage(format!("构建 Reader {:?} 失败: {e}", path)))?;
            for batch_res in reader {
                let batch = batch_res
                    .map_err(|e| BotError::Storage(format!("读取 {:?} 失败: {e}", path)))?;
                let ts = extract_i64_col(&batch, "ts")?;
                let rate = extract_f64_col(&batch, "rate")?;
                for i in 0..ts.len() {
                    let t = ts[i];
                    if t >= start_ms && t <= end_ms {
                        dedup.insert(
                            t,
                            FundingRecord {
                                ts: t,
                                rate: rate[i],
                            },
                        );
                    }
                }
            }
        }
        Ok(dedup.into_values().collect())
    }

    pub fn load_oi(&self, symbol: &str, start_ms: i64, end_ms: i64) -> BotResult<Vec<OiRecord>> {
        let base_dir = self.dir("open_interest_5m", symbol, None);
        let files = list_relevant_parquet_files(&base_dir, start_ms, end_ms);
        let mut dedup: BTreeMap<i64, OiRecord> = BTreeMap::new();
        for path in files {
            let file = File::open(&path)
                .map_err(|e| BotError::Storage(format!("打开 {:?} 失败: {e}", path)))?;
            let reader = ParquetRecordBatchReaderBuilder::try_new(file)
                .map_err(|e| BotError::Storage(format!("解析 {:?} 失败: {e}", path)))?
                .build()
                .map_err(|e| BotError::Storage(format!("构建 Reader {:?} 失败: {e}", path)))?;
            for batch_res in reader {
                let batch = batch_res
                    .map_err(|e| BotError::Storage(format!("读取 {:?} 失败: {e}", path)))?;
                let ts = extract_i64_col(&batch, "ts")?;
                let value = extract_f64_col(&batch, "value")?;
                for i in 0..ts.len() {
                    let t = ts[i];
                    if t >= start_ms && t <= end_ms {
                        dedup.insert(
                            t,
                            OiRecord {
                                ts: t,
                                value: value[i],
                            },
                        );
                    }
                }
            }
        }
        Ok(dedup.into_values().collect())
    }

    pub fn load_taker_ratio(
        &self,
        symbol: &str,
        start_ms: i64,
        end_ms: i64,
    ) -> BotResult<Vec<RatioRecord>> {
        let base_dir = self.dir("taker_ratio_5m", symbol, None);
        let files = list_relevant_parquet_files(&base_dir, start_ms, end_ms);
        let mut dedup: BTreeMap<i64, RatioRecord> = BTreeMap::new();
        for path in files {
            let file = File::open(&path)
                .map_err(|e| BotError::Storage(format!("打开 {:?} 失败: {e}", path)))?;
            let reader = ParquetRecordBatchReaderBuilder::try_new(file)
                .map_err(|e| BotError::Storage(format!("解析 {:?} 失败: {e}", path)))?
                .build()
                .map_err(|e| BotError::Storage(format!("构建 Reader {:?} 失败: {e}", path)))?;
            for batch_res in reader {
                let batch = batch_res
                    .map_err(|e| BotError::Storage(format!("读取 {:?} 失败: {e}", path)))?;
                let ts = extract_i64_col(&batch, "ts")?;
                let ratio = extract_f64_col(&batch, "ratio")?;
                for i in 0..ts.len() {
                    let t = ts[i];
                    if t >= start_ms && t <= end_ms {
                        dedup.insert(
                            t,
                            RatioRecord {
                                ts: t,
                                ratio: ratio[i],
                            },
                        );
                    }
                }
            }
        }
        Ok(dedup.into_values().collect())
    }

    pub fn load_derivatives(
        &self,
        symbol: &str,
        start_ms: i64,
        end_ms: i64,
    ) -> BotResult<(Vec<OiRecord>, Vec<RatioRecord>, Vec<FundingRecord>)> {
        Ok((
            self.load_oi(symbol, start_ms, end_ms)?,
            self.load_taker_ratio(symbol, start_ms, end_ms)?,
            self.load_funding_rates(symbol, start_ms, end_ms)?,
        ))
    }

    pub fn write_klines(
        &self,
        symbol: &str,
        timeframe: &str,
        market: &str,
        rows: &[KLineBar],
    ) -> BotResult<()> {
        if rows.is_empty() {
            return Ok(());
        }
        let dataset = format!("klines_{}", normalize_market(market));
        let base_dir = self.dir(&dataset, symbol, Some(timeframe));
        let mut by_month: BTreeMap<String, Vec<KLineBar>> = BTreeMap::new();
        for r in rows {
            by_month
                .entry(month_key_utc(r.ts))
                .or_default()
                .push(r.clone());
        }
        let schema = Arc::new(Schema::new(vec![
            Field::new("ts", DataType::Int64, false),
            Field::new("open", DataType::Float64, false),
            Field::new("high", DataType::Float64, false),
            Field::new("low", DataType::Float64, false),
            Field::new("close", DataType::Float64, false),
            Field::new("volume", DataType::Float64, false),
        ]));
        for (ym, new_rows) in by_month {
            self.with_file_lock(&base_dir, &ym, |target| {
                let mut merged: BTreeMap<i64, KLineBar> = BTreeMap::new();
                if target.exists() {
                    if let Ok(file) = File::open(target) {
                        if let Ok(builder) = ParquetRecordBatchReaderBuilder::try_new(file) {
                            if let Ok(reader) = builder.build() {
                                for b in reader.flatten() {
                                    if let (Ok(ts), Ok(o), Ok(h), Ok(l), Ok(c), Ok(v)) = (
                                        extract_i64_col(&b, "ts"),
                                        extract_f64_col(&b, "open"),
                                        extract_f64_col(&b, "high"),
                                        extract_f64_col(&b, "low"),
                                        extract_f64_col(&b, "close"),
                                        extract_f64_col(&b, "volume"),
                                    ) {
                                        for i in 0..ts.len() {
                                            merged.insert(
                                                ts[i],
                                                KLineBar {
                                                    ts: ts[i],
                                                    open: o[i],
                                                    high: h[i],
                                                    low: l[i],
                                                    close: c[i],
                                                    volume: v[i],
                                                },
                                            );
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                for r in new_rows {
                    merged.insert(r.ts, r);
                }
                let batch = RecordBatch::try_new(
                    schema.clone(),
                    vec![
                        Arc::new(Int64Array::from(
                            merged.values().map(|r| r.ts).collect::<Vec<_>>(),
                        )),
                        Arc::new(Float64Array::from(
                            merged.values().map(|r| r.open).collect::<Vec<_>>(),
                        )),
                        Arc::new(Float64Array::from(
                            merged.values().map(|r| r.high).collect::<Vec<_>>(),
                        )),
                        Arc::new(Float64Array::from(
                            merged.values().map(|r| r.low).collect::<Vec<_>>(),
                        )),
                        Arc::new(Float64Array::from(
                            merged.values().map(|r| r.close).collect::<Vec<_>>(),
                        )),
                        Arc::new(Float64Array::from(
                            merged.values().map(|r| r.volume).collect::<Vec<_>>(),
                        )),
                    ],
                )
                .map_err(|e| BotError::Storage(format!("构建 K线 RecordBatch 失败: {e}")))?;
                Self::write_batch_atomic(target, &batch)
            })?;
        }
        Ok(())
    }

    pub fn write_funding_rates(&self, symbol: &str, rows: &[FundingRecord]) -> BotResult<()> {
        if rows.is_empty() {
            return Ok(());
        }
        let base_dir = self.dir("funding_rate", symbol, None);
        let mut by_month: BTreeMap<String, Vec<FundingRecord>> = BTreeMap::new();
        for &r in rows {
            by_month.entry(month_key_utc(r.ts)).or_default().push(r);
        }
        let schema = Arc::new(Schema::new(vec![
            Field::new("ts", DataType::Int64, false),
            Field::new("rate", DataType::Float64, false),
        ]));
        for (ym, new_rows) in by_month {
            self.with_file_lock(&base_dir, &ym, |target| {
                let mut merged: BTreeMap<i64, f64> = BTreeMap::new();
                if target.exists() {
                    if let Ok(file) = File::open(target) {
                        if let Ok(builder) = ParquetRecordBatchReaderBuilder::try_new(file) {
                            if let Ok(reader) = builder.build() {
                                for b in reader.flatten() {
                                    if let (Ok(ts), Ok(rate)) =
                                        (extract_i64_col(&b, "ts"), extract_f64_col(&b, "rate"))
                                    {
                                        for i in 0..ts.len() {
                                            merged.insert(ts[i], rate[i]);
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                for r in new_rows {
                    merged.insert(r.ts, r.rate);
                }
                let batch = RecordBatch::try_new(
                    schema.clone(),
                    vec![
                        Arc::new(Int64Array::from(merged.keys().copied().collect::<Vec<_>>())),
                        Arc::new(Float64Array::from(
                            merged.values().copied().collect::<Vec<_>>(),
                        )),
                    ],
                )
                .map_err(|e| BotError::Storage(format!("构建 Funding RecordBatch 失败: {e}")))?;
                Self::write_batch_atomic(target, &batch)
            })?;
        }
        Ok(())
    }

    pub fn write_oi(&self, symbol: &str, rows: &[OiRecord]) -> BotResult<()> {
        if rows.is_empty() {
            return Ok(());
        }
        let base_dir = self.dir("open_interest_5m", symbol, None);
        let mut by_month: BTreeMap<String, Vec<OiRecord>> = BTreeMap::new();
        for &r in rows {
            by_month.entry(month_key_utc(r.ts)).or_default().push(r);
        }
        let schema = Arc::new(Schema::new(vec![
            Field::new("ts", DataType::Int64, false),
            Field::new("value", DataType::Float64, false),
        ]));
        for (ym, new_rows) in by_month {
            self.with_file_lock(&base_dir, &ym, |target| {
                let mut merged: BTreeMap<i64, f64> = BTreeMap::new();
                if target.exists() {
                    if let Ok(file) = File::open(target) {
                        if let Ok(builder) = ParquetRecordBatchReaderBuilder::try_new(file) {
                            if let Ok(reader) = builder.build() {
                                for b in reader.flatten() {
                                    if let (Ok(ts), Ok(val)) =
                                        (extract_i64_col(&b, "ts"), extract_f64_col(&b, "value"))
                                    {
                                        for i in 0..ts.len() {
                                            merged.insert(ts[i], val[i]);
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                for r in new_rows {
                    merged.insert(r.ts, r.value);
                }
                let batch = RecordBatch::try_new(
                    schema.clone(),
                    vec![
                        Arc::new(Int64Array::from(merged.keys().copied().collect::<Vec<_>>())),
                        Arc::new(Float64Array::from(
                            merged.values().copied().collect::<Vec<_>>(),
                        )),
                    ],
                )
                .map_err(|e| BotError::Storage(format!("构建 OI RecordBatch 失败: {e}")))?;
                Self::write_batch_atomic(target, &batch)
            })?;
        }
        Ok(())
    }

    pub fn write_taker_ratio(&self, symbol: &str, rows: &[RatioRecord]) -> BotResult<()> {
        if rows.is_empty() {
            return Ok(());
        }
        let base_dir = self.dir("taker_ratio_5m", symbol, None);
        let mut by_month: BTreeMap<String, Vec<RatioRecord>> = BTreeMap::new();
        for &r in rows {
            by_month.entry(month_key_utc(r.ts)).or_default().push(r);
        }
        let schema = Arc::new(Schema::new(vec![
            Field::new("ts", DataType::Int64, false),
            Field::new("ratio", DataType::Float64, false),
        ]));
        for (ym, new_rows) in by_month {
            self.with_file_lock(&base_dir, &ym, |target| {
                let mut merged: BTreeMap<i64, f64> = BTreeMap::new();
                if target.exists() {
                    if let Ok(file) = File::open(target) {
                        if let Ok(builder) = ParquetRecordBatchReaderBuilder::try_new(file) {
                            if let Ok(reader) = builder.build() {
                                for b in reader.flatten() {
                                    if let (Ok(ts), Ok(val)) =
                                        (extract_i64_col(&b, "ts"), extract_f64_col(&b, "ratio"))
                                    {
                                        for i in 0..ts.len() {
                                            merged.insert(ts[i], val[i]);
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                for r in new_rows {
                    merged.insert(r.ts, r.ratio);
                }
                let batch = RecordBatch::try_new(
                    schema.clone(),
                    vec![
                        Arc::new(Int64Array::from(merged.keys().copied().collect::<Vec<_>>())),
                        Arc::new(Float64Array::from(
                            merged.values().copied().collect::<Vec<_>>(),
                        )),
                    ],
                )
                .map_err(|e| BotError::Storage(format!("构建 Ratio RecordBatch 失败: {e}")))?;
                Self::write_batch_atomic(target, &batch)
            })?;
        }
        Ok(())
    }

    pub fn validate_timeframe(tf: &str) -> BotResult<i64> {
        timeframe_ms(tf).ok_or_else(|| BotError::InvalidInput(format!("不支持的周期: {tf}")))
    }

    /// Download daily Binance Vision 5m metrics ZIP archives (with per-day error isolation, P1-08).
    pub async fn sync_binance_vision_metrics(
        &self,
        symbol: &str,
        start_ms: i64,
        end_ms: i64,
        proxy: Option<&str>,
        max_days: i64,
    ) -> BotResult<(usize, usize)> {
        let sym = to_binance_symbol(symbol);
        let yesterday_end = Utc::now()
            .date_naive()
            .and_hms_opt(0, 0, 0)
            .map(|dt| dt.and_utc().timestamp_millis() - 1000)
            .unwrap_or(end_ms);
        let e_ms = end_ms.min(yesterday_end);
        if e_ms <= start_ms {
            return Ok((0, 0));
        }

        let Some(start_dt) = DateTime::<Utc>::from_timestamp_millis(start_ms) else {
            return Ok((0, 0));
        };
        let Some(end_dt) = DateTime::<Utc>::from_timestamp_millis(e_ms) else {
            return Ok((0, 0));
        };
        let mut start_day: NaiveDate = start_dt.date_naive();
        let end_day: NaiveDate = end_dt.date_naive();
        if (end_day - start_day).num_days() + 1 > max_days {
            start_day = end_day - Duration::days(max_days - 1);
        }

        let (oi_existing, ratio_existing, _) = {
            let store = self.clone();
            let sym_c = sym.clone();
            tokio::task::spawn_blocking(move || store.load_derivatives(&sym_c, start_ms, e_ms))
                .await
                .map_err(|e| BotError::Internal(format!("blocking join failed: {e}")))??
        };

        let covered_oi: HashSet<NaiveDate> = oi_existing
            .iter()
            .filter_map(|r| DateTime::<Utc>::from_timestamp_millis(r.ts).map(|d| d.date_naive()))
            .collect();
        let covered_ratio: HashSet<NaiveDate> = ratio_existing
            .iter()
            .filter_map(|r| DateTime::<Utc>::from_timestamp_millis(r.ts).map(|d| d.date_naive()))
            .collect();

        let mut missing_days = Vec::new();
        let total = (end_day - start_day).num_days();
        for offset in 0..=total {
            let d = start_day + Duration::days(offset);
            if !covered_oi.contains(&d) || !covered_ratio.contains(&d) {
                missing_days.push(d);
            }
        }
        if missing_days.is_empty() {
            return Ok((0, 0));
        }

        let mut builder = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(25))
            .connect_timeout(std::time::Duration::from_secs(10));
        if let Some(px) = proxy.filter(|s| !s.trim().is_empty()) {
            if let Ok(p) = reqwest::Proxy::all(px) {
                builder = builder.proxy(p);
            }
        }
        let client = builder
            .build()
            .map_err(|e| BotError::Http(format!("构建 Vision HTTP 客户端失败: {e}")))?;

        let sem = Arc::new(Semaphore::new(6));
        let mut handles = Vec::with_capacity(missing_days.len());
        for day in missing_days {
            let day_str = day.format("%Y-%m-%d").to_string();
            let url = format!("{VISION_METRICS_BASE}/{sym}/{sym}-metrics-{day_str}.zip");
            let client_c = client.clone();
            let sem_c = sem.clone();
            handles.push(tokio::spawn(async move {
                let Ok(_permit) = sem_c.acquire().await else {
                    return (Vec::new(), Vec::new());
                };
                let resp = match client_c.get(&url).send().await {
                    Ok(r) if r.status().is_success() => r,
                    _ => return (Vec::new(), Vec::new()),
                };
                let Ok(bytes) = resp.bytes().await else {
                    return (Vec::new(), Vec::new());
                };
                match parse_metrics_zip(&bytes) {
                    Ok(pair) => pair,
                    Err(err) => {
                        warn!(day = %day_str, error = %err, "忽略损坏的 Binance Vision metrics ZIP");
                        (Vec::new(), Vec::new())
                    }
                }
            }));
        }

        let mut oi_all = Vec::new();
        let mut ratio_all = Vec::new();
        for h in handles {
            if let Ok((o, r)) = h.await {
                oi_all.extend(o);
                ratio_all.extend(r);
            }
        }
        let oi_count = oi_all.len();
        let ratio_count = ratio_all.len();
        let store = self.clone();
        let sym_c = sym;
        tokio::task::spawn_blocking(move || -> BotResult<()> {
            store.write_oi(&sym_c, &oi_all)?;
            store.write_taker_ratio(&sym_c, &ratio_all)?;
            Ok(())
        })
        .await
        .map_err(|e| BotError::Internal(format!("blocking write failed: {e}")))??;

        Ok((oi_count, ratio_count))
    }

    /// Count all `.parquet` files recursively under `market_dir`.
    pub fn count_parquet_files(&self) -> usize {
        fn walk(dir: &Path, acc: &mut usize) {
            if let Ok(rd) = std::fs::read_dir(dir) {
                for entry in rd.flatten() {
                    let p = entry.path();
                    if p.is_dir() {
                        walk(&p, acc);
                    } else if p.extension().and_then(|s| s.to_str()) == Some("parquet") {
                        *acc += 1;
                    }
                }
            }
        }
        let mut n = 0;
        walk(&self.market_dir, &mut n);
        n
    }
}
