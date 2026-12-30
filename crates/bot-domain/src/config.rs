use crate::enums::{MarketType, RunMode, TagColor};
use crate::error::{BotError, BotResult};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use uuid::Uuid;

pub const MAX_WATCHLIST_SIZE: usize = 100;
pub const MAX_WATCHLIST_TAGS: usize = 30;
pub const MAX_WATCHLIST_GROUPS: usize = 20;
pub const MAX_S1_POOL_SIZE: usize = 40;
pub const DEFAULT_GROUP_ID: &str = "default_futures";
pub const DEFAULT_GROUP_NAME: &str = "合约";

pub const DEFAULT_S1_POOL: &[&str] = &[
    "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT", "SUIUSDT", "AVAXUSDT", "LINKUSDT",
    "AAVEUSDT", "ADAUSDT", "LTCUSDT", "NEARUSDT", "ARBUSDT", "OPUSDT", "APTUSDT",
];

pub const ALLOWED_TIMEFRAMES: &[&str] = &["1m", "5m", "15m", "1h", "4h", "1d", "1w", "1M"];

pub fn timeframe_ms(tf: &str) -> Option<i64> {
    match tf {
        "1m" => Some(60_000),
        "5m" => Some(300_000),
        "15m" => Some(900_000),
        "1h" => Some(3_600_000),
        "4h" => Some(14_400_000),
        "1d" => Some(86_400_000),
        "1w" => Some(7 * 86_400_000),
        "1M" => Some(30 * 86_400_000),
        _ => None,
    }
}

pub const TIMEFRAME_MS: &[(&str, i64)] = &[
    ("1m", 60_000),
    ("5m", 300_000),
    ("15m", 900_000),
    ("1h", 3_600_000),
    ("4h", 14_400_000),
    ("1d", 86_400_000),
    ("1w", 7 * 86_400_000),
    ("1M", 30 * 86_400_000),
];

pub const UI_EDITABLE_ENV_KEYS: &[&str] = &[
    "RUN_MODE",
    "BINANCE_PROXY",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "BINANCE_API_KEY",
    "BINANCE_API_SECRET",
    "BINANCE_TESTNET_API_KEY",
    "BINANCE_TESTNET_API_SECRET",
    "NOTIFY_WEBHOOK_URL",
    "OPT_LLM_BASE_URL",
    "OPT_LLM_API_KEY",
    "OPT_LLM_MODEL",
    "OPT_LLM_TIMEOUT_SEC",
];

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub env_path: PathBuf,
    pub data_dir: PathBuf,
    pub config_path: PathBuf,
    pub db_path: PathBuf,
    pub market_dir: PathBuf,
    pub log_dir: PathBuf,
    pub strategy_profiles_dir: PathBuf,
    pub opt_artifacts_dir: PathBuf,
}

impl AppPaths {
    pub fn from_env() -> Self {
        let project_root = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
        let data_dir = std::env::var("BOT_DATA_DIR")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| project_root.join("data"));

        let env_path = if let Ok(explicit) = std::env::var("BOT_ENV_PATH") {
            if !explicit.trim().is_empty() {
                PathBuf::from(explicit)
            } else if std::env::var("BOT_DATA_DIR")
                .ok()
                .is_some_and(|s| !s.trim().is_empty())
            {
                data_dir.join(".env")
            } else {
                project_root.join(".env")
            }
        } else if std::env::var("BOT_DATA_DIR")
            .ok()
            .is_some_and(|s| !s.trim().is_empty())
        {
            // P0-08: isolate .env under BOT_DATA_DIR so root LIVE keys are never accidentally loaded
            data_dir.join(".env")
        } else {
            project_root.join(".env")
        };

