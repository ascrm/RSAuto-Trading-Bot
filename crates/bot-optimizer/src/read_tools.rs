use bot_core::source_sections::{build_s1_strategy_spec, get_strategy_implementation};
use bot_storage::SqliteRepository;
use serde_json::{json, Value};

const MAX_RESULT_CHARS: usize = 12_000;

fn truncate_json_str(v: Value) -> String {
    let raw = serde_json::to_string(&v).unwrap_or_else(|_| "{}".to_string());
    if raw.chars().count() <= MAX_RESULT_CHARS {
        return raw;
    }
    let prefix: String = raw.chars().take(MAX_RESULT_CHARS - 60).collect();
    format!("{prefix}...\"(truncated)\"}}")
}

pub fn advisor_tool_schemas() -> Value {
    json!([
        {"type": "function", "function": {"name": "get_regime_breakdown", "description": "查询指定 trial 的市场状态归因", "parameters": {"type": "object", "properties": {"trial_id": {"type": "string"}, "split": {"type": "string"}}, "required": ["trial_id"]}}},
        {"type": "function", "function": {"name": "get_symbol_breakdown", "description": "查询指定 trial 的币种归因", "parameters": {"type": "object", "properties": {"trial_id": {"type": "string"}, "split": {"type": "string"}, "sort_by": {"type": "string"}}, "required": ["trial_id"]}}},
        {"type": "function", "function": {"name": "get_worst_trades", "description": "查询指定 trial 最差成交明细（禁止访问 holdout）", "parameters": {"type": "object", "properties": {"trial_id": {"type": "string"}, "split": {"type": "string"}, "limit": {"type": "integer"}, "symbol": {"type": "string"}, "regime": {"type": "string"}}, "required": ["trial_id"]}}},
        {"type": "function", "function": {"name": "get_param_neighborhood", "description": "查询参数高原邻域采样点（最多16个）", "parameters": {"type": "object", "properties": {"trial_id": {"type": "string"}, "param_x": {"type": "string"}, "param_y": {"type": "string"}}, "required": ["trial_id", "param_x"]}}},
        {"type": "function", "function": {"name": "get_cost_and_stress_report", "description": "查询成本、压力测试与WFA折表现", "parameters": {"type": "object", "properties": {"trial_id": {"type": "string"}}, "required": ["trial_id"]}}},
        {"type": "function", "function": {"name": "get_round_history", "description": "查询当前会话所有轮次历史摘要", "parameters": {"type": "object", "properties": {}}}}
    ])
}

pub struct OptimizationReadTools {
    repo: SqliteRepository,
    session_id: String,
    calls_used: usize,
    max_calls: usize,
}

impl OptimizationReadTools {
    pub fn new(repo: SqliteRepository, session_id: String, max_calls: usize) -> Self {
        Self {
            repo,
            session_id,
            calls_used: 0,
            max_calls,
        }
    }

    pub async fn execute(&mut self, tool: &str, args: &Value) -> String {
        if self.calls_used >= self.max_calls {
            return truncate_json_str(json!({"error": "TOOL_BUDGET_EXHAUSTED"}));
        }
        self.calls_used += 1;

        let split = args["split"].as_str().unwrap_or("oos");
        if split.eq_ignore_ascii_case("holdout") {
            return truncate_json_str(json!({"error": "FORBIDDEN_HOLDOUT_ACCESS"}));
        }

        let res = match tool {
            "get_regime_breakdown" => {
                let tid = args["trial_id"].as_str().unwrap_or("");
                match self.repo.get_opt_trial(tid).await.ok().flatten() {
                    Some(t) if t["sessionId"].as_str() == Some(&self.session_id) => {
                        json!({"trialId": tid, "regimeAttribution": t["regimeAttribution"]})
                    }
                    _ => json!({"error": "TRIAL_NOT_FOUND"}),
                }
            }
            "get_symbol_breakdown" => {
                let tid = args["trial_id"].as_str().unwrap_or("");
                match self.repo.get_opt_trial(tid).await.ok().flatten() {
                    Some(t) if t["sessionId"].as_str() == Some(&self.session_id) => {
                        json!({"trialId": tid, "symbolBreakdown": t["symbolBreakdown"]})
                    }
                    _ => json!({"error": "TRIAL_NOT_FOUND"}),
                }
            }
            "get_worst_trades" => {
                let tid = args["trial_id"].as_str().unwrap_or("");
                let lim = args["limit"].as_i64().unwrap_or(10).clamp(1, 20);
                let sym = args["symbol"].as_str();
                let reg = args["regime"].as_str();
                let trades = self
                    .repo
                    .list_opt_trades_by_pnl(tid, split, true, lim, sym, reg)
                    .await
                    .unwrap_or_default();
                json!({"trialId": tid, "split": split, "trades": trades})
            }
            "get_param_neighborhood" => {
                let tid = args["trial_id"].as_str().unwrap_or("");
                match self.repo.get_opt_trial(tid).await.ok().flatten() {
                    Some(t) if t["sessionId"].as_str() == Some(&self.session_id) => {
                        let mut nb = t["neighborhood"].clone();
                        if let Some(pts) = nb["points"].as_array_mut() {
                            pts.truncate(16);
                        }
                        json!({"trialId": tid, "neighborhood": nb})
                    }
                    _ => json!({"error": "TRIAL_NOT_FOUND"}),
                }
            }
            "get_cost_and_stress_report" => {
                let tid = args["trial_id"].as_str().unwrap_or("");
                match self.repo.get_opt_trial(tid).await.ok().flatten() {
                    Some(t) if t["sessionId"].as_str() == Some(&self.session_id) => {
                        let folds = self.repo.list_opt_wfa_folds(tid).await.unwrap_or_default();
                        json!({
                            "trialId": tid,
                            "isMetrics": t["isMetrics"],
                            "oosMetrics": t["oosMetrics"],
                            "costBreakdown": t["costBreakdown"],
                            "stress": t["stress"],
                            "folds": folds,
                        })
                    }
                    _ => json!({"error": "TRIAL_NOT_FOUND"}),
                }
            }
            "get_round_history" => {
                let rounds = self
                    .repo
                    .list_opt_rounds(&self.session_id)
                    .await
                    .unwrap_or_default();
                json!({"rounds": rounds, "strategySpec": build_s1_strategy_spec()})
            }
            _ => json!({"error": format!("UNKNOWN_TOOL:{tool}")}),
        };
        truncate_json_str(res)
    }
}

pub fn read_strategy_impl(section: &str) -> Value {
    match get_strategy_implementation(section) {
        Ok(v) => v,
        Err(msg) => json!({"error": msg}),
    }
}
