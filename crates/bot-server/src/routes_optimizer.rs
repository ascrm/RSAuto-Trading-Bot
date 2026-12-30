use crate::error::{ApiResult, AppError, ValidJson};
use crate::state::AppState;
use axum::extract::{Path, State};
use axum::Json;
use bot_bus::{SNAP_ACCOUNT, SNAP_DRIFT};
use bot_core::{S1Params, S2Params};
use bot_domain::config::DEFAULT_S1_POOL;
use bot_domain::dto::ApplyDirectProfileRequest;
use bot_optimizer::{parse_s1_params_flexible, parse_s2_params_flexible};
use serde_json::{json, Value};

// GET /api/v1/optimizer/meta
pub async fn get_optimizer_meta(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let cfg = state.engine.current_config().await;
    let (active_params, _) = state.engine.active_s1_params().await;
    let active_s2_params = state.engine.active_s2_params().await;
    let active_id = cfg.active_s1_profile_id.clone().unwrap_or_default();
    let status = if active_id.is_empty() {
        "DEFAULT".to_string()
    } else {
        match state.profiles.load_and_verify(&active_id).await {
            Ok(_) => "ACTIVE".to_string(),
            Err(_) => "TAMPERED".to_string(),
        }
    };
    let active_s2_id = cfg.active_s2_profile_id.clone().unwrap_or_default();
    let s2_status = if active_s2_id.is_empty() {
        "DEFAULT".to_string()
    } else {
        match state.profiles.load_and_verify(&active_s2_id).await {
            Ok(_) => "ACTIVE".to_string(),
            Err(_) => "TAMPERED".to_string(),
        }
    };
    Ok(Json(json!({
        "mode": cfg.mode,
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
        "activeS2ProfileId": active_s2_id,
        "activeS2ProfileStatus": s2_status,
        "activeS2Params": active_s2_params,
        "defaultS2Params": S2Params::default(),
        "defaultPool": DEFAULT_S1_POOL,
    })))
}

// GET /api/v1/optimizer/profiles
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
    let verified = state.profiles.load_and_verify(&profile_id).await?;
    let strat = verified["strategy"].as_str().unwrap_or("s1_donchian");
    let is_s2 = strat.starts_with("s2");

    // 2. Reject if active positions exist for the target strategy
    let mut cfg = state.engine.current_config().await;
    let db_positions = state
        .repo
        .get_positions(&cfg.mode)
        .await
        .unwrap_or_default();
    let matches_strat = |s: &str| {
        if is_s2 {
            s.starts_with("s2")
        } else {
            s == "s1_donchian"
        }
    };
    let has_db_pos = db_positions.iter().any(|p| matches_strat(&p.strategy));
    let has_snap_pos = state
        .bus
        .get_snapshot(SNAP_ACCOUNT)
        .await
        .and_then(|s| s["positions"].as_array().cloned())
        .is_some_and(|arr| {
            arr.iter()
                .any(|p| p["strategy"].as_str().is_some_and(matches_strat))
        });
    if has_db_pos || has_snap_pos {
        return Err(AppError::bad_request(
            "ACTIVE_POSITIONS_EXIST",
            if is_s2 {
                "当前存在活跃 S2 持仓，请先平仓后再激活新参数包"
            } else {
                "当前存在活跃 S1 持仓，请先平仓后再激活新参数包"
            },
        ));
    }

    // 3. Atomic single-ACTIVE transition
    let prof = state.profiles.activate_profile(&profile_id).await?;
    if is_s2 {
        cfg.active_s2_profile_id = Some(profile_id.clone());
    } else {
        cfg.active_s1_profile_id = Some(profile_id.clone());
    }
    state
        .repo
        .save_bot_config(&cfg, "profile_activate", json!({"profileId": profile_id, "strategy": strat}))
        .await?;

    let reply = state
        .bus
        .send_command(
            "ACTIVATE_PROFILE",
            json!({"profileId": profile_id, "strategy": strat, "persisted": true}),
            6000,
        )
        .await;
    Ok(Json(json!({
        "profile": prof,
        "engineSynced": reply.ok,
        "syncWarning": if reply.ok { String::new() } else { reply.error_message },
    })))
}

