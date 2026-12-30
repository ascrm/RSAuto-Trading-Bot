use crate::backtest_runner::{
    backtest_strategies_meta, run_backtest_request, run_multi_symbol_backtest,
};
use crate::error::{ApiResult, AppError, ValidJson, ValidQuery};
use crate::state::AppState;
use axum::extract::{Path, State};
use axum::Json;
use bot_bus::{SNAP_ACCOUNT, SNAP_HEALTH};
use bot_domain::config::{
    is_masked_secret, mask_secret, mask_url_credentials, normalize_market, timeframe_ms,
    to_binance_symbol, validate_watchlist_groups, validate_watchlist_tags, BotConfig, EnvSettings,
    WatchlistGroupRecord, WatchlistItemRecord, WatchlistSymbolRefRecord, WatchlistTagRecord,
};
use bot_domain::dto::{
    BacktestRunRequest, ClosePositionRequest, MultiSymbolBacktestRequest, PlaceOrderRequest,
    SettingsUpdateRequest, StrategyControlRequest, SyncS2ArchiveRequest, UpdateProtectionRequest,
    WatchlistStateUpdateRequest,
};
use bot_domain::enums::RunMode;
use bot_domain::redact_text;
use bot_exchange::BinanceRestClient;
use bot_storage::now_ms;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KlinesQuery {
    #[serde(default = "def_btcusdt")]
    pub symbol: String,
    #[serde(default = "def_15m")]
    pub interval: String,
    #[serde(default = "def_500")]
    pub limit: usize,
    #[serde(default = "def_futures")]
    pub market: String,
}
fn def_btcusdt() -> String {
    "BTCUSDT".to_string()
}
fn def_15m() -> String {
    "15m".to_string()
}
fn def_500() -> usize {
    500
}
fn def_futures() -> String {
    "futures".to_string()
}

#[derive(Deserialize)]
pub struct MarketQuery {
    #[serde(default = "def_all")]
    pub market: String,
}
fn def_all() -> String {
    "all".to_string()
}

#[derive(Deserialize)]
pub struct SymbolQuery {
    #[serde(default)]
    pub symbol: String,
}

#[derive(Deserialize)]
pub struct LimitQuery {
    #[serde(default = "def_50")]
    pub limit: i64,
}
fn def_50() -> i64 {
    50
}

