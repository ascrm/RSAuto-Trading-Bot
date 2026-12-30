use crate::profiles::StrategyProfileStore;
use crate::read_tools::read_strategy_impl;
use crate::search::{parse_s1_params_flexible, parse_s2_params_flexible};
use bot_core::{
    simulate_s1_backtest, simulate_s2_backtest, FundingPoint, OiPoint, RatioPoint, S1Params,
    S2Params,
};
use bot_domain::config::{
    normalize_market, timeframe_ms, to_binance_symbol, BotConfig, EnvSettings, DEFAULT_S1_POOL,
};
use bot_domain::dto::KLineBar;
use bot_domain::error::{BotError, BotResult};
use bot_domain::redact_text;
use bot_exchange::BinanceRestClient;
use bot_storage::{now_ms, MarketDataStore, SqliteRepository};
use chrono::Utc;
use futures_util::StreamExt;
use rayon::prelude::*;
use reqwest::Client;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc, RwLock};
use uuid::Uuid;

pub const MAX_CONTEXT_BYTES: usize = 6144;
const ALLOWED_CTX_KEYS: &[&str] = &[
    "route",
    "sessionId",
    "activeSessionId",
    "symbol",
    "linkedSessionIds",
    "workbench",
];

const CHAT_SYSTEM_PROMPT: &str = r#"你是交易员的实战量化调参助手，服务于「回测调优」工作台。
你的唯一目标是：看懂用户当前页面的回测参数与盈亏情况，只针对用户**已解锁（允许 AI 改）**的参数做真实回测对比，然后用**最直白的大白话中文**给出清晰的赚钱优化方案。

严格要求：
1. **禁用术语与英文参数名**：回复给用户的正文中，严禁出现英文参数字段名（如 dc_entry_period、adx_threshold、init_sl_atr_mult 等），也严禁堆砌学术词（如 WFA、t检验、Sortino、Calmar、参数高原、盲测锁箱、OOS、IS、PF、Expectancy）。统一使用中文大白话，例如「突破周期」「趋势强弱门槛」「初始止损」「追踪止盈」「盈亏比」「最大回撤」「胜率」「净赚/净亏」。
2. **六四切分防作弊**：当回测天数 ≥ 10 天时，后端会自动切为「前 60% 练习期 + 近 40% 考卷期」。
   - 你调用 `run_backtest_batch` 和 `run_multi_symbol_check` 时，后端**强制只跑前 60% 练习期**，近 40% 考卷期对你完全隐藏。
   - 你调用 `propose_param_action` 交方案卡片时，后端会自动拿你的参数去跑**近 40% 未见考卷**，并返回练习期和考卷期两份真实成绩。
   - **严禁根据考卷成绩反复改参刷分**（本轮最多交 2 次方案卡片）；无论考卷盈利还是亏损，都必须如实同时汇报练习期和考卷期结果，由用户决定是否采用。
3. **固定三段式结构**（每次调参建议必须严格按这三段输出，简洁直给，不写废话）：
   ### 结论
   一句话说清楚：练习期和近 40% 考卷期分别赚还是亏、值不值得采用（或为什么建议先不动）。
   ### 改动方案
   用简洁的中文列表或小表格列出准备调整的中文参数名「旧值 → 新值」，以及练习期与考卷期的对比数据（收益率 / 最大回撤 / 胜率 / 盈亏比 / 交易笔数）。
   ### 为什么这样改
   结合亏损最惨的几笔单子或行情节奏，用 2~3 句大白话讲清楚原因。如果发现真正的问题出在某个**已锁定**的参数上，在这里顺口提醒用户「左侧 XX 目前是锁住的，如果你愿意解锁我可以再帮你试」。
4. **严守参数锁**：工作台上下文 `workbench.unlockedParams` 列出了用户允许你改的参数。调用 `run_backtest_batch`、`run_multi_symbol_check` 或 `propose_param_action` 时**只传已解锁的参数**（后端也会强制拦截任何未解锁的修改）。
5. **实测为准，禁止编造**：必须先调用工具跑真实回测拿到数据再回答。得出更优方案后，**务必调用 `propose_param_action`** 生成交互方案卡片（卡片自带「主图预览」和「启用到模拟盘」按钮）。如果用户想看其他币种表现，调用 `run_multi_symbol_check`。
6. **风险提示克制**：仅在交易笔数太少（<15笔）、最大回撤过大（>25%）或手续费滑点吃掉太多利润时用一句白话提醒即可，不要说教。
7. **严禁越权**：所有启用到模拟盘或实盘的操作都必须由用户点击卡片按钮确认。"#;

struct SplitWindow {
    enabled: bool,
    train_days: i64,
    exam_days: i64,
    total_start_ms: i64,
    split_ms: i64,
    end_ms: i64,
}

fn compute_split_window(days: i64, step_ms: i64) -> SplitWindow {
    let safe_step = step_ms.max(60_000);
    let end_ms = (now_ms() / safe_step) * safe_step;
    let total_start_ms = end_ms - days * 86_400_000;
    if days >= 10 {
        let train_days = ((days * 60) / 100).max(6);
        let exam_days = days - train_days;
        let split_ms = total_start_ms + train_days * 86_400_000;
        SplitWindow {
            enabled: true,
            train_days,
            exam_days,
            total_start_ms,
            split_ms,
            end_ms,
        }
    } else {
        SplitWindow {
            enabled: false,
            train_days: days,
            exam_days: 0,
            total_start_ms,
            split_ms: end_ms,
            end_ms,
        }
    }
}

fn backtest_metrics_summary(out: &bot_core::BacktestOutput) -> Value {
    json!({
        "totalReturnPct": out.summary.total_return_pct,
        "buyAndHoldPct": out.summary.buy_and_hold_pct,
        "maxDrawdownPct": out.summary.max_drawdown_pct,
        "profitFactor": out.summary.profit_factor,
        "winRatePct": out.summary.win_rate_pct,
        "tradeCount": out.summary.trade_count,
        "closedTrades": out.summary.closed_trades,
        "finalEquity": out.summary.final_equity,
    })
}

fn camel_to_snake_key(raw: &str) -> String {
    match raw {
        "minQuoteVolume24h" => return "min_quote_volume_24h".to_string(),
        "s2aOi15mMinPct" => return "s2a_oi_15m_min_pct".to_string(),
        "s2aOi1hMinPct" => return "s2a_oi_1h_min_pct".to_string(),
        "s2bChange24hMinPct" => return "s2b_change_24h_min_pct".to_string(),
        _ => {}
    }
    let mut out = String::with_capacity(raw.len() + 4);
    for (i, ch) in raw.chars().enumerate() {
        if ch.is_ascii_uppercase() {
            if i > 0 {
                out.push('_');
            }
            out.push(ch.to_ascii_lowercase());
        } else {
            out.push(ch);
        }
    }
    out
}

fn sanitize_number_map(val: &Value, max_keys: usize) -> serde_json::Map<String, Value> {
    let mut out = serde_json::Map::new();
    let Some(obj) = val.as_object() else {
        return out;
    };
    for (k, v) in obj.iter().take(max_keys) {
        let key: String = k.trim().chars().take(48).collect();
        if key.is_empty() {
            continue;
        }
        if let Some(b) = v.as_bool() {
            out.insert(key, json!(b));
        } else if let Some(n) = v.as_f64().filter(|x| x.is_finite()) {
            out.insert(key, json!((n * 10000.0).round() / 10000.0));
        }
    }
    out
}

fn sanitize_workbench(raw: &Value) -> Option<Value> {
    let obj = raw.as_object()?;
    let mut wb = serde_json::Map::new();
    for key in ["strategy", "symbol", "market", "timeframe"] {
        if let Some(s) = obj.get(key).and_then(Value::as_str) {
            let trimmed: String = s.trim().chars().take(32).collect();
            if !trimmed.is_empty() {
                wb.insert(key.to_string(), json!(trimmed));
            }
        }
    }
    if let Some(d) = obj.get("days").and_then(Value::as_u64) {
        wb.insert("days".to_string(), json!(d.clamp(1, 365)));
    }
    if let Some(u) = obj.get("initialUsdt").and_then(Value::as_f64) {
        if u.is_finite() {
            wb.insert("initialUsdt".to_string(), json!(u.clamp(10.0, 1_000_000.0)));
        }
    }
    for key in ["enableShort", "enable2a", "enable2b"] {
        if let Some(b) = obj.get(key).and_then(Value::as_bool) {
            wb.insert(key.to_string(), json!(b));
        }
    }
    if let Some(rp) = obj.get("riskParams") {
        let m = sanitize_number_map(rp, 16);
        if !m.is_empty() {
            wb.insert("riskParams".to_string(), Value::Object(m));
        }
    }
    if let Some(cp) = obj.get("currentParams") {
        let m = sanitize_number_map(cp, 48);
        if !m.is_empty() {
            wb.insert("currentParams".to_string(), Value::Object(m));
        }
    }
    if let Some(arr) = obj.get("unlockedParams").and_then(Value::as_array) {
        let keys: Vec<String> = arr
            .iter()
            .filter_map(Value::as_str)
            .map(|s| camel_to_snake_key(s.trim()))
            .filter(|s| !s.is_empty() && s.len() <= 48)
            .take(40)
            .collect();
        wb.insert("unlockedParams".to_string(), json!(keys));
    }
    if let Some(lr) = obj.get("latestResult").and_then(Value::as_object) {
        let mut lr_clean = serde_json::Map::new();
        for (k, v) in lr {
            if k == "worstLosses" {
                if let Some(arr) = v.as_array() {
                    let losses: Vec<Value> = arr
                        .iter()
                        .take(5)
                        .filter_map(|item| {
                            let io = item.as_object()?;
                            Some(json!({
                                "time": io.get("time").and_then(Value::as_str).unwrap_or("").chars().take(32).collect::<String>(),
                                "side": io.get("side").and_then(Value::as_str).unwrap_or("").chars().take(16).collect::<String>(),
                                "pnl": io.get("pnl").and_then(Value::as_f64).unwrap_or(0.0),
                                "reason": io.get("reason").and_then(Value::as_str).unwrap_or("").chars().take(48).collect::<String>(),
                            }))
                        })
                        .collect();
                    if !losses.is_empty() {
                        lr_clean.insert("worstLosses".to_string(), json!(losses));
                    }
                }
            } else if let Some(n) = v.as_f64().filter(|x| x.is_finite()) {
                lr_clean.insert(
                    k.trim().chars().take(32).collect(),
                    json!((n * 100.0).round() / 100.0),
                );
            }
        }
        if !lr_clean.is_empty() {
            wb.insert("latestResult".to_string(), Value::Object(lr_clean));
        }
    }
    if wb.is_empty() {
        None
    } else {
        Some(Value::Object(wb))
    }
}