        Self::from_roots(env_path, data_dir)
    }

    pub fn from_roots(env_path: PathBuf, data_dir: PathBuf) -> Self {
        Self {
            env_path,
            config_path: data_dir.join("config.json"),
            db_path: data_dir.join("trading.db"),
            market_dir: data_dir.join("market"),
            log_dir: data_dir.join("logs"),
            strategy_profiles_dir: data_dir.join("strategy_profiles"),
            opt_artifacts_dir: data_dir.join("opt_artifacts"),
            data_dir,
        }
    }

    pub fn ensure_dirs(&self) -> std::io::Result<()> {
        std::fs::create_dir_all(&self.data_dir)?;
        std::fs::create_dir_all(&self.market_dir)?;
        std::fs::create_dir_all(&self.log_dir)?;
        std::fs::create_dir_all(&self.strategy_profiles_dir)?;
        std::fs::create_dir_all(&self.opt_artifacts_dir)?;
        Ok(())
    }
}

pub fn normalize_market(raw: &str) -> &'static str {
    MarketType::parse_lossy(raw).as_str()
}

pub fn normalize_symbol(raw: &str) -> BotResult<String> {
    let cleaned = raw.trim().to_ascii_uppercase().replace(['-', '_'], "/");
    let (base, quote) = if let Some((b, q)) = cleaned.split_once('/') {
        (b.trim().to_string(), q.trim().to_string())
    } else if let Some(b) = cleaned.strip_suffix("USDT") {
        (b.to_string(), "USDT".to_string())
    } else {
        return Err(BotError::InvalidInput(format!("不支持的交易对格式: {raw}")));
    };
    if quote != "USDT" || base.is_empty() || !base.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(BotError::InvalidInput(format!("仅支持 USDT 交易对: {raw}")));
    }
    Ok(format!("{base}/USDT"))
}

pub fn to_binance_symbol(raw: &str) -> String {
    let upper = raw.trim().to_ascii_uppercase();
    upper.replace(['/', '-', '_'], "")
}

pub fn mask_secret(s: &str) -> String {
    let trimmed = s.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 7 {
        "****".to_string()
    } else {
        let prefix: String = chars[..3].iter().collect();
        let suffix: String = chars[chars.len() - 4..].iter().collect();
        format!("{prefix}****{suffix}")
    }
}

pub fn is_masked_secret(value: &str) -> bool {
    value.contains("****")
}

pub fn mask_url_credentials(raw: &str) -> String {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    let Some(re) = RE
        .get_or_init(|| Regex::new(r"([a-zA-Z][a-zA-Z0-9+.-]*://)[^/@\s]+@").ok())
        .as_ref()
    else {
        return raw.to_string();
    };
    re.replace_all(raw, "${1}***@").into_owned()
}

