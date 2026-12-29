use crate::search::ParamSpec;
use bot_storage::SqliteRepository;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::sync::OnceLock;

const FORBIDDEN_RISK_KEYS: &[&str] = &[
    "leverage",
    "risk_per_trade_pct",
    "riskPerTradePct",
    "risk_per_trade",
    "max_notional_equity_ratio",
    "maxNotionalEquityRatio",
    "max_concurrent_positions",
    "maxConcurrentPositions",
    "daily_max_loss_pct",
    "dailyMaxLossPct",
    "max_drawdown_pct",
    "maxDrawdownPct",
    "fee_rate",
    "feeRate",
    "slippage_rate",
    "slippageRate",
    "short_funding_block_rate",
    "shortFundingBlockRate",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LossAttributionItem {
    pub root_cause: String,
    pub affected_regime_or_symbol: String,
    pub loss_share_pct: f64,
    pub supporting_evidence_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvidenceRef {
    pub ref_id: String,
    pub ref_type: String,
    pub trial_id: String,
    #[serde(default)]
    pub trade_id: Option<String>,
    pub metric_or_field: String,
    pub observed_value: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SearchSpaceAdjustmentItem {
    pub param_name: String,
    pub new_min: f64,
    pub new_max: f64,
    pub hypothesis: String,
    pub supporting_evidence_ids: Vec<String>,
}

/// Strictly typed snake_case AI optimization decision (matches Python `AIOptimizationDecision`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AIOptimizationDecision {
    pub round_id: i64,
    pub action: String,
    pub diagnosis_summary: String,
    pub overfitting_risk_score: f64,
    #[serde(default)]
    pub overfitting_signals: Vec<String>,
    pub loss_attribution: Vec<LossAttributionItem>,
    pub evidence_refs: Vec<EvidenceRef>,
    #[serde(default)]
    pub search_space_adjustment: Vec<SearchSpaceAdjustmentItem>,
    #[serde(default)]
    pub stop_reason: Option<String>,
}

fn ref_id_re() -> Option<&'static Regex> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^E\d+$").ok()).as_ref()
}

fn lookup_dot_path<'a>(root: &'a Value, path: &str) -> Option<&'a Value> {
    let mut cur = root;
    for part in path.split('.') {
        cur = cur.get(part)?;
    }
    Some(cur)
}

fn check_value_match(observed: &Value, actual: &Value) -> bool {
    let obs_num = observed
        .as_f64()
        .or_else(|| observed.as_str().and_then(|s| s.trim().parse::<f64>().ok()));
    let act_num = actual
        .as_f64()
        .or_else(|| actual.as_str().and_then(|s| s.trim().parse::<f64>().ok()));
    if let (Some(o), Some(a)) = (obs_num, act_num) {
        if !o.is_finite() || !a.is_finite() {
            return false;
        }
        let err = (o - a).abs();
        let rel = err / a.abs().max(1e-6);
        return rel <= 0.05 || err <= 0.5;
    }
    let os = observed
        .as_str()
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_else(|| observed.to_string().to_ascii_lowercase());
    let as_ = actual
        .as_str()
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_else(|| actual.to_string().to_ascii_lowercase());
    os == as_
}

pub struct HypothesisValidator;

