use crate::engine_core::TradingEngine;
use bot_bus::{BusCommand, BusReply};
use bot_core::{RiskState, S1Params, S2Params};
use bot_domain::config::{
    validate_watchlist_groups, validate_watchlist_tags, BotConfig, WatchlistGroupRecord,
    WatchlistItemRecord, WatchlistTagRecord,
};
use bot_domain::decimal_util::dec_from_f64;
use bot_domain::enums::RunMode;
use bot_storage::now_ms;
use rust_decimal::Decimal;
use serde_json::{json, Value};

pub async fn dispatch_command(engine: &TradingEngine, cmd: BusCommand) -> BusReply {
    if cmd.is_expired() {
        return BusReply::err(cmd.cmd_id, "COMMAND_EXPIRED", "控制指令已过期");
    }
    let cid = cmd.cmd_id.clone();
    let p = &cmd.payload;

    match cmd.action.as_str() {
        "PLACE_ORDER" => {
            let broker = engine.current_broker().await;
            let cfg = engine.current_config().await;
            match engine
                .coordinator
                .place_manual_order(&broker, &cfg, p)
                .await
            {
                Ok(data) => {
                    engine.publish_account_snapshot(true).await;
                    BusReply::ok(cid, data)
                }
                Err((code, msg)) => BusReply::err(cid, code, msg),
            }
        }
        "CANCEL_ORDER" => {
            let broker = engine.current_broker().await;
            let sym = p["symbol"].as_str().unwrap_or("");
            let oid = p["orderId"].as_str().unwrap_or("");
            match broker.cancel_order(sym, oid).await {
                Ok(true) => {
                    engine.publish_account_snapshot(true).await;
                    BusReply::ok(cid, json!({"ok": true, "orderId": oid}))
                }
                Ok(false) => BusReply::err(cid, "NOT_FOUND", format!("未找到挂单: {oid}")),
                Err(e) => BusReply::err(cid, "ENGINE_ERROR", e.to_string()),
            }
        }
        "CANCEL_ALL_ORDERS" => {
            let broker = engine.current_broker().await;
            let sym = p["symbol"].as_str().filter(|s| !s.trim().is_empty());
            match broker.cancel_all_orders(sym).await {
                Ok(canceled) => {
                    engine.publish_account_snapshot(true).await;
                    BusReply::ok(cid, json!({"canceled": canceled}))
                }
                Err(e) => BusReply::err(cid, "ENGINE_ERROR", e.to_string()),
            }
        }
        "CLOSE_POSITION" => {
            let broker = engine.current_broker().await;
            let close_all = p["closeAll"].as_bool().unwrap_or(false);
            let pmap = engine.market_state.price_map().await;
            if close_all {
                match broker.close_all_positions(&pmap, "手动一键全平").await {
                    Ok(closed) => {
                        engine.publish_account_snapshot(true).await;
                        BusReply::ok(cid, json!({"closed": closed}))
                    }
                    Err(e) => BusReply::err(cid, "CLOSE_FAILED", e.to_string()),
                }
            } else {
                let sym = p["symbol"].as_str().unwrap_or("").to_ascii_uppercase();
                if sym.is_empty() {
                    return BusReply::err(cid, "INVALID_REQUEST", "平仓需要提供交易对 symbol");
                }
                let mark = pmap
                    .get(&sym)
                    .copied()
                    .filter(|&v| v > Decimal::ZERO)
                    .unwrap_or_else(|| dec_from_f64(1.0));
                match broker
                    .close_position(&sym, mark, "手动平仓", Decimal::ONE)
                    .await
                {
                    Ok(res) if res.ok => {
                        engine.publish_account_snapshot(true).await;
                        BusReply::ok(
                            cid,
                            json!({
                                "orderId": res.order_id,
                                "price": res.fill_price.to_string().parse::<f64>().unwrap_or(0.0),
                            }),
                        )
                    }
                    Ok(res) => BusReply::err(cid, "CLOSE_FAILED", res.error_message),
                    Err(e) => BusReply::err(cid, "CLOSE_FAILED", e.to_string()),
                }
            }
        }
        "UPDATE_TP_SL" => {
            let broker = engine.current_broker().await;
            let sym = p["symbol"].as_str().unwrap_or("").to_ascii_uppercase();
            let Some(pos) = engine
                .repo
                .get_position(broker.mode(), &sym)
                .await
                .ok()
                .flatten()
            else {
                return BusReply::err(cid, "NOT_FOUND", format!("未找到持仓: {sym}"));
            };
            let sl = p.get("stopLoss").and_then(Value::as_f64);
            let tp = p.get("takeProfit").and_then(Value::as_f64);
            let mark = engine
                .market_state
                .mark_price(&sym)
                .await
                .unwrap_or(pos.entry_price);
            let mark_f = mark.to_string().parse::<f64>().unwrap_or(0.0);
            if let Some(s) = sl.filter(|&v| v > 0.0) {
                let valid = if pos.side == "LONG" {
                    s < mark_f
                } else {
                    s > mark_f
                };
                if !valid {
                    return BusReply::err(
                        cid,
                        "INVALID_PROTECTION",
                        "止损价格与当前标记价方向矛盾",
                    );
                }
            }
            if let Some(t) = tp.filter(|&v| v > 0.0) {
                let valid = if pos.side == "LONG" {
                    t > mark_f
                } else {
                    t < mark_f
                };
                if !valid {
                    return BusReply::err(
                        cid,
                        "INVALID_PROTECTION",
                        "止盈价格与当前标记价方向矛盾",
                    );
                }
            }
            match broker
                .set_protection_orders(
                    &sym,
                    &pos.side,
                    pos.qty,
                    sl.map(dec_from_f64),
                    tp.map(dec_from_f64),
                    &pos.stop_order_id,
                    &pos.take_profit_order_id,
                )
                .await
            {
                Ok(pr) if pr.ok => {
                    let snap = engine.publish_account_snapshot(true).await;
                    BusReply::ok(cid, snap)
                }
                Ok(pr) => BusReply::err(cid, "PROTECTION_FAILED", pr.error_message),
                Err(e) => BusReply::err(cid, "PROTECTION_FAILED", e.to_string()),
            }
        }
        "STRATEGY_CONTROL" => {
            let action = p["action"].as_str().unwrap_or("").to_ascii_uppercase();
            match action.as_str() {
                "START" => {
                    if engine.risk_state.read().await.system_halted {
                        return BusReply::err(
                            cid,
                            "RISK_HALTED",
                            "系统已触发 Kill Switch，请先解除熔断",
                        );
                    }
                    let cfg = engine.current_config().await;
                    if !cfg.enable_s1_donchian
                        && !cfg.enable_s2a_squeeze_long
                        && !cfg.enable_s2b_exhaustion_short
                    {
                        return BusReply::err(cid, "NO_STRATEGY", "请至少启用一个策略");
                    }
                    engine.set_running(true).await;
                }
                "PAUSE" => {
                    engine.set_running(false).await;
                }
                "KILL_ALL" => {
                    engine.set_running(false).await;
                    let broker = engine.current_broker().await;
                    engine
                        .risk_monitor
                        .trigger_kill_switch(&broker, "人工触发 Kill Switch")
                        .await;
                }
                "RESUME_HALT" => {
                    let broker = engine.current_broker().await;
                    let pmap = engine.market_state.price_map().await;
                    let eq = broker
                        .fetch_account_snapshot(&pmap, true)
                        .await
                        .map(|s| s.balance.total_equity)
                        .unwrap_or(0.0);
                    let today = chrono::Utc::now().format("%Y-%m-%d").to_string();
                    let new_rs = RiskState {
                        peak_equity: eq,
                        daily_start_equity: eq,
                        daily_utc_date: today,
                        ..RiskState::default()
                    };
                    *engine.risk_state.write().await = new_rs.clone();
                    if let Ok(v) = serde_json::to_value(&new_rs) {
                        let _ = engine
                            .repo
                            .set_kv(&format!("risk_state:{}", broker.mode()), &v)
                            .await;
                    }
                }
                "SCAN_ONCE" => {
                    engine.scan_now().await;
                }
                other => {
                    return BusReply::err(
                        cid,
                        "INVALID_REQUEST",
                        format!("不支持的策略动作: {other}"),
                    );
                }
            }
            let snap = engine.publish_account_snapshot(true).await;
            BusReply::ok(cid, snap)
        }
        "UPDATE_SETTINGS" => {
            let mut new_cfg: BotConfig = match p.get("config") {
                Some(v) => match serde_json::from_value(v.clone()) {
                    Ok(c) => c,
                    Err(e) => return BusReply::err(cid, "INVALID_CONFIG", e.to_string()),
                },
                None => engine.current_config().await,
            };
            new_cfg.sanitize();
            let old_cfg = engine.current_config().await;
            let webhook = p
                .get("webhookUrl")
                .and_then(Value::as_str)
                .map(|s| s.to_string());
            let new_mode = RunMode::parse_lossy(&new_cfg.mode).as_str().to_string();
            let mode_changed = new_mode != old_cfg.mode;

            if mode_changed || webhook.is_some() {
                engine.reinit_runtime(new_cfg, webhook.as_deref()).await;
            } else {
                // Hot-update runtime parameters (clears margin_ready on BinanceBroker if leverage changed, P1-03)
                let broker = engine.current_broker().await;
                broker.update_runtime_params(
                    new_cfg.leverage,
                    dec_from_f64(new_cfg.fee_rate),
                    dec_from_f64(new_cfg.slippage_rate),
                );
                *engine.config.write().await = new_cfg;
            }
            let snap = engine.publish_account_snapshot(true).await;
            BusReply::ok(cid, snap)
        }
        "UPDATE_WATCHLIST" => {
            let persisted = p["persisted"].as_bool().unwrap_or(false);
            let tags: Vec<WatchlistTagRecord> = p
                .get("tags")
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default();
            let items: Vec<WatchlistItemRecord> = p
                .get("items")
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default();
            let groups: Vec<WatchlistGroupRecord> = p
                .get("groups")
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default();
            if !persisted {
                let clean_tags = match validate_watchlist_tags(tags) {
                    Ok(t) => t,
                    Err(e) => return BusReply::err(cid, "INVALID_WATCHLIST", e.to_string()),
                };
                let clean_groups = match validate_watchlist_groups(groups) {
                    Ok(g) => g,
                    Err(e) => return BusReply::err(cid, "INVALID_WATCHLIST", e.to_string()),
                };
                let _ = engine
                    .repo
                    .save_watchlist(&items, &clean_tags, &clean_groups)
                    .await;
            }
            engine.sync_watchlist_from_repo().await;
            let snap = engine.publish_account_snapshot(true).await;
            BusReply::ok(cid, snap)
        }
        "SUBSCRIBE_CHANNEL" => {
            let sym = p["symbol"].as_str().unwrap_or("");
            let interval = p["interval"].as_str().unwrap_or("15m");
            let market = p["market"].as_str().unwrap_or("futures");
            engine.subscribe_kline(market, sym, interval).await;
            BusReply::ok(cid, json!({}))
        }
        "UNSUBSCRIBE_CHANNEL" => {
            let sym = p["symbol"].as_str().unwrap_or("");
            let interval = p["interval"].as_str().unwrap_or("15m");
            let market = p["market"].as_str().unwrap_or("futures");
            engine.unsubscribe_kline(market, sym, interval).await;
            BusReply::ok(cid, json!({}))
        }
        "ACTIVATE_PROFILE" => {
            let profile_id = p["profileId"].as_str().unwrap_or("").trim();
            if profile_id.is_empty() {
                let strat = p["strategy"].as_str().unwrap_or("s1_donchian");
                if strat.starts_with("s2") {
                    engine.set_active_s2_params(S2Params::default()).await;
                    return BusReply::ok(cid, json!({"activeProfileId": "", "timeframe": "15m"}));
                }
                engine
                    .set_active_s1_params(S1Params::default(), "1h".to_string(), None)
                    .await;
                return BusReply::ok(cid, json!({"activeProfileId": "", "timeframe": "1h"}));
            }
            match engine.activate_verified_profile(profile_id).await {
                Ok(tf) => {
                    BusReply::ok(cid, json!({"activeProfileId": profile_id, "timeframe": tf}))
                }
                Err((code, msg)) => BusReply::err(cid, code, msg),
            }
        }
        "RESET_DRIFT" => {
            let drift = engine.drift_monitor.read().await.clone();
            let st = drift.reset().await;
            BusReply::ok(
                cid,
                serde_json::to_value(st)
                    .unwrap_or_else(|_| json!({"level": "NORMAL", "riskScale": 1.0})),
            )
        }
        "RESET_PAPER" => {
            let broker = engine.current_broker().await;
            if broker.mode() != "PAPER" {
                return BusReply::err(cid, "UNKNOWN_CMD", "仅模拟盘支持重置");
            }
            let cfg = engine.current_config().await;
            let _ = engine
                .repo
                .reset_paper_ledger(dec_from_f64(cfg.paper_initial_usdt))
                .await;
            engine.set_running(false).await;
            let rs = RiskState {
                peak_equity: cfg.paper_initial_usdt,
                daily_start_equity: cfg.paper_initial_usdt,
                daily_utc_date: chrono::Utc::now().format("%Y-%m-%d").to_string(),
                ..RiskState::default()
            };
            *engine.risk_state.write().await = rs;
            engine.cooldowns.write().await.clear();
            let snap = engine.publish_account_snapshot(true).await;
            BusReply::ok(cid, snap)
        }
        other => BusReply::err(cid, "UNKNOWN_CMD", format!("未知控制指令: {other}")),
    }
}

pub fn make_log_event(level: &str, category: &str, symbol: &str, message: &str) -> Value {
    json!({
        "id": uuid::Uuid::new_v4().simple().to_string(),
        "ts": now_ms(),
        "level": level,
        "category": category,
        "symbol": symbol,
        "message": message,
    })
}
