use crate::read_tools::{advisor_tool_schemas, OptimizationReadTools};
use crate::search::{space_to_json, ParamSpec};
use crate::validator::{advisor_decision_schema_hint, AIOptimizationDecision, HypothesisValidator};
use bot_core::build_s1_strategy_spec;
use bot_domain::config::EnvSettings;
use bot_domain::redact_text;
use bot_storage::SqliteRepository;
use reqwest::Client;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::Duration;
use tracing::warn;

#[derive(Clone)]
pub struct AiOptimizerAdvisor {
    base_url: String,
    api_key: String,
    model: String,
    timeout_sec: u64,
    proxy: Option<String>,
}

impl AiOptimizerAdvisor {
    pub fn from_env(env: &EnvSettings) -> Self {
        Self {
            base_url: env
                .opt_llm_base_url
                .trim()
                .trim_end_matches('/')
                .to_string(),
            api_key: env.opt_llm_api_key.trim().to_string(),
            model: env.opt_llm_model.trim().to_string(),
            timeout_sec: env.opt_llm_timeout_sec.clamp(10, 300),
            proxy: env.effective_proxy(),
        }
    }

    pub fn is_configured(&self) -> bool {
        !self.base_url.is_empty() && !self.api_key.is_empty() && !self.model.is_empty()
    }

    fn build_client(&self) -> Result<Client, String> {
        let mut b = Client::builder()
            .timeout(Duration::from_secs(self.timeout_sec))
            .connect_timeout(Duration::from_secs(15));
        if let Some(px) = self.proxy.as_deref().filter(|s| !s.is_empty()) {
            let p = reqwest::Proxy::all(px).map_err(|e| format!("LLM 代理无效: {e}"))?;
            b = b.proxy(p);
        }
        b.build().map_err(|e| format!("创建 LLM 客户端失败: {e}"))
    }

    async fn call_chat(
        &self,
        client: &Client,
        messages: &[Value],
        tools: Option<Value>,
        json_mode: bool,
    ) -> Result<Value, String> {
        let url = if self.base_url.ends_with("/chat/completions") {
            self.base_url.clone()
        } else {
            format!("{}/chat/completions", self.base_url)
        };
        let mut body = json!({
            "model": self.model,
            "messages": messages,
        });
        let is_reasoner = self.model.to_ascii_lowercase().contains("reasoner");
        if !is_reasoner {
            body["temperature"] = json!(0.15);
        }
        if let Some(t) = tools {
            body["tools"] = t;
            body["tool_choice"] = json!("auto");
        }
        if json_mode {
            body["response_format"] = json!({"type": "json_object"});
        }

        let delays = [1500_u64, 3000_u64];
        let mut last_err = String::new();
        for attempt in 0..3 {
            let resp = client
                .post(&url)
                .bearer_auth(&self.api_key)
                .json(&body)
                .send()
                .await;
            match resp {
                Ok(r) => {
                    let status = r.status();
                    let st = status.as_u16();
                    let is_ok = status.is_success();
                    let txt = r.text().await.unwrap_or_default();
                    if is_ok {
                        return serde_json::from_str(&txt)
                            .map_err(|e| format!("解析 LLM 响应失败: {e}"));
                    }
                    last_err = redact_text(&format!(
                        "HTTP {st}: {}",
                        txt.chars().take(240).collect::<String>()
                    ));
                    if !matches!(st, 429 | 500 | 502 | 503 | 504) || attempt == 2 {
                        return Err(last_err);
                    }
                }
                Err(e) => {
                    last_err = redact_text(&format!("LLM 请求失败: {e}"));
                    if attempt == 2 {
                        return Err(last_err);
                    }
                }
            }
            tokio::time::sleep(Duration::from_millis(delays[attempt.min(1)])).await;
        }
        Err(last_err)
    }