impl HypothesisValidator {
    /// Complete 6-check deterministic anti-hallucination validator against SQLite ground truth.
    pub async fn validate(
        repo: &SqliteRepository,
        session_id: &str,
        decision: &AIOptimizationDecision,
        current_space: &BTreeMap<String, ParamSpec>,
    ) -> Result<(), Vec<String>> {
        let mut errors = Vec::new();

        // Schema sanity checks
        if !matches!(
            decision.action.as_str(),
            "REFINE_SEARCH_SPACE" | "STOP_AND_PROMOTE" | "STOP_NO_EDGE"
        ) {
            errors.push(format!("非法 action: {}", decision.action));
        }
        if decision.diagnosis_summary.chars().count() < 20 {
            errors.push("diagnosis_summary 长度必须 >= 20".to_string());
        }
        if !(0.0..=1.0).contains(&decision.overfitting_risk_score) {
            errors.push("overfitting_risk_score 必须在 [0.0, 1.0] 之间".to_string());
        }
        if decision.loss_attribution.is_empty() || decision.loss_attribution.len() > 6 {
            errors.push("loss_attribution 数量必须在 1~6 之间".to_string());
        }
        if decision.evidence_refs.len() < 2 || decision.evidence_refs.len() > 40 {
            errors.push("evidence_refs 数量必须在 2~40 之间".to_string());
        }

        // Check 1: Whitelist & risk tampering block
        if decision.action == "REFINE_SEARCH_SPACE" && decision.search_space_adjustment.is_empty() {
            errors
                .push("REFINE_SEARCH_SPACE 必须包含至少 1 条 search_space_adjustment".to_string());
        }
        for adj in &decision.search_space_adjustment {
            if FORBIDDEN_RISK_KEYS.contains(&adj.param_name.as_str()) {
                errors.push(format!("禁止AI篡改硬风控红线参数: {}", adj.param_name));
            } else if !current_space.contains_key(&adj.param_name) {
                errors.push(format!("参数 {} 不在可调白名单内", adj.param_name));
            }
        }

        // Check 2 & 3: DB entity existence & numeric consistency (5% rel or 0.5 abs)
        let mut valid_ref_ids: HashSet<String> = HashSet::new();
        for er in &decision.evidence_refs {
            if !ref_id_re().is_some_and(|r| r.is_match(&er.ref_id)) {
                errors.push(format!("evidence ref_id 格式无效: {}", er.ref_id));
                continue;
            }
            let Some(trial) = repo.get_opt_trial(&er.trial_id).await.ok().flatten() else {
                errors.push(format!(
                    "evidence {}: trial_id {} 不存在",
                    er.ref_id, er.trial_id
                ));
                continue;
            };
            if trial["sessionId"].as_str() != Some(session_id) {
                errors.push(format!(
                    "evidence {}: trial_id {} 不属于当前会话",
                    er.ref_id, er.trial_id
                ));
                continue;
            }

            let actual_val: Option<Value> = match er.ref_type.as_str() {
                "TRADE_ID" => {
                    let Some(tid) = er.trade_id.as_deref().filter(|s| !s.is_empty()) else {
                        errors.push(format!("evidence {}: TRADE_ID 缺少 trade_id", er.ref_id));
                        continue;
                    };
                    match repo.get_opt_trade(session_id, tid).await.ok().flatten() {
                        Some(trade) => lookup_dot_path(&trade, &er.metric_or_field).cloned(),
                        None => {
                            errors.push(format!(
                                "evidence {}: 编造或不存在的 trade_id {tid}",
                                er.ref_id
                            ));
                            continue;
                        }
                    }
                }
                "OOS_METRIC" => lookup_dot_path(&trial["oosMetrics"], &er.metric_or_field).cloned(),
                "REGIME_STAT" => {
                    lookup_dot_path(&trial["regimeAttribution"], &er.metric_or_field).cloned()
                }
                "SYMBOL_STAT" => {
                    lookup_dot_path(&trial["symbolBreakdown"], &er.metric_or_field).cloned()
                }
                "NEIGHBORHOOD" => {
                    lookup_dot_path(&trial["neighborhood"], &er.metric_or_field).cloned()
                }
                "STRESS_TEST" => lookup_dot_path(&trial["stress"], &er.metric_or_field).cloned(),
                other => {
                    errors.push(format!("evidence {}: 不支持的 ref_type {other}", er.ref_id));
                    continue;
                }
            };

            let Some(act) = actual_val.filter(|v| !v.is_null()) else {
                errors.push(format!(
                    "evidence {}: 字段 {} 在数据库记录中不存在",
                    er.ref_id, er.metric_or_field
                ));
                continue;
            };
            if !check_value_match(&er.observed_value, &act) {
                errors.push(format!(
                    "evidence {}: 数值核验不一致 observed={} actual={}",
                    er.ref_id, er.observed_value, act
                ));
                continue;
            }
            valid_ref_ids.insert(er.ref_id.clone());
        }

        // Check 4: Causal evidence binding
        for (i, la) in decision.loss_attribution.iter().enumerate() {
            let has_valid = la
                .supporting_evidence_ids
                .iter()
                .any(|id| valid_ref_ids.contains(id));
            if !has_valid {
                errors.push(format!(
                    "loss_attribution[{i}] 未引用任何通过校验的 evidence_ref"
                ));
            }
        }
        for (i, adj) in decision.search_space_adjustment.iter().enumerate() {
            let has_valid = adj
                .supporting_evidence_ids
                .iter()
                .any(|id| valid_ref_ids.contains(id));
            if !has_valid {
                errors.push(format!(
                    "search_space_adjustment[{i}] ({}) 未引用任何通过校验的 evidence_ref",
                    adj.param_name
                ));
            }
        }

        // Check 5 & 6: Grid alignment, min width >= 2*step, overlap & <=60% shift continuity
        for adj in &decision.search_space_adjustment {
            let Some(spec) = current_space.get(&adj.param_name) else {
                continue;
            };
            if !adj.new_min.is_finite() || !adj.new_max.is_finite() {
                errors.push(format!("参数 {} 边界非有限数", adj.param_name));
                continue;
            }
            if adj.new_min < spec.hard_min - 1e-6 || adj.new_max > spec.hard_max + 1e-6 {
                errors.push(format!(
                    "参数 {} 新区间 [{}, {}] 超出硬边界 [{}, {}]",
                    adj.param_name, adj.new_min, adj.new_max, spec.hard_min, spec.hard_max
                ));
                continue;
            }
            if adj.new_max - adj.new_min < 2.0 * spec.step - 1e-6 {
                errors.push(format!(
                    "参数 {} 新区间宽度不足 2 个步长 ({})",
                    adj.param_name, spec.step
                ));
            }
            let min_rem = ((adj.new_min - spec.hard_min) / spec.step).fract().abs();
            let max_rem = ((adj.new_max - spec.hard_min) / spec.step).fract().abs();
            let min_aligned = min_rem < 1e-3 || (1.0 - min_rem) < 1e-3;
            let max_aligned = max_rem < 1e-3 || (1.0 - max_rem) < 1e-3;
            if !min_aligned || !max_aligned {
                errors.push(format!(
                    "参数 {} 边界未对齐步长网格 (step={})",
                    adj.param_name, spec.step
                ));
            }
            // Overlap check
            if adj.new_max < spec.min || adj.new_min > spec.max {
                errors.push(format!(
                    "参数 {} 新区间 [{}, {}] 与当前区间 [{}, {}] 无重叠",
                    adj.param_name, adj.new_min, adj.new_max, spec.min, spec.max
                ));
            }
            let max_shift = (spec.max - spec.min).max(spec.step) * 0.60 + 1e-6;
            if (adj.new_min - spec.min).abs() > max_shift
                || (adj.new_max - spec.max).abs() > max_shift
            {
                errors.push(format!(
                    "参数 {} 边界跳变超过当前区间宽度的 60%",
                    adj.param_name
                ));
            }
        }

        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors)
        }
    }

    pub fn apply_adjustments(
        current: &BTreeMap<String, ParamSpec>,
        decision: &AIOptimizationDecision,
    ) -> BTreeMap<String, ParamSpec> {
        let mut next = current.clone();
        for adj in &decision.search_space_adjustment {
            if let Some(s) = next.get_mut(&adj.param_name) {
                s.min = adj.new_min;
                s.max = adj.new_max;
            }
        }
        next
    }
}

pub fn advisor_decision_schema_hint() -> Value {
    json!({
        "round_id": 0,
        "action": "REFINE_SEARCH_SPACE | STOP_AND_PROMOTE | STOP_NO_EDGE",
        "diagnosis_summary": "至少20字的中文诊断总结",
        "overfitting_risk_score": 0.35,
        "overfitting_signals": [],
        "loss_attribution": [
            {"root_cause": "根因描述", "affected_regime_or_symbol": "SIDEWAYS", "loss_share_pct": 45.0, "supporting_evidence_ids": ["E1"]}
        ],
        "evidence_refs": [
            {"ref_id": "E1", "ref_type": "OOS_METRIC", "trial_id": "...", "trade_id": null, "metric_or_field": "maxDrawdownPct", "observed_value": 12.3}
        ],
        "search_space_adjustment": [
            {"param_name": "adx_threshold", "new_min": 16.0, "new_max": 30.0, "hypothesis": "提高ADX过滤震荡损耗", "supporting_evidence_ids": ["E1"]}
        ],
        "stop_reason": null
    })
}
