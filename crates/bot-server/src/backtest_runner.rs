use crate::error::{ApiResult, AppError};
use crate::state::AppState;
use bot_bus::PUB_BACKTEST;
use bot_core::{
    simulate_s1_backtest, simulate_s2_backtest, FundingPoint, OiPoint, RatioPoint, S1Params,
    S2Params,
};
use bot_domain::config::{normalize_market, timeframe_ms, to_binance_symbol};
use bot_domain::dto::{
    BacktestRunRequest, BacktestStrategyMeta, KLineBar, MultiSymbolBacktestRequest, StrategyTermDto,
};
use bot_storage::now_ms;
use rayon::prelude::*;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use uuid::Uuid;

pub fn backtest_strategies_meta() -> Vec<BacktestStrategyMeta> {
    vec![
        BacktestStrategyMeta {
            id: "s1_donchian".to_string(),
            name: "顺势突破追踪".to_string(),
            timeframe: "1h".to_string(),
            markets: vec!["futures".to_string(), "spot".to_string()],
            summary: "基于 EMA200 趋势过滤 + Donchian 通道突破 + ADX/放量确认 + ATR 双追踪止损"
                .to_string(),
            params_schema: vec![
                json!({"key": "dcEntryPeriod", "label": "突破入场周期", "default": 20}),
                json!({"key": "adxThreshold", "label": "ADX 过滤阈值", "default": 20.0}),
                json!({"key": "initSlAtrMult", "label": "初始止损 ATR 倍数", "default": 2.0}),
                json!({"key": "trailingAtrMult", "label": "追踪止盈 ATR 倍数", "default": 2.5}),
            ],
            terms: vec![
                StrategyTermDto {
                    term: "Donchian".to_string(),
                    desc: "前 N 根高低点突破通道（不含当根防前视）".to_string(),
                },
                StrategyTermDto {
                    term: "以损定仓".to_string(),
                    desc: "按净值百分比风险预算与含滑点止损距反算名义仓位".to_string(),
                },
            ],
        },
        BacktestStrategyMeta {
            id: "s2_oi_funding".to_string(),
            name: "主力资金异动".to_string(),
            timeframe: "15m".to_string(),
            markets: vec!["futures".to_string()],
            summary: "结合 5m 持仓量(OI)、主动买卖比与资金费率捕捉轧空做多(2A)与撤退做空(2B)"
                .to_string(),
            params_schema: vec![
                json!({"key": "s2aOi15mMinPct", "label": "2A 15m OI 增幅%", "default": 5.0}),
                json!({"key": "s2bChange24hMinPct", "label": "2B 24h 涨幅门槛%", "default": 25.0}),
            ],
            terms: vec![
                StrategyTermDto {
                    term: "OI".to_string(),
                    desc: "永续合约总持仓价值（Open Interest Value）".to_string(),
                },
                StrategyTermDto {
                    term: "Taker Ratio".to_string(),
                    desc: "主动买入/主动卖出成交额比值".to_string(),
                },
            ],
        },
    ]
}

