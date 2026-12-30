use crate::error::{ApiResult, AppError, ValidJson, ValidQuery};
use crate::state::AppState;
use axum::extract::{Path, State};
use axum::Json;
use bot_bus::{SNAP_ACCOUNT, SNAP_DRIFT};
use bot_core::S1Params;
use bot_domain::config::DEFAULT_S1_POOL;
use bot_domain::dto::CreateOptimizerSessionRequest;
use bot_optimizer::{
    build_initial_s1_space, build_optimizer_capabilities, locked_risk_invariants_json,
    promotion_gate_rules_json, session_override_specs_json, space_to_json,
};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
pub struct OptLimitQuery {
    #[serde(default = "def_30")]
    pub limit: i64,
}
fn def_30() -> i64 {
    30
}

// 26. GET /api/v1/optimizer/meta
pub async fn get_optimizer_meta(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let cfg = state.engine.current_config().await;
    let (active_params, _) = state.engine.active_s1_params().await;
    let active_id = cfg.active_s1_profile_id.clone().unwrap_or_default();
    let status = if active_id.is_empty() {
        "DEFAULT".to_string()
    } else {
        match state.profiles.load_and_verify(&active_id).await {
            Ok(_) => "ACTIVE".to_string(),
            Err(_) => "TAMPERED".to_string(),
        }
    };
    Ok(Json(json!({
        "mode": cfg.mode,
        "strategy": "s1_donchian",
        "supportedTimeframes": ["1h", "4h"],
        "tunableParamSpecs": space_to_json(&build_initial_s1_space()),
        "sessionOverrideSpecs": session_override_specs_json(),
        "promotionGateRules": promotion_gate_rules_json(),
        "lockedRiskInvariants": locked_risk_invariants_json(),
        "optimizerCapabilities": build_optimizer_capabilities(1.50),
        "strategiesEnabled": {
            "s1_donchian": cfg.enable_s1_donchian,
            "s2a_squeeze_long": cfg.enable_s2a_squeeze_long,
            "s2b_exhaustion_short": cfg.enable_s2b_exhaustion_short,
        },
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
        "activeS1ProfileId": active_id,
        "activeS1ProfileStatus": status,
        "activeS1Params": active_params,
        "defaultS1Params": S1Params::default(),
        "defaultPool": DEFAULT_S1_POOL,
    })))
}

// 27. POST /api/v1/optimizer/sessions
pub async fn create_optimizer_session(
    State(state): State<AppState>,
    ValidJson(req): ValidJson<CreateOptimizerSessionRequest>,
) -> ApiResult<Json<Value>> {
    let cfg = state.engine.current_config().await;
    let res = state.optimizer.start_session(req, &cfg).await?;
    Ok(Json(res))
}

// 28. GET /api/v1/optimizer/sessions
pub async fn list_optimizer_sessions(
    State(state): State<AppState>,
    ValidQuery(q): ValidQuery<OptLimitQuery>,
) -> ApiResult<Json<Value>> {
    let mut list = state.repo.list_opt_sessions(q.limit).await?;
    for s in &mut list {
        let sid = s["sessionId"].as_str().unwrap_or("");
        if let Some(lp) = state.optimizer.live_progress(sid) {
            s["liveProgress"] = lp;
        }
    }
    Ok(Json(Value::Array(list)))
}

