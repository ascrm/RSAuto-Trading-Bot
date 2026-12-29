use crate::ai_advisor::AiOptimizerAdvisor;
use crate::portfolio_sim::{build_wfa_folds, run_wfa_evaluation, SymbolIndicatorCache};
use crate::profiles::StrategyProfileStore;
use crate::scoring::{
    compute_plateau_score, compute_single_utility, evaluate_hard_gate, evaluate_promotion_gate,
    generate_neighbors, NeighborEval, MIN_OOS_T_STAT,
};
use crate::search::{
    apply_search_space_override, build_initial_s1_space, build_s1_params, default_s1_param_map,
    discrete_values, param_key, sample_candidates, space_is_converged, space_to_json, ParamSpec,
};
use crate::vault::{check_and_seal_holdout, SplitSpec, VaultSealedMarketReader};
use bot_bus::{BusAdapter, PUB_OPTIMIZER};
use bot_core::S1Params;
use bot_domain::config::{
    timeframe_ms, to_binance_symbol, BotConfig, EnvSettings, DEFAULT_S1_POOL,
};
use bot_domain::dto::CreateOptimizerSessionRequest;
use bot_domain::error::{BotError, BotResult};
use bot_exchange::BinanceRestClient;
use bot_storage::{now_ms, MarketDataStore, SqliteRepository};
use chrono::Utc;
use dashmap::DashMap;
use rayon::prelude::*;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::sync::{RwLock, Semaphore};
use tracing::{info, warn};
use uuid::Uuid;

#[derive(Clone)]
pub struct OptimizerOrchestrator {
    repo: SqliteRepository,
    store: MarketDataStore,
    bus: Arc<dyn BusAdapter>,
    profiles: Arc<StrategyProfileStore>,
    pool: Arc<rayon::ThreadPool>,
    env: Arc<RwLock<EnvSettings>>,
    rest: Arc<RwLock<Arc<BinanceRestClient>>>,
    session_sem: Arc<Semaphore>,
    cancel_flags: Arc<DashMap<String, Arc<AtomicBool>>>,
    live_progress: Arc<DashMap<String, Value>>,
}