fn build_result_payload(
    run_id: &str,
    job_id: &str,
    req_json: &Value,
    klines: Vec<bot_domain::dto::KLineBar>,
    out: bot_core::BacktestOutput,
) -> Value {
    let mut peak = out.summary.initial_usdt;
    let mut drawdown_curve = Vec::with_capacity(out.equity_curve.len());
    let mut equity_curve = Vec::with_capacity(out.equity_curve.len());
    for pt in &out.equity_curve {
        peak = peak.max(pt.equity);
        let dd = if peak > 0.0 {
            ((peak - pt.equity) / peak * 100.0 * 100.0).round() / 100.0
        } else {
            0.0
        };
        drawdown_curve.push(json!({"ts": pt.ts, "time": pt.time, "drawdownPct": dd}));
        equity_curve.push(json!({"ts": pt.ts, "time": pt.time, "equity": pt.equity}));
    }

    let markers: Vec<Value> = out
        .trades
        .iter()
        .map(|t| {
            json!({
                "ts": t.ts,
                "side": t.side,
                "price": t.price,
                "quantity": t.amount,
                "pnl": t.pnl,
                "reason": t.reason,
            })
        })
        .collect();

    let metrics = json!({
        "initialUsdt": out.summary.initial_usdt,
        "finalEquity": out.summary.final_equity,
        "totalReturnPct": out.summary.total_return_pct,
        "annualizedReturnPct": out.summary.total_return_pct,
        "buyAndHoldPct": out.summary.buy_and_hold_pct,
        "maxDrawdownPct": out.summary.max_drawdown_pct,
        "sharpeRatio": 0.0,
        "sortinoRatio": 0.0,
        "winRatePct": out.summary.win_rate_pct,
        "profitFactor": out.summary.profit_factor,
        "maxConsecutiveLosses": out.summary.max_consecutive_losses,
        "tradeCount": out.summary.trade_count,
        "closedTrades": out.summary.closed_trades,
        "winTrades": out.summary.win_trades,
        "lossTrades": out.summary.loss_trades,
        "totalFees": out.summary.total_fees,
        "slippageLoss": out.exact_slippage_loss.unwrap_or(0.0),
        "fundingPnl": out.summary.funding_pnl,
        "barCount": out.summary.bar_count,
        "startTime": out.summary.start_time,
        "endTime": out.summary.end_time,
        "oiPoints": out.summary.oi_points,
        "ratioPoints": out.summary.ratio_points,
    });

    json!({
        "runId": run_id,
        "jobId": job_id,
        "status": "DONE",
        "config": req_json,
        "metrics": metrics,
        "klines": klines,
        "markers": markers,
        "equityCurve": equity_curve,
        "drawdownCurve": drawdown_curve,
        "monthlyReturns": [],
        "pnlDistribution": [],
        "holdingScatter": [],
        "trades": out.trades,
        "note": out.summary.note,
        "createdAtTs": now_ms(),
    })
}