// 34b. POST /api/v1/optimizer/profiles/apply-direct
pub async fn apply_direct_profile(
    State(state): State<AppState>,
    ValidJson(req): ValidJson<ApplyDirectProfileRequest>,
) -> ApiResult<Json<Value>> {
    let strategy = req.strategy.trim();
    let is_s2 = strategy == "s2_oi_funding";
    if strategy != "s1_donchian" && !is_s2 {
        return Err(AppError::bad_request(
            "INVALID_STRATEGY",
            "仅支持 s1_donchian 或 s2_oi_funding 策略",
        ));
    }

    let mut cfg = state.engine.current_config().await;
    if req.activate_now {
        if cfg.mode == "LIVE" && !req.confirm_live {
            return Err(AppError::bad_request(
                "LIVE_CONFIRM_REQUIRED",
                "当前处于实盘 LIVE 模式，请先在模拟盘验证，或二次确认后再启用到实盘",
            ));
        }
        let matches_strat = |s: &str| {
            if is_s2 {
                s.starts_with("s2")
            } else {
                s == "s1_donchian"
            }
        };
        let db_positions = state
            .repo
            .get_positions(&cfg.mode)
            .await
            .unwrap_or_default();
        let has_db_pos = db_positions.iter().any(|p| matches_strat(&p.strategy));
        let has_snap_pos = state
            .bus
            .get_snapshot(SNAP_ACCOUNT)
            .await
            .and_then(|s| s["positions"].as_array().cloned())
            .is_some_and(|arr| {
                arr.iter()
                    .any(|p| p["strategy"].as_str().is_some_and(matches_strat))
            });
        if has_db_pos || has_snap_pos {
            return Err(AppError::bad_request(
                "ACTIVE_POSITIONS_EXIST",
                if is_s2 {
                    "当前存在活跃 S2 持仓，请先平仓后再切换参数"
                } else {
                    "当前存在活跃 S1 持仓，请先平仓后再切换参数"
                },
            ));
        }
    }

    let params_json = if is_s2 {
        let base = state.engine.active_s2_params().await;
        let p = parse_s2_params_flexible(&base, &req.params);
        serde_json::to_value(&p).unwrap_or_else(|_| json!({}))
    } else {
        let (base, _) = state.engine.active_s1_params().await;
        let p = parse_s1_params_flexible(&base, &req.params);
        serde_json::to_value(&p).unwrap_or_else(|_| json!({}))
    };

    let prof = state
        .profiles
        .issue_direct_profile(
            strategy,
            &req.timeframe,
            &req.name,
            &params_json,
            &req.source,
            &req.session_id,
            &req.trial_id,
            &req.note,
            &req.metrics,
            req.recommended_risk.as_ref(),
            cfg.slippage_rate,
        )
        .await?;

    let mut engine_synced = true;
    let mut sync_warning = String::new();
    let final_prof = if req.activate_now {
        let pid = prof["profileId"].as_str().unwrap_or("").to_string();
        let active_prof = state.profiles.activate_profile(&pid).await?;
        if is_s2 {
            cfg.active_s2_profile_id = Some(pid.clone());
        } else {
            cfg.active_s1_profile_id = Some(pid.clone());
        }
        let mut risk_synced = false;
        if req.sync_risk_to_account {
            if let Some(rs) = req.risk_settings.as_ref().and_then(Value::as_object) {
                if let Some(v) = rs.get("leverage").and_then(Value::as_i64) {
                    cfg.leverage = (v as i32).clamp(1, 10);
                    risk_synced = true;
                }
                if let Some(v) = rs.get("riskPerTradePct").and_then(Value::as_f64) {
                    cfg.risk_per_trade_pct = v.clamp(0.2, 10.0);
                    risk_synced = true;
                }
                if let Some(v) = rs.get("maxNotionalEquityRatio").and_then(Value::as_f64) {
                    cfg.max_notional_equity_ratio = v.clamp(0.1, 3.0);
                    risk_synced = true;
                }
                if let Some(v) = rs.get("dailyMaxLossPct").and_then(Value::as_f64) {
                    cfg.daily_max_loss_pct = v.clamp(1.0, 30.0);
                    risk_synced = true;
                }
                if let Some(v) = rs.get("maxDrawdownPct").and_then(Value::as_f64) {
                    cfg.max_drawdown_pct = v.clamp(5.0, 60.0);
                    risk_synced = true;
                }
                if let Some(v) = rs.get("enableShort").and_then(Value::as_bool) {
                    cfg.s1_enable_short = v;
                    risk_synced = true;
                }
                if let Some(v) = rs.get("enable2a").and_then(Value::as_bool) {
                    cfg.enable_s2a_squeeze_long = v;
                    risk_synced = true;
                }
                if let Some(v) = rs.get("enable2b").and_then(Value::as_bool) {
                    cfg.enable_s2b_exhaustion_short = v;
                    risk_synced = true;
                }
            }
        }
        cfg.sanitize();
        state
            .repo
            .save_bot_config(
                &cfg,
                "profile_apply_direct",
                json!({
                    "profileId": pid,
                    "strategy": strategy,
                    "source": req.source,
                    "mode": cfg.mode,
                    "riskSynced": risk_synced,
                }),
            )
            .await?;
        let mut settings_ok = true;
        let mut settings_err = String::new();
        if risk_synced {
            let s_reply = state
                .bus
                .send_command("UPDATE_SETTINGS", json!({"config": cfg}), 6000)
                .await;
            settings_ok = s_reply.ok;
            settings_err = s_reply.error_message;
        }
        let reply = state
            .bus
            .send_command(
                "ACTIVATE_PROFILE",
                json!({"profileId": pid, "strategy": strategy, "persisted": true}),
                6000,
            )
            .await;
        engine_synced = settings_ok && reply.ok;
        if !settings_ok {
            sync_warning = settings_err;
        } else if !reply.ok {
            sync_warning = reply.error_message;
        }
        active_prof
    } else {
        prof
    };

    Ok(Json(json!({
        "profile": final_prof,
        "engineSynced": engine_synced,
        "syncWarning": sync_warning,
        "mode": cfg.mode,
        "activated": req.activate_now,
    })))
}

// 34c. DELETE /api/v1/optimizer/profiles/{profile_id}
pub async fn delete_profile(
    State(state): State<AppState>,
    Path(profile_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let deleted = state.profiles.delete_profile(&profile_id).await?;
    if !deleted {
        return Err(AppError::not_found("PROFILE_NOT_FOUND", "方案不存在"));
    }
    Ok(Json(json!({"deleted": true, "profileId": profile_id})))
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