#[derive(Deserialize)]
pub struct ModeQuery {
    pub mode: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordsListQuery {
    #[serde(default = "def_fills")]
    pub tab: String,
    pub symbol: Option<String>,
    pub side: Option<String>,
    pub strategy: Option<String>,
    pub mode: Option<String>,
    pub start_ts: Option<i64>,
    pub end_ts: Option<i64>,
    pub q: Option<String>,
    #[serde(default = "def_page")]
    pub page: i64,
    #[serde(default = "def_ps")]
    pub page_size: i64,
}
fn def_fills() -> String {
    "fills".to_string()
}
fn def_page() -> i64 {
    1
}
fn def_ps() -> i64 {
    100
}

// 1. GET /api/v1/system/health
pub async fn get_health(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let now = now_ms();
    let cfg = state.engine.current_config().await;
    let snap = state
        .bus
        .get_snapshot(SNAP_HEALTH)
        .await
        .unwrap_or_else(|| json!({}));
    let hb = snap["lastEngineHeartbeatTs"].as_i64().unwrap_or(0);
    let alive = hb > 0 && (now - hb) < 10_000;
    let status = if alive {
        snap["status"].as_str().unwrap_or("OK")
    } else {
        "DISCONNECTED"
    };
    Ok(Json(json!({
        "status": status,
        "mode": snap["mode"].as_str().unwrap_or(&cfg.mode),
        "serverTs": now,
        "binanceRttMs": snap["binanceRttMs"],
        "clockDriftMs": snap["clockDriftMs"],
        "wsSpot": snap["wsSpot"].as_str().unwrap_or("idle"),
        "wsFutures": snap["wsFutures"].as_str().unwrap_or("idle"),
        "wsPrivate": snap["wsPrivate"].as_str().unwrap_or("idle"),
        "engineAlive": alive,
        "lastEngineHeartbeatTs": hb,
    })))
}

// 2. GET /api/v1/market/klines
pub async fn get_market_klines(
    State(state): State<AppState>,
    ValidQuery(q): ValidQuery<KlinesQuery>,
) -> ApiResult<Json<Value>> {
    if timeframe_ms(&q.interval).is_none() {
        return Err(AppError::bad_request(
            "INVALID_INTERVAL",
            format!("不支持的周期: {}", q.interval),
        ));
    }
    let sym = to_binance_symbol(&q.symbol);
    let mkt = normalize_market(&q.market);
    let lim = q.limit.clamp(10, 1500);
    let rest = state.rest.read().await.clone();
    let bars = rest
        .fetch_klines(&sym, &q.interval, lim, mkt, None, None)
        .await
        .map_err(|e| AppError::bad_gateway("MARKET_FETCH_FAILED", e.to_string()))?;
    Ok(Json(
        serde_json::to_value(bars).unwrap_or_else(|_| json!([])),
    ))
}

// 3. GET /api/v1/market/symbols
pub async fn get_market_symbols(
    State(state): State<AppState>,
    ValidQuery(q): ValidQuery<MarketQuery>,
) -> ApiResult<Json<Value>> {
    let rest = state.rest.read().await.clone();
    let syms = rest
        .fetch_market_symbols(&q.market)
        .await
        .map_err(|e| AppError::bad_gateway("MARKET_SYMBOLS_FAILED", e.to_string()))?;
    Ok(Json(
        serde_json::to_value(syms).unwrap_or_else(|_| json!([])),
    ))
}

// 4. POST /api/v1/market/sync-s2-archive
pub async fn sync_s2_archive(
    State(state): State<AppState>,
    ValidJson(req): ValidJson<SyncS2ArchiveRequest>,
) -> ApiResult<Json<Value>> {
    let sym = to_binance_symbol(&req.symbol);
    if sym.len() < 2 || sym.len() > 24 || !sym.ends_with("USDT") {
        return Err(AppError::bad_request(
            "INVALID_SYMBOL",
            format!("非法交易对: {}", req.symbol),
        ));
    }
    let days = req.days.clamp(7, 180) as i64;
    let end_ms = now_ms();
    let start_ms = end_ms - days * 86_400_000;
    let proxy = state.env.read().await.effective_proxy();
    let (oi_added, ratio_added) = state
        .market_store
        .sync_binance_vision_metrics(&sym, start_ms, end_ms, proxy.as_deref(), days)
        .await?;
    Ok(Json(json!({
        "symbol": sym,
        "days": days,
        "oiRowsAdded": oi_added,
        "ratioRowsAdded": ratio_added,
    })))
}

// 5. GET /api/v1/watchlist
pub async fn get_watchlist(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let (items, tags, groups) = state.repo.load_watchlist().await?;
    Ok(Json(json!({
        "items": items,
        "tags": tags,
        "groups": groups,
        "engineSynced": true,
        "syncWarning": "",
    })))
}

// 6. PUT /api/v1/watchlist
pub async fn put_watchlist(
    State(state): State<AppState>,
    ValidJson(req): ValidJson<WatchlistStateUpdateRequest>,
) -> ApiResult<Json<Value>> {
    let tags_in: Vec<WatchlistTagRecord> = req
        .tags
        .into_iter()
        .map(|t| WatchlistTagRecord {
            id: t.id,
            name: t.name,
            color: t.color,
            order: t.order,
        })
        .collect();
    let clean_tags = validate_watchlist_tags(tags_in)
        .map_err(|e| AppError::bad_request("INVALID_WATCHLIST", e.to_string()))?;

    let mut items_map: HashMap<(String, String), WatchlistItemRecord> = HashMap::new();
    for it in req.items {
        let sym = to_binance_symbol(&it.symbol);
        let mkt = normalize_market(&it.market).to_string();
        items_map.insert(
            (sym.clone(), mkt.clone()),
            WatchlistItemRecord {
                symbol: sym,
                market: mkt,
                label: it.label,
                tag_ids: it.tag_ids,
                added_at_ts: if it.added_at_ts > 0 {
                    it.added_at_ts
                } else {
                    now_ms()
                },
            },
        );
    }

    let groups_in: Vec<WatchlistGroupRecord> = match req.groups {
        Some(gs) => gs
            .into_iter()
            .map(|g| WatchlistGroupRecord {
                id: g.id,
                name: g.name,
                is_default: g.is_default,
                items: g
                    .items
                    .into_iter()
                    .map(|r| WatchlistSymbolRefRecord {
                        symbol: to_binance_symbol(&r.symbol),
                        market: normalize_market(&r.market).to_string(),
                    })
                    .collect(),
            })
            .collect(),
        None => vec![WatchlistGroupRecord {
            id: "default_futures".to_string(),
            name: "合约".to_string(),
            is_default: true,
            items: items_map
                .keys()
                .map(|(s, m)| WatchlistSymbolRefRecord {
                    symbol: s.clone(),
                    market: m.clone(),
                })
                .collect(),
        }],
    };
    let clean_groups = validate_watchlist_groups(groups_in)
        .map_err(|e| AppError::bad_request("INVALID_WATCHLIST", e.to_string()))?;

    let mut flat_items = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for g in &clean_groups {
        for iref in &g.items {
            let key = (iref.symbol.clone(), iref.market.clone());
            if seen.insert(key.clone()) {
                flat_items.push(
                    items_map
                        .remove(&key)
                        .unwrap_or_else(|| WatchlistItemRecord {
                            symbol: key.0,
                            market: key.1,
                            label: String::new(),
                            tag_ids: Vec::new(),
                            added_at_ts: now_ms(),
                        }),
                );
            }
        }
    }

    state
        .repo
        .save_watchlist(&flat_items, &clean_tags, &clean_groups)
        .await?;

    let reply = state
        .bus
        .send_command(
            "UPDATE_WATCHLIST",
            json!({
                "items": flat_items,
                "tags": clean_tags,
                "groups": clean_groups,
                "persisted": true,
            }),
            6000,
        )
        .await;
    Ok(Json(json!({
        "items": flat_items,
        "tags": clean_tags,
        "groups": clean_groups,
        "engineSynced": reply.ok,
        "syncWarning": if reply.ok { String::new() } else { reply.error_message },
    })))
}

// 7. GET /api/v1/trading/snapshot
pub async fn get_trading_snapshot(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    if let Some(snap) = state.bus.get_snapshot(SNAP_ACCOUNT).await {
        return Ok(Json(snap));
    }
    Ok(Json(state.engine.build_snapshot().await))
}

// 8. POST /api/v1/trading/orders
pub async fn post_order(
    State(state): State<AppState>,
    ValidJson(req): ValidJson<PlaceOrderRequest>,
) -> ApiResult<Json<Value>> {
    if req.quantity <= 0.0 || !req.quantity.is_finite() {
        return Err(AppError::with_detail(
            422,
            "VALIDATION_ERROR",
            "请求参数校验失败 (quantity): 下单数量必须大于 0",
            json!({"errors": [{"loc": ["body", "quantity"], "msg": "must be > 0"}]}),
        ));
    }
    if req.order_type.eq_ignore_ascii_case("LIMIT") && req.price.is_none_or(|p| p <= 0.0) {
        return Err(AppError::with_detail(
            422,
            "VALIDATION_ERROR",
            "请求参数校验失败 (price): 限价单必须指定大于 0 的价格",
            json!({"errors": [{"loc": ["body", "price"], "msg": "required for LIMIT"}]}),
        ));
    }
    let payload = serde_json::to_value(req).unwrap_or_else(|_| json!({}));
    let reply = state.bus.send_command("PLACE_ORDER", payload, 8000).await;
    if !reply.ok {
        return Err(AppError::from_engine_reply(
            &reply.error_code,
            &reply.error_message,
        ));
    }
    Ok(Json(reply.data))
}

// 9. DELETE /api/v1/trading/orders/{order_id}
pub async fn delete_order(
    State(state): State<AppState>,
    Path(order_id): Path<String>,
    ValidQuery(q): ValidQuery<SymbolQuery>,
) -> ApiResult<Json<Value>> {
    let reply = state
        .bus
        .send_command(
            "CANCEL_ORDER",
            json!({"symbol": q.symbol, "orderId": order_id}),
            8000,
        )
        .await;
    if !reply.ok {
        return Err(AppError::from_engine_reply(
            &reply.error_code,
            &reply.error_message,
        ));
    }
    Ok(Json(reply.data))
}

// 10. DELETE /api/v1/trading/orders
pub async fn delete_all_orders(
    State(state): State<AppState>,
    ValidQuery(q): ValidQuery<SymbolQuery>,
) -> ApiResult<Json<Value>> {
    let reply = state
        .bus
        .send_command(
            "CANCEL_ALL_ORDERS",
            json!({"symbol": if q.symbol.is_empty() { Value::Null } else { json!(q.symbol) }}),
            8000,
        )
        .await;
    if !reply.ok {
        return Err(AppError::from_engine_reply(
            &reply.error_code,
            &reply.error_message,
        ));
    }
    Ok(Json(reply.data))
}

// 11. POST /api/v1/trading/positions/close
pub async fn close_position(
    State(state): State<AppState>,
    ValidJson(req): ValidJson<ClosePositionRequest>,
) -> ApiResult<Json<Value>> {
    let payload = serde_json::to_value(req).unwrap_or_else(|_| json!({}));
    let reply = state
        .bus
        .send_command("CLOSE_POSITION", payload, 10_000)
        .await;
    if !reply.ok {
        return Err(AppError::from_engine_reply(
            &reply.error_code,
            &reply.error_message,
        ));
    }
    Ok(Json(reply.data))
}

// 12. POST /api/v1/trading/positions/protection
pub async fn update_protection(
    State(state): State<AppState>,
    ValidJson(req): ValidJson<UpdateProtectionRequest>,
) -> ApiResult<Json<Value>> {
    let payload = serde_json::to_value(req).unwrap_or_else(|_| json!({}));
    let reply = state.bus.send_command("UPDATE_TP_SL", payload, 8000).await;
    if !reply.ok {
        return Err(AppError::from_engine_reply(
            &reply.error_code,
            &reply.error_message,
        ));
    }
    Ok(Json(reply.data))
}

// 13. POST /api/v1/strategy/control
pub async fn strategy_control(
    State(state): State<AppState>,
    ValidJson(req): ValidJson<StrategyControlRequest>,
) -> ApiResult<Json<Value>> {
    let timeout = if req.action.eq_ignore_ascii_case("SCAN_ONCE") {
        30_000
    } else {
        8_000
    };
    let payload = serde_json::to_value(req).unwrap_or_else(|_| json!({}));
    let reply = state
        .bus
        .send_command("STRATEGY_CONTROL", payload, timeout)
        .await;
    if !reply.ok {
        return Err(AppError::from_engine_reply(
            &reply.error_code,
            &reply.error_message,
        ));
    }
    Ok(Json(reply.data))
}

// 14. GET /api/v1/backtest/strategies
pub async fn get_backtest_strategies() -> ApiResult<Json<Value>> {
    Ok(Json(
        serde_json::to_value(backtest_strategies_meta()).unwrap_or_else(|_| json!([])),
    ))
}

// 15. POST /api/v1/backtest/run
pub async fn post_backtest_run(
    State(state): State<AppState>,
    ValidJson(req): ValidJson<BacktestRunRequest>,
) -> ApiResult<Json<Value>> {
    let res = run_backtest_request(state, req).await?;
    Ok(Json(res))
}

// 15b. POST /api/v1/backtest/multi-eval
pub async fn post_backtest_multi_eval(
    State(state): State<AppState>,
    ValidJson(req): ValidJson<MultiSymbolBacktestRequest>,
) -> ApiResult<Json<Value>> {
    let res = run_multi_symbol_backtest(state, req).await?;
    Ok(Json(res))
}

// 16. POST /api/v1/backtest/cancel/{job_id}
pub async fn cancel_backtest(
    State(state): State<AppState>,
    Path(job_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let canceled = if let Some(flag) = state.backtest_cancels.get(&job_id) {
        flag.store(true, Ordering::Relaxed);
        true
    } else {
        false
    };
    Ok(Json(json!({"canceled": canceled, "jobId": job_id})))
}

// 17. GET /api/v1/backtest/history
pub async fn get_backtest_history(
    State(state): State<AppState>,
    ValidQuery(q): ValidQuery<LimitQuery>,
) -> ApiResult<Json<Value>> {
    let list = state.repo.list_backtest_runs(q.limit).await?;
    Ok(Json(Value::Array(list)))
}

// 18. GET /api/v1/backtest/history/{run_id}
pub async fn get_backtest_detail(
    State(state): State<AppState>,
    Path(run_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let run = state
        .repo
        .get_backtest_run(&run_id)
        .await?
        .ok_or_else(|| AppError::not_found("RUN_NOT_FOUND", "回测记录不存在"))?;
    Ok(Json(run))
}

// DELETE /api/v1/backtest/history/{run_id}
pub async fn delete_backtest_run(
    State(state): State<AppState>,
    Path(run_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let deleted = state.repo.delete_backtest_run(&run_id).await?;
    if !deleted {
        return Err(AppError::not_found("RUN_NOT_FOUND", "回测记录不存在"));
    }
    Ok(Json(json!({"deleted": true, "runId": run_id})))
}

// 19. GET /api/v1/records/summary (P1-07: only overlay live snap when snap.mode == eff_mode)
pub async fn get_records_summary(
    State(state): State<AppState>,
    ValidQuery(q): ValidQuery<ModeQuery>,
) -> ApiResult<Json<Value>> {
    let cur_mode = state.engine.current_config().await.mode;
    let eff_mode = q
        .mode
        .as_deref()
        .and_then(RunMode::parse_strict)
        .map(|m| m.as_str().to_string())
        .unwrap_or(cur_mode);
    let mut summary = state.repo.get_records_summary(&eff_mode).await?;
    if let Some(snap) = state.bus.get_snapshot(SNAP_ACCOUNT).await {
        if snap["mode"].as_str() == Some(&eff_mode) {
            summary["totalEquity"] = snap["balance"]["totalEquity"].clone();
            summary["availableBalance"] = snap["balance"]["availableBalance"].clone();
        }
    }
    Ok(Json(summary))
}

// 20. GET /api/v1/records/list
pub async fn get_records_list(
    State(state): State<AppState>,
    ValidQuery(q): ValidQuery<RecordsListQuery>,
) -> ApiResult<Json<Value>> {
    let cur_mode = state.engine.current_config().await.mode;
    let eff_mode = q
        .mode
        .as_deref()
        .and_then(RunMode::parse_strict)
        .map(|m| m.as_str().to_string())
        .unwrap_or(cur_mode);
    let (total, items) = state
        .repo
        .list_records(
            &q.tab,
            &eff_mode,
            q.symbol.as_deref(),
            q.side.as_deref(),
            q.strategy.as_deref(),
            q.start_ts,
            q.end_ts,
            q.q.as_deref(),
            q.page,
            q.page_size,
        )
        .await?;
    Ok(Json(json!({
        "tab": q.tab,
        "total": total,
        "page": q.page.max(1),
        "pageSize": q.page_size.clamp(1, 500),
        "items": items,
    })))
}

async fn build_settings_response(
    state: &AppState,
    engine_synced: bool,
    sync_warning: &str,
) -> Json<Value> {
    let cfg = state.engine.current_config().await;
    let env_s = state.env.read().await.clone();
    Json(json!({
        "mode": cfg.mode,
        "config": cfg,
        "apiKeyMasked": mask_secret(&env_s.binance_api_key),
        "apiSecretMasked": mask_secret(&env_s.binance_api_secret),
        "testnetApiKeyMasked": mask_secret(&env_s.binance_testnet_api_key),
        "testnetApiSecretMasked": mask_secret(&env_s.binance_testnet_api_secret),
        "proxy": mask_url_credentials(&env_s.effective_proxy().unwrap_or_default()),
        "notifyWebhookUrlMasked": mask_secret(&env_s.notify_webhook_url),
        "optLlmBaseUrl": env_s.opt_llm_base_url,
        "optLlmApiKeyMasked": mask_secret(&env_s.opt_llm_api_key),
        "optLlmModel": env_s.opt_llm_model,
        "optLlmTimeoutSec": env_s.opt_llm_timeout_sec,
        "redisUrl": env_s.redis_url,
        "gatewayHost": env_s.gateway_host,
        "gatewayPort": env_s.gateway_port,
        "engineSynced": engine_synced,
        "syncWarning": sync_warning,
    }))
}

// 21. GET /api/v1/settings
pub async fn get_settings(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    Ok(build_settings_response(&state, true, "").await)
}

// 22. GET /api/v1/settings/audit
pub async fn get_settings_audit(
    State(state): State<AppState>,
    ValidQuery(q): ValidQuery<LimitQuery>,
) -> ApiResult<Json<Value>> {
    let rows = state.repo.list_settings_audit(q.limit).await?;
    Ok(Json(Value::Array(rows)))
}

// 23. PUT /api/v1/settings (P0-01: unified target_mode LIVE triple guard!)
pub async fn put_settings(
    State(state): State<AppState>,
    ValidJson(req): ValidJson<SettingsUpdateRequest>,
) -> ApiResult<Json<Value>> {
    let cur_cfg = state.engine.current_config().await;
    let mut env_s = state.env.read().await.clone();
    let mut env_updates: HashMap<String, String> = HashMap::new();

    // Merge incoming config onto current config
    let mut next_cfg: BotConfig = cur_cfg.clone();
    let nested_mode = req
        .config
        .as_ref()
        .and_then(|v| v.get("mode"))
        .and_then(Value::as_str)
        .map(|s| s.to_string());

    if let Some(cfg_patch) = &req.config {
        let mut merged = serde_json::to_value(&cur_cfg).unwrap_or_else(|_| json!({}));
        if let (Some(base), Some(patch)) = (merged.as_object_mut(), cfg_patch.as_object()) {
            for (k, v) in patch {
                base.insert(k.clone(), v.clone());
            }
        }
        next_cfg = serde_json::from_value(merged)
            .map_err(|e| AppError::bad_request("INVALID_CONFIG", e.to_string()))?;
    }

    // P0-01: unified target_mode prevents nested `config.mode="LIVE"` from bypassing triple guard!
    let raw_target_mode = req
        .mode
        .as_deref()
        .or(nested_mode.as_deref())
        .unwrap_or(&cur_cfg.mode);
    let target_mode = RunMode::parse_strict(raw_target_mode).ok_or_else(|| {
        AppError::bad_request("INVALID_MODE", format!("非法运行模式: {raw_target_mode}"))
    })?;

    // Validate LLM URL if provided
    if let Some(url) = req.opt_llm_base_url.as_deref() {
        let t = url.trim();
        if !t.is_empty() && !t.starts_with("http://") && !t.starts_with("https://") {
            return Err(AppError::bad_request(
                "INVALID_LLM_URL",
                "LLM Base URL 必须以 http:// 或 https:// 开头",
            ));
        }
        env_s.opt_llm_base_url = t.to_string();
        env_updates.insert("OPT_LLM_BASE_URL".to_string(), t.to_string());
    }

    // Apply secret updates (ignore empty or masked values)
    let apply_secret = |opt: &Option<String>,
                        dst: &mut String,
                        key: &str,
                        updates: &mut HashMap<String, String>| {
        if let Some(v) = opt {
            let t = v.trim();
            if !t.is_empty() && !is_masked_secret(t) {
                *dst = t.to_string();
                updates.insert(key.to_string(), t.to_string());
            }
        }
    };
    apply_secret(
        &req.api_key,
        &mut env_s.binance_api_key,
        "BINANCE_API_KEY",
        &mut env_updates,
    );
    apply_secret(
        &req.api_secret,
        &mut env_s.binance_api_secret,
        "BINANCE_API_SECRET",
        &mut env_updates,
    );
    apply_secret(
        &req.testnet_api_key,
        &mut env_s.binance_testnet_api_key,
        "BINANCE_TESTNET_API_KEY",
        &mut env_updates,
    );
    apply_secret(
        &req.testnet_api_secret,
        &mut env_s.binance_testnet_api_secret,
        "BINANCE_TESTNET_API_SECRET",
        &mut env_updates,
    );
    apply_secret(
        &req.notify_webhook_url,
        &mut env_s.notify_webhook_url,
        "NOTIFY_WEBHOOK_URL",
        &mut env_updates,
    );
    apply_secret(
        &req.opt_llm_api_key,
        &mut env_s.opt_llm_api_key,
        "OPT_LLM_API_KEY",
        &mut env_updates,
    );

    if let Some(p) = &req.proxy {
        let t = p.trim();
        if !t.contains("***@") {
            env_s.binance_proxy = t.to_string();
            env_s.https_proxy = t.to_string();
            env_s.http_proxy = t.to_string();
            env_updates.insert("BINANCE_PROXY".to_string(), t.to_string());
            env_updates.insert("HTTPS_PROXY".to_string(), t.to_string());
            env_updates.insert("HTTP_PROXY".to_string(), t.to_string());
        }
    }
    if let Some(m) = &req.opt_llm_model {
        let t = m.trim();
        if !t.is_empty() {
            env_s.opt_llm_model = t.to_string();
            env_updates.insert("OPT_LLM_MODEL".to_string(), t.to_string());
        }
    }
    if let Some(sec) = req.opt_llm_timeout_sec {
        let c = sec.clamp(10, 300);
        env_s.opt_llm_timeout_sec = c;
        env_updates.insert("OPT_LLM_TIMEOUT_SEC".to_string(), c.to_string());
    }

    // P0-01: LIVE transition triple guard!
    if target_mode == RunMode::Live && cur_cfg.mode != "LIVE" {
        if req.confirm_live_text.as_deref().map(str::trim) != Some("LIVE") {
            return Err(AppError::bad_request(
                "LIVE_CONFIRM_REQUIRED",
                "切换实盘 (LIVE) 必须输入确认词 LIVE",
            ));
        }
        if env_s.binance_api_key.trim().is_empty() || env_s.binance_api_secret.trim().is_empty() {
            return Err(AppError::bad_request(
                "LIVE_CREDENTIALS_REQUIRED",
                "切换实盘前必须配置主网 API Key 与 Secret",
            ));
        }
        let open_pos = state
            .repo
            .get_positions(&cur_cfg.mode)
            .await
            .unwrap_or_default();
        if !open_pos.is_empty() {
            return Err(AppError::bad_request(
                "OPEN_POSITIONS_EXIST",
                format!(
                    "当前模式尚有 {} 个未平仓位，请先清仓后再切换实盘",
                    open_pos.len()
                ),
            ));
        }
    }

    // Validate active_s1_profile_id if changed
    if next_cfg.active_s1_profile_id != cur_cfg.active_s1_profile_id {
        if let Some(pid) = next_cfg
            .active_s1_profile_id
            .as_deref()
            .filter(|s| !s.trim().is_empty())
        {
            let _ = state.profiles.load_and_verify(pid).await?;
        }
    }
    // Validate active_s2_profile_id if changed
    if next_cfg.active_s2_profile_id != cur_cfg.active_s2_profile_id {
        if let Some(pid) = next_cfg
            .active_s2_profile_id
            .as_deref()
            .filter(|s| !s.trim().is_empty())
        {
            let _ = state.profiles.load_and_verify(pid).await?;
        }
    }

    next_cfg.mode = target_mode.as_str().to_string();
    next_cfg.sanitize();
    env_s.run_mode = next_cfg.mode.clone();
    env_updates.insert("RUN_MODE".to_string(), next_cfg.mode.clone());

    let _ = EnvSettings::update_env_file(&state.paths.env_path, &env_updates);
    *state.env.write().await = env_s.clone();

    let diff = json!({
        "fromMode": cur_cfg.mode,
        "toMode": next_cfg.mode,
        "envKeysUpdated": env_updates.keys().cloned().collect::<Vec<_>>(),
    });
    state.repo.save_bot_config(&next_cfg, "api", diff).await?;

    // Swap gateway REST client cleanly (dropping old Arc after 5s grace, P1-07)
    if let Ok(new_rest) = BinanceRestClient::new(
        &next_cfg.mode,
        env_s.effective_proxy(),
        bot_exchange::BinanceRateLimiter::default(),
    ) {
        let old_rest = std::mem::replace(&mut *state.rest.write().await, Arc::new(new_rest));
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(5)).await;
            drop(old_rest);
        });
    }

    let reply = state
        .bus
        .send_command(
            "UPDATE_SETTINGS",
            json!({"config": next_cfg, "webhookUrl": env_s.notify_webhook_url}),
            8000,
        )
        .await;
    Ok(build_settings_response(
        &state,
        reply.ok,
        if reply.ok { "" } else { &reply.error_message },
    )
    .await)
}

// 24. POST /api/v1/settings/test-connection
pub async fn test_connection(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let env_s = state.env.read().await.clone();
    let cfg = state.engine.current_config().await;
    let proxy = env_s.effective_proxy();
    let rest = state.rest.read().await.clone();
    let mut messages = Vec::new();
    let mut rtt = None;
    let mut drift = None;
    let mut ok = true;

    match rest.fetch_server_time().await {
        Ok((srv, r)) => {
            rtt = Some((r * 100.0).round() / 100.0);
            drift = Some((srv as f64 - (now_ms() as f64 - r / 2.0)).round());
            messages.push(format!("币安 REST 连通成功 (RTT={r:.1}ms)"));
        }
        Err(e) => {
            ok = false;
            messages.push(format!(
                "币安 REST 连接失败: {}",
                redact_text(&e.to_string())
            ));
        }
    }

    let rm = cfg.run_mode();
    let (ak, sec) = env_s.active_credentials(rm);
    let mut api_auth_ok = None;
    if rm != RunMode::Paper && !ak.is_empty() && !sec.is_empty() {
        if let Ok(bb) = bot_exchange::BinanceBroker::new(
            state.repo.clone(),
            rest,
            rm.as_str(),
            ak.to_string(),
            sec.to_string(),
            cfg.leverage,
            proxy.clone(),
        ) {
            match bb.test_auth().await {
                Ok(true) => {
                    api_auth_ok = Some(true);
                    messages.push("API 密钥鉴权通过".to_string());
                }
                Err(e) => {
                    ok = false;
                    api_auth_ok = Some(false);
                    messages.push(format!("API 鉴权失败: {}", redact_text(&e.to_string())));
                }
                _ => {}
            }
        }
    }

    let mut webhook_ok = None;
    if !env_s.notify_webhook_url.trim().is_empty() {
        let notifier =
            bot_engine::AlertNotifier::new(env_s.notify_webhook_url.clone(), proxy.as_deref());
        let sent = notifier
            .send("TEST", "RSAuto-Trading-Bot 连通性测试消息")
            .await;
        webhook_ok = Some(sent);
        messages.push(if sent {
            "Webhook 测试推送成功".to_string()
        } else {
            "Webhook 测试推送失败".to_string()
        });
    }

    Ok(Json(json!({
        "ok": ok,
        "proxy": mask_url_credentials(&proxy.unwrap_or_default()),
        "binanceRttMs": rtt,
        "clockDriftMs": drift,
        "apiAuthOk": api_auth_ok,
        "webhookOk": webhook_ok,
        "messages": messages,
    })))
}

// 25. POST /api/v1/settings/test-llm
pub async fn test_llm(State(state): State<AppState>) -> ApiResult<Json<Value>> {
    let env_s = state.env.read().await.clone();
    let base = env_s.opt_llm_base_url.trim().trim_end_matches('/');
    if base.is_empty() || env_s.opt_llm_api_key.trim().is_empty() {
        return Ok(Json(json!({
            "ok": false,
            "baseUrl": mask_url_credentials(base),
            "model": env_s.opt_llm_model,
            "rttMs": Value::Null,
            "message": "请先填写 LLM Base URL 与 API Key",
        })));
    }
    let url = if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    };
    let mut b = reqwest::Client::builder().timeout(Duration::from_secs(20));
    if let Some(px) = env_s.effective_proxy() {
        if let Ok(p) = reqwest::Proxy::all(&px) {
            b = b.proxy(p);
        }
    }
    let client = b.build().map_err(|e| AppError::internal(e.to_string()))?;
    let start = Instant::now();
    let resp = client
        .post(&url)
        .bearer_auth(env_s.opt_llm_api_key.trim())
        .json(&json!({
            "model": env_s.opt_llm_model,
            "messages": [{"role": "user", "content": "ping"}],
            "max_tokens": 5,
        }))
        .send()
        .await;
    let rtt = (start.elapsed().as_secs_f64() * 1000.0 * 100.0).round() / 100.0;
    match resp {
        Ok(r) if r.status().is_success() => Ok(Json(json!({
            "ok": true,
            "baseUrl": mask_url_credentials(base),
            "model": env_s.opt_llm_model,
            "rttMs": rtt,
            "message": format!("LLM 连通成功 (RTT={rtt:.1}ms)"),
        }))),
        Ok(r) => {
            let st = r.status().as_u16();
            let txt = r.text().await.unwrap_or_default();
            Ok(Json(json!({
                "ok": false,
                "baseUrl": mask_url_credentials(base),
                "model": env_s.opt_llm_model,
                "rttMs": rtt,
                "message": redact_text(&format!("HTTP {st}: {}", txt.chars().take(160).collect::<String>())),
            })))
        }
        Err(e) => Ok(Json(json!({
            "ok": false,
            "baseUrl": mask_url_credentials(base),
            "model": env_s.opt_llm_model,
            "rttMs": Value::Null,
            "message": redact_text(&format!("连接失败: {e}")),
        }))),
    }
}