    pub async fn advise_next_round(
        &self,
        repo: &SqliteRepository,
        session_id: &str,
        round_index: i64,
        current_space: &BTreeMap<String, ParamSpec>,
        round_summary: &Value,
    ) -> Option<(AIOptimizationDecision, BTreeMap<String, ParamSpec>)> {
        if !self.is_configured() {
            return None;
        }
        let client = match self.build_client() {
            Ok(c) => c,
            Err(e) => {
                warn!(error = %e, "AI Advisor 客户端构建失败");
                return None;
            }
        };

        let sys_prompt = format!(
            "你是严谨的量化优化诊断专家。你只能引用工具/汇总中真实存在的数据与 trade_id，严禁编造指标或修改硬风控红线。\
             策略规格与锁死耦合盲区：{}\n最终请只输出严格符合以下结构的 JSON 对象：{}",
            build_s1_strategy_spec(),
            advisor_decision_schema_hint()
        );
        let prompt_summary = json!({
            "roundIndex": round_index,
            "currentSpace": space_to_json(current_space),
            "roundSummary": round_summary,
        });
        let mut messages = vec![
            json!({"role": "system", "content": sys_prompt}),
            json!({"role": "user", "content": serde_json::to_string(&prompt_summary).unwrap_or_default()}),
        ];

        let mut tools = OptimizationReadTools::new(repo.clone(), session_id.to_string(), 6);
        let mut tool_calls_log = Vec::new();
        let mut last_raw = String::new();

        // Up to 4 tool-calling rounds
        for _ in 0..4 {
            match self
                .call_chat(&client, &messages, Some(advisor_tool_schemas()), false)
                .await
            {
                Ok(resp) => {
                    let msg = &resp["choices"][0]["message"];
                    if let Some(tcs) = msg["tool_calls"].as_array().filter(|a| !a.is_empty()) {
                        let mut assistant_msg = json!({
                            "role": "assistant",
                            "content": msg["content"].clone(),
                            "tool_calls": tcs,
                        });
                        if let Some(rc) = msg.get("reasoning_content") {
                            assistant_msg["reasoning_content"] = rc.clone();
                        }
                        messages.push(assistant_msg);
                        for tc in tcs {
                            let call_id = tc["id"].as_str().unwrap_or("");
                            let fn_name = tc["function"]["name"].as_str().unwrap_or("");
                            let fn_args: Value = tc["function"]["arguments"]
                                .as_str()
                                .and_then(|s| serde_json::from_str(s).ok())
                                .unwrap_or_else(|| json!({}));
                            let out = tools.execute(fn_name, &fn_args).await;
                            tool_calls_log.push(json!({"tool": fn_name, "args": fn_args}));
                            messages.push(json!({
                                "role": "tool",
                                "tool_call_id": call_id,
                                "content": out,
                            }));
                        }
                        continue;
                    }
                    last_raw = msg["content"].as_str().unwrap_or("").to_string();
                    break;
                }
                Err(err) => {
                    let _ = repo
                        .save_opt_ai_decision(
                            session_id,
                            round_index,
                            1,
                            "LLM_ERROR",
                            &prompt_summary,
                            &tool_calls_log,
                            &err,
                            &json!({}),
                            std::slice::from_ref(&err),
                        )
                        .await;
                    return None;
                }
            }
        }

        // Up to 3 validation attempts
        for attempt in 1..=3_i64 {
            let raw_text = if attempt == 1 && !last_raw.trim().is_empty() {
                last_raw.clone()
            } else {
                match self.call_chat(&client, &messages, None, true).await {
                    Ok(resp) => resp["choices"][0]["message"]["content"]
                        .as_str()
                        .unwrap_or("")
                        .to_string(),
                    Err(e) => {
                        let _ = repo
                            .save_opt_ai_decision(
                                session_id,
                                round_index,
                                attempt,
                                "LLM_ERROR",
                                &prompt_summary,
                                &tool_calls_log,
                                &e,
                                &json!({}),
                                std::slice::from_ref(&e),
                            )
                            .await;
                        continue;
                    }
                }
            };
            last_raw = raw_text.clone();
            let clean_json = raw_text
                .trim()
                .trim_start_matches("```json")
                .trim_start_matches("```")
                .trim_end_matches("```")
                .trim();

            let parsed: Result<AIOptimizationDecision, _> = serde_json::from_str(clean_json);
            match parsed {
                Ok(dec) => {
                    match HypothesisValidator::validate(repo, session_id, &dec, current_space).await
                    {
                        Ok(()) => {
                            let next_space =
                                HypothesisValidator::apply_adjustments(current_space, &dec);
                            let _ = repo
                                .save_opt_ai_decision(
                                    session_id,
                                    round_index,
                                    attempt,
                                    "PASSED",
                                    &prompt_summary,
                                    &tool_calls_log,
                                    &raw_text,
                                    &serde_json::to_value(&dec).unwrap_or_else(|_| json!({})),
                                    &[],
                                )
                                .await;
                            return Some((dec, next_space));
                        }
                        Err(errs) => {
                            let _ = repo
                                .save_opt_ai_decision(
                                    session_id,
                                    round_index,
                                    attempt,
                                    "REJECTED",
                                    &prompt_summary,
                                    &tool_calls_log,
                                    &raw_text,
                                    &json!({}),
                                    &errs,
                                )
                                .await;
                            messages.push(json!({"role": "assistant", "content": raw_text}));
                            messages.push(json!({
                            "role": "user",
                            "content": format!("校验失败，请修正后重新仅输出合法 JSON：{}", errs.join("; "))
                        }));
                        }
                    }
                }
                Err(e) => {
                    let msg = format!("JSON Schema 解析失败: {e}");
                    let _ = repo
                        .save_opt_ai_decision(
                            session_id,
                            round_index,
                            attempt,
                            "REJECTED",
                            &prompt_summary,
                            &tool_calls_log,
                            &raw_text,
                            &json!({}),
                            std::slice::from_ref(&msg),
                        )
                        .await;
                    messages.push(json!({"role": "assistant", "content": raw_text}));
                    messages.push(json!({
                        "role": "user",
                        "content": format!("{msg}，请严格按 schema 重输出 JSON。")
                    }));
                }
            }
        }
        None
    }
}