pub async fn run_backtest_request(state: AppState, req: BacktestRunRequest) -> ApiResult<Value> {
    let symbol = to_binance_symbol(&req.symbol);
    let market = normalize_market(&req.market).to_string();
    let step_ms = timeframe_ms(&req.timeframe).ok_or_else(|| {
        AppError::bad_request(
            "INVALID_BACKTEST_PARAMS",
            format!("不支持的周期: {}", req.timeframe),
        )
    })?;
    if req.initial_usdt < 10.0 {
        return Err(AppError::bad_request(
            "INVALID_BACKTEST_PARAMS",
            "初始资金不能低于 10 USDT",
        ));
    }

    let mut cfg = state.engine.current_config().await;
    if let Some(v) = req.fee_rate {
        cfg.fee_rate = v.clamp(0.0, 0.02);
    }
    if let Some(v) = req.slippage_rate {
        cfg.slippage_rate = v.clamp(0.0, 0.02);
    }
    if let Some(v) = req.leverage {
        cfg.leverage = v.clamp(1, 10);
    }
    if let Some(v) = req.risk_per_trade_pct {
        cfg.risk_per_trade_pct = v.clamp(0.2, 10.0);
    }
    if let Some(v) = req.max_notional_equity_ratio {
        cfg.max_notional_equity_ratio = v.clamp(0.1, 3.0);
    }
    if let Some(v) = req.daily_max_loss_pct {
        cfg.daily_max_loss_pct = v.clamp(1.0, 30.0);
    }
    if let Some(v) = req.max_drawdown_pct {
        cfg.max_drawdown_pct = v.clamp(5.0, 60.0);
    }

    let run_id = format!("bt_{}", &Uuid::new_v4().simple().to_string()[..12]);
    let job_id = format!("job_{}", &Uuid::new_v4().simple().to_string()[..10]);
    let cancel_flag = Arc::new(AtomicBool::new(false));
    state
        .backtest_cancels
        .insert(job_id.clone(), cancel_flag.clone());

    let req_json = serde_json::to_value(&req).unwrap_or_else(|_| json!({}));

    let exec_fn = async move {
        let _permit = state
            .backtest_sem
            .acquire()
            .await
            .map_err(|_| AppError::internal("回测信号量关闭"))?;
        state
            .bus
            .publish(
                PUB_BACKTEST,
                json!({"jobId": job_id, "progress": 5, "stage": "读取历史行情", "status": "RUNNING"}),
            )
            .await;

        let now = now_ms();
        let end_ms = req.end_ts.unwrap_or(now);
        let warmup_ms = 220 * step_ms;
        let eval_span = (req.days as i64).max(2) * 86_400_000;
        let load_start = req
            .start_ts
            .map(|s| s - warmup_ms)
            .unwrap_or(end_ms - eval_span - warmup_ms);

        let store = state.market_store.clone();
        let sym_c = symbol.clone();
        let tf_c = req.timeframe.clone();
        let mkt_c = market.clone();
        let mut candles = tokio::task::spawn_blocking(move || {
            store.load_klines(&sym_c, &tf_c, load_start, end_ms, &mkt_c)
        })
        .await
        .map_err(|e| AppError::internal(e.to_string()))?
        .unwrap_or_default();

        if candles.len() < 220 {
            // Fall back to REST fetch for live convenience
            let rest = state.rest.read().await.clone();
            if let Ok(fetched) = rest
                .fetch_klines(
                    &symbol,
                    &req.timeframe,
                    req.limit.clamp(220, 1500),
                    &market,
                    None,
                    None,
                )
                .await
            {
                candles = fetched;
            }
        }
        if candles.is_empty() {
            return Err(AppError::bad_request(
                "INVALID_BACKTEST_PARAMS",
                "暂无可用历史 K 线数据",
            ));
        }

        let store2 = state.market_store.clone();
        let sym_d = symbol.clone();
        let (oi_raw, ratio_raw, fund_raw) = tokio::task::spawn_blocking(move || {
            store2.load_derivatives(&sym_d, load_start, end_ms)
        })
        .await
        .map_err(|e| AppError::internal(e.to_string()))?
        .unwrap_or_default();

        let funding: Vec<FundingPoint> = fund_raw
            .into_iter()
            .map(|r| FundingPoint {
                ts: r.ts,
                rate: r.rate,
            })
            .collect();
        let oi: Vec<OiPoint> = oi_raw
            .into_iter()
            .map(|r| OiPoint {
                ts: r.ts,
                value: r.value,
            })
            .collect();
        let ratio: Vec<RatioPoint> = ratio_raw
            .into_iter()
            .map(|r| RatioPoint {
                ts: r.ts,
                ratio: r.ratio,
            })
            .collect();

        let eval_start = req.start_ts;
        let is_s2 = req.strategy.starts_with("s2");
        let pool = state.rayon_pool.clone();
        let cfg_c = cfg.clone();
        let sym_sim = symbol.clone();
        let tf_sim = req.timeframe.clone();
        let mkt_sim = market.clone();
        let strat_sim = req.strategy.clone();
        let candles_sim = candles.clone();
        let s1p = req
            .s1_params
            .as_ref()
            .map(S1Params::from_dto)
            .unwrap_or_default();
        let s2p = req
            .s2_params
            .as_ref()
            .map(S2Params::from_dto)
            .unwrap_or_default();
        let flag_c = cancel_flag.clone();
        let (tx, rx) = tokio::sync::oneshot::channel();
        let init_usdt = req.initial_usdt;
        let en_dd = req.enable_drawdown_guard;
        let short_block = req.short_funding_block_pct / 100.0;
        let en_short = req.enable_short;
        let sub_s2 = if req.enable_2a && req.enable_2b {
            "s2_both".to_string()
        } else if req.enable_2a {
            "s2a_squeeze_long".to_string()
        } else {
            "s2b_exhaustion_short".to_string()
        };

        pool.spawn(move || {
            let res = catch_unwind(AssertUnwindSafe(|| {
                if is_s2 {
                    simulate_s2_backtest(
                        &candles_sim,
                        &oi,
                        &ratio,
                        &funding,
                        &sym_sim,
                        &sub_s2,
                        init_usdt,
                        &cfg_c,
                        &tf_sim,
                        en_dd,
                        short_block,
                        &s2p,
                        Some(&flag_c),
                        None,
                    )
                } else {
                    simulate_s1_backtest(
                        &candles_sim,
                        &sym_sim,
                        &tf_sim,
                        init_usdt,
                        &cfg_c,
                        en_short,
                        &funding,
                        &mkt_sim,
                        en_dd,
                        short_block,
                        &s1p,
                        "next_open",
                        eval_start,
                        None,
                        None,
                        Some(&flag_c),
                        None,
                    )
                }
            }));
            let out = match res {
                Ok(r) => r,
                Err(_) => Err(format!("策略 {strat_sim} 回测执行异常")),
            };
            let _ = tx.send(out);
        });

        let bt_res = rx
            .await
            .map_err(|_| AppError::internal("回测工作线程中断"))?;
        match bt_res {
            Ok(out) => {
                let payload = build_result_payload(&run_id, &job_id, &req_json, candles, out);
                let _ = state
                    .repo
                    .save_backtest_run(
                        &run_id,
                        &req.strategy,
                        &symbol,
                        &market,
                        &req.timeframe,
                        &req_json,
                        &payload["metrics"],
                        &payload,
                    )
                    .await;
                state
                    .bus
                    .publish(
                        PUB_BACKTEST,
                        json!({"jobId": job_id, "progress": 100, "stage": "完成", "status": "DONE"}),
                    )
                    .await;
                state.backtest_cancels.remove(&job_id);
                Ok(payload)
            }
            Err(err_msg) => {
                // P1-08: Always broadcast FAILED/CANCELED status so UI stops spinning
                let st = if err_msg == "BACKTEST_CANCELED" {
                    "CANCELED"
                } else {
                    "FAILED"
                };
                state
                    .bus
                    .publish(
                        PUB_BACKTEST,
                        json!({"jobId": job_id, "progress": 100, "stage": err_msg, "status": st}),
                    )
                    .await;
                state.backtest_cancels.remove(&job_id);
                Err(AppError::bad_request("BACKTEST_FAILED", err_msg))
            }
        }
    };

    exec_fn.await
}