pub fn atomic_write_bytes(target: &Path, content: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    let pid = std::process::id();
    let short_id = &Uuid::new_v4().simple().to_string()[..8];
    let tmp_path = target.with_file_name(format!("{file_name}.{pid}.{short_id}.tmp"));
    std::fs::write(&tmp_path, content)?;
    if let Err(err) = std::fs::rename(&tmp_path, target) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(err);
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvSettings {
    pub run_mode: String,
    pub bus_backend: String,
    pub redis_url: String,
    pub http_proxy: String,
    pub https_proxy: String,
    pub binance_proxy: String,
    pub binance_api_key: String,
    pub binance_api_secret: String,
    pub binance_testnet_api_key: String,
    pub binance_testnet_api_secret: String,
    pub notify_webhook_url: String,
    pub opt_llm_base_url: String,
    pub opt_llm_api_key: String,
    pub opt_llm_model: String,
    pub opt_llm_timeout_sec: u64,
    pub gateway_host: String,
    pub gateway_port: u16,
}

impl Default for EnvSettings {
    fn default() -> Self {
        Self {
            run_mode: "PAPER".to_string(),
            bus_backend: "memory".to_string(),
            redis_url: "redis://127.0.0.1:6379/0".to_string(),
            http_proxy: String::new(),
            https_proxy: String::new(),
            binance_proxy: String::new(),
            binance_api_key: String::new(),
            binance_api_secret: String::new(),
            binance_testnet_api_key: String::new(),
            binance_testnet_api_secret: String::new(),
            notify_webhook_url: String::new(),
            opt_llm_base_url: String::new(),
            opt_llm_api_key: String::new(),
            opt_llm_model: "deepseek-chat".to_string(),
            opt_llm_timeout_sec: 90,
            gateway_host: "127.0.0.1".to_string(),
            gateway_port: 8000,
        }
    }
}

impl EnvSettings {
    /// Load with strict precedence: process env > .env file at `env_path` > default (P0-08).
    pub fn load(env_path: &Path) -> Self {
        let mut dotenv_map: HashMap<String, String> = HashMap::new();
        if env_path.exists() {
            if let Ok(iter) = dotenvy::from_path_iter(env_path) {
                for (k, v) in iter.flatten() {
                    dotenv_map.insert(k.to_ascii_uppercase(), v);
                }
            }
        }
        Self::load_with_sources(&std::env::vars().collect(), &dotenv_map)
    }

    pub fn load_with_sources(
        process_env: &HashMap<String, String>,
        dotenv_map: &HashMap<String, String>,
    ) -> Self {
        let proc_upper: HashMap<String, String> = process_env
            .iter()
            .map(|(k, v)| (k.to_ascii_uppercase(), v.clone()))
            .collect();
        let dot_upper: HashMap<String, String> = dotenv_map
            .iter()
            .map(|(k, v)| (k.to_ascii_uppercase(), v.clone()))
            .collect();

        let get = |key: &str, default: &str| -> String {
            let k = key.to_ascii_uppercase();
            if let Some(v) = proc_upper.get(&k) {
                return v.clone();
            }
            if let Some(v) = dot_upper.get(&k) {
                return v.clone();
            }
            default.to_string()
        };

        let raw_mode = get("RUN_MODE", "PAPER");
        let run_mode = RunMode::parse_lossy(&raw_mode).as_str().to_string();

        let raw_bus = get("BUS_BACKEND", "memory").trim().to_ascii_lowercase();
        let bus_backend = if raw_bus == "redis" {
            "redis".to_string()
        } else {
            "memory".to_string()
        };

        let timeout_sec = get("OPT_LLM_TIMEOUT_SEC", "90")
            .trim()
            .parse::<u64>()
            .unwrap_or(90)
            .clamp(10, 300);

        let gateway_port = get("GATEWAY_PORT", "8000")
            .trim()
            .parse::<u16>()
            .unwrap_or(8000);

        Self {
            run_mode,
            bus_backend,
            redis_url: get("REDIS_URL", "redis://127.0.0.1:6379/0"),
            http_proxy: get("HTTP_PROXY", ""),
            https_proxy: get("HTTPS_PROXY", ""),
            binance_proxy: get("BINANCE_PROXY", ""),
            binance_api_key: get("BINANCE_API_KEY", ""),
            binance_api_secret: get("BINANCE_API_SECRET", ""),
            binance_testnet_api_key: get("BINANCE_TESTNET_API_KEY", ""),
            binance_testnet_api_secret: get("BINANCE_TESTNET_API_SECRET", ""),
            notify_webhook_url: get("NOTIFY_WEBHOOK_URL", ""),
            opt_llm_base_url: get("OPT_LLM_BASE_URL", ""),
            opt_llm_api_key: get("OPT_LLM_API_KEY", ""),
            opt_llm_model: {
                let m = get("OPT_LLM_MODEL", "deepseek-chat");
                if m.trim().is_empty() {
                    "deepseek-chat".to_string()
                } else {
                    m
                }
            },
            opt_llm_timeout_sec: timeout_sec,
            gateway_host: get("GATEWAY_HOST", "127.0.0.1"),
            gateway_port,
        }
    }

    pub fn effective_proxy(&self) -> Option<String> {
        for cand in [&self.https_proxy, &self.http_proxy, &self.binance_proxy] {
            let trimmed = cand.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
        None
    }

    pub fn active_credentials(&self, mode: RunMode) -> (&str, &str) {
        match mode {
            RunMode::Live => (self.binance_api_key.trim(), self.binance_api_secret.trim()),
            RunMode::Testnet => (
                self.binance_testnet_api_key.trim(),
                self.binance_testnet_api_secret.trim(),
            ),
            RunMode::Paper => ("", ""),
        }
    }

    /// Atomically update editable keys in `.env` without clobbering unrelated comments/keys.
    pub fn update_env_file(
        env_path: &Path,
        updates: &HashMap<String, String>,
    ) -> std::io::Result<()> {
        let mut lines: Vec<String> = if env_path.exists() {
            std::fs::read_to_string(env_path)?
                .lines()
                .map(|l| l.to_string())
                .collect()
        } else {
            Vec::new()
        };

        let mut remaining: HashMap<String, String> = updates
            .iter()
            .filter(|(k, _)| UI_EDITABLE_ENV_KEYS.contains(&k.to_ascii_uppercase().as_str()))
            .map(|(k, v)| (k.to_ascii_uppercase(), v.clone()))
            .collect();

        for line in &mut lines {
            let trimmed = line.trim_start();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            if let Some((k, _)) = trimmed.split_once('=') {
                let key_upper = k.trim().to_ascii_uppercase();
                if let Some(new_val) = remaining.remove(&key_upper) {
                    *line = format!("{key_upper}={new_val}");
                }
            }
        }

        let mut extra_keys: Vec<String> = remaining.keys().cloned().collect();
        extra_keys.sort();
        for k in extra_keys {
            if let Some(v) = remaining.get(&k) {
                lines.push(format!("{k}={v}"));
            }
        }

        let mut out = lines.join("\n");
        if !out.ends_with('\n') {
            out.push('\n');
        }
        atomic_write_bytes(env_path, out.as_bytes())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WatchlistTagRecord {
    pub id: String,
    pub name: String,
    pub color: String,
    pub order: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WatchlistItemRecord {
    pub symbol: String,
    pub market: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub tag_ids: Vec<String>,
    #[serde(default)]
    pub added_at_ts: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WatchlistSymbolRefRecord {
    pub symbol: String,
    pub market: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WatchlistGroupRecord {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub is_default: bool,
    #[serde(default)]
    pub items: Vec<WatchlistSymbolRefRecord>,
}

pub fn default_watchlist_items() -> Vec<WatchlistItemRecord> {
    vec![
        WatchlistItemRecord {
            symbol: "BTCUSDT".to_string(),
            market: "spot".to_string(),
            label: "BTC 现货".to_string(),
            tag_ids: Vec::new(),
            added_at_ts: 0,
        },
        WatchlistItemRecord {
            symbol: "ETHUSDT".to_string(),
            market: "futures".to_string(),
            label: "ETH 永续".to_string(),
            tag_ids: Vec::new(),
            added_at_ts: 0,
        },
        WatchlistItemRecord {
            symbol: "SOLUSDT".to_string(),
            market: "futures".to_string(),
            label: "SOL 永续".to_string(),
            tag_ids: Vec::new(),
            added_at_ts: 0,
        },
        WatchlistItemRecord {
            symbol: "ANTUSDT".to_string(),
            market: "futures".to_string(),
            label: "Anthropic".to_string(),
            tag_ids: Vec::new(),
            added_at_ts: 0,
        },
    ]
}

pub fn default_watchlist_groups() -> Vec<WatchlistGroupRecord> {
    vec![WatchlistGroupRecord {
        id: DEFAULT_GROUP_ID.to_string(),
        name: DEFAULT_GROUP_NAME.to_string(),
        is_default: true,
        items: default_watchlist_items()
            .into_iter()
            .map(|i| WatchlistSymbolRefRecord {
                symbol: i.symbol,
                market: i.market,
            })
            .collect(),
    }]
}

pub fn validate_watchlist_tags(
    tags: Vec<WatchlistTagRecord>,
) -> BotResult<Vec<WatchlistTagRecord>> {
    if tags.len() > MAX_WATCHLIST_TAGS {
        return Err(BotError::InvalidInput(format!(
            "自选标签数量不能超过 {MAX_WATCHLIST_TAGS}"
        )));
    }
    let mut seen_names: HashSet<String> = HashSet::new();
    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut out = Vec::with_capacity(tags.len());
    for (idx, t) in tags.into_iter().enumerate() {
        let name = t.name.trim().to_string();
        let char_len = name.chars().count();
        if char_len == 0 || char_len > 12 {
            return Err(BotError::InvalidInput(
                "标签名称长度必须在 1~12 字符之间".to_string(),
            ));
        }
        let lower = name.to_lowercase();
        if !seen_names.insert(lower) {
            return Err(BotError::InvalidInput(format!("标签名称重复: {name}")));
        }
        let mut id = t.id.trim().to_string();
        if id.is_empty() || seen_ids.contains(&id) {
            id = format!("tag_{}", &Uuid::new_v4().simple().to_string()[..8]);
        }
        seen_ids.insert(id.clone());
        let color = TagColor::parse_lossy(&t.color).as_str().to_string();
        out.push(WatchlistTagRecord {
            id,
            name,
            color,
            order: idx as i32,
        });
    }
    Ok(out)
}

pub fn validate_watchlist_groups(
    groups: Vec<WatchlistGroupRecord>,
) -> BotResult<Vec<WatchlistGroupRecord>> {
    if groups.len() > MAX_WATCHLIST_GROUPS {
        return Err(BotError::InvalidInput(format!(
            "自选分组数量不能超过 {MAX_WATCHLIST_GROUPS}"
        )));
    }
    let mut out = Vec::new();
    let mut seen_names: HashSet<String> = HashSet::new();
    let mut has_default = false;

    for mut g in groups {
        let is_def = g.is_default || g.id == DEFAULT_GROUP_ID;
        if is_def && has_default {
            continue;
        }
        if is_def {
            g.id = DEFAULT_GROUP_ID.to_string();
            g.name = DEFAULT_GROUP_NAME.to_string();
            g.is_default = true;
            has_default = true;
        } else {
            let name = g.name.trim().to_string();
            let char_len = name.chars().count();
            if char_len == 0 || char_len > 12 {
                return Err(BotError::InvalidInput(
                    "分组名称长度必须在 1~12 字符之间".to_string(),
                ));
            }
            if !seen_names.insert(name.to_lowercase()) {
                return Err(BotError::InvalidInput(format!("分组名称重复: {name}")));
            }
            g.name = name;
            if g.id.trim().is_empty() {
                g.id = format!("grp_{}", &Uuid::new_v4().simple().to_string()[..8]);
            }
        }
        let mut seen_refs: HashSet<(String, String)> = HashSet::new();
        let mut clean_items = Vec::new();
        for item in g.items {
            let sym = to_binance_symbol(&item.symbol);
            let mkt = normalize_market(&item.market).to_string();
            if sym.is_empty() {
                continue;
            }
            if seen_refs.insert((sym.clone(), mkt.clone())) {
                clean_items.push(WatchlistSymbolRefRecord {
                    symbol: sym,
                    market: mkt,
                });
            }
        }
        if clean_items.len() > MAX_WATCHLIST_SIZE {
            return Err(BotError::InvalidInput(format!(
                "单个分组自选数量不能超过 {MAX_WATCHLIST_SIZE}"
            )));
        }
        g.items = clean_items;
        out.push(g);
    }

    if !has_default {
        out.insert(
            0,
            WatchlistGroupRecord {
                id: DEFAULT_GROUP_ID.to_string(),
                name: DEFAULT_GROUP_NAME.to_string(),
                is_default: true,
                items: Vec::new(),
            },
        );
    }
    Ok(out)
}

/// Core runtime configuration persisted in `bot_settings` as **snake_case** JSON.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct BotConfig {
    pub mode: String,
    pub symbol: String,
    pub market: String,
    pub timeframe: String,
    pub watchlist: Vec<WatchlistItemRecord>,
    pub watchlist_tags: Vec<WatchlistTagRecord>,
    pub watchlist_groups: Option<Vec<WatchlistGroupRecord>>,
    pub paper_initial_usdt: f64,
    pub leverage: i32,
    pub risk_per_trade_pct: f64,
    pub max_notional_equity_ratio: f64,
    pub max_concurrent_positions: usize,
    pub daily_max_loss_pct: f64,
    pub max_drawdown_pct: f64,
    pub max_single_order_usdt: f64,
    pub fat_finger_confirm_usdt: f64,
    pub fee_rate: f64,
    pub slippage_rate: f64,
    pub enable_s1_donchian: bool,
    pub s1_enable_short: bool,
    pub s1_min_quote_volume: f64,
    pub enable_s2a_squeeze_long: bool,
    pub enable_s2b_exhaustion_short: bool,
    pub s2_min_quote_volume: f64,
    pub include_watchlist_in_scan: bool,
    pub s1_pool: Vec<String>,
    pub active_s1_profile_id: Option<String>,
    #[serde(default)]
    pub active_s2_profile_id: Option<String>,
    pub poll_interval_sec: u64,
    pub notify_on_fill: bool,
    pub notify_on_stop_loss: bool,
    pub notify_on_disconnect: bool,
    pub notify_on_error: bool,
    pub notify_sound: bool,
}

impl Default for BotConfig {
    fn default() -> Self {
        Self {
            mode: "PAPER".to_string(),
            symbol: "BTC/USDT".to_string(),
            market: "spot".to_string(),
            timeframe: "1h".to_string(),
            watchlist: default_watchlist_items(),
            watchlist_tags: Vec::new(),
            watchlist_groups: Some(default_watchlist_groups()),
            paper_initial_usdt: 500.0,
            leverage: 3,
            risk_per_trade_pct: 2.0,
            max_notional_equity_ratio: 0.8,
            max_concurrent_positions: 3,
            daily_max_loss_pct: 6.0,
            max_drawdown_pct: 20.0,
            max_single_order_usdt: 500.0,
            fat_finger_confirm_usdt: 200.0,
            fee_rate: 0.0005,
            slippage_rate: 0.0008,
            enable_s1_donchian: true,
            s1_enable_short: true,
            s1_min_quote_volume: 100_000_000.0,
            enable_s2a_squeeze_long: true,
            enable_s2b_exhaustion_short: true,
            s2_min_quote_volume: 30_000_000.0,
            include_watchlist_in_scan: true,
            s1_pool: DEFAULT_S1_POOL.iter().map(|s| (*s).to_string()).collect(),
            active_s1_profile_id: None,
            active_s2_profile_id: None,
            poll_interval_sec: 30,
            notify_on_fill: true,
            notify_on_stop_loss: true,
            notify_on_disconnect: true,
            notify_on_error: true,
            notify_sound: false,
        }
    }
}

impl BotConfig {
    /// Normalize and clamp all fields to match Python `BotConfig` validation rules.
    pub fn sanitize(&mut self) {
        self.mode = RunMode::parse_lossy(&self.mode).as_str().to_string();
        if let Ok(sym) = normalize_symbol(&self.symbol) {
            self.symbol = sym;
        } else {
            self.symbol = "BTC/USDT".to_string();
        }
        self.market = normalize_market(&self.market).to_string();
        if !ALLOWED_TIMEFRAMES.contains(&self.timeframe.as_str()) {
            self.timeframe = "1h".to_string();
        }
        self.paper_initial_usdt = if self.paper_initial_usdt.is_finite() {
            self.paper_initial_usdt.max(10.0)
        } else {
            500.0
        };
        self.leverage = self.leverage.clamp(1, 10);
        self.risk_per_trade_pct = self.risk_per_trade_pct.clamp(0.2, 10.0);
        self.max_notional_equity_ratio = self.max_notional_equity_ratio.clamp(0.1, 3.0);
        self.max_concurrent_positions = self.max_concurrent_positions.clamp(1, 10);
        self.daily_max_loss_pct = self.daily_max_loss_pct.clamp(1.0, 30.0);
        self.max_drawdown_pct = self.max_drawdown_pct.clamp(5.0, 60.0);
        self.max_single_order_usdt = self.max_single_order_usdt.max(10.0);
        self.fat_finger_confirm_usdt = self.fat_finger_confirm_usdt.max(0.0);
        self.fee_rate = self.fee_rate.clamp(0.0, 0.02);
        self.slippage_rate = self.slippage_rate.clamp(0.0, 0.02);
        self.s1_min_quote_volume = self.s1_min_quote_volume.max(0.0);
        self.s2_min_quote_volume = self.s2_min_quote_volume.max(0.0);
        self.poll_interval_sec = self.poll_interval_sec.max(10);

        let mut seen = HashSet::new();
        let mut clean_pool = Vec::new();
        for s in &self.s1_pool {
            for part in s.split(|c: char| c.is_whitespace() || matches!(c, ',' | '，' | ';' | '；'))
            {
                let sym = to_binance_symbol(part);
                if sym.ends_with("USDT") && sym.len() > 4 && seen.insert(sym.clone()) {
                    clean_pool.push(sym);
                    if clean_pool.len() >= MAX_S1_POOL_SIZE {
                        break;
                    }
                }
            }
            if clean_pool.len() >= MAX_S1_POOL_SIZE {
                break;
            }
        }
        if clean_pool.is_empty() {
            clean_pool = DEFAULT_S1_POOL.iter().map(|s| (*s).to_string()).collect();
        }
        self.s1_pool = clean_pool;

        if self.watchlist_groups.is_none() {
            self.watchlist_groups = Some(vec![WatchlistGroupRecord {
                id: DEFAULT_GROUP_ID.to_string(),
                name: DEFAULT_GROUP_NAME.to_string(),
                is_default: true,
                items: self
                    .watchlist
                    .iter()
                    .map(|i| WatchlistSymbolRefRecord {
                        symbol: to_binance_symbol(&i.symbol),
                        market: normalize_market(&i.market).to_string(),
                    })
                    .collect(),
            }]);
        }
    }

    pub fn ensure_groups(&self) -> Vec<WatchlistGroupRecord> {
        self.watchlist_groups
            .clone()
            .unwrap_or_else(default_watchlist_groups)
    }

    pub fn run_mode(&self) -> RunMode {
        RunMode::parse_lossy(&self.mode)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn env_precedence_process_over_dotenv_over_default() {
        let mut proc_env = HashMap::new();
        proc_env.insert("RUN_MODE".to_string(), "TESTNET".to_string());
        let mut dot_env = HashMap::new();
        dot_env.insert("RUN_MODE".to_string(), "PAPER".to_string());
        dot_env.insert("OPT_LLM_MODEL".to_string(), "gpt-4o-mini".to_string());

        let settings = EnvSettings::load_with_sources(&proc_env, &dot_env);
        assert_eq!(settings.run_mode, "TESTNET");
        assert_eq!(settings.opt_llm_model, "gpt-4o-mini");
        assert_eq!(settings.bus_backend, "memory");
    }

    #[test]
    fn secret_masking_and_symbol_normalization() {
        assert_eq!(mask_secret(""), "");
        assert_eq!(mask_secret("abc"), "****");
        assert_eq!(mask_secret("1234567890"), "123****7890");
        assert!(is_masked_secret("123****7890"));
        assert_eq!(
            mask_url_credentials("http://user:pass@127.0.0.1:7890"),
            "http://***@127.0.0.1:7890"
        );
        assert_eq!(normalize_symbol("eth-usdt").unwrap(), "ETH/USDT");
        assert_eq!(to_binance_symbol("ETH/USDT"), "ETHUSDT");
    }
}
