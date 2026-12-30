use crate::portfolio_sim::build_wfa_folds;
use crate::profiles::StrategyProfileStore;
use crate::read_tools::read_strategy_impl;
use crate::search::{
    apply_s1_fixed_override, apply_search_space_override, apply_session_risk_override,
    build_initial_s1_space, build_optimizer_capabilities, effective_risk_json,
    locked_risk_invariants_json, promotion_gate_rules_json, session_override_specs_json,
    space_to_json,
};
use crate::vault::{compute_holdout_overlap, SplitSpec};
use bot_core::S1Params;
use bot_domain::config::{
    timeframe_ms, to_binance_symbol, BotConfig, EnvSettings, DEFAULT_S1_POOL,
};
use bot_domain::dto::{S1FixedParamsOverrideDto, SessionRiskOverrideDto};
use bot_domain::error::{BotError, BotResult};
use bot_domain::redact_text;
use bot_storage::{now_ms, SqliteRepository};
use chrono::Utc;
use futures_util::StreamExt;
use reqwest::Client;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc, RwLock};
use uuid::Uuid;

pub const MAX_CONTEXT_BYTES: usize = 1024;
const ALLOWED_CTX_KEYS: &[&str] = &[
    "route",
    "sessionId",
    "activeSessionId",
    "symbol",
    "linkedSessionIds",
];

const CHAT_SYSTEM_PROMPT: &str = r#"你是严谨的 Binance USDⓈ-M 永续合约量化审计助手（服务于 500~1500 USDT 实盘账户，硬风控红线：20% 最大回撤、3x 逐仓、单笔 ≤2% 风险）。
铁律：
1. 必须先调用只读工具核实数据，严禁编造任何指标、收益率或 trade_id。
2. 严格只读与 Human-in-the-Loop：不能下单、不能修改风控、不能解封 SEALED 盲测、不能自动启动优化任务；需要建议新跑优化时只能调用 `propose_optimizer_run` 生成待确认提案卡片。
3. 能力边界：优化器仅支持 `s1_donchian`（1h/4h），不受 S2 开关影响；`enableShort=false` 为纯多头；手续费/滑点下限为 0.0005 / 0.0005；采用共享保证金池、NEXT_BAR_OPEN、ADX14 优先排序、210 根预热与确定性种子。
4. 防过拟合 6 点审计清单：IS/OOS 衰减、≥75% 高原正期望率（同时拆解 `neighborProfitableRatio` 与 `neighborDdPassRatio`）、2x 滑点与剔除极值暴利单、活跃币种覆盖与单币贡献、OOS 样本量与分周期 t（1h≥1.50 / 4h≥1.25）、双熔断对比（`crossFoldHalt` vs `perFoldIndependent`）。
5. 源码解读原则：“代码解释机制，数据决定结论”。
6. 会话级实验覆写原则：除 4 维自动搜索区间外，`propose_optimizer_run` 还支持安全的会话级覆写 `riskOverride`（`riskPerTradePct`: 0.25~2.0，`maxConcurrentPositions`: 1~3）与 `fixedParamsOverride`（`dc_exit_period`: 0 或 6~30，`max_stretch_atr`: 2.0~8.0，`breakeven_r`: 0 或 0.5~3.0，`vol_multiplier`: 0.0~2.5），不会修改全局设置或放松硬红线/门禁/盲测。面向非专业用户时，每次提案尽量只改 1~2 项并用通俗中文说明原因与预期效果。"#;