// 29. GET /api/v1/optimizer/sessions/{session_id}
pub async fn get_optimizer_session_detail(
    State(state): State<AppState>,
    Path(session_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let mut sess = state
        .repo
        .get_opt_session(&session_id)
        .await?
        .ok_or_else(|| AppError::not_found("SESSION_NOT_FOUND", "优化会话不存在"))?;
    let rounds = state.repo.list_opt_rounds(&session_id).await?;
    let trials = state.repo.list_opt_trials(&session_id).await?;
    let best_tid = sess["bestTrialId"].as_str().unwrap_or("").to_string();
    let best_trial = if !best_tid.is_empty() {
        trials
            .iter()
            .find(|t| t["trialId"].as_str() == Some(&best_tid))
            .cloned()
    } else {
        None
    };
    let wfa_folds = if !best_tid.is_empty() {
        state
            .repo
            .list_opt_wfa_folds(&best_tid)
            .await
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    let worst_trades = if !best_tid.is_empty() {
        state
            .repo
            .list_opt_trades_by_pnl(&best_tid, "oos", true, 20, None, None)
            .await
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    let best_trades = if !best_tid.is_empty() {
        state
            .repo
            .list_opt_trades_by_pnl(&best_tid, "oos", false, 20, None, None)
            .await
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    let fp = sess["datasetFingerprint"].as_str().unwrap_or("");
    let holdout_audit = state.repo.get_holdout_audit(fp).await?;
    let (active_s1, _) = state.engine.active_s1_params().await;

    if let Some(lp) = state.optimizer.live_progress(&session_id) {
        sess["liveProgress"] = lp;
    }
    if let Some(obj) = sess.as_object_mut() {
        obj.insert("rounds".to_string(), json!(rounds));
        obj.insert("trials".to_string(), json!(trials));
        obj.insert("bestTrial".to_string(), json!(best_trial));
        obj.insert("wfaFolds".to_string(), json!(wfa_folds));
        obj.insert("worstTrades".to_string(), json!(worst_trades));
        obj.insert("bestTrades".to_string(), json!(best_trades));
        obj.insert("holdoutAudit".to_string(), json!(holdout_audit));
        obj.insert("activeS1Params".to_string(), json!(active_s1));
        obj.insert(
            "lockedRiskInvariants".to_string(),
            locked_risk_invariants_json(),
        );
    }
    Ok(Json(sess))
}

// 30. POST /api/v1/optimizer/sessions/{session_id}/cancel
pub async fn cancel_optimizer_session(
    State(state): State<AppState>,
    Path(session_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let canceled = state.optimizer.cancel_session(&session_id);
    Ok(Json(json!({"canceled": canceled, "sessionId": session_id})))
}

// 31. DELETE /api/v1/optimizer/sessions/{session_id}
pub async fn delete_optimizer_session(
    State(state): State<AppState>,
    Path(session_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let deleted = state.repo.delete_opt_session(&session_id).await?;
    if !deleted {
        return Err(AppError::not_found("SESSION_NOT_FOUND", "优化会话不存在"));
    }
    Ok(Json(json!({"deleted": true, "sessionId": session_id})))
}

// 32. POST /api/v1/optimizer/sessions/{session_id}/unseal-holdout
pub async fn unseal_holdout(
    State(state): State<AppState>,
    Path(session_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let cfg = state.engine.current_config().await;
    let res = state.optimizer.unseal_holdout(&session_id, &cfg).await?;
    Ok(Json(res))
}

// 33. GET /api/v1/optimizer/profiles
pub async fn list_profiles(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let list = state.profiles.list_profiles().await?;
    Ok(Json(Value::Array(list)))
}

// 34. POST /api/v1/optimizer/profiles/{profile_id}/activate
pub async fn activate_profile(
    State(state): State<AppState>,
    Path(profile_id): Path<String>,
) -> ApiResult<Json<Value>> {
    // 1. Verify ID & HMAC/SHA256 signature
    let _ = state.profiles.load_and_verify(&profile_id).await?;

    // 2. Reject if any active s1_donchian position exists (prevents mid-trade parameter mutation)
    let mut cfg = state.engine.current_config().await;
    let db_positions = state
        .repo
        .get_positions(&cfg.mode)
        .await
        .unwrap_or_default();
    let has_db_s1 = db_positions.iter().any(|p| p.strategy == "s1_donchian");
    let has_snap_s1 = state
        .bus
        .get_snapshot(SNAP_ACCOUNT)
        .await
        .and_then(|s| s["positions"].as_array().cloned())
        .is_some_and(|arr| {
            arr.iter()
                .any(|p| p["strategy"].as_str() == Some("s1_donchian"))
        });
    if has_db_s1 || has_snap_s1 {
        return Err(AppError::bad_request(
            "ACTIVE_S1_POSITIONS_EXIST",
            "当前存在活跃 S1 持仓，请先平仓后再激活新参数包",
        ));
    }

    // 3. Atomic single-ACTIVE transition
    let prof = state.profiles.activate_profile(&profile_id).await?;
    cfg.active_s1_profile_id = Some(profile_id.clone());
    state
        .repo
        .save_bot_config(&cfg, "profile_activate", json!({"profileId": profile_id}))
        .await?;

    let reply = state
        .bus
        .send_command(
            "ACTIVATE_PROFILE",
            json!({"profileId": profile_id, "persisted": true}),
            6000,
        )
        .await;
    Ok(Json(json!({
        "profile": prof,
        "engineSynced": reply.ok,
        "syncWarning": if reply.ok { String::new() } else { reply.error_message },
    })))
}

// 35. GET /api/v1/optimizer/drift
pub async fn get_drift(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    if let Some(snap) = state.bus.get_snapshot(SNAP_DRIFT).await {
        return Ok(Json(snap));
    }
    let st = state.engine.drift_monitor.read().await.state().await;
    Ok(Json(serde_json::to_value(st).unwrap_or_else(
        |_| json!({"level": "NORMAL", "riskScale": 1.0}),
    )))
}

// 36. POST /api/v1/optimizer/drift/reset
pub async fn reset_drift(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let reply = state.bus.send_command("RESET_DRIFT", json!({}), 8000).await;
    if !reply.ok {
        return Err(AppError::from_engine_reply(
            &reply.error_code,
            &reply.error_message,
        ));
    }
    Ok(Json(reply.data))
}