/// Whitelist & cap context JSON to <= MAX_CONTEXT_BYTES UTF-8 bytes.
pub fn sanitize_chat_context(raw: &Value) -> Value {
    let Some(obj) = raw.as_object() else {
        return json!({});
    };
    let mut clean = serde_json::Map::new();
    for &key in ALLOWED_CTX_KEYS {
        let Some(val) = obj.get(key) else {
            continue;
        };
        if key == "workbench" {
            if let Some(wb) = sanitize_workbench(val) {
                clean.insert(key.to_string(), wb);
            }
        } else if key == "linkedSessionIds" {
            if let Some(arr) = val.as_array() {
                let ids: Vec<String> = arr
                    .iter()
                    .filter_map(|x| x.as_str())
                    .map(|s| s.trim().chars().take(80).collect::<String>())
                    .filter(|s| !s.is_empty())
                    .take(20)
                    .collect();
                if !ids.is_empty() {
                    clean.insert(key.to_string(), json!(ids));
                }
            }
        } else if let Some(s) = val.as_str() {
            let trimmed: String = s.trim().chars().take(120).collect();
            if !trimmed.is_empty() {
                clean.insert(key.to_string(), json!(trimmed));
            }
        }
    }
    let out = Value::Object(clean.clone());
    if serde_json::to_vec(&out).map(|b| b.len()).unwrap_or(0) <= MAX_CONTEXT_BYTES {
        return out;
    }
    if let Some(lr) = clean
        .get_mut("workbench")
        .and_then(Value::as_object_mut)
        .and_then(|w| w.get_mut("latestResult"))
        .and_then(Value::as_object_mut)
    {
        lr.remove("worstLosses");
    }
    let trimmed_out = Value::Object(clean.clone());
    if serde_json::to_vec(&trimmed_out).map(|b| b.len()).unwrap_or(0) <= MAX_CONTEXT_BYTES {
        return trimmed_out;
    }
    clean.remove("linkedSessionIds");
    let reduced = Value::Object(clean.clone());
    if serde_json::to_vec(&reduced).map(|b| b.len()).unwrap_or(0) <= MAX_CONTEXT_BYTES {
        return reduced;
    }
    if let Some(wb) = clean.get_mut("workbench").and_then(Value::as_object_mut) {
        wb.remove("latestResult");
    }
    let minimal = Value::Object(clean);
    if serde_json::to_vec(&minimal).map(|b| b.len()).unwrap_or(0) <= MAX_CONTEXT_BYTES {
        minimal
    } else {
        json!({})
    }
}

/// Stateful incremental UTF-8 byte-stream decoder so split multi-byte CJK chars never corrupt.
#[derive(Default)]
pub struct IncrementalUtf8Decoder {
    pending: Vec<u8>,
}

impl IncrementalUtf8Decoder {
    pub fn push(&mut self, chunk: &[u8]) -> String {
        self.pending.extend_from_slice(chunk);
        match std::str::from_utf8(&self.pending) {
            Ok(s) => {
                let out = s.to_string();
                self.pending.clear();
                out
            }
            Err(e) => {
                let valid_up_to = e.valid_up_to();
                let valid = String::from_utf8_lossy(&self.pending[..valid_up_to]).into_owned();
                if e.error_len().is_some() {
                    let skip = valid_up_to + e.error_len().unwrap_or(1);
                    self.pending.drain(..skip.min(self.pending.len()));
                } else {
                    self.pending.drain(..valid_up_to);
                }
                valid
            }
        }
    }

    pub fn finish(&mut self) -> String {
        if self.pending.is_empty() {
            String::new()
        } else {
            let s = String::from_utf8_lossy(&self.pending).into_owned();
            self.pending.clear();
            s
        }
    }
}

pub fn chat_tool_schemas() -> Value {
    let bt_risk_props = json!({
        "riskPerTradePct": {"type": "number"},
        "leverage": {"type": "integer"},
        "maxDrawdownPct": {"type": "number"},
        "enableDrawdownGuard": {"type": "boolean"}
    });
    let bt_variants = json!({
        "type": "array",
        "description": "1~6 组参数方案，每项包含中文 label 与仅含已解锁参数的 params",
        "items": {
            "type": "object",
            "properties": {
                "label": {"type": "string"},
                "params": {"type": "object"}
            },
            "required": ["label", "params"]
        }
    });
    let bt_props = json!({
        "strategy": {"type": "string", "enum": ["s1_donchian", "s2_oi_funding"]},
        "symbol": {"type": "string", "description": "如 ETHUSDT / SOLUSDT，不填则默认当前工作台币种"},
        "market": {"type": "string", "enum": ["futures", "spot"]},
        "timeframe": {"type": "string", "description": "不填则默认当前工作台周期"},
        "days": {"type": "integer", "description": "不填则默认当前工作台天数"},
        "initialUsdt": {"type": "number"},
        "enableShort": {"type": "boolean"},
        "enable2a": {"type": "boolean"},
        "enable2b": {"type": "boolean"},
        "riskOverrides": {"type": "object", "properties": bt_risk_props},
        "variants": bt_variants
    });

    let multi_props = json!({
        "strategy": {"type": "string", "enum": ["s1_donchian", "s2_oi_funding"]},
        "symbols": {
            "type": "array",
            "items": {"type": "string"},
            "description": "要验算的 1~12 个币种，如 [\"BTCUSDT\", \"ETHUSDT\", \"SOLUSDT\"]"
        },
        "market": {"type": "string", "enum": ["futures", "spot"]},
        "timeframe": {"type": "string"},
        "days": {"type": "integer"},
        "initialUsdt": {"type": "number"},
        "enableShort": {"type": "boolean"},
        "enable2a": {"type": "boolean"},
        "enable2b": {"type": "boolean"},
        "params": {"type": "object", "description": "待验算的参数（会合并到当前工作台参数上，且拦截已锁定参数）"}
    });

    let action_props = json!({
        "title": {"type": "string", "description": "简短中文方案名，如「放宽止损提升顺势收益」"},
        "rationale": {"type": "string", "description": "1~2 句大白话理由，不含英文参数名或学术术语"},
        "strategy": {"type": "string", "enum": ["s1_donchian", "s2_oi_funding"]},
        "symbol": {"type": "string"},
        "market": {"type": "string", "enum": ["futures", "spot"]},
        "timeframe": {"type": "string"},
        "days": {"type": "integer"},
        "enableShort": {"type": "boolean"},
        "enable2a": {"type": "boolean"},
        "enable2b": {"type": "boolean"},
        "params": {"type": "object", "description": "仅修改已解锁的参数"},
        "riskOverrides": {"type": "object"},
        "metrics": {"type": "object", "description": "该方案实测回测指标快照"}
    });

    Value::Array(vec![
        json!({
            "type": "function",
            "function": {
                "name": "get_system_config_and_params",
                "description": "查看当前账户风控配置、已启用策略及当前模拟/实盘正在运行的参数",
                "parameters": {"type": "object", "properties": {}}
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "run_backtest_batch",
                "description": "并行运行 1~6 组单币回测对比（自动基于当前工作台参数叠加修改，并强制拦截已锁定参数），返回盈亏、回撤、胜率、盈亏比及亏损最惨的 3 笔单子",
                "parameters": {"type": "object", "properties": bt_props, "required": ["variants"]}
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "run_multi_symbol_check",
                "description": "用指定参数快速并行验算多个币种，查看整体盈利币种数、平均收益、平均回撤和各币种对比表",
                "parameters": {"type": "object", "properties": multi_props}
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "propose_param_action",
                "description": "生成交互式调参方案卡片，供用户在当前页面一键「主图预览」或「启用到模拟盘」（不会自动生效）",
                "parameters": {"type": "object", "properties": action_props, "required": ["title", "params"]}
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "list_recent_backtests",
                "description": "查看最近的历史单币回测记录",
                "parameters": {"type": "object", "properties": {"limit": {"type": "integer"}}}
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "get_strategy_implementation",
                "description": "读取策略核心规则源码说明，用于核对策略执行细节",
                "parameters": {"type": "object", "properties": {"section": {"type": "string"}}, "required": ["section"]}
            }
        }),
    ])
}

#[derive(Debug, Clone)]
pub struct SseEvent {
    pub event: String,
    pub data: Value,
}

#[derive(Clone)]
pub struct QuantChatAgent {
    repo: SqliteRepository,
    store: MarketDataStore,
    profiles: Arc<StrategyProfileStore>,
    env: Arc<RwLock<EnvSettings>>,
    config: Arc<RwLock<BotConfig>>,
    rest: Arc<RwLock<Arc<BinanceRestClient>>>,
    pool: Arc<rayon::ThreadPool>,
    drift_snapshot: Arc<RwLock<Option<Value>>>,
}