/// Whitelist & cap context JSON to <= 1024 UTF-8 bytes (P1-06 prompt injection guard).
pub fn sanitize_chat_context(raw: &Value) -> Value {
    let Some(obj) = raw.as_object() else {
        return json!({});
    };
    let mut clean = serde_json::Map::new();
    for &key in ALLOWED_CTX_KEYS {
        let Some(val) = obj.get(key) else {
            continue;
        };
        if key == "linkedSessionIds" {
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
    clean.remove("linkedSessionIds");
    let reduced = Value::Object(clean);
    if serde_json::to_vec(&reduced).map(|b| b.len()).unwrap_or(0) <= MAX_CONTEXT_BYTES {
        reduced
    } else {
        json!({})
    }
}

/// Stateful incremental UTF-8 byte-stream decoder so split multi-byte CJK chars never corrupt (P1-06).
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
                    // Truly invalid byte sequence; drop up to error_len
                    let skip = valid_up_to + e.error_len().unwrap_or(1);
                    self.pending.drain(..skip.min(self.pending.len()));
                } else {
                    // Incomplete trailing multi-byte char; retain for next chunk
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
    json!([
        {"type": "function", "function": {"name": "get_system_config_and_params", "description": "查看当前系统配置、锁定风控红线、S1可调范围与激活参数包", "parameters": {"type": "object", "properties": {}}}},
        {"type": "function", "function": {"name": "list_optimizer_sessions", "description": "列出最近的优化会话摘要", "parameters": {"type": "object", "properties": {"limit": {"type": "integer"}}}}},
        {"type": "function", "function": {"name": "get_optimizer_session_audit", "description": "读取优化会话轻量化审计摘要（未解封盲测不返回指标）", "parameters": {"type": "object", "properties": {"session_id": {"type": "string"}}, "required": ["session_id"]}}},
        {"type": "function", "function": {"name": "get_session_worst_trades", "description": "查询会话最差成交明细", "parameters": {"type": "object", "properties": {"session_id": {"type": "string"}, "trial_id": {"type": "string"}, "limit": {"type": "integer"}, "regime": {"type": "string"}, "symbol": {"type": "string"}, "mode": {"type": "string"}}, "required": ["session_id"]}}},
        {"type": "function", "function": {"name": "get_profiles_and_drift_status", "description": "查看策略参数包签名完整性与L0-L3实盘漂移监控状态", "parameters": {"type": "object", "properties": {}}}},
        {"type": "function", "function": {"name": "list_recent_backtests", "description": "查看最近单币回测记录", "parameters": {"type": "object", "properties": {"limit": {"type": "integer"}}}}},
        {"type": "function", "function": {"name": "get_strategy_implementation", "description": "读取编译期嵌入的白名单策略/风控源码区段", "parameters": {"type": "object", "properties": {"section": {"type": "string"}}, "required": ["section"]}}},
        {"type": "function", "function": {"name": "propose_optimizer_run", "description": "校验参数并生成待用户确认的优化运行提案卡片（不会自动启动）", "parameters": {"type": "object", "properties": {"title": {"type": "string"}, "rationale": {"type": "string"}, "timeframe": {"type": "string"}, "symbols": {"type": "array", "items": {"type": "string"}}, "lookbackMonths": {"type": "integer"}, "maxRounds": {"type": "integer"}, "trialsPerRound": {"type": "integer"}, "isDays": {"type": "integer"}, "oosDays": {"type": "integer"}, "embargoDays": {"type": "integer"}, "minOosTrades": {"type": "integer"}, "enableShort": {"type": "boolean"}, "initialUsdt": {"type": "number"}, "searchSpaceOverride": {"type": "object"}, "riskOverride": {"type": "object", "description": "会话级仓位与风控档位覆写（仅本次实验，不改全局设置）", "properties": {"riskPerTradePct": {"type": "number", "description": "单笔风险比例 0.25~2.0"}, "maxConcurrentPositions": {"type": "integer", "description": "最大同时持仓数 1~3"}}}, "fixedParamsOverride": {"type": "object", "description": "会话级 S1 行为参数覆写（不进 4 维自动搜索）", "properties": {"dc_exit_period": {"type": "integer", "description": "反向通道平仓周期，0 关闭或 6~30"}, "max_stretch_atr": {"type": "number", "description": "防追高乖离上限 2.0~8.0"}, "breakeven_r": {"type": "number", "description": "保本止损触发倍数，0 关闭或 0.5~3.0"}, "vol_multiplier": {"type": "number", "description": "突破放量门槛 0.0~2.5"}}}}}}}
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
    profiles: Arc<StrategyProfileStore>,
    env: Arc<RwLock<EnvSettings>>,
    config: Arc<RwLock<BotConfig>>,
    drift_snapshot: Arc<RwLock<Option<Value>>>,
}

impl QuantChatAgent {
    pub fn new(
        repo: SqliteRepository,
        profiles: Arc<StrategyProfileStore>,
        env: Arc<RwLock<EnvSettings>>,
        config: Arc<RwLock<BotConfig>>,
        drift_snapshot: Arc<RwLock<Option<Value>>>,
    ) -> Self {
        Self {
            repo,
            profiles,
            env,
            config,
            drift_snapshot,
        }
    }

    async fn exec_tool(&self, name: &str, args: &Value) -> (String, Option<Value>) {
        let mut proposal = None;
        let out = match name {
            "get_system_config_and_params" => {
                let cfg = self.config.read().await.clone();
                let active_id = cfg.active_s1_profile_id.clone().unwrap_or_default();
                let active_s1_params = if !active_id.is_empty() {
                    self.profiles
                        .load_and_verify(&active_id)
                        .await
                        .ok()
                        .and_then(|p| p.get("params").cloned())
                        .unwrap_or_else(|| json!(S1Params::default()))
                } else {
                    json!(S1Params::default())
                };
                json!({
                    "mode": cfg.mode,
                    "enableS1": cfg.enable_s1_donchian,
                    "s1EnableShort": cfg.s1_enable_short,
                    "lockedRiskInvariants": locked_risk_invariants_json(),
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
                    "effectiveRisk": effective_risk_json(&cfg),
                    "activeS1Params": active_s1_params,
                    "defaultS1Params": S1Params::default(),
                    "tunableParamSpecs": space_to_json(&build_initial_s1_space()),
                    "sessionOverrideSpecs": session_override_specs_json(),
                    "promotionGateRules": promotion_gate_rules_json(),
                    "capabilities": build_optimizer_capabilities(1.50),
                    "activeS1ProfileId": cfg.active_s1_profile_id,
                    "defaultPool": DEFAULT_S1_POOL,
                })
            }
            "list_optimizer_sessions" => {
                let lim = args["limit"].as_i64().unwrap_or(10).clamp(1, 20);
                let list = self.repo.list_opt_sessions(lim).await.unwrap_or_default();
                json!({"sessions": list})
            }
            "get_optimizer_session_audit" => {
                let sid = args["session_id"].as_str().unwrap_or("");
                match self.repo.get_opt_session(sid).await.ok().flatten() {
                    Some(sess) => {
                        let rounds = self.repo.list_opt_rounds(sid).await.unwrap_or_default();
                        let best_tid = sess["bestTrialId"].as_str().unwrap_or("");
                        let mut best_trial = if !best_tid.is_empty() {
                            self.repo.get_opt_trial(best_tid).await.ok().flatten()
                        } else {
                            None
                        };
                        // Strip heavy arrays to keep context light (P1-06)
                        if let Some(bt) = best_trial.as_mut() {
                            if let Some(nb) = bt["neighborhood"].as_object_mut() {
                                nb.remove("points");
                            }
                            bt["equityCurve"] = json!([]);
                        }
                        let fp = sess["datasetFingerprint"].as_str().unwrap_or("");
                        let mut holdout = self.repo.get_holdout_audit(fp).await.ok().flatten();
                        if let Some(h) = holdout.as_mut() {
                            if h["status"].as_str() != Some("CONSUMED") {
                                h["holdoutMetrics"] = json!({});
                                h["holdoutStress"] = json!({});
                                h["holdoutEquity"] = json!([]);
                            }
                        }
                        json!({
                            "session": sess,
                            "rounds": rounds,
                            "bestTrial": best_trial,
                            "holdoutAudit": holdout,
                        })
                    }
                    None => json!({"error": "SESSION_NOT_FOUND"}),
                }
            }
            "get_session_worst_trades" => {
                let sid = args["session_id"].as_str().unwrap_or("");
                let mode = args["mode"].as_str().unwrap_or("cross_fold_halt");
                let split = if mode == "per_fold_independent" {
                    "oos_independent"
                } else {
                    "oos"
                };
                let lim = args["limit"].as_i64().unwrap_or(10).clamp(1, 20);
                let tid = args["trial_id"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string());
                let resolved_tid = match tid {
                    Some(t) => t,
                    None => self
                        .repo
                        .get_opt_session(sid)
                        .await
                        .ok()
                        .flatten()
                        .and_then(|s| s["bestTrialId"].as_str().map(|x| x.to_string()))
                        .unwrap_or_default(),
                };
                let trades = self
                    .repo
                    .list_opt_trades_by_pnl(
                        &resolved_tid,
                        split,
                        true,
                        lim,
                        args["symbol"].as_str(),
                        args["regime"].as_str(),
                    )
                    .await
                    .unwrap_or_default();
                json!({"sessionId": sid, "trialId": resolved_tid, "split": split, "trades": trades})
            }
            "get_profiles_and_drift_status" => {
                let profs = self.profiles.list_profiles().await.unwrap_or_default();
                let drift = self.drift_snapshot.read().await.clone();
                json!({"profiles": profs, "drift": drift})
            }
            "list_recent_backtests" => {
                let lim = args["limit"].as_i64().unwrap_or(10).clamp(1, 15);
                let runs = self.repo.list_backtest_runs(lim).await.unwrap_or_default();
                json!({"backtests": runs})
            }
            "get_strategy_implementation" => {
                let sec = args["section"].as_str().unwrap_or("s1_spec");
                read_strategy_impl(sec)
            }
            "propose_optimizer_run" => match self.build_proposal_card(args).await {
                Ok(card) => {
                    proposal = Some(card.clone());
                    json!({"ok": true, "proposal": card})
                }
                Err(msg) => json!({"ok": false, "error": msg}),
            },
            other => json!({"error": format!("UNKNOWN_TOOL:{other}")}),
        };
        let mut s = serde_json::to_string(&out).unwrap_or_else(|_| "{}".to_string());
        if s.chars().count() > 12_000 {
            s = s.chars().take(11_980).collect::<String>() + "...\"(truncated)\"}";
        }
        (s, proposal)
    }

    async fn build_proposal_card(&self, args: &Value) -> Result<Value, String> {
        let tf = args["timeframe"].as_str().unwrap_or("1h");
        if tf != "1h" && tf != "4h" {
            return Err("S1 优化器仅支持 1h 或 4h".to_string());
        }
        let step_ms = timeframe_ms(tf).unwrap_or(3_600_000);
        let mut syms: Vec<String> = args["symbols"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|v| v.as_str())
                    .map(to_binance_symbol)
                    .collect()
            })
            .unwrap_or_else(|| {
                DEFAULT_S1_POOL
                    .iter()
                    .take(6)
                    .map(|s| (*s).to_string())
                    .collect()
            });
        syms.sort();
        syms.dedup();
        if syms.len() < 3 {
            return Err("提案至少需要 3 个合法 USDT 合约交易对".to_string());
        }
        let lookback = args["lookbackMonths"].as_u64().unwrap_or(12).clamp(6, 24) as i64;
        let max_rounds = args["maxRounds"].as_u64().unwrap_or(4).clamp(1, 5);
        let trials = args["trialsPerRound"].as_u64().unwrap_or(24).clamp(8, 60);
        let is_days = args["isDays"].as_u64().unwrap_or(90).clamp(30, 180) as u32;
        let oos_days = args["oosDays"].as_u64().unwrap_or(30).clamp(14, 60) as u32;
        let embargo = args["embargoDays"].as_u64().unwrap_or(0).clamp(0, 14) as u32;
        let min_trades = args["minOosTrades"]
            .as_u64()
            .unwrap_or(if tf == "4h" { 40 } else { 80 })
            .clamp(20, 200);
        let enable_short = args["enableShort"].as_bool().unwrap_or(true);
        let initial_usdt = args["initialUsdt"]
            .as_f64()
            .unwrap_or(500.0)
            .clamp(100.0, 100_000.0);

        let now = now_ms();
        let end_ms = (now / step_ms) * step_ms - step_ms;
        let start_ms = end_ms - lookback * 30 * 86_400_000;
        let spec = SplitSpec::split("s1_donchian", tf, &syms, start_ms, end_ms, 0.20, 210)
            .map_err(|e| e.to_string())?;
        let folds = build_wfa_folds(
            start_ms,
            spec.dev_end_ms,
            is_days,
            oos_days,
            oos_days,
            embargo,
            0,
        );
        if folds.len() < 2 {
            return Err("WFA 折数不足 2 折，请调整回溯月数或 IS/OOS 窗口".to_string());
        }
        let audits = self
            .repo
            .list_holdout_audits_for_overlap("s1_donchian")
            .await
            .unwrap_or_default();
        for (_fp, old_s, od, oh, _st) in audits {
            let ov = compute_holdout_overlap(spec.dev_end_ms, spec.holdout_end_ms, od, oh);
            if ov > 0.50 {
                return Err(format!(
                    "建议区间与已消耗盲测 {old_s} 重叠率 {:.1}% (>50%)",
                    ov * 100.0
                ));
            }
        }

        let base = build_initial_s1_space();
        let mut ov_map = HashMap::new();
        if let Some(obj) = args["searchSpaceOverride"].as_object() {
            for (k, v) in obj {
                if let (Some(mn), Some(mx)) = (v["min"].as_f64(), v["max"].as_f64()) {
                    ov_map.insert(k.clone(), (mn, mx));
                }
            }
        }
        let eff_space = apply_search_space_override(&base, &ov_map).map_err(|e| e.to_string())?;
        let cfg = self.config.read().await.clone();
        let base_eff = effective_risk_json(&cfg);
        let default_s1 = S1Params::default();

        let risk_ov: Option<SessionRiskOverrideDto> = match args.get("riskOverride") {
            Some(v) if !v.is_null() => Some(
                serde_json::from_value(v.clone())
                    .map_err(|e| format!("riskOverride 格式无效: {e}"))?,
            ),
            _ => None,
        };
        let fixed_ov: Option<S1FixedParamsOverrideDto> = match args.get("fixedParamsOverride") {
            Some(v) if !v.is_null() => Some(
                serde_json::from_value(v.clone())
                    .map_err(|e| format!("fixedParamsOverride 格式无效: {e}"))?,
            ),
            _ => None,
        };
        let _ = apply_session_risk_override(&cfg, risk_ov.as_ref()).map_err(|e| e.to_string())?;
        let _ = apply_s1_fixed_override(fixed_ov.as_ref()).map_err(|e| e.to_string())?;

        let mut override_diffs = Vec::new();
        if let Some(r) = risk_ov.as_ref() {
            if let Some(v) = r.risk_per_trade_pct {
                override_diffs.push(json!({
                    "param": "riskPerTradePct",
                    "label": "单笔风险比例",
                    "group": "risk",
                    "defaultVal": base_eff["riskPerTradePct"].as_f64().unwrap_or(2.0),
                    "value": v,
                    "unit": "%",
                }));
            }
            if let Some(v) = r.max_concurrent_positions {
                override_diffs.push(json!({
                    "param": "maxConcurrentPositions",
                    "label": "最大同时持仓数",
                    "group": "risk",
                    "defaultVal": base_eff["maxConcurrentPositions"].as_u64().unwrap_or(3),
                    "value": v,
                    "unit": "个",
                }));
            }
        }
        if let Some(f) = fixed_ov.as_ref() {
            if let Some(v) = f.dc_exit_period {
                override_diffs.push(json!({
                    "param": "dc_exit_period",
                    "label": "反向通道平仓周期",
                    "group": "strategy",
                    "defaultVal": default_s1.dc_exit_period,
                    "value": v,
                    "unit": "根",
                }));
            }
            if let Some(v) = f.max_stretch_atr {
                override_diffs.push(json!({
                    "param": "max_stretch_atr",
                    "label": "防追高乖离上限",
                    "group": "strategy",
                    "defaultVal": default_s1.max_stretch_atr,
                    "value": v,
                    "unit": "ATR",
                }));
            }
            if let Some(v) = f.breakeven_r {
                override_diffs.push(json!({
                    "param": "breakeven_r",
                    "label": "保本止损触发倍数",
                    "group": "strategy",
                    "defaultVal": default_s1.breakeven_r,
                    "value": v,
                    "unit": "R",
                }));
            }
            if let Some(v) = f.vol_multiplier {
                override_diffs.push(json!({
                    "param": "vol_multiplier",
                    "label": "突破放量门槛",
                    "group": "strategy",
                    "defaultVal": default_s1.vol_multiplier,
                    "value": v,
                    "unit": "x",
                }));
            }
        }
        let risk_ov_out = risk_ov
            .as_ref()
            .filter(|r| !r.is_empty())
            .map(|r| json!(r))
            .unwrap_or(Value::Null);
        let fixed_ov_out = fixed_ov
            .as_ref()
            .filter(|f| !f.is_empty())
            .map(|f| json!(f))
            .unwrap_or(Value::Null);

        let mut diffs = Vec::new();
        let mut override_out = serde_json::Map::new();
        for (k, sp) in &eff_space {
            let bs = &base[k];
            override_out.insert(k.clone(), json!({"min": sp.min, "max": sp.max}));
            diffs.push(json!({
                "param": k,
                "label": sp.label,
                "defaultMin": bs.min,
                "defaultMax": bs.max,
                "min": sp.min,
                "max": sp.max,
                "step": sp.step,
                "hardMin": sp.hard_min,
                "hardMax": sp.hard_max,
            }));
        }

        let prop_id = format!(
            "prop_{}_{}",
            Utc::now().timestamp(),
            &Uuid::new_v4().simple().to_string()[..6]
        );
        let dev_days = (spec.dev_end_ms - start_ms) / 86_400_000;
        let holdout_days = (spec.holdout_end_ms - spec.dev_end_ms) / 86_400_000;
        Ok(json!({
            "proposalId": prop_id,
            "title": args["title"].as_str().unwrap_or("S1 参数优化提案"),
            "rationale": args["rationale"].as_str().unwrap_or("基于审计结论生成"),
            "strategy": "s1_donchian",
            "timeframe": tf,
            "symbols": syms,
            "lookbackMonths": lookback,
            "maxRounds": max_rounds,
            "trialsPerRound": trials,
            "isDays": is_days,
            "oosDays": oos_days,
            "embargoDays": embargo,
            "minOosTrades": min_trades,
            "enableShort": enable_short,
            "initialUsdt": initial_usdt,
            "searchSpaceOverride": Value::Object(override_out),
            "spaceDiffs": diffs,
            "riskOverride": risk_ov_out,
            "fixedParamsOverride": fixed_ov_out,
            "overrideDiffs": override_diffs,
            "estimatedFolds": folds.len(),
            "devDays": dev_days,
            "holdoutDays": holdout_days,
            "estimatedTrials": max_rounds * trials + 1,
            "createdAtTs": now,
        }))
    }

    async fn prepare_thread_and_user_msg(
        &self,
        thread_id: Option<&str>,
        message: &str,
        raw_ctx: &Value,
    ) -> BotResult<(String, Value, Vec<Value>)> {
        let trimmed = message.trim();
        if trimmed.is_empty() {
            return Err(BotError::bad_request("EMPTY_MESSAGE", "消息内容不能为空"));
        }
        let ctx = sanitize_chat_context(raw_ctx);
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
        if ctx.as_object().is_some_and(|m| !m.is_empty()) {
            llm_msgs.push(json!({
                "role": "system",
                "content": format!("当前页面上下文（已白名单过滤）：{ctx}")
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
        Ok((tid, user_msg, llm_msgs))
    }

    pub async fn chat(
        &self,
        thread_id: Option<&str>,
        message: &str,
        raw_ctx: &Value,
    ) -> BotResult<Value> {
        let (tid, user_msg, llm_msgs) = self
            .prepare_thread_and_user_msg(thread_id, message, raw_ctx)
            .await?;
        let (tx, mut rx) = mpsc::channel(128);
        self.run_stream_inner(tid.clone(), user_msg.clone(), llm_msgs, tx)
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
        let (tid, user_msg, llm_msgs) = self
            .prepare_thread_and_user_msg(thread_id.as_deref(), &message, &raw_ctx)
            .await?;
        let (tx, rx) = mpsc::channel(64);
        tokio::spawn(async move {
            self.run_stream_inner(tid, user_msg, llm_msgs, tx).await;
        });
        Ok(rx)
    }

    async fn run_stream_inner(
        &self,
        tid: String,
        user_msg: Value,
        mut messages: Vec<Value>,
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
            let hint = "尚未配置 LLM 接口（请在「设置 → 优化器 LLM」填写 Base URL 与 API Key）。";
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
        let mut proposals = Vec::new();
        let mut calls_used = 0_usize;
        let mut truncated = false;

        for _round in 0..5 {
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
                if calls_used >= 6 {
                    messages.push(json!({
                        "role": "tool",
                        "tool_call_id": call_id,
                        "content": "{\"error\":\"TOOL_BUDGET_EXHAUSTED\"}",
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
                let (result_str, prop_opt) = self.exec_tool(&fn_name, &parsed_args).await;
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
                if let Some(prop) = prop_opt {
                    proposals.push(prop.clone());
                    let _ = tx
                        .send(SseEvent {
                            event: "proposal".to_string(),
                            data: json!({"proposal": prop}),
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
        if !proposals.is_empty() {
            meta["proposals"] = json!(proposals);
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
        let _ = &S1Params::default();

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