impl OptimizerOrchestrator {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        repo: SqliteRepository,
        store: MarketDataStore,
        bus: Arc<dyn BusAdapter>,
        profiles: Arc<StrategyProfileStore>,
        pool: Arc<rayon::ThreadPool>,
        env: Arc<RwLock<EnvSettings>>,
        rest: Arc<RwLock<Arc<BinanceRestClient>>>,
    ) -> Self {
        Self {
            repo,
            store,
            bus,
            profiles,
            pool,
            env,
            rest,
            session_sem: Arc::new(Semaphore::new(1)),
            cancel_flags: Arc::new(DashMap::new()),
            live_progress: Arc::new(DashMap::new()),
        }
    }

    pub fn live_progress(&self, session_id: &str) -> Option<Value> {
        self.live_progress.get(session_id).map(|v| v.clone())
    }

    pub fn cancel_session(&self, session_id: &str) -> bool {
        if let Some(flag) = self.cancel_flags.get(session_id) {
            flag.store(true, Ordering::Relaxed);
            return true;
        }
        false
    }

    pub fn cancel_all(&self) {
        for e in self.cancel_flags.iter() {
            e.value().store(true, Ordering::Relaxed);
        }
    }

    pub async fn start_session(
        &self,
        req: CreateOptimizerSessionRequest,
        runtime_cfg: &BotConfig,
    ) -> BotResult<Value> {
        if req.strategy != "s1_donchian" {
            return Err(BotError::bad_request(
                "INVALID_OPTIMIZER_PARAMS",
                "当前优化器仅支持 s1_donchian 策略",
            ));
        }
        if req.timeframe != "1h" && req.timeframe != "4h" {
            return Err(BotError::bad_request(
                "INVALID_OPTIMIZER_PARAMS",
                "S1 优化器仅支持 1h 或 4h 周期",
            ));
        }
        let step_ms = timeframe_ms(&req.timeframe).unwrap_or(3_600_000);
        let raw_syms = req.symbols.unwrap_or_else(|| {
            if runtime_cfg.s1_pool.len() >= 3 {
                runtime_cfg.s1_pool.iter().take(8).cloned().collect()
            } else {
                DEFAULT_S1_POOL
                    .iter()
                    .take(8)
                    .map(|s| (*s).to_string())
                    .collect()
            }
        });
        let mut symbols: Vec<String> = raw_syms.iter().map(|s| to_binance_symbol(s)).collect();
        symbols.sort();
        symbols.dedup();
        if symbols.len() < 3 {
            return Err(BotError::bad_request(
                "INVALID_OPTIMIZER_PARAMS",
                "多币种组合优化至少需要 3 个币种",
            ));
        }

        let base_space = build_initial_s1_space();
        let init_space = if let Some(ov) = &req.search_space_override {
            let conv: HashMap<String, (f64, f64)> = ov
                .iter()
                .map(|(k, v)| (k.clone(), (v.min, v.max)))
                .collect();
            apply_search_space_override(&base_space, &conv)
                .map_err(|e| BotError::bad_request("INVALID_OPTIMIZER_PARAMS", e.to_string()))?
        } else {
            base_space
        };

        let lookback = req.lookback_months.clamp(6, 24) as i64;
        let max_rounds = req.max_rounds.clamp(1, 5);
        let trials_per_round = req.trials_per_round.clamp(8, 60);
        let is_days = req.is_days.clamp(30, 180);
        let oos_days = req.oos_days.clamp(14, 60);
        let embargo_days = req.embargo_days.clamp(0, 14);
        let min_oos_trades = req.min_oos_trades.clamp(20, 200);
        let initial_usdt = req.initial_usdt.clamp(100.0, 100_000.0);

        let now = now_ms();
        let end_ms = (now / step_ms) * step_ms - step_ms;
        let start_ms = end_ms - lookback * 30 * 86_400_000;
        let spec = SplitSpec::split(
            &req.strategy,
            &req.timeframe,
            &symbols,
            start_ms,
            end_ms,
            0.20,
            210,
        )
        .map_err(|e| BotError::bad_request("INVALID_OPTIMIZER_PARAMS", e.to_string()))?;

        let ts_tag = Utc::now().format("%Y%m%d_%H%M%S").to_string();
        let sid = format!("opt_{ts_tag}_{}", &Uuid::new_v4().simple().to_string()[..6]);

        check_and_seal_holdout(&self.repo, &sid, &spec)
            .await
            .map_err(|e| BotError::bad_request("INVALID_OPTIMIZER_PARAMS", e.to_string()))?;

        let cfg_json = json!({
            "strategy": req.strategy,
            "timeframe": req.timeframe,
            "symbols": symbols,
            "lookbackMonths": lookback,
            "maxRounds": max_rounds,
            "trialsPerRound": trials_per_round,
            "isDays": is_days,
            "oosDays": oos_days,
            "embargoDays": embargo_days,
            "minOosTrades": min_oos_trades,
            "useAi": req.use_ai,
            "enableShort": req.enable_short,
            "initialUsdt": initial_usdt,
            "searchSpace": space_to_json(&init_space),
        });
        self.repo
            .create_opt_session(
                &sid,
                &req.strategy,
                &req.timeframe,
                &symbols,
                &cfg_json,
                &spec.dataset_fingerprint,
                spec.start_ms,
                spec.dev_end_ms,
                spec.holdout_end_ms,
                max_rounds as i64,
            )
            .await?;

        if let Some(tid) = req.thread_id.as_deref().filter(|s| !s.trim().is_empty()) {
            let _ = self
                .repo
                .link_session_to_chat_thread(tid, &sid, true, "session_started", "")
                .await;
        }

        let cancel_flag = Arc::new(AtomicBool::new(false));
        self.cancel_flags.insert(sid.clone(), cancel_flag.clone());

        let me = self.clone();
        let sid_c = sid.clone();
        let spec_c = spec.clone();
        let cfg_c = runtime_cfg.clone();
        let init_sp_c = init_space.clone();
        tokio::spawn(async move {
            let _permit = me.session_sem.acquire().await;
            me.run_session_loop(
                &sid_c,
                &spec_c,
                &cfg_c,
                init_sp_c,
                max_rounds,
                trials_per_round,
                is_days,
                oos_days,
                embargo_days,
                min_oos_trades,
                req.use_ai,
                req.enable_short,
                initial_usdt,
                cancel_flag,
            )
            .await;
            me.cancel_flags.remove(&sid_c);
        });

        Ok(json!({
            "sessionId": sid,
            "status": "RUNNING",
            "datasetFingerprint": spec.dataset_fingerprint,
            "symbols": spec.symbols,
            "maxRounds": max_rounds,
            "searchSpace": space_to_json(&init_space),
        }))
    }

    #[allow(clippy::too_many_arguments)]
    async fn emit_progress(
        &self,
        sid: &str,
        status: &str,
        round_idx: u32,
        max_rounds: u32,
        progress: i64,
        stage: &str,
        best_score: Option<f64>,
        best_trial_id: &str,
    ) {
        let p = json!({
            "sessionId": sid,
            "status": status,
            "roundIndex": round_idx,
            "maxRounds": max_rounds,
            "progress": progress.clamp(0, 100),
            "stage": stage,
            "bestScore": best_score,
            "bestTrialId": best_trial_id,
            "ts": now_ms(),
        });
        if status == "RUNNING" {
            self.live_progress.insert(sid.to_string(), p.clone());
        } else {
            self.live_progress.remove(sid);
        }
        self.bus.publish(PUB_OPTIMIZER, p).await;
    }

    #[allow(clippy::too_many_arguments)]
    async fn run_session_loop(
        &self,
        sid: &str,
        spec: &SplitSpec,
        runtime_cfg: &BotConfig,
        mut current_space: BTreeMap<String, ParamSpec>,
        max_rounds: u32,
        trials_per_round: usize,
        is_days: u32,
        oos_days: u32,
        embargo_days: u32,
        min_oos_trades: usize,
        use_ai: bool,
        enable_short: bool,
        initial_usdt: f64,
        cancel_flag: Arc<AtomicBool>,
    ) {
        self.emit_progress(
            sid,
            "RUNNING",
            0,
            max_rounds,
            5,
            "加载本地行情缓存",
            None,
            "",
        )
        .await;

        let load_res = {
            let store = self.store.clone();
            let sp = spec.clone();
            tokio::task::spawn_blocking(move || {
                let reader = VaultSealedMarketReader::dev(&store, sp.dev_end_ms, sp.step_ms);
                let mut sym_candles = BTreeMap::new();
                let mut sym_funding = BTreeMap::new();
                let warmup_ms = sp.warmup_bars as i64 * sp.step_ms;
                for sym in &sp.symbols {
                    if let Ok(bars) = reader.load_klines(
                        sym,
                        &sp.timeframe,
                        sp.start_ms - warmup_ms,
                        sp.dev_end_ms,
                    ) {
                        if bars.len() >= 300 {
                            let f = reader
                                .load_funding_rates(sym, sp.start_ms - warmup_ms, sp.dev_end_ms)
                                .unwrap_or_default();
                            sym_candles.insert(sym.clone(), bars);
                            sym_funding.insert(sym.clone(), f);
                        }
                    }
                }
                (sym_candles, sym_funding)
            })
            .await
        };

        let (sym_candles, sym_funding) = match load_res {
            Ok(pair) => pair,
            Err(e) => {
                let _ = self
                    .repo
                    .update_opt_session(
                        sid,
                        Some("FAILED"),
                        None,
                        None,
                        None,
                        None,
                        None,
                        Some(&e.to_string()),
                    )
                    .await;
                return;
            }
        };

        if sym_candles.len() < 3 {
            let msg = format!(
                "可用历史币种不足 3 个（当前 {} 个），请先同步行情数据",
                sym_candles.len()
            );
            let _ = self
                .repo
                .update_opt_session(
                    sid,
                    Some("FAILED"),
                    None,
                    None,
                    None,
                    None,
                    None,
                    Some(&msg),
                )
                .await;
            self.emit_progress(sid, "FAILED", 0, max_rounds, 100, &msg, None, "")
                .await;
            return;
        }

        let folds = build_wfa_folds(
            spec.start_ms,
            spec.dev_end_ms,
            is_days,
            oos_days,
            oos_days,
            embargo_days,
            210 * spec.step_ms,
        );
        if folds.is_empty() {
            let msg = "WFA 滚动窗口为空，请拉长回溯期或缩短 IS/OOS 天数";
            let _ = self
                .repo
                .update_opt_session(sid, Some("FAILED"), None, None, None, None, None, Some(msg))
                .await;
            return;
        }

        let dc_periods: Vec<usize> = discrete_values(&current_space["dc_entry_period"])
            .into_iter()
            .map(|v| v.round() as usize)
            .collect();
        let cache = Arc::new(SymbolIndicatorCache::build(
            sym_candles,
            &sym_funding,
            &dc_periods,
            &S1Params::default(),
        ));

        let env_s = self.env.read().await.clone();
        let advisor = AiOptimizerAdvisor::from_env(&env_s);
        let mut past_trials: Vec<(BTreeMap<String, f64>, f64)> = Vec::new();
        let mut global_best: Option<Value> = None;
        let mut prev_best_score: Option<f64> = None;
        let mut stagnant_rounds = 0_u32;

        for r_idx in 0..max_rounds {
            if cancel_flag.load(Ordering::Relaxed) {
                let _ = self
                    .repo
                    .update_opt_session(
                        sid,
                        Some("CANCELED"),
                        Some(r_idx as i64),
                        None,
                        None,
                        None,
                        None,
                        Some("用户取消"),
                    )
                    .await;
                self.emit_progress(sid, "CANCELED", r_idx, max_rounds, 100, "已取消", None, "")
                    .await;
                return;
            }

            let pct_base = 18 + (r_idx as i64 * 65 / max_rounds.max(1) as i64);
            self.emit_progress(
                sid,
                "RUNNING",
                r_idx,
                max_rounds,
                pct_base,
                &format!("Round {}/{max_rounds} 并行评估候选中", r_idx + 1),
                global_best
                    .as_ref()
                    .and_then(|v| v["compositeScore"].as_f64()),
                global_best
                    .as_ref()
                    .and_then(|v| v["trialId"].as_str())
                    .unwrap_or(""),
            )
            .await;

            let mut cands = sample_candidates(
                &current_space,
                trials_per_round,
                100 + (r_idx as u64) * 31,
                &past_trials,
            );
            if r_idx == 0 {
                let def = default_s1_param_map();
                let dk = param_key(&def);
                if !cands.iter().any(|c| param_key(c) == dk) {
                    cands.insert(0, def);
                }
            }

            // Evaluate candidates in parallel on Rayon pool with panic isolation
            let pool = self.pool.clone();
            let cache_c = cache.clone();
            let folds_c = folds.clone();
            let cfg_c = runtime_cfg.clone();
            let tf_c = spec.timeframe.clone();
            let sid_c = sid.to_string();
            let cancel_c = cancel_flag.clone();
            let (tx, rx) = tokio::sync::oneshot::channel();
            let cands_c = cands.clone();

            pool.spawn(move || {
                type TrialEvalTuple = (usize, Value, f64, Vec<Value>, Vec<Value>, Vec<Value>);
                let results: Vec<Option<TrialEvalTuple>> = cands_c
                    .par_iter()
                    .enumerate()
                    .map(|(c_idx, pmap)| {
                        if cancel_c.load(Ordering::Relaxed) {
                            return None;
                        }
                        let tid = format!("{sid_c}_r{r_idx}_t{c_idx:03}");
                        let params = build_s1_params(pmap);
                        let res = catch_unwind(AssertUnwindSafe(|| {
                            let wfa = run_wfa_evaluation(
                                &cache_c,
                                &folds_c,
                                &params,
                                &cfg_c,
                                initial_usdt,
                                &tf_c,
                                enable_short,
                                &tid,
                                true,
                                Some(&cancel_c),
                            );
                            let (gate_ok, reject_reasons) = evaluate_hard_gate(
                                &wfa.is_metrics,
                                &wfa.oos_metrics,
                                &wfa.stress,
                                min_oos_trades,
                                MIN_OOS_T_STAT,
                            );
                            let s_score = compute_single_utility(
                                &wfa.is_metrics,
                                &wfa.oos_metrics,
                                &wfa.stress,
                                min_oos_trades,
                                true,
                            );
                            let s_no2x = compute_single_utility(
                                &wfa.is_metrics,
                                &wfa.oos_metrics,
                                &wfa.stress,
                                min_oos_trades,
                                false,
                            );
                            let kind = if r_idx == 0 && c_idx == 0 {
                                "BASELINE"
                            } else {
                                "SEARCH"
                            };
                            let trial = json!({
                                "trialId": tid,
                                "sessionId": sid_c,
                                "roundIndex": r_idx,
                                "trialKind": kind,
                                "parentTrialId": "",
                                "params": pmap,
                                "isMetrics": wfa.is_metrics,
                                "oosMetrics": wfa.oos_metrics,
                                "costBreakdown": wfa.cost_breakdown,
                                "stress": wfa.stress,
                                "regimeAttribution": wfa.regime_attribution,
                                "symbolBreakdown": wfa.symbol_breakdown,
                                "neighborhood": {},
                                "equityCurve": wfa.equity_curve,
                                "singleScore": s_score,
                                "plateauScore": Value::Null,
                                "compositeScore": s_score,
                                "passedHardGate": gate_ok,
                                "rejectReasons": reject_reasons,
                            });
                            (
                                c_idx,
                                trial,
                                s_no2x,
                                wfa.folds,
                                wfa.oos_trades,
                                wfa.independent_oos_trades,
                            )
                        }));
                        res.ok()
                    })
                    .collect();
                let _ = tx.send(results);
            });

            type TrialEvalTuple = (usize, Value, f64, Vec<Value>, Vec<Value>, Vec<Value>);
            let mut evaluated: Vec<TrialEvalTuple> = match rx.await {
                Ok(v) => v.into_iter().flatten().collect(),
                Err(_) => Vec::new(),
            };
            if evaluated.is_empty() {
                break;
            }

            // Rank & inspect Top-5 plateau neighborhoods
            evaluated.sort_by(|a, b| {
                let ga = a.1["passedHardGate"].as_bool().unwrap_or(false);
                let gb = b.1["passedHardGate"].as_bool().unwrap_or(false);
                gb.cmp(&ga).then_with(|| {
                    b.1["singleScore"]
                        .as_f64()
                        .unwrap_or(-9.0)
                        .partial_cmp(&a.1["singleScore"].as_f64().unwrap_or(-9.0))
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
            });

            let top_k = evaluated.len().min(5);
            let mut round_best_score = -999.0_f64;
            let mut round_best_trial: Option<Value> = None;

            for (k_idx, item) in evaluated.iter_mut().enumerate() {
                if k_idx < top_k && !cancel_flag.load(Ordering::Relaxed) {
                    let center_map: BTreeMap<String, f64> =
                        serde_json::from_value(item.1["params"].clone()).unwrap_or_default();
                    let nb_specs = generate_neighbors(
                        &center_map,
                        &current_space,
                        500 + (r_idx as u64) * 17 + k_idx as u64,
                        12,
                    );
                    let cache_n = cache.clone();
                    let folds_n = folds.clone();
                    let cfg_n = runtime_cfg.clone();
                    let tf_n = spec.timeframe.clone();
                    let cancel_n = cancel_flag.clone();
                    let (ntx, nrx) = tokio::sync::oneshot::channel();
                    self.pool.spawn(move || {
                        let nb_evals: Vec<NeighborEval> = nb_specs
                            .par_iter()
                            .filter_map(|ns| {
                                if cancel_n.load(Ordering::Relaxed) {
                                    return None;
                                }
                                let p = build_s1_params(&ns.params);
                                let wfa = run_wfa_evaluation(
                                    &cache_n,
                                    &folds_n,
                                    &p,
                                    &cfg_n,
                                    initial_usdt,
                                    &tf_n,
                                    enable_short,
                                    "nb",
                                    false,
                                    Some(&cancel_n),
                                );
                                let u = compute_single_utility(
                                    &wfa.is_metrics,
                                    &wfa.oos_metrics,
                                    &wfa.stress,
                                    min_oos_trades,
                                    false,
                                );
                                Some(NeighborEval {
                                    axis: ns.axis.clone(),
                                    tag: ns.tag.clone(),
                                    params: ns.params.clone(),
                                    single_score: u,
                                    oos_return_pct: wfa.oos_metrics["totalReturnPct"]
                                        .as_f64()
                                        .unwrap_or(0.0),
                                    oos_max_dd_pct: wfa.oos_metrics["maxDrawdownPct"]
                                        .as_f64()
                                        .unwrap_or(0.0),
                                })
                            })
                            .collect();
                        let _ = ntx.send(nb_evals);
                    });
                    if let Ok(nb_evals) = nrx.await {
                        let plateau = compute_plateau_score(item.2, &nb_evals);
                        if let Some(obj) = item.1.as_object_mut() {
                            obj.insert(
                                "plateauScore".to_string(),
                                plateau["neighborMeanScore"].clone(),
                            );
                            obj.insert(
                                "compositeScore".to_string(),
                                plateau["compositeScore"].clone(),
                            );
                            obj.insert("neighborhood".to_string(), plateau);
                        }
                    }
                    let tid = item.1["trialId"].as_str().unwrap_or("");
                    let _ = self.repo.save_opt_wfa_folds(sid, tid, &item.3).await;
                    let _ = self.repo.save_opt_trades(sid, tid, "oos", &item.4).await;
                    let _ = self
                        .repo
                        .save_opt_trades(sid, tid, "oos_independent", &item.5)
                        .await;
                }
                let _ = self.repo.save_opt_trial(&item.1).await;
                let pmap: BTreeMap<String, f64> =
                    serde_json::from_value(item.1["params"].clone()).unwrap_or_default();
                let sc = item.1["compositeScore"].as_f64().unwrap_or(-1.0);
                past_trials.push((pmap, sc));
                if sc > round_best_score {
                    round_best_score = sc;
                    round_best_trial = Some(item.1.clone());
                }
            }

            if let Some(rb) = &round_best_trial {
                let r_tid = rb["trialId"].as_str().unwrap_or("");
                let _ = self
                    .repo
                    .save_opt_round(
                        sid,
                        r_idx as i64,
                        &space_to_json(&current_space),
                        r_tid,
                        Some(round_best_score),
                        rb["oosMetrics"]["totalReturnPct"].as_f64(),
                        rb["oosMetrics"]["maxDrawdownPct"].as_f64(),
                        rb["plateauScore"].as_f64(),
                        &format!("Round {} best {r_tid} J={round_best_score:.4}", r_idx + 1),
                    )
                    .await;
                let cur_best_sc = global_best
                    .as_ref()
                    .and_then(|g| g["compositeScore"].as_f64())
                    .unwrap_or(-999.0);
                if round_best_score > cur_best_sc {
                    global_best = Some(rb.clone());
                }
                let _ = self
                    .repo
                    .update_opt_session(
                        sid,
                        None,
                        Some(r_idx as i64 + 1),
                        global_best.as_ref().and_then(|g| g["trialId"].as_str()),
                        global_best
                            .as_ref()
                            .and_then(|g| g["compositeScore"].as_f64()),
                        None,
                        None,
                        None,
                    )
                    .await;
            }

            if let Some(prev) = prev_best_score {
                let rel_imp = (round_best_score - prev) / prev.abs().max(0.05);
                if rel_imp < 0.02 {
                    stagnant_rounds += 1;
                } else {
                    stagnant_rounds = 0;
                }
            }
            prev_best_score = Some(round_best_score);

            if r_idx + 1 >= max_rounds || stagnant_rounds >= 2 || space_is_converged(&current_space)
            {
                break;
            }

            if use_ai && advisor.is_configured() {
                if let Some(rb) = &round_best_trial {
                    if let Some((dec, next_sp)) = advisor
                        .advise_next_round(&self.repo, sid, r_idx as i64, &current_space, rb)
                        .await
                    {
                        if dec.action == "STOP_AND_PROMOTE" || dec.action == "STOP_NO_EDGE" {
                            info!(session = sid, action = %dec.action, "AI Advisor 建议提前停止搜索");
                            break;
                        }
                        current_space = next_sp;
                    }
                }
            }
        }

        let Some(best) = global_best else {
            let _ = self
                .repo
                .update_opt_session(
                    sid,
                    Some("FAILED"),
                    None,
                    None,
                    None,
                    None,
                    None,
                    Some("无有效候选试验"),
                )
                .await;
            return;
        };

        let gate = evaluate_promotion_gate(&best, min_oos_trades);
        let final_status = if gate["passed"].as_bool().unwrap_or(false) {
            "GATE_PASSED"
        } else {
            "GATE_FAILED"
        };
        let _ = self
            .repo
            .update_opt_session(
                sid,
                Some(final_status),
                None,
                best["trialId"].as_str(),
                best["compositeScore"].as_f64(),
                Some(&gate),
                None,
                None,
            )
            .await;
        self.emit_progress(
            sid,
            final_status,
            max_rounds,
            max_rounds,
            100,
            if final_status == "GATE_PASSED" {
                "准入门禁通过，等待人工解封盲测"
            } else {
                "未通过准入门禁"
            },
            best["compositeScore"].as_f64(),
            best["trialId"].as_str().unwrap_or(""),
        )
        .await;
    }

    /// One-time atomic holdout vault unseal & evaluation (P0-06).
    pub async fn unseal_holdout(
        &self,
        session_id: &str,
        runtime_cfg: &BotConfig,
    ) -> BotResult<Value> {
        let sess = self
            .repo
            .get_opt_session(session_id)
            .await?
            .ok_or_else(|| BotError::bad_request("INVALID_UNSEAL_REQUEST", "优化会话不存在"))?;
        if sess["status"].as_str() != Some("GATE_PASSED") {
            return Err(BotError::forbidden(
                "HOLDOUT_VAULT_LOCKED",
                "仅 GATE_PASSED 会话允许解封盲测锁箱",
            ));
        }
        let fp = sess["datasetFingerprint"]
            .as_str()
            .unwrap_or("")
            .to_string();
        let best_tid = sess["bestTrialId"].as_str().unwrap_or("").to_string();
        let best_trial =
            self.repo.get_opt_trial(&best_tid).await?.ok_or_else(|| {
                BotError::bad_request("INVALID_UNSEAL_REQUEST", "缺少最优试验记录")
            })?;

        // Atomic CAS lock: SEALED -> UNSEALING (never rolled back to SEALED!)
        let acquired = self.repo.try_acquire_holdout_unseal(&fp).await?;
        if !acquired {
            return Err(BotError::forbidden(
                "HOLDOUT_VAULT_LOCKED",
                "Holdout 盲测锁箱已被解封或正在解封中，严禁重复访问",
            ));
        }

        let dev_end = sess["devEndMs"].as_i64().unwrap_or(0);
        let holdout_end = sess["holdoutEndMs"].as_i64().unwrap_or(0);
        let tf = sess["timeframe"].as_str().unwrap_or("1h").to_string();
        let step_ms = timeframe_ms(&tf).unwrap_or(3_600_000);
        let syms: Vec<String> = serde_json::from_value(sess["symbols"].clone()).unwrap_or_default();
        let enable_short = sess["config"]["enableShort"].as_bool().unwrap_or(true);
        let initial_usdt = sess["config"]["initialUsdt"].as_f64().unwrap_or(500.0);
        let pmap: BTreeMap<String, f64> =
            serde_json::from_value(best_trial["params"].clone()).unwrap_or_default();
        let s1_params = build_s1_params(&pmap);

        let store = self.store.clone();
        let cfg_c = runtime_cfg.clone();
        let pool = self.pool.clone();
        let syms_c = syms.clone();
        let tf_c = tf.clone();
        let s1p_c = s1_params.clone();

        let sim_res = tokio::task::spawn_blocking(move || -> BotResult<_> {
            let reader = VaultSealedMarketReader::holdout(&store, dev_end, step_ms);
            let warmup_ms = 210 * step_ms;
            let mut sc = BTreeMap::new();
            let mut sf = BTreeMap::new();
            for s in &syms_c {
                if let Ok(bars) = reader.load_klines(s, &tf_c, dev_end - warmup_ms, holdout_end) {
                    if bars.len() >= 220 {
                        let f = reader
                            .load_funding_rates(s, dev_end - warmup_ms, holdout_end)
                            .unwrap_or_default();
                        sc.insert(s.clone(), bars);
                        sf.insert(s.clone(), f);
                    }
                }
            }
            if sc.is_empty() {
                return Err(BotError::Storage("Holdout 区间无可用行情数据".to_string()));
            }
            let cache = SymbolIndicatorCache::build(sc, &sf, &[s1p_c.dc_entry_period], &s1p_c);
            let folds = vec![(dev_end - warmup_ms, dev_end, dev_end, holdout_end)];
            let wfa = pool.install(|| {
                run_wfa_evaluation(
                    &cache,
                    &folds,
                    &s1p_c,
                    &cfg_c,
                    initial_usdt,
                    &tf_c,
                    enable_short,
                    "holdout",
                    true,
                    None,
                )
            });
            Ok(wfa)
        })
        .await;

        let wfa = match sim_res {
            Ok(Ok(w)) => w,
            Ok(Err(e)) => {
                let _ = self
                    .repo
                    .finalize_holdout_audit(
                        &fp,
                        "CONSUMED_ERROR",
                        &best_tid,
                        &best_trial["params"],
                        &json!({}),
                        &json!({}),
                        &[],
                        false,
                        &[e.to_string()],
                    )
                    .await;
                return Err(BotError::api(500, "HOLDOUT_UNSEAL_FAILED", e.to_string()));
            }
            Err(e) => {
                let _ = self
                    .repo
                    .finalize_holdout_audit(
                        &fp,
                        "CONSUMED_ERROR",
                        &best_tid,
                        &best_trial["params"],
                        &json!({}),
                        &json!({}),
                        &[],
                        false,
                        &[e.to_string()],
                    )
                    .await;
                return Err(BotError::api(500, "HOLDOUT_UNSEAL_FAILED", e.to_string()));
            }
        };

        let ret = wfa.oos_metrics["totalReturnPct"].as_f64().unwrap_or(0.0);
        let dd = wfa.oos_metrics["maxDrawdownPct"].as_f64().unwrap_or(0.0);
        let pf = wfa.oos_metrics["profitFactor"].as_f64().unwrap_or(0.0);
        let ret_2x = wfa.stress["doubleSlippageReturnPct"]
            .as_f64()
            .unwrap_or(0.0);

        let mut reasons = Vec::new();
        if ret <= 0.0 {
            reasons.push(format!("Holdout 净收益 {ret:.2}% <= 0"));
        }
        if dd > 18.0 {
            reasons.push(format!("Holdout 最大回撤 {dd:.2}% > 18.0%"));
        }
        if pf < 1.05 {
            reasons.push(format!("Holdout PF {pf:.2} < 1.05"));
        }
        if ret_2x <= 0.0 {
            reasons.push(format!("Holdout 2x 滑点收益 {ret_2x:.2}% <= 0"));
        }
        let passed = reasons.is_empty();

        self.repo
            .finalize_holdout_audit(
                &fp,
                "CONSUMED",
                &best_tid,
                &best_trial["params"],
                &wfa.oos_metrics,
                &wfa.stress,
                &wfa.equity_curve,
                passed,
                &reasons,
            )
            .await?;

        let mut profile_opt = None;
        if passed {
            match self
                .profiles
                .issue_candidate_profile(
                    "s1_donchian",
                    session_id,
                    &best_tid,
                    &fp,
                    &tf,
                    &s1_params,
                    &best_trial["oosMetrics"],
                    &wfa.oos_metrics,
                    &wfa.stress,
                )
                .await
            {
                Ok(prof) => {
                    let pid = prof["profileId"].as_str().unwrap_or("");
                    let _ = self
                        .repo
                        .update_opt_session(
                            sid_or(session_id),
                            Some("PROMOTED"),
                            None,
                            None,
                            None,
                            None,
                            Some(pid),
                            None,
                        )
                        .await;
                    profile_opt = Some(prof);
                }
                Err(e) => warn!(error = %e, "生成候选参数包失败"),
            }
        } else {
            let _ = self
                .repo
                .update_opt_session(
                    session_id,
                    Some("HOLDOUT_FAILED"),
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                )
                .await;
        }

        let _ = &self.rest;
        Ok(json!({
            "sessionId": session_id,
            "passed": passed,
            "rejectReasons": reasons,
            "holdoutMetrics": wfa.oos_metrics,
            "holdoutStress": wfa.stress,
            "holdoutEquity": wfa.equity_curve,
            "profile": profile_opt,
        }))
    }
}

fn sid_or(s: &str) -> &str {
    s
}