pub async fn run_multi_symbol_backtest(
    state: AppState,
    req: MultiSymbolBacktestRequest,
) -> ApiResult<Value> {
    let is_s2 = req.strategy.starts_with("s2");
    let market = if is_s2 {
        "futures".to_string()
    } else {
        normalize_market(&req.market).to_string()
    };
    let step_ms = timeframe_ms(&req.timeframe).ok_or_else(|| {
        AppError::bad_request(
            "INVALID_BACKTEST_PARAMS",
            format!("不支持的周期: {}", req.timeframe),
        )
    })?;
    if req.initial_usdt < 10.0 {
        return Err(AppError::bad_request(
            "INVALID_BACKTEST_PARAMS",
            "初始资金不能低于 10 USDT",
        ));
    }

    let mut seen = HashSet::new();
    let mut symbols = Vec::new();
    for raw in &req.symbols {
        let sym = to_binance_symbol(raw);
        if sym.len() >= 5 && sym.ends_with("USDT") && seen.insert(sym.clone()) {
            symbols.push(sym);
            if symbols.len() >= 20 {
                break;
            }
        }
    }
    if symbols.is_empty() {
        return Err(AppError::bad_request(
            "INVALID_BACKTEST_PARAMS",
            "请至少选择 1 个有效 USDT 交易对",
        ));
    }

    let mut cfg = state.engine.current_config().await;
    if let Some(v) = req.fee_rate {
        cfg.fee_rate = v.clamp(0.0, 0.02);
    }
    if let Some(v) = req.slippage_rate {
        cfg.slippage_rate = v.clamp(0.0, 0.02);
    }
    if let Some(v) = req.leverage {
        cfg.leverage = v.clamp(1, 10);
    }
    if let Some(v) = req.risk_per_trade_pct {
        cfg.risk_per_trade_pct = v.clamp(0.2, 10.0);
    }
    if let Some(v) = req.max_notional_equity_ratio {
        cfg.max_notional_equity_ratio = v.clamp(0.1, 3.0);
    }
    if let Some(v) = req.daily_max_loss_pct {
        cfg.daily_max_loss_pct = v.clamp(1.0, 30.0);
    }
    if let Some(v) = req.max_drawdown_pct {
        cfg.max_drawdown_pct = v.clamp(5.0, 60.0);
    }

    let _permit = state
        .backtest_sem
        .acquire()
        .await
        .map_err(|_| AppError::internal("回测信号量关闭"))?;

    let now = now_ms();
    let end_ms = req.end_ts.unwrap_or(now);
    let eval_span = (req.days as i64).max(2) * 86_400_000;
    let eval_start = req.start_ts.unwrap_or(end_ms - eval_span);
    let warmup_ms = if is_s2 {
        ((86_400_000 / step_ms.max(60_000)).max(24) + 32) * step_ms
    } else {
        220 * step_ms
    };
    let load_start = eval_start - warmup_ms;
    let expected_bars = ((end_ms - load_start) / step_ms).max(1) as usize;
    let rest = state.rest.read().await.clone();
    let proxy = state.env.read().await.effective_proxy();

    struct SymDataset {
        symbol: String,
        candles: Vec<KLineBar>,
        oi: Vec<OiPoint>,
        ratio: Vec<RatioPoint>,
        funding: Vec<FundingPoint>,
    }

    let mut datasets = Vec::with_capacity(symbols.len());
    let mut failed_items = Vec::new();
    for sym in symbols {
        let store_k = state.market_store.clone();
        let sym_k = sym.clone();
        let tf_k = req.timeframe.clone();
        let mkt_k = market.clone();
        let mut candles = tokio::task::spawn_blocking(move || {
            store_k.load_klines(&sym_k, &tf_k, load_start, end_ms, &mkt_k)
        })
        .await
        .map_err(|e| AppError::internal(e.to_string()))?
        .unwrap_or_default();

        if candles.len() < (expected_bars * 6 / 10).min(1500).max(220) {
            let mut cursor = load_start;
            let mut fetched = Vec::new();
            for _ in 0..4 {
                if cursor >= end_ms {
                    break;
                }
                let Ok(bars) = rest
                    .fetch_klines(
                        &sym,
                        &req.timeframe,
                        1500,
                        &market,
                        Some(cursor),
                        Some(end_ms),
                    )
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
                let store_w = state.market_store.clone();
                let sym_w = sym.clone();
                let tf_w = req.timeframe.clone();
                let mkt_w = market.clone();
                let _ = tokio::task::spawn_blocking(move || {
                    store_w.write_klines(&sym_w, &tf_w, &mkt_w, &fetched)
                })
                .await;
                let store_r = state.market_store.clone();
                let sym_r = sym.clone();
                let tf_r = req.timeframe.clone();
                let mkt_r = market.clone();
                candles = tokio::task::spawn_blocking(move || {
                    store_r.load_klines(&sym_r, &tf_r, load_start, end_ms, &mkt_r)
                })
                .await
                .map_err(|e| AppError::internal(e.to_string()))?
                .unwrap_or_default();
            }
        }
        if candles.len() < 80 {
            failed_items.push(json!({
                "symbol": sym,
                "ok": false,
                "error": format!("可用 K 线不足（{} 根）", candles.len()),
            }));
            continue;
        }

        let store_d = state.market_store.clone();
        let sym_d = sym.clone();
        let (mut oi_raw, mut ratio_raw, fund_raw) = tokio::task::spawn_blocking(move || {
            store_d.load_derivatives(&sym_d, load_start, end_ms)
        })
        .await
        .map_err(|e| AppError::internal(e.to_string()))?
        .unwrap_or_default();

        if is_s2 && (oi_raw.len() < 20 || ratio_raw.len() < 20) {
            let sync_days = (req.days as i64).clamp(7, 90);
            let _ = state
                .market_store
                .sync_binance_vision_metrics(&sym, load_start, end_ms, proxy.as_deref(), sync_days)
                .await;
            let store_d2 = state.market_store.clone();
            let sym_d2 = sym.clone();
            if let Ok(Ok((oi2, rat2, _))) = tokio::task::spawn_blocking(move || {
                store_d2.load_derivatives(&sym_d2, load_start, end_ms)
            })
            .await
            {
                oi_raw = oi2;
                ratio_raw = rat2;
            }
        }

        datasets.push(SymDataset {
            symbol: sym,
            candles,
            oi: oi_raw
                .into_iter()
                .map(|r| OiPoint {
                    ts: r.ts,
                    value: r.value,
                })
                .collect(),
            ratio: ratio_raw
                .into_iter()
                .map(|r| RatioPoint {
                    ts: r.ts,
                    ratio: r.ratio,
                })
                .collect(),
            funding: fund_raw
                .into_iter()
                .map(|r| FundingPoint {
                    ts: r.ts,
                    rate: r.rate,
                })
                .collect(),
        });
    }

    let s1p = req
        .s1_params
        .as_ref()
        .map(S1Params::from_dto)
        .unwrap_or_default();
    let s2p = req
        .s2_params
        .as_ref()
        .map(S2Params::from_dto)
        .unwrap_or_default();
    let tf_sim = req.timeframe.clone();
    let mkt_sim = market.clone();
    let init_usdt = req.initial_usdt;
    let en_dd = req.enable_drawdown_guard;
    let short_block = req.short_funding_block_pct / 100.0;
    let en_short = req.enable_short;
    let sub_s2 = if req.enable_2a && req.enable_2b {
        "s2_both".to_string()
    } else if req.enable_2a {
        "s2a_squeeze_long".to_string()
    } else {
        "s2b_exhaustion_short".to_string()
    };
    let eval_start_opt = Some(eval_start);

    let (tx, rx) = tokio::sync::oneshot::channel();
    state.rayon_pool.spawn(move || {
        let out: Vec<Value> = datasets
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
                                &sub_s2,
                                init_usdt,
                                &cfg,
                                &tf_sim,
                                en_dd,
                                short_block,
                                &s2p,
                                None,
                                None,
                            )
                        } else {
                            simulate_s1_backtest(
                                &ds.candles,
                                &ds.symbol,
                                &tf_sim,
                                init_usdt,
                                &cfg,
                                en_short,
                                &ds.funding,
                                &mkt_sim,
                                en_dd,
                                short_block,
                                &s1p,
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
                        "finalEquity": bt.summary.final_equity,
                        "totalFees": bt.summary.total_fees,
                        "slippageLoss": bt.exact_slippage_loss.unwrap_or(0.0),
                    }),
                    Ok(Err(e)) => json!({"symbol": ds.symbol, "ok": false, "error": e}),
                    Err(_) => json!({"symbol": ds.symbol, "ok": false, "error": "回测执行异常"}),
                }
            })
            .collect();
        let _ = tx.send(out);
    });

    let mut items = rx
        .await
        .map_err(|_| AppError::internal("多币种回测工作线程中断"))?;
    items.extend(failed_items);
    items.sort_by(|a, b| {
        let a_ok = a["ok"].as_bool().unwrap_or(false);
        let b_ok = b["ok"].as_bool().unwrap_or(false);
        match (a_ok, b_ok) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            (true, true) => {
                let ra = a["totalReturnPct"].as_f64().unwrap_or(-9999.0);
                let rb = b["totalReturnPct"].as_f64().unwrap_or(-9999.0);
                rb.partial_cmp(&ra).unwrap_or(std::cmp::Ordering::Equal)
            }
            (false, false) => std::cmp::Ordering::Equal,
        }
    });

    let ok_items: Vec<&Value> = items
        .iter()
        .filter(|it| it["ok"].as_bool().unwrap_or(false))
        .collect();
    let cnt = ok_items.len();
    let round2 = |v: f64| (v * 100.0).round() / 100.0;
    let (profitable_cnt, avg_ret, avg_dd, avg_wr, total_trades) = if cnt > 0 {
        let prof = ok_items
            .iter()
            .filter(|it| it["totalReturnPct"].as_f64().unwrap_or(0.0) > 0.0)
            .count();
        let sum_ret: f64 = ok_items
            .iter()
            .map(|it| it["totalReturnPct"].as_f64().unwrap_or(0.0))
            .sum();
        let sum_dd: f64 = ok_items
            .iter()
            .map(|it| it["maxDrawdownPct"].as_f64().unwrap_or(0.0))
            .sum();
        let sum_wr: f64 = ok_items
            .iter()
            .map(|it| it["winRatePct"].as_f64().unwrap_or(0.0))
            .sum();
        let tot_tr: usize = ok_items
            .iter()
            .map(|it| it["tradeCount"].as_u64().unwrap_or(0) as usize)
            .sum();
        (
            prof,
            round2(sum_ret / cnt as f64),
            round2(sum_dd / cnt as f64),
            round2(sum_wr / cnt as f64),
            tot_tr,
        )
    } else {
        (0, 0.0, 0.0, 0.0, 0)
    };

    Ok(json!({
        "strategy": req.strategy,
        "market": market,
        "timeframe": req.timeframe,
        "days": req.days,
        "initialUsdt": req.initial_usdt,
        "items": items,
        "summary": {
            "symbolCount": cnt,
            "profitableCount": profitable_cnt,
            "avgReturnPct": avg_ret,
            "avgMaxDrawdownPct": avg_dd,
            "avgWinRatePct": avg_wr,
            "totalTrades": total_trades,
        }
    }))
}