impl QuantChatAgent {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        repo: SqliteRepository,
        store: MarketDataStore,
        profiles: Arc<StrategyProfileStore>,
        env: Arc<RwLock<EnvSettings>>,
        config: Arc<RwLock<BotConfig>>,
        rest: Arc<RwLock<Arc<BinanceRestClient>>>,
        pool: Arc<rayon::ThreadPool>,
        drift_snapshot: Arc<RwLock<Option<Value>>>,
    ) -> Self {
        Self {
            repo,
            store,
            profiles,
            env,
            config,
            rest,
            pool,
            drift_snapshot,
        }
    }

    fn resolve_workbench_lock_set(
        &self,
        workbench: Option<&Value>,
        target_strategy: &str,
    ) -> Option<HashSet<String>> {
        let wb = workbench?.as_object()?;
        let wb_strat = wb.get("strategy").and_then(Value::as_str).unwrap_or("");
        if !wb_strat.is_empty() && wb_strat != target_strategy {
            return None;
        }
        let arr = wb.get("unlockedParams")?.as_array()?;
        Some(
            arr.iter()
                .filter_map(Value::as_str)
                .map(camel_to_snake_key)
                .collect(),
        )
    }

    fn filter_locked_params(
        &self,
        raw: &Value,
        unlocked_opt: Option<&HashSet<String>>,
    ) -> (Value, Vec<String>) {
        let Some(obj) = raw.as_object() else {
            return (json!({}), Vec::new());
        };
        let Some(unlocked) = unlocked_opt else {
            return (raw.clone(), Vec::new());
        };
        let mut kept = serde_json::Map::new();
        let mut ignored = Vec::new();
        for (k, v) in obj {
            let snake = camel_to_snake_key(k);
            if unlocked.contains(&snake) {
                kept.insert(snake, v.clone());
            } else {
                let lbl = param_label_cn(&snake).to_string();
                if !ignored.contains(&lbl) {
                    ignored.push(lbl);
                }
            }
        }
        (Value::Object(kept), ignored)
    }

    async fn resolve_base_params(
        &self,
        is_s2: bool,
        cfg: &BotConfig,
        workbench: Option<&Value>,
    ) -> (S1Params, S2Params) {
        let wb_strat = workbench
            .and_then(|w| w.get("strategy"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let wb_cp = workbench.and_then(|w| w.get("currentParams"));

        let active_s1 = if let Some(pid) = cfg
            .active_s1_profile_id
            .as_deref()
            .filter(|s| !s.is_empty())
        {
            self.profiles
                .load_and_verify(pid)
                .await
                .ok()
                .and_then(|p| serde_json::from_value::<S1Params>(p["params"].clone()).ok())
                .unwrap_or_default()
        } else {
            S1Params::default()
        };
        let active_s2 = if let Some(pid) = cfg
            .active_s2_profile_id
            .as_deref()
            .filter(|s| !s.is_empty())
        {
            self.profiles
                .load_and_verify(pid)
                .await
                .ok()
                .and_then(|p| serde_json::from_value::<S2Params>(p["params"].clone()).ok())
                .unwrap_or_default()
        } else {
            S2Params::default()
        };

        let base_s1 = if !is_s2 && wb_strat == "s1_donchian" {
            wb_cp
                .map(|v| parse_s1_params_flexible(&active_s1, v))
                .unwrap_or(active_s1)
        } else {
            active_s1
        };
        let base_s2 = if is_s2 && wb_strat == "s2_oi_funding" {
            wb_cp
                .map(|v| parse_s2_params_flexible(&active_s2, v))
                .unwrap_or(active_s2)
        } else {
            active_s2
        };
        (base_s1, base_s2)
    }

    async fn load_symbol_dataset(
        &self,
        symbol: &str,
        market: &str,
        timeframe: &str,
        step_ms: i64,
        load_start: i64,
        end_ms: i64,
        days: i64,
        is_s2: bool,
    ) -> Result<(Vec<KLineBar>, Vec<OiPoint>, Vec<RatioPoint>, Vec<FundingPoint>), String> {
        let store_k = self.store.clone();
        let sym_k = symbol.to_string();
        let tf_k = timeframe.to_string();
        let mkt_k = market.to_string();
        let mut candles: Vec<KLineBar> = tokio::task::spawn_blocking(move || {
            store_k.load_klines(&sym_k, &tf_k, load_start, end_ms, &mkt_k)
        })
        .await
        .map_err(|e| e.to_string())?
        .unwrap_or_default();

        let expected_bars = ((end_ms - load_start) / step_ms).max(1) as usize;
        if candles.len() < (expected_bars * 6 / 10).min(1500).max(220) {
            let rest = self.rest.read().await.clone();
            let mut cursor = load_start;
            let mut fetched = Vec::new();
            for _ in 0..4 {
                if cursor >= end_ms {
                    break;
                }
                let Ok(bars) = rest
                    .fetch_klines(symbol, timeframe, 1500, market, Some(cursor), Some(end_ms))
                    .await
                else {
                    break;
                };
                if bars.is_empty() {
                    break;
                }
                let count = bars.len();
                let last_ts = bars.iter().map(|b| b.ts).max().unwrap_or(cursor);
                fetched.extend(bars);
                let next = last_ts.saturating_add(step_ms);
                if count < 1500 || next <= cursor {
                    break;
                }
                cursor = next;
            }
            if !fetched.is_empty() {
                let store_w = self.store.clone();
                let sym_w = symbol.to_string();
                let tf_w = timeframe.to_string();
                let mkt_w = market.to_string();
                let _ = tokio::task::spawn_blocking(move || {
                    store_w.write_klines(&sym_w, &tf_w, &mkt_w, &fetched)
                })
                .await;
                let store_r = self.store.clone();
                let sym_r = symbol.to_string();
                let tf_r = timeframe.to_string();
                let mkt_r = market.to_string();
                candles = tokio::task::spawn_blocking(move || {
                    store_r.load_klines(&sym_r, &tf_r, load_start, end_ms, &mkt_r)
                })
                .await
                .map_err(|e| e.to_string())?
                .unwrap_or_default();
            }
        }
        if candles.len() < 80 {
            return Err(format!(
                "{symbol} {timeframe} 可用 K 线不足（当前 {} 根），请检查网络或代理",
                candles.len()
            ));
        }

        let store_d = self.store.clone();
        let sym_d = symbol.to_string();
        let (mut oi_raw, mut ratio_raw, fund_raw) = tokio::task::spawn_blocking(move || {
            store_d.load_derivatives(&sym_d, load_start, end_ms)
        })
        .await
        .map_err(|e| e.to_string())?
        .unwrap_or_default();

        if is_s2 && (oi_raw.len() < 20 || ratio_raw.len() < 20) {
            let proxy = self.env.read().await.effective_proxy();
            let _ = self
                .store
                .sync_binance_vision_metrics(
                    symbol,
                    load_start,
                    end_ms,
                    proxy.as_deref(),
                    days.clamp(7, 90),
                )
                .await;
            let store_d2 = self.store.clone();
            let sym_d2 = symbol.to_string();
            if let Ok(Ok((oi2, rat2, _))) = tokio::task::spawn_blocking(move || {
                store_d2.load_derivatives(&sym_d2, load_start, end_ms)
            })
            .await
            {
                oi_raw = oi2;
                ratio_raw = rat2;
            }
        }

        let funding = fund_raw
            .into_iter()
            .map(|r| FundingPoint {
                ts: r.ts,
                rate: r.rate,
            })
            .collect();
        let oi = oi_raw
            .into_iter()
            .map(|r| OiPoint {
                ts: r.ts,
                value: r.value,
            })
            .collect();
        let ratio = ratio_raw
            .into_iter()
            .map(|r| RatioPoint {
                ts: r.ts,
                ratio: r.ratio,
            })
            .collect();

        Ok((candles, oi, ratio, funding))
    }

    async fn exec_tool(
        &self,
        name: &str,
        args: &Value,
        workbench: Option<&Value>,
    ) -> (String, Option<Value>, Option<Value>) {
        let mut param_action = None;
        let out = match name {
            "get_system_config_and_params" => {
                let cfg = self.config.read().await.clone();
                let (base_s1, base_s2) = self.resolve_base_params(false, &cfg, None).await;
                let drift = self.drift_snapshot.read().await.clone();
                json!({
                    "mode": cfg.mode,
                    "enableS1": cfg.enable_s1_donchian,
                    "enableS2a": cfg.enable_s2a_squeeze_long,
                    "enableS2b": cfg.enable_s2b_exhaustion_short,
                    "s1EnableShort": cfg.s1_enable_short,
                    "runtimeRiskConfig": {
                        "leverage": cfg.leverage,
                        "riskPerTradePct": cfg.risk_per_trade_pct,
                        "maxNotionalEquityRatio": cfg.max_notional_equity_ratio,
                        "maxConcurrentPositions": cfg.max_concurrent_positions,
                        "dailyMaxLossPct": cfg.daily_max_loss_pct,
                        "maxDrawdownPct": cfg.max_drawdown_pct,
                        "feeRate": cfg.fee_rate,
                        "slippageRate": cfg.slippage_rate,
                    },
                    "activeS1ProfileId": cfg.active_s1_profile_id,
                    "activeS1Params": base_s1,
                    "activeS2ProfileId": cfg.active_s2_profile_id,
                    "activeS2Params": base_s2,
                    "drift": drift,
                    "defaultPool": DEFAULT_S1_POOL,
                })
            }
            "run_backtest_batch" => match self.exec_backtest_batch(args, workbench).await {
                Ok(v) => v,
                Err(msg) => json!({"ok": false, "error": msg}),
            },
            "run_multi_symbol_check" => match self.exec_multi_symbol_check(args, workbench).await {
                Ok(v) => v,
                Err(msg) => json!({"ok": false, "error": msg}),
            },
            "propose_param_action" => match self.build_param_action_card(args, workbench).await {
                Ok(card) => {
                    param_action = Some(card.clone());
                    json!({"ok": true, "paramAction": card})
                }
                Err(msg) => json!({"ok": false, "error": msg}),
            },
            "list_recent_backtests" => {
                let lim = args["limit"].as_i64().unwrap_or(10).clamp(1, 15);
                let runs = self.repo.list_backtest_runs(lim).await.unwrap_or_default();
                json!({"backtests": runs})
            }
            "get_strategy_implementation" => {
                let sec = args["section"].as_str().unwrap_or("s1_spec");
                read_strategy_impl(sec)
            }
            other => json!({"error": format!("UNKNOWN_TOOL:{other}")}),
        };
        let mut s = serde_json::to_string(&out).unwrap_or_else(|_| "{}".to_string());
        if s.chars().count() > 14_000 {
            s = s.chars().take(13_980).collect::<String>() + "...\"(truncated)\"}";
        }
        (s, None, param_action)
    }

    async fn exec_backtest_batch(
        &self,
        args: &Value,
        workbench: Option<&Value>,
    ) -> Result<Value, String> {
        let wb_str = |k: &str| -> Option<&str> {
            workbench
                .and_then(|w| w.get(k))
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
        };
        let strategy = args["strategy"]
            .as_str()
            .filter(|s| !s.is_empty())
            .or_else(|| wb_str("strategy"))
            .unwrap_or("s1_donchian");
        let is_s2 = strategy == "s2_oi_funding";
        if strategy != "s1_donchian" && !is_s2 {
            return Err("仅支持 s1_donchian 或 s2_oi_funding".to_string());
        }
        let symbol = to_binance_symbol(
            args["symbol"]
                .as_str()
                .filter(|s| !s.is_empty())
                .or_else(|| wb_str("symbol"))
                .unwrap_or("ETHUSDT"),
        );
        if symbol.len() < 5 || !symbol.ends_with("USDT") {
            return Err(format!("非法交易对: {symbol}"));
        }
        let market = if is_s2 {
            "futures".to_string()
        } else {
            normalize_market(
                args["market"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .or_else(|| wb_str("market"))
                    .unwrap_or("futures"),
            )
            .to_string()
        };
        let timeframe = args["timeframe"]
            .as_str()
            .filter(|s| !s.is_empty())
            .or_else(|| wb_str("timeframe"))
            .unwrap_or(if is_s2 { "15m" } else { "1h" })
            .to_string();
        let step_ms =
            timeframe_ms(&timeframe).ok_or_else(|| format!("不支持的周期: {timeframe}"))?;
        let wb_days = workbench
            .and_then(|w| w.get("days"))
            .and_then(Value::as_u64);
        let days = if is_s2 {
            args["days"]
                .as_u64()
                .or(wb_days)
                .unwrap_or(14)
                .clamp(3, 90) as i64
        } else {
            args["days"]
                .as_u64()
                .or(wb_days)
                .unwrap_or(90)
                .clamp(7, 365) as i64
        };
        let initial_usdt = args["initialUsdt"]
            .as_f64()
            .or_else(|| workbench.and_then(|w| w.get("initialUsdt")).and_then(Value::as_f64))
            .unwrap_or(500.0)
            .clamp(50.0, 100_000.0);
        let enable_short = args["enableShort"]
            .as_bool()
            .or_else(|| workbench.and_then(|w| w.get("enableShort")).and_then(Value::as_bool))
            .unwrap_or(true);
        let enable_2a = args["enable2a"]
            .as_bool()
            .or_else(|| workbench.and_then(|w| w.get("enable2a")).and_then(Value::as_bool))
            .unwrap_or(true);
        let enable_2b = args["enable2b"]
            .as_bool()
            .or_else(|| workbench.and_then(|w| w.get("enable2b")).and_then(Value::as_bool))
            .unwrap_or(true);
        let sub_s2 = if enable_2a && enable_2b {
            "s2_both".to_string()
        } else if enable_2a {
            "s2a_squeeze_long".to_string()
        } else {
            "s2b_exhaustion_short".to_string()
        };

        let raw_variants = args["variants"]
            .as_array()
            .ok_or_else(|| "缺少 variants 参数数组".to_string())?;
        if raw_variants.is_empty() {
            return Err("variants 至少需要 1 组参数".to_string());
        }

        let lock_set = self.resolve_workbench_lock_set(workbench, strategy);
        let mut ignored_locked = Vec::new();
        let variants: Vec<(String, Value)> = raw_variants
            .iter()
            .take(6)
            .enumerate()
            .map(|(i, v)| {
                let lbl = v["label"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .map(|s| s.trim().to_string())
                    .unwrap_or_else(|| format!("方案{}", i + 1));
                let raw_p = v.get("params").cloned().unwrap_or_else(|| json!({}));
                let (filtered, dropped) = self.filter_locked_params(&raw_p, lock_set.as_ref());
                for d in dropped {
                    if !ignored_locked.contains(&d) {
                        ignored_locked.push(d);
                    }
                }
                (lbl, filtered)
            })
            .collect();

        let mut cfg = self.config.read().await.clone();
        let mut enable_dd = true;
        if let Some(rp) = workbench
            .and_then(|w| w.get("riskParams"))
            .and_then(Value::as_object)
        {
            if let Some(v) = rp.get("riskPerTradePct").and_then(Value::as_f64) {
                cfg.risk_per_trade_pct = v.clamp(0.2, 10.0);
            }
            if let Some(v) = rp.get("leverage").and_then(Value::as_f64) {
                cfg.leverage = (v as i32).clamp(1, 10);
            }
            if let Some(v) = rp.get("maxDrawdownPct").and_then(Value::as_f64) {
                cfg.max_drawdown_pct = v.clamp(5.0, 60.0);
            }
            if let Some(v) = rp.get("feeRate").and_then(Value::as_f64) {
                cfg.fee_rate = v.clamp(0.0, 0.02);
            }
            if let Some(v) = rp.get("slippageRate").and_then(Value::as_f64) {
                cfg.slippage_rate = v.clamp(0.0, 0.02);
            }
            if let Some(v) = rp.get("enableDrawdownGuard").and_then(Value::as_bool) {
                enable_dd = v;
            }
        }
        if let Some(ro) = args["riskOverrides"].as_object() {
            if let Some(v) = ro.get("riskPerTradePct").and_then(Value::as_f64) {
                cfg.risk_per_trade_pct = v.clamp(0.2, 10.0);
            }
            if let Some(v) = ro.get("leverage").and_then(Value::as_i64) {
                cfg.leverage = (v as i32).clamp(1, 10);
            }
            if let Some(v) = ro.get("maxDrawdownPct").and_then(Value::as_f64) {
                cfg.max_drawdown_pct = v.clamp(5.0, 60.0);
            }
            if let Some(v) = ro.get("enableDrawdownGuard").and_then(Value::as_bool) {
                enable_dd = v;
            }
        }

        let win = compute_split_window(days, step_ms);
        let warmup_ms = if is_s2 {
            ((86_400_000 / step_ms.max(60_000)).max(24) + 32) * step_ms
        } else {
            220 * step_ms
        };
        let load_start = win.total_start_ms - warmup_ms;

        let (mut candles, mut oi, mut ratio, mut funding) = self
            .load_symbol_dataset(
                &symbol,
                &market,
                &timeframe,
                step_ms,
                load_start,
                win.split_ms,
                win.train_days,
                is_s2,
            )
            .await?;
        candles.retain(|b| b.ts + step_ms <= win.split_ms);
        oi.retain(|p| p.ts <= win.split_ms);
        ratio.retain(|p| p.ts <= win.split_ms);
        funding.retain(|p| p.ts <= win.split_ms);
        if candles.len() < 80 {
            return Err(format!(
                "{symbol} {timeframe} 练习期可用 K 线不足（当前 {} 根），请拉长回测天数",
                candles.len()
            ));
        }

        let (base_s1, base_s2) = self.resolve_base_params(is_s2, &cfg, workbench).await;

        let (tx, rx) = tokio::sync::oneshot::channel();
        let pool = self.pool.clone();
        let sym_c = symbol.clone();
        let tf_c = timeframe.clone();
        let mkt_c = market.clone();
        let sub_c = sub_s2;
        let eval_start_opt = Some(win.total_start_ms);

        pool.spawn(move || {
            let results: Vec<Value> = variants
                .par_iter()
                .map(|(label, raw_params)| {
                    let res = catch_unwind(AssertUnwindSafe(
                        || -> Result<(bot_core::BacktestOutput, Value), String> {
                            if is_s2 {
                                let p = parse_s2_params_flexible(&base_s2, raw_params);
                                let out = simulate_s2_backtest(
                                    &candles,
                                    &oi,
                                    &ratio,
                                    &funding,
                                    &sym_c,
                                    &sub_c,
                                    initial_usdt,
                                    &cfg,
                                    &tf_c,
                                    enable_dd,
                                    -0.002,
                                    &p,
                                    None,
                                    None,
                                )?;
                                Ok((out, serde_json::to_value(&p).unwrap_or_else(|_| json!({}))))
                            } else {
                                let p = parse_s1_params_flexible(&base_s1, raw_params);
                                let out = simulate_s1_backtest(
                                    &candles,
                                    &sym_c,
                                    &tf_c,
                                    initial_usdt,
                                    &cfg,
                                    enable_short,
                                    &funding,
                                    &mkt_c,
                                    enable_dd,
                                    -0.002,
                                    &p,
                                    "next_open",
                                    eval_start_opt,
                                    None,
                                    None,
                                    None,
                                    None,
                                )?;
                                Ok((out, serde_json::to_value(&p).unwrap_or_else(|_| json!({}))))
                            }
                        },
                    ));
                    match res {
                        Ok(Ok((out, eff_params))) => {
                            let mut losses: Vec<_> = out
                                .trades
                                .iter()
                                .filter(|t| t.pnl.is_some_and(|x| x < 0.0))
                                .collect();
                            losses.sort_by(|a, b| {
                                a.pnl
                                    .unwrap_or(0.0)
                                    .partial_cmp(&b.pnl.unwrap_or(0.0))
                                    .unwrap_or(std::cmp::Ordering::Equal)
                            });
                            let worst: Vec<Value> = losses
                                .into_iter()
                                .take(3)
                                .map(|t| {
                                    json!({
                                        "time": t.time,
                                        "side": t.side,
                                        "pnl": t.pnl,
                                        "reason": t.reason,
                                    })
                                })
                                .collect();
                            json!({
                                "label": label,
                                "ok": true,
                                "params": eff_params,
                                "metrics": {
                                    "totalReturnPct": out.summary.total_return_pct,
                                    "buyAndHoldPct": out.summary.buy_and_hold_pct,
                                    "maxDrawdownPct": out.summary.max_drawdown_pct,
                                    "profitFactor": out.summary.profit_factor,
                                    "winRatePct": out.summary.win_rate_pct,
                                    "tradeCount": out.summary.trade_count,
                                    "closedTrades": out.summary.closed_trades,
                                    "winTrades": out.summary.win_trades,
                                    "lossTrades": out.summary.loss_trades,
                                    "maxConsecutiveLosses": out.summary.max_consecutive_losses,
                                    "totalFees": out.summary.total_fees,
                                    "slippageLoss": out.exact_slippage_loss.unwrap_or(0.0),
                                    "fundingPnl": out.summary.funding_pnl,
                                    "finalEquity": out.summary.final_equity,
                                },
                                "worstTrades": worst,
                            })
                        }
                        Ok(Err(e)) => json!({"label": label, "ok": false, "error": e}),
                        Err(_) => json!({"label": label, "ok": false, "error": "回测执行异常"}),
                    }
                })
                .collect();
            let _ = tx.send(results);
        });

        let mut results = rx.await.map_err(|_| "回测线程池中断".to_string())?;
        results.sort_by(|a, b| {
            let ra = a["metrics"]["totalReturnPct"].as_f64().unwrap_or(-9999.0);
            let rb = b["metrics"]["totalReturnPct"].as_f64().unwrap_or(-9999.0);
            rb.partial_cmp(&ra).unwrap_or(std::cmp::Ordering::Equal)
        });

        Ok(json!({
            "ok": true,
            "strategy": strategy,
            "symbol": symbol,
            "market": market,
            "timeframe": timeframe,
            "days": days,
            "splitInfo": {
                "enabled": win.enabled,
                "trainDays": win.train_days,
                "examDays": win.exam_days,
            },
            "initialUsdt": initial_usdt,
            "ignoredLockedParams": ignored_locked,
            "results": results,
        }))
    }

    async fn exec_multi_symbol_check(
        &self,
        args: &Value,
        workbench: Option<&Value>,
    ) -> Result<Value, String> {
        let wb_str = |k: &str| -> Option<&str> {
            workbench
                .and_then(|w| w.get(k))
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
        };
        let strategy = args["strategy"]
            .as_str()
            .filter(|s| !s.is_empty())
            .or_else(|| wb_str("strategy"))
            .unwrap_or("s1_donchian");
        let is_s2 = strategy == "s2_oi_funding";
        if strategy != "s1_donchian" && !is_s2 {
            return Err("仅支持 s1_donchian 或 s2_oi_funding".to_string());
        }
        let market = if is_s2 {
            "futures".to_string()
        } else {
            normalize_market(
                args["market"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .or_else(|| wb_str("market"))
                    .unwrap_or("futures"),
            )
            .to_string()
        };
        let timeframe = args["timeframe"]
            .as_str()
            .filter(|s| !s.is_empty())
            .or_else(|| wb_str("timeframe"))
            .unwrap_or(if is_s2 { "15m" } else { "1h" })
            .to_string();
        let step_ms =
            timeframe_ms(&timeframe).ok_or_else(|| format!("不支持的周期: {timeframe}"))?;
        let wb_days = workbench
            .and_then(|w| w.get("days"))
            .and_then(Value::as_u64);
        let days = if is_s2 {
            args["days"]
                .as_u64()
                .or(wb_days)
                .unwrap_or(14)
                .clamp(3, 90) as i64
        } else {
            args["days"]
                .as_u64()
                .or(wb_days)
                .unwrap_or(90)
                .clamp(7, 365) as i64
        };
        let initial_usdt = args["initialUsdt"]
            .as_f64()
            .or_else(|| workbench.and_then(|w| w.get("initialUsdt")).and_then(Value::as_f64))
            .unwrap_or(500.0)
            .clamp(50.0, 100_000.0);
        let enable_short = args["enableShort"]
            .as_bool()
            .or_else(|| workbench.and_then(|w| w.get("enableShort")).and_then(Value::as_bool))
            .unwrap_or(true);
        let enable_2a = args["enable2a"]
            .as_bool()
            .or_else(|| workbench.and_then(|w| w.get("enable2a")).and_then(Value::as_bool))
            .unwrap_or(true);
        let enable_2b = args["enable2b"]
            .as_bool()
            .or_else(|| workbench.and_then(|w| w.get("enable2b")).and_then(Value::as_bool))
            .unwrap_or(true);
        let sub_s2 = if enable_2a && enable_2b {
            "s2_both".to_string()
        } else if enable_2a {
            "s2a_squeeze_long".to_string()
        } else {
            "s2b_exhaustion_short".to_string()
        };

        let mut seen = HashSet::new();
        let mut symbols = Vec::new();
        if let Some(arr) = args["symbols"].as_array() {
            for raw in arr {
                if let Some(s) = raw.as_str() {
                    let sym = to_binance_symbol(s);
                    if sym.len() >= 5 && sym.ends_with("USDT") && seen.insert(sym.clone()) {
                        symbols.push(sym);
                        if symbols.len() >= 12 {
                            break;
                        }
                    }
                }
            }
        }
        if symbols.is_empty() {
            for s in DEFAULT_S1_POOL.iter().take(6) {
                let sym = to_binance_symbol(s);
                if seen.insert(sym.clone()) {
                    symbols.push(sym);
                }
            }
        }

        let mut cfg = self.config.read().await.clone();
        let mut enable_dd = true;
        if let Some(rp) = workbench
            .and_then(|w| w.get("riskParams"))
            .and_then(Value::as_object)
        {
            if let Some(v) = rp.get("riskPerTradePct").and_then(Value::as_f64) {
                cfg.risk_per_trade_pct = v.clamp(0.2, 10.0);
            }
            if let Some(v) = rp.get("leverage").and_then(Value::as_f64) {
                cfg.leverage = (v as i32).clamp(1, 10);
            }
            if let Some(v) = rp.get("maxDrawdownPct").and_then(Value::as_f64) {
                cfg.max_drawdown_pct = v.clamp(5.0, 60.0);
            }
            if let Some(v) = rp.get("feeRate").and_then(Value::as_f64) {
                cfg.fee_rate = v.clamp(0.0, 0.02);
            }
            if let Some(v) = rp.get("slippageRate").and_then(Value::as_f64) {
                cfg.slippage_rate = v.clamp(0.0, 0.02);
            }
            if let Some(v) = rp.get("enableDrawdownGuard").and_then(Value::as_bool) {
                enable_dd = v;
            }
        }

        let lock_set = self.resolve_workbench_lock_set(workbench, strategy);
        let raw_params = args.get("params").cloned().unwrap_or_else(|| json!({}));
        let (filtered_p, ignored_locked) = self.filter_locked_params(&raw_params, lock_set.as_ref());
        let (base_s1, base_s2) = self.resolve_base_params(is_s2, &cfg, workbench).await;
        let eff_s1 = parse_s1_params_flexible(&base_s1, &filtered_p);
        let eff_s2 = parse_s2_params_flexible(&base_s2, &filtered_p);

        let win = compute_split_window(days, step_ms);
        let warmup_ms = if is_s2 {
            ((86_400_000 / step_ms.max(60_000)).max(24) + 32) * step_ms
        } else {
            220 * step_ms
        };
        let load_start = win.total_start_ms - warmup_ms;

        struct SymData {
            symbol: String,
            candles: Vec<KLineBar>,
            oi: Vec<OiPoint>,
            ratio: Vec<RatioPoint>,
            funding: Vec<FundingPoint>,
        }
        let mut datasets = Vec::new();
        let mut failed = Vec::new();
        for sym in symbols {
            match self
                .load_symbol_dataset(
                    &sym,
                    &market,
                    &timeframe,
                    step_ms,
                    load_start,
                    win.split_ms,
                    win.train_days,
                    is_s2,
                )
                .await
            {
                Ok((mut candles, mut oi, mut ratio, mut funding)) => {
                    candles.retain(|b| b.ts + step_ms <= win.split_ms);
                    oi.retain(|p| p.ts <= win.split_ms);
                    ratio.retain(|p| p.ts <= win.split_ms);
                    funding.retain(|p| p.ts <= win.split_ms);
                    if candles.len() < 80 {
                        failed.push(json!({"symbol": sym, "ok": false, "error": format!("练习期可用 K 线不足（{} 根）", candles.len())}));
                    } else {
                        datasets.push(SymData {
                            symbol: sym,
                            candles,
                            oi,
                            ratio,
                            funding,
                        });
                    }
                }
                Err(e) => failed.push(json!({"symbol": sym, "ok": false, "error": e})),
            }
        }

        let (tx, rx) = tokio::sync::oneshot::channel();
        let pool = self.pool.clone();
        let tf_c = timeframe.clone();
        let mkt_c = market.clone();
        let sub_c = sub_s2;
        let eval_start_opt = Some(win.total_start_ms);

        pool.spawn(move || {
            let items: Vec<Value> = datasets
                .par_iter()
                .map(|ds| {
                    let res = catch_unwind(AssertUnwindSafe(
                        || -> Result<bot_core::BacktestOutput, String> {
                            if is_s2 {
                                simulate_s2_backtest(
                                    &ds.candles,
                                    &ds.oi,
                                    &ds.ratio,
                                    &ds.funding,
                                    &ds.symbol,
                                    &sub_c,
                                    initial_usdt,
                                    &cfg,
                                    &tf_c,
                                    enable_dd,
                                    -0.002,
                                    &eff_s2,
                                    None,
                                    None,
                                )
                            } else {
                                simulate_s1_backtest(
                                    &ds.candles,
                                    &ds.symbol,
                                    &tf_c,
                                    initial_usdt,
                                    &cfg,
                                    enable_short,
                                    &ds.funding,
                                    &mkt_c,
                                    enable_dd,
                                    -0.002,
                                    &eff_s1,
                                    "next_open",
                                    eval_start_opt,
                                    None,
                                    None,
                                    None,
                                    None,
                                )
                            }
                        },
                    ));
                    match res {
                        Ok(Ok(bt)) => json!({
                            "symbol": ds.symbol,
                            "ok": true,
                            "totalReturnPct": bt.summary.total_return_pct,
                            "buyAndHoldPct": bt.summary.buy_and_hold_pct,
                            "maxDrawdownPct": bt.summary.max_drawdown_pct,
                            "winRatePct": bt.summary.win_rate_pct,
                            "profitFactor": bt.summary.profit_factor,
                            "tradeCount": bt.summary.trade_count,
                        }),
                        Ok(Err(e)) => json!({"symbol": ds.symbol, "ok": false, "error": e}),
                        Err(_) => json!({"symbol": ds.symbol, "ok": false, "error": "回测执行异常"}),
                    }
                })
                .collect();
            let _ = tx.send(items);
        });

        let mut items = rx.await.map_err(|_| "回测线程池中断".to_string())?;
        items.extend(failed);
        items.sort_by(|a, b| {
            let ra = a["totalReturnPct"].as_f64().unwrap_or(-9999.0);
            let rb = b["totalReturnPct"].as_f64().unwrap_or(-9999.0);
            rb.partial_cmp(&ra).unwrap_or(std::cmp::Ordering::Equal)
        });
        let ok_items: Vec<&Value> = items
            .iter()
            .filter(|x| x["ok"].as_bool().unwrap_or(false))
            .collect();
        let cnt = ok_items.len();
        let round2 = |v: f64| (v * 100.0).round() / 100.0;
        let summary = if cnt > 0 {
            let profitable = ok_items
                .iter()
                .filter(|x| x["totalReturnPct"].as_f64().unwrap_or(0.0) > 0.0)
                .count();
            let avg_ret = ok_items
                .iter()
                .map(|x| x["totalReturnPct"].as_f64().unwrap_or(0.0))
                .sum::<f64>()
                / cnt as f64;
            let avg_dd = ok_items
                .iter()
                .map(|x| x["maxDrawdownPct"].as_f64().unwrap_or(0.0))
                .sum::<f64>()
                / cnt as f64;
            let avg_wr = ok_items
                .iter()
                .map(|x| x["winRatePct"].as_f64().unwrap_or(0.0))
                .sum::<f64>()
                / cnt as f64;
            let trades: usize = ok_items
                .iter()
                .map(|x| x["tradeCount"].as_u64().unwrap_or(0) as usize)
                .sum();
            json!({
                "symbolCount": cnt,
                "profitableCount": profitable,
                "avgReturnPct": round2(avg_ret),
                "avgMaxDrawdownPct": round2(avg_dd),
                "avgWinRatePct": round2(avg_wr),
                "totalTrades": trades,
            })
        } else {
            json!({
                "symbolCount": 0,
                "profitableCount": 0,
                "avgReturnPct": 0.0,
                "avgMaxDrawdownPct": 0.0,
                "avgWinRatePct": 0.0,
                "totalTrades": 0,
            })
        };

        Ok(json!({
            "ok": true,
            "strategy": strategy,
            "timeframe": timeframe,
            "days": days,
            "splitInfo": {
                "enabled": win.enabled,
                "trainDays": win.train_days,
                "examDays": win.exam_days,
            },
            "ignoredLockedParams": ignored_locked,
            "summary": summary,
            "items": items,
        }))
    }

    async fn build_param_action_card(
        &self,
        args: &Value,
        workbench: Option<&Value>,
    ) -> Result<Value, String> {
        let wb_str = |k: &str| -> Option<&str> {
            workbench
                .and_then(|w| w.get(k))
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
        };
        let strategy = args["strategy"]
            .as_str()
            .filter(|s| !s.is_empty())
            .or_else(|| wb_str("strategy"))
            .unwrap_or("s1_donchian");
        let is_s2 = strategy == "s2_oi_funding";
        if strategy != "s1_donchian" && !is_s2 {
            return Err("仅支持 s1_donchian 或 s2_oi_funding".to_string());
        }
        let symbol = to_binance_symbol(
            args["symbol"]
                .as_str()
                .filter(|s| !s.is_empty())
                .or_else(|| wb_str("symbol"))
                .unwrap_or("ETHUSDT"),
        );
        let market = if is_s2 {
            "futures".to_string()
        } else {
            normalize_market(
                args["market"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .or_else(|| wb_str("market"))
                    .unwrap_or("futures"),
            )
            .to_string()
        };
        let timeframe = args["timeframe"]
            .as_str()
            .filter(|s| !s.is_empty())
            .or_else(|| wb_str("timeframe"))
            .unwrap_or(if is_s2 { "15m" } else { "1h" });
        let wb_days = workbench
            .and_then(|w| w.get("days"))
            .and_then(Value::as_u64);
        let days = args["days"]
            .as_u64()
            .or(wb_days)
            .unwrap_or(if is_s2 { 14 } else { 90 })
            .clamp(3, 365);

        let lock_set = self.resolve_workbench_lock_set(workbench, strategy);
        let raw_params = args.get("params").cloned().unwrap_or_else(|| json!({}));
        let (filtered_params, ignored_locked) =
            self.filter_locked_params(&raw_params, lock_set.as_ref());

        let mut cfg = self.config.read().await.clone();
        let mut enable_dd = true;
        if let Some(rp) = workbench
            .and_then(|w| w.get("riskParams"))
            .and_then(Value::as_object)
        {
            if let Some(v) = rp.get("riskPerTradePct").and_then(Value::as_f64) {
                cfg.risk_per_trade_pct = v.clamp(0.2, 10.0);
            }
            if let Some(v) = rp.get("leverage").and_then(Value::as_f64) {
                cfg.leverage = (v as i32).clamp(1, 10);
            }
            if let Some(v) = rp.get("maxDrawdownPct").and_then(Value::as_f64) {
                cfg.max_drawdown_pct = v.clamp(5.0, 60.0);
            }
            if let Some(v) = rp.get("feeRate").and_then(Value::as_f64) {
                cfg.fee_rate = v.clamp(0.0, 0.02);
            }
            if let Some(v) = rp.get("slippageRate").and_then(Value::as_f64) {
                cfg.slippage_rate = v.clamp(0.0, 0.02);
            }
            if let Some(v) = rp.get("enableDrawdownGuard").and_then(Value::as_bool) {
                enable_dd = v;
            }
        }
        if let Some(ro) = args["riskOverrides"].as_object() {
            if let Some(v) = ro.get("riskPerTradePct").and_then(Value::as_f64) {
                cfg.risk_per_trade_pct = v.clamp(0.2, 10.0);
            }
            if let Some(v) = ro.get("leverage").and_then(Value::as_i64) {
                cfg.leverage = (v as i32).clamp(1, 10);
            }
            if let Some(v) = ro.get("maxDrawdownPct").and_then(Value::as_f64) {
                cfg.max_drawdown_pct = v.clamp(5.0, 60.0);
            }
            if let Some(v) = ro.get("enableDrawdownGuard").and_then(Value::as_bool) {
                enable_dd = v;
            }
        }

        let initial_usdt = args["initialUsdt"]
            .as_f64()
            .or_else(|| workbench.and_then(|w| w.get("initialUsdt")).and_then(Value::as_f64))
            .unwrap_or(500.0)
            .clamp(50.0, 100_000.0);
        let enable_short = args["enableShort"]
            .as_bool()
            .or_else(|| workbench.and_then(|w| w.get("enableShort")).and_then(Value::as_bool))
            .unwrap_or(true);
        let enable_2a = args["enable2a"]
            .as_bool()
            .or_else(|| workbench.and_then(|w| w.get("enable2a")).and_then(Value::as_bool))
            .unwrap_or(true);
        let enable_2b = args["enable2b"]
            .as_bool()
            .or_else(|| workbench.and_then(|w| w.get("enable2b")).and_then(Value::as_bool))
            .unwrap_or(true);
        let sub_s2 = if enable_2a && enable_2b {
            "s2_both".to_string()
        } else if enable_2a {
            "s2a_squeeze_long".to_string()
        } else {
            "s2b_exhaustion_short".to_string()
        };

        let (base_s1, base_s2) = self.resolve_base_params(is_s2, &cfg, workbench).await;
        let eff_s1 = parse_s1_params_flexible(&base_s1, &filtered_params);
        let eff_s2 = parse_s2_params_flexible(&base_s2, &filtered_params);
        let (eff_params, cur_params) = if is_s2 {
            (
                serde_json::to_value(&eff_s2).unwrap_or_else(|_| json!({})),
                serde_json::to_value(&base_s2).unwrap_or_else(|_| json!({})),
            )
        } else {
            (
                serde_json::to_value(&eff_s1).unwrap_or_else(|_| json!({})),
                serde_json::to_value(&base_s1).unwrap_or_else(|_| json!({})),
            )
        };

        let mut diffs = Vec::new();
        if let (Some(eo), Some(co)) = (eff_params.as_object(), cur_params.as_object()) {
            for (k, nv) in eo {
                let cv = co.get(k).and_then(Value::as_f64).unwrap_or(0.0);
                let val = nv.as_f64().unwrap_or(0.0);
                if (val - cv).abs() > 1e-6 {
                    diffs.push(json!({
                        "param": k,
                        "label": param_label_cn(k),
                        "currentVal": cv,
                        "newVal": val,
                    }));
                }
            }
        }

        // Authoritative 60% train / 40% unseen exam grading
        let step_ms = timeframe_ms(timeframe).unwrap_or(if is_s2 { 900_000 } else { 3_600_000 });
        let win = compute_split_window(days as i64, step_ms);
        let warmup_ms = if is_s2 {
            ((86_400_000 / step_ms.max(60_000)).max(24) + 32) * step_ms
        } else {
            220 * step_ms
        };
        let load_start = win.total_start_ms - warmup_ms;

        let mut train_metrics_opt: Option<Value> = None;
        let mut exam_metrics_opt: Option<Value> = None;
        if let Ok((candles, oi, ratio, funding)) = self
            .load_symbol_dataset(
                &symbol,
                &market,
                timeframe,
                step_ms,
                load_start,
                win.end_ms,
                days as i64,
                is_s2,
            )
            .await
        {
            let (tx, rx) = tokio::sync::oneshot::channel();
            let pool = self.pool.clone();
            let sym_c = symbol.clone();
            let tf_c = timeframe.to_string();
            let mkt_c = market.clone();
            let sub_c = sub_s2.clone();
            let total_start_ms = win.total_start_ms;
            let split_ms = win.split_ms;
            let split_enabled = win.enabled;
            let cfg_c = cfg.clone();

            pool.spawn(move || {
                let res = catch_unwind(AssertUnwindSafe(
                    || -> Result<(Option<Value>, Option<Value>), String> {
                        let candles_train: Vec<KLineBar> = candles
                            .iter()
                            .filter(|b| b.ts + step_ms <= split_ms)
                            .cloned()
                            .collect();
                        let oi_train: Vec<OiPoint> =
                            oi.iter().filter(|p| p.ts <= split_ms).cloned().collect();
                        let ratio_train: Vec<RatioPoint> =
                            ratio.iter().filter(|p| p.ts <= split_ms).cloned().collect();
                        let funding_train: Vec<FundingPoint> =
                            funding.iter().filter(|p| p.ts <= split_ms).cloned().collect();

                        let train_m = if candles_train.len() >= 80 {
                            let tr_out = if is_s2 {
                                simulate_s2_backtest(
                                    &candles_train,
                                    &oi_train,
                                    &ratio_train,
                                    &funding_train,
                                    &sym_c,
                                    &sub_c,
                                    initial_usdt,
                                    &cfg_c,
                                    &tf_c,
                                    enable_dd,
                                    -0.002,
                                    &eff_s2,
                                    None,
                                    None,
                                )
                            } else {
                                simulate_s1_backtest(
                                    &candles_train,
                                    &sym_c,
                                    &tf_c,
                                    initial_usdt,
                                    &cfg_c,
                                    enable_short,
                                    &funding_train,
                                    &mkt_c,
                                    enable_dd,
                                    -0.002,
                                    &eff_s1,
                                    "next_open",
                                    Some(total_start_ms),
                                    None,
                                    None,
                                    None,
                                    None,
                                )
                            };
                            tr_out.ok().map(|o| backtest_metrics_summary(&o))
                        } else {
                            None
                        };

                        let exam_m = if split_enabled {
                            let ex_out = if is_s2 {
                                let exam_start = split_ms - warmup_ms;
                                let c_ex: Vec<KLineBar> = candles
                                    .iter()
                                    .filter(|b| b.ts >= exam_start)
                                    .cloned()
                                    .collect();
                                let oi_ex: Vec<OiPoint> =
                                    oi.iter().filter(|p| p.ts >= exam_start).cloned().collect();
                                let r_ex: Vec<RatioPoint> =
                                    ratio.iter().filter(|p| p.ts >= exam_start).cloned().collect();
                                let f_ex: Vec<FundingPoint> = funding
                                    .iter()
                                    .filter(|p| p.ts >= exam_start)
                                    .cloned()
                                    .collect();
                                simulate_s2_backtest(
                                    &c_ex,
                                    &oi_ex,
                                    &r_ex,
                                    &f_ex,
                                    &sym_c,
                                    &sub_c,
                                    initial_usdt,
                                    &cfg_c,
                                    &tf_c,
                                    enable_dd,
                                    -0.002,
                                    &eff_s2,
                                    None,
                                    None,
                                )
                            } else {
                                simulate_s1_backtest(
                                    &candles,
                                    &sym_c,
                                    &tf_c,
                                    initial_usdt,
                                    &cfg_c,
                                    enable_short,
                                    &funding,
                                    &mkt_c,
                                    enable_dd,
                                    -0.002,
                                    &eff_s1,
                                    "next_open",
                                    Some(split_ms),
                                    None,
                                    None,
                                    None,
                                    None,
                                )
                            };
                            ex_out.ok().map(|o| backtest_metrics_summary(&o))
                        } else {
                            None
                        };

                        Ok((train_m, exam_m))
                    },
                ));
                let _ = tx.send(res.unwrap_or_else(|_| Err("验卷异常".to_string())));
            });

            if let Ok(Ok((tm, em))) = rx.await {
                train_metrics_opt = tm;
                exam_metrics_opt = em;
            }
        }

        let fallback_metrics = args.get("metrics").cloned().unwrap_or(Value::Null);
        let card_metrics = train_metrics_opt.clone().unwrap_or(fallback_metrics);
        let split_validation = if win.enabled && train_metrics_opt.is_some() && exam_metrics_opt.is_some() {
            json!({
                "enabled": true,
                "trainDays": win.train_days,
                "examDays": win.exam_days,
                "trainMetrics": train_metrics_opt,
                "examMetrics": exam_metrics_opt,
            })
        } else {
            json!({
                "enabled": false,
                "trainDays": win.train_days,
                "examDays": win.exam_days,
                "trainMetrics": train_metrics_opt,
                "examMetrics": Value::Null,
            })
        };

        let action_id = format!(
            "act_{}_{}",
            Utc::now().timestamp(),
            &Uuid::new_v4().simple().to_string()[..6]
        );
        Ok(json!({
            "actionId": action_id,
            "title": args["title"].as_str().unwrap_or("参数调优方案"),
            "rationale": args["rationale"].as_str().unwrap_or("基于多组回测对比择优"),
            "strategy": strategy,
            "symbol": symbol,
            "market": market,
            "timeframe": timeframe,
            "days": days,
            "enableShort": enable_short,
            "enable2a": enable_2a,
            "enable2b": enable_2b,
            "params": eff_params,
            "paramDiffs": diffs,
            "ignoredLockedParams": ignored_locked,
            "riskOverrides": args.get("riskOverrides").cloned().unwrap_or(Value::Null),
            "metrics": card_metrics,
            "splitValidation": split_validation,
            "createdAtTs": now_ms(),
        }))
    }

    fn format_workbench_brief(wb: &Value) -> String {
        let strat = wb["strategy"].as_str().unwrap_or("s1_donchian");
        let strat_cn = if strat == "s2_oi_funding" {
            "主力资金异动"
        } else {
            "顺势突破追踪"
        };
        let symbol = wb["symbol"].as_str().unwrap_or("-");
        let tf = wb["timeframe"].as_str().unwrap_or("-");
        let days = wb["days"].as_u64().unwrap_or(0);
        let unlocked_labels: Vec<&str> = wb["unlockedParams"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(Value::as_str)
                    .map(param_label_cn)
                    .collect()
            })
            .unwrap_or_default();
        let unlocked_str = if unlocked_labels.is_empty() {
            "全部已锁定（不可修改任何参数）".to_string()
        } else {
            unlocked_labels.join("、")
        };
        let mut lines = vec![
            format!("当前回测工作台：{strat_cn} · {symbol} · {tf} · 近 {days} 天"),
            format!("用户允许修改的已解锁参数：{unlocked_str}"),
        ];
        if let Some(lr) = wb.get("latestResult").and_then(Value::as_object) {
            let ret = lr.get("totalReturnPct").and_then(Value::as_f64).unwrap_or(0.0);
            let bnh = lr.get("buyAndHoldPct").and_then(Value::as_f64).unwrap_or(0.0);
            let dd = lr.get("maxDrawdownPct").and_then(Value::as_f64).unwrap_or(0.0);
            let wr = lr.get("winRatePct").and_then(Value::as_f64).unwrap_or(0.0);
            let pf = lr.get("profitFactor").and_then(Value::as_f64).unwrap_or(0.0);
            let trades = lr.get("tradeCount").and_then(Value::as_f64).unwrap_or(0.0);
            lines.push(format!(
                "当前主图结果：收益 {ret:.2}%（现货基准 {bnh:.2}%）| 最大回撤 {dd:.2}% | 胜率 {wr:.1}% | 盈亏比 {pf:.2} | 交易 {trades:.0} 笔"
            ));
        }
        lines.push(format!("完整工作台上下文 JSON：{wb}"));
        lines.join("\n")
    }

    async fn prepare_thread_and_user_msg(
        &self,
        thread_id: Option<&str>,
        message: &str,
        raw_ctx: &Value,
    ) -> BotResult<(String, Value, Vec<Value>, Option<Value>)> {
        let trimmed = message.trim();
        if trimmed.is_empty() {
            return Err(BotError::bad_request("EMPTY_MESSAGE", "消息内容不能为空"));
        }
        let ctx = sanitize_chat_context(raw_ctx);
        let workbench = ctx.get("workbench").cloned();
        let tid = match thread_id.map(str::trim).filter(|s| !s.is_empty()) {
            Some(id) => {
                if self.repo.get_chat_thread(id).await?.is_none() {
                    let title: String = trimmed.chars().take(24).collect();
                    let _ = self.repo.create_chat_thread(id, &title, &ctx).await?;
                } else {
                    let _ = self.repo.touch_chat_thread(id, None, Some(&ctx)).await;
                }
                id.to_string()
            }
            None => {
                let id = format!("thr_{}", &Uuid::new_v4().simple().to_string()[..12]);
                let title: String = trimmed.chars().take(24).collect();
                let _ = self.repo.create_chat_thread(&id, &title, &ctx).await?;
                id
            }
        };

        let user_msg = self
            .repo
            .add_chat_message(&tid, "user", trimmed, &[], &json!({"context": ctx}), "")
            .await?;
        let history = self
            .repo
            .list_chat_messages(&tid, 40)
            .await
            .unwrap_or_default();
        let mut llm_msgs = vec![json!({"role": "system", "content": CHAT_SYSTEM_PROMPT})];
        if let Some(wb) = &workbench {
            llm_msgs.push(json!({
                "role": "system",
                "content": Self::format_workbench_brief(wb),
            }));
        } else if ctx.as_object().is_some_and(|m| !m.is_empty()) {
            llm_msgs.push(json!({
                "role": "system",
                "content": format!("当前页面上下文：{ctx}")
            }));
        }
        for m in history {
            let role = m["role"].as_str().unwrap_or("user");
            if role == "user" || role == "assistant" {
                llm_msgs.push(json!({
                    "role": role,
                    "content": m["content"].as_str().unwrap_or(""),
                }));
            }
        }
        Ok((tid, user_msg, llm_msgs, workbench))
    }

    pub async fn chat(
        &self,
        thread_id: Option<&str>,
        message: &str,
        raw_ctx: &Value,
    ) -> BotResult<Value> {
        let (tid, user_msg, llm_msgs, workbench) = self
            .prepare_thread_and_user_msg(thread_id, message, raw_ctx)
            .await?;
        let (tx, mut rx) = mpsc::channel(128);
        self.run_stream_inner(tid.clone(), user_msg.clone(), llm_msgs, workbench, tx)
            .await;
        let mut last_assistant = json!({});
        while let Some(ev) = rx.recv().await {
            if ev.event == "done" {
                last_assistant = ev.data["assistantMessage"].clone();
            }
        }
        Ok(json!({
            "threadId": tid,
            "userMessage": user_msg,
            "assistantMessage": last_assistant,
        }))
    }

    pub async fn spawn_stream(
        self: Arc<Self>,
        thread_id: Option<String>,
        message: String,
        raw_ctx: Value,
    ) -> BotResult<mpsc::Receiver<SseEvent>> {
        let (tid, user_msg, llm_msgs, workbench) = self
            .prepare_thread_and_user_msg(thread_id.as_deref(), &message, &raw_ctx)
            .await?;
        let (tx, rx) = mpsc::channel(64);
        tokio::spawn(async move {
            self.run_stream_inner(tid, user_msg, llm_msgs, workbench, tx)
                .await;
        });
        Ok(rx)
    }

    async fn run_stream_inner(
        &self,
        tid: String,
        user_msg: Value,
        mut messages: Vec<Value>,
        workbench: Option<Value>,
        tx: mpsc::Sender<SseEvent>,
    ) {
        let env_s = self.env.read().await.clone();
        let model = env_s.opt_llm_model.clone();
        let base_url = env_s
            .opt_llm_base_url
            .trim()
            .trim_end_matches('/')
            .to_string();
        let api_key = env_s.opt_llm_api_key.trim().to_string();

        if tx
            .send(SseEvent {
                event: "meta".to_string(),
                data: json!({"threadId": tid, "userMessage": user_msg, "model": model}),
            })
            .await
            .is_err()
        {
            return;
        }

        if base_url.is_empty() || api_key.is_empty() {
            let hint = "尚未配置 AI 接口（请在「设置 → LLM 配置」填写 Base URL 与 API Key）。";
            let _ = tx
                .send(SseEvent {
                    event: "delta".to_string(),
                    data: json!({"text": hint}),
                })
                .await;
            let am = self
                .repo
                .add_chat_message(&tid, "assistant", hint, &[], &json!({}), &model)
                .await
                .unwrap_or_else(|_| json!({}));
            let _ = tx
                .send(SseEvent {
                    event: "done".to_string(),
                    data: json!({"threadId": tid, "assistantMessage": am}),
                })
                .await;
            return;
        }

        let mut builder = Client::builder()
            .timeout(Duration::from_secs(
                env_s.opt_llm_timeout_sec.clamp(10, 300),
            ))
            .connect_timeout(Duration::from_secs(15));
        if let Some(px) = env_s.effective_proxy() {
            if let Ok(p) = reqwest::Proxy::all(&px) {
                builder = builder.proxy(p);
            }
        }
        let Ok(client) = builder.build() else {
            let _ = tx
                .send(SseEvent {
                    event: "error".to_string(),
                    data: json!({"message": "创建 LLM 客户端失败"}),
                })
                .await;
            return;
        };

        let url = if base_url.ends_with("/chat/completions") {
            base_url
        } else {
            format!("{base_url}/chat/completions")
        };

        let mut full_content = String::new();
        let mut full_reasoning = String::new();
        let mut tool_calls_record = Vec::new();
        let mut param_actions = Vec::new();
        let mut calls_used = 0_usize;
        let mut proposals_submitted = 0_usize;
        let mut truncated = false;

        for _round in 0..8 {
            if tx.is_closed() {
                truncated = true;
                break;
            }
            let mut body = json!({
                "model": model,
                "messages": messages,
                "tools": chat_tool_schemas(),
                "tool_choice": "auto",
                "stream": true,
            });
            if !model.to_ascii_lowercase().contains("reasoner") {
                body["temperature"] = json!(0.25);
            }

            let resp = tokio::select! {
                _ = tx.closed() => {
                    truncated = true;
                    break;
                }
                r = client.post(&url).bearer_auth(&api_key).json(&body).send() => r,
            };

            let resp = match resp {
                Ok(r) if r.status().is_success() => r,
                Ok(r) => {
                    let st = r.status().as_u16();
                    let err_txt = r.text().await.unwrap_or_default();
                    let msg: String = redact_text(&format!("LLM HTTP {st}: {err_txt}"))
                        .chars()
                        .take(200)
                        .collect();
                    let _ = tx
                        .send(SseEvent {
                            event: "error".to_string(),
                            data: json!({"message": msg}),
                        })
                        .await;
                    break;
                }
                Err(e) => {
                    let msg: String = redact_text(&format!("LLM 请求异常: {e}"))
                        .chars()
                        .take(200)
                        .collect();
                    let _ = tx
                        .send(SseEvent {
                            event: "error".to_string(),
                            data: json!({"message": msg}),
                        })
                        .await;
                    break;
                }
            };

            let mut byte_stream = resp.bytes_stream();
            let mut decoder = IncrementalUtf8Decoder::default();
            let mut line_buf = String::new();
            let mut pending_tools: HashMap<usize, (String, String, String)> = HashMap::new();
            let mut round_content = String::new();
            let mut round_reasoning = String::new();

            loop {
                let next_chunk = tokio::select! {
                    _ = tx.closed() => {
                        truncated = true;
                        break;
                    }
                    c = byte_stream.next() => c,
                };
                let Some(chunk_res) = next_chunk else {
                    break;
                };
                let Ok(bytes) = chunk_res else {
                    break;
                };
                line_buf.push_str(&decoder.push(&bytes));
                while let Some(pos) = line_buf.find('\n') {
                    let line = line_buf[..pos].trim_end_matches('\r').to_string();
                    line_buf.drain(..=pos);
                    let Some(payload) = line.strip_prefix("data:") else {
                        continue;
                    };
                    let data_str = payload.trim();
                    if data_str == "[DONE]" || data_str.is_empty() {
                        continue;
                    }
                    let Ok(chunk) = serde_json::from_str::<Value>(data_str) else {
                        continue;
                    };
                    let delta = &chunk["choices"][0]["delta"];
                    if let Some(rc) = delta["reasoning_content"].as_str() {
                        if !rc.is_empty() {
                            round_reasoning.push_str(rc);
                            full_reasoning.push_str(rc);
                            if tx
                                .send(SseEvent {
                                    event: "reasoning_delta".to_string(),
                                    data: json!({"text": rc}),
                                })
                                .await
                                .is_err()
                            {
                                truncated = true;
                                break;
                            }
                        }
                    }
                    if let Some(txt) = delta["content"].as_str() {
                        if !txt.is_empty() {
                            round_content.push_str(txt);
                            full_content.push_str(txt);
                            if tx
                                .send(SseEvent {
                                    event: "delta".to_string(),
                                    data: json!({"text": txt}),
                                })
                                .await
                                .is_err()
                            {
                                truncated = true;
                                break;
                            }
                        }
                    }
                    if let Some(tcs) = delta["tool_calls"].as_array() {
                        for tc in tcs {
                            let idx = tc["index"].as_u64().unwrap_or(0) as usize;
                            let entry = pending_tools
                                .entry(idx)
                                .or_insert_with(|| (String::new(), String::new(), String::new()));
                            if let Some(id) = tc["id"].as_str() {
                                entry.0 = id.to_string();
                            }
                            if let Some(n) = tc["function"]["name"].as_str() {
                                entry.1.push_str(n);
                            }
                            if let Some(a) = tc["function"]["arguments"].as_str() {
                                entry.2.push_str(a);
                            }
                        }
                    }
                }
                if truncated {
                    break;
                }
            }
            let _ = decoder.finish();

            if truncated || pending_tools.is_empty() {
                break;
            }

            let mut sorted_idx: Vec<usize> = pending_tools.keys().copied().collect();
            sorted_idx.sort();
            let mut tc_json_list = Vec::new();
            for i in &sorted_idx {
                if let Some((id, name, args)) = pending_tools.get(i) {
                    tc_json_list.push(json!({
                        "id": id,
                        "type": "function",
                        "function": {"name": name, "arguments": args},
                    }));
                }
            }
            let mut assistant_turn = json!({
                "role": "assistant",
                "content": round_content,
                "tool_calls": tc_json_list,
            });
            if !round_reasoning.is_empty() {
                assistant_turn["reasoning_content"] = json!(round_reasoning);
            }
            messages.push(assistant_turn);

            for i in sorted_idx {
                if tx.is_closed() {
                    truncated = true;
                    break;
                }
                let Some((call_id, fn_name, raw_args)) = pending_tools.remove(&i) else {
                    continue;
                };
                if calls_used >= 12 {
                    messages.push(json!({
                        "role": "tool",
                        "tool_call_id": call_id,
                        "content": "{\"error\":\"TOOL_BUDGET_EXHAUSTED\"}",
                    }));
                    continue;
                }
                if fn_name == "propose_param_action" && proposals_submitted >= 2 {
                    messages.push(json!({
                        "role": "tool",
                        "tool_call_id": call_id,
                        "content": "{\"ok\":false,\"error\":\"本轮已交卷，禁止根据考卷分数反复改参刷分，请直接向用户如实汇报练习期与考卷期结果\"}",
                    }));
                    continue;
                }
                calls_used += 1;
                let parsed_args: Value =
                    serde_json::from_str(&raw_args).unwrap_or_else(|_| json!({}));
                let _ = tx
                    .send(SseEvent {
                        event: "tool_start".to_string(),
                        data: json!({"callId": call_id, "tool": fn_name, "args": parsed_args}),
                    })
                    .await;
                let (result_str, _prop_opt, act_opt) = self
                    .exec_tool(&fn_name, &parsed_args, workbench.as_ref())
                    .await;
                let bytes_len = result_str.len();
                tool_calls_record.push(json!({
                    "callId": call_id,
                    "tool": fn_name,
                    "args": parsed_args,
                    "resultBytes": bytes_len,
                }));
                let _ = tx
                    .send(SseEvent {
                        event: "tool_end".to_string(),
                        data: json!({"callId": call_id, "tool": fn_name, "args": parsed_args, "resultBytes": bytes_len}),
                    })
                    .await;
                if let Some(act) = act_opt {
                    proposals_submitted += 1;
                    param_actions.push(act.clone());
                    let _ = tx
                        .send(SseEvent {
                            event: "param_action".to_string(),
                            data: json!({"paramAction": act}),
                        })
                        .await;
                }
                messages.push(json!({
                    "role": "tool",
                    "tool_call_id": call_id,
                    "content": result_str,
                }));
            }
            if truncated {
                break;
            }
        }

        let mut meta = json!({"truncated": truncated});
        if !full_reasoning.is_empty() {
            meta["reasoning"] = json!(full_reasoning);
        }
        if !param_actions.is_empty() {
            meta["paramActions"] = json!(param_actions);
        }
        let assistant_msg = self
            .repo
            .add_chat_message(
                &tid,
                "assistant",
                &full_content,
                &tool_calls_record,
                &meta,
                &model,
            )
            .await
            .unwrap_or_else(|_| json!({}));
        let _ = self.repo.touch_chat_thread(&tid, None, None).await;

        if !truncated {
            let _ = tx
                .send(SseEvent {
                    event: "done".to_string(),
                    data: json!({"threadId": tid, "assistantMessage": assistant_msg}),
                })
                .await;
        }
    }
}

fn param_label_cn(key: &str) -> &str {
    match key {
        // S1 (15)
        "ema_period" => "趋势均线周期",
        "dc_entry_period" => "突破入场周期",
        "dc_exit_period" => "反向通道平仓",
        "atr_period" => "波动率周期",
        "adx_period" => "趋势强弱周期",
        "adx_threshold" => "趋势强弱门槛",
        "vol_ma_period" => "成交均量周期",
        "vol_multiplier" => "突破放量倍数",
        "max_stretch_atr" => "防追高偏离上限",
        "init_sl_atr_mult" => "初始止损倍数",
        "min_sl_pct" => "最小止损%",
        "max_sl_pct" => "最大止损%",
        "breakeven_r" => "保本触发倍数",
        "trailing_atr_mult" => "追踪止盈倍数",
        "cooldown_hours" => "平仓冷却小时",
        // S2 公共 (2, atr_period 复用上方)
        "min_quote_volume_24h" => "24h 最低成交额",
        // S2A (16)
        "s2a_oi_15m_min_pct" => "2A 15m 持仓增幅%",
        "s2a_oi_1h_min_pct" => "2A 1h 持仓增幅%",
        "s2a_gain_min_pct" => "2A 最小涨幅%",
        "s2a_gain_max_pct" => "2A 最大涨幅%",
        "s2a_breakout_lookback" => "2A 突破回看K线",
        "s2a_taker_ratio_min" => "2A 主动买卖比下限",
        "s2a_funding_max_pct" => "2A 资金费率上限%",
        "s2a_sl_atr_mult" => "2A 止损倍数",
        "s2a_min_sl_pct" => "2A 最小止损%",
        "s2a_max_sl_pct" => "2A 最大止损%",
        "s2a_trailing_act_pct" => "2A 追踪止盈启动%",
        "s2a_trailing_callback_pct" => "2A 追踪回撤%",
        "s2a_oi_exit_drop_pct" => "2A 持仓撤退离场%",
        "s2a_oi_exit_min_profit_pct" => "2A 撤退保底盈利%",
        "s2a_max_hold_hours" => "2A 最长持仓小时",
        "s2a_time_stop_min_profit_pct" => "2A 超时最低盈利%",
        // S2B (17)
        "s2b_change_24h_min_pct" => "2B 24h 涨幅门槛%",
        "s2b_stall_bars" => "2B 滞涨K线数",
        "s2b_break_low_lookback" => "2B 跌破前低回看",
        "s2b_drop_min_pct" => "2B 最小跌幅%",
        "s2b_drop_max_pct" => "2B 最大跌幅%",
        "s2b_oi_drop_min_pct" => "2B 持仓下降门槛%",
        "s2b_taker_ratio_max" => "2B 主动买卖比上限",
        "s2b_funding_min_pct" => "2B 资金费率下限%",
        "s2b_sl_atr_mult" => "2B 止损倍数",
        "s2b_max_sl_pct" => "2B 最大止损%",
        "s2b_partial_r" => "2B 分批止盈倍数",
        "s2b_partial_ratio_pct" => "2B 分批止盈比例%",
        "s2b_trailing_act_pct" => "2B 追踪止盈启动%",
        "s2b_trailing_callback_pct" => "2B 追踪回撤%",
        "s2b_max_hold_hours" => "2B 最长持仓小时",
        "s2b_time_stop_min_profit_pct" => "2B 超时最低盈利%",
        "s2b_cooldown_hours" => "2B 平仓冷却小时",
        other => other,
    }
}
