use crate::sqlite_repo::{now_ms, SqliteRepository};
use bot_domain::error::{BotError, BotResult};
use serde_json::{json, Value};
use sqlx::Row;

impl SqliteRepository {
    #[allow(clippy::too_many_arguments)]
    pub async fn create_opt_session(
        &self,
        session_id: &str,
        strategy: &str,
        timeframe: &str,
        symbols: &[String],
        config: &Value,
        fingerprint: &str,
        dev_start_ms: i64,
        dev_end_ms: i64,
        holdout_end_ms: i64,
        max_rounds: i64,
    ) -> BotResult<()> {
        let ts = now_ms();
        sqlx::query(
            "INSERT INTO opt_sessions (session_id, strategy, timeframe, symbols_json, status, config_json,
                                       dataset_fingerprint, dev_start_ms, dev_end_ms, holdout_end_ms,
                                       current_round, max_rounds, created_at_ms, updated_at_ms)
             VALUES (?, ?, ?, ?, 'RUNNING', ?, ?, ?, ?, ?, 0, ?, ?, ?)",
        )
        .bind(session_id)
        .bind(strategy)
        .bind(timeframe)
        .bind(serde_json::to_string(symbols).unwrap_or_else(|_| "[]".to_string()))
        .bind(serde_json::to_string(config).unwrap_or_else(|_| "{}".to_string()))
        .bind(fingerprint)
        .bind(dev_start_ms)
        .bind(dev_end_ms)
        .bind(holdout_end_ms)
        .bind(max_rounds)
        .bind(ts)
        .bind(ts)
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn update_opt_session(
        &self,
        session_id: &str,
        status: Option<&str>,
        current_round: Option<i64>,
        best_trial_id: Option<&str>,
        best_score: Option<f64>,
        gate_result: Option<&Value>,
        promoted_profile_id: Option<&str>,
        error_message: Option<&str>,
    ) -> BotResult<()> {
        let cur = self
            .get_opt_session(session_id)
            .await?
            .ok_or_else(|| BotError::not_found("SESSION_NOT_FOUND", "优化会话不存在"))?;
        let st = status.unwrap_or_else(|| cur["status"].as_str().unwrap_or("RUNNING"));
        let cr = current_round.unwrap_or_else(|| cur["currentRound"].as_i64().unwrap_or(0));
        let bt = best_trial_id.unwrap_or_else(|| cur["bestTrialId"].as_str().unwrap_or(""));
        let bs = best_score.or_else(|| cur["bestScore"].as_f64());
        let gr = gate_result
            .cloned()
            .unwrap_or_else(|| cur["gateResult"].clone());
        let pp =
            promoted_profile_id.unwrap_or_else(|| cur["promotedProfileId"].as_str().unwrap_or(""));
        let em = error_message.unwrap_or_else(|| cur["errorMessage"].as_str().unwrap_or(""));
        sqlx::query(
            "UPDATE opt_sessions SET status=?, current_round=?, best_trial_id=?, best_score=?,
               gate_result_json=?, promoted_profile_id=?, error_message=?, updated_at_ms=?
             WHERE session_id=?",
        )
        .bind(st)
        .bind(cr)
        .bind(bt)
        .bind(bs)
        .bind(serde_json::to_string(&gr).unwrap_or_else(|_| "{}".to_string()))
        .bind(pp)
        .bind(em)
        .bind(now_ms())
        .bind(session_id)
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    pub async fn update_opt_session_config(
        &self,
        session_id: &str,
        config: &Value,
    ) -> BotResult<()> {
        sqlx::query(
            "UPDATE opt_sessions SET config_json = ?, updated_at_ms = ? WHERE session_id = ?",
        )
        .bind(serde_json::to_string(config).unwrap_or_else(|_| "{}".to_string()))
        .bind(now_ms())
        .bind(session_id)
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    fn row_to_opt_session(r: &sqlx::sqlite::SqliteRow) -> Value {
        let syms: String = r
            .try_get("symbols_json")
            .unwrap_or_else(|_| "[]".to_string());
        let cfg: String = r
            .try_get("config_json")
            .unwrap_or_else(|_| "{}".to_string());
        let gate: String = r
            .try_get("gate_result_json")
            .unwrap_or_else(|_| "{}".to_string());
        json!({
            "sessionId": r.try_get::<String, _>("session_id").unwrap_or_default(),
            "strategy": r.try_get::<String, _>("strategy").unwrap_or_default(),
            "timeframe": r.try_get::<String, _>("timeframe").unwrap_or_default(),
            "symbols": serde_json::from_str::<Vec<String>>(&syms).unwrap_or_default(),
            "status": r.try_get::<String, _>("status").unwrap_or_default(),
            "config": serde_json::from_str::<Value>(&cfg).unwrap_or_else(|_| json!({})),
            "datasetFingerprint": r.try_get::<String, _>("dataset_fingerprint").unwrap_or_default(),
            "devStartMs": r.try_get::<i64, _>("dev_start_ms").unwrap_or(0),
            "devEndMs": r.try_get::<i64, _>("dev_end_ms").unwrap_or(0),
            "holdoutEndMs": r.try_get::<i64, _>("holdout_end_ms").unwrap_or(0),
            "currentRound": r.try_get::<i64, _>("current_round").unwrap_or(0),
            "maxRounds": r.try_get::<i64, _>("max_rounds").unwrap_or(4),
            "bestTrialId": r.try_get::<String, _>("best_trial_id").unwrap_or_default(),
            "bestScore": r.try_get::<Option<f64>, _>("best_score").unwrap_or(None),
            "gateResult": serde_json::from_str::<Value>(&gate).unwrap_or_else(|_| json!({})),
            "promotedProfileId": r.try_get::<String, _>("promoted_profile_id").unwrap_or_default(),
            "errorMessage": r.try_get::<String, _>("error_message").unwrap_or_default(),
            "createdAtTs": r.try_get::<i64, _>("created_at_ms").unwrap_or(0),
            "updatedAtTs": r.try_get::<i64, _>("updated_at_ms").unwrap_or(0),
        })
    }

    pub async fn get_opt_session(&self, session_id: &str) -> BotResult<Option<Value>> {
        let row = sqlx::query(
            "SELECT session_id, strategy, timeframe, symbols_json, status, config_json, dataset_fingerprint,
                    dev_start_ms, dev_end_ms, holdout_end_ms, current_round, max_rounds, best_trial_id,
                    best_score, gate_result_json, promoted_profile_id, error_message, created_at_ms, updated_at_ms
             FROM opt_sessions WHERE session_id = ?",
        )
        .bind(session_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(row.as_ref().map(Self::row_to_opt_session))
    }

    pub async fn list_opt_sessions(&self, limit: i64) -> BotResult<Vec<Value>> {
        let rows = sqlx::query(
            "SELECT session_id, strategy, timeframe, symbols_json, status, config_json, dataset_fingerprint,
                    dev_start_ms, dev_end_ms, holdout_end_ms, current_round, max_rounds, best_trial_id,
                    best_score, gate_result_json, promoted_profile_id, error_message, created_at_ms, updated_at_ms
             FROM opt_sessions ORDER BY created_at_ms DESC LIMIT ?",
        )
        .bind(limit.clamp(1, 100))
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(rows.iter().map(Self::row_to_opt_session).collect())
    }

    pub async fn delete_opt_session(&self, session_id: &str) -> BotResult<bool> {
        let Some(sess) = self.get_opt_session(session_id).await? else {
            return Ok(false);
        };
        if sess["status"].as_str() == Some("RUNNING") {
            return Err(BotError::bad_request(
                "SESSION_DELETE_FORBIDDEN",
                "运行中的优化会话不能删除，请先取消",
            ));
        }
        let fp = sess["datasetFingerprint"]
            .as_str()
            .unwrap_or("")
            .to_string();
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        for tbl in [
            "opt_trades",
            "opt_wfa_folds",
            "opt_ai_decisions",
            "opt_trials",
            "opt_rounds",
            "opt_sessions",
        ] {
            let q = format!("DELETE FROM {tbl} WHERE session_id = ?");
            sqlx::query(&q)
                .bind(session_id)
                .execute(&mut *tx)
                .await
                .map_err(|e| BotError::Storage(e.to_string()))?;
        }
        if !fp.is_empty() {
            let others: i64 = sqlx::query_scalar(
                "SELECT COUNT(1) FROM opt_sessions WHERE dataset_fingerprint = ?",
            )
            .bind(&fp)
            .fetch_one(&mut *tx)
            .await
            .unwrap_or(0);
            if others == 0 {
                // Only remove SEALED audits; CONSUMED/UNSEALING/CONSUMED_ERROR are permanent
                sqlx::query(
                    "DELETE FROM opt_holdout_audits WHERE dataset_fingerprint = ? AND status = 'SEALED'",
                )
                .bind(&fp)
                .execute(&mut *tx)
                .await
                .map_err(|e| BotError::Storage(e.to_string()))?;
            }
        }
        tx.commit()
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(true)
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn save_opt_round(
        &self,
        session_id: &str,
        round_index: i64,
        search_space: &Value,
        best_trial_id: &str,
        best_score: Option<f64>,
        oos_return_pct: Option<f64>,
        oos_max_dd_pct: Option<f64>,
        plateau_score: Option<f64>,
        summary: &str,
    ) -> BotResult<()> {
        sqlx::query(
            "INSERT OR REPLACE INTO opt_rounds (session_id, round_index, search_space_json, best_trial_id,
                                                best_score, oos_return_pct, oos_max_dd_pct, plateau_score,
                                                summary, created_at_ms)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(session_id)
        .bind(round_index)
        .bind(serde_json::to_string(search_space).unwrap_or_else(|_| "{}".to_string()))
        .bind(best_trial_id)
        .bind(best_score)
        .bind(oos_return_pct)
        .bind(oos_max_dd_pct)
        .bind(plateau_score)
        .bind(summary)
        .bind(now_ms())
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    pub async fn list_opt_rounds(&self, session_id: &str) -> BotResult<Vec<Value>> {
        let rows = sqlx::query(
            "SELECT session_id, round_index, search_space_json, best_trial_id, best_score,
                    oos_return_pct, oos_max_dd_pct, plateau_score, summary, created_at_ms
             FROM opt_rounds WHERE session_id = ? ORDER BY round_index ASC",
        )
        .bind(session_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let sp: String = r
                    .try_get("search_space_json")
                    .unwrap_or_else(|_| "{}".to_string());
                json!({
                    "sessionId": r.try_get::<String, _>("session_id").unwrap_or_default(),
                    "roundIndex": r.try_get::<i64, _>("round_index").unwrap_or(0),
                    "searchSpace": serde_json::from_str::<Value>(&sp).unwrap_or_else(|_| json!({})),
                    "bestTrialId": r.try_get::<String, _>("best_trial_id").unwrap_or_default(),
                    "bestScore": r.try_get::<Option<f64>, _>("best_score").unwrap_or(None),
                    "oosReturnPct": r.try_get::<Option<f64>, _>("oos_return_pct").unwrap_or(None),
                    "oosMaxDdPct": r.try_get::<Option<f64>, _>("oos_max_dd_pct").unwrap_or(None),
                    "plateauScore": r.try_get::<Option<f64>, _>("plateau_score").unwrap_or(None),
                    "summary": r.try_get::<String, _>("summary").unwrap_or_default(),
                    "createdAtTs": r.try_get::<i64, _>("created_at_ms").unwrap_or(0),
                })
            })
            .collect())
    }

    pub async fn save_opt_trial(&self, t: &Value) -> BotResult<()> {
        sqlx::query(
            "INSERT OR REPLACE INTO opt_trials (
                trial_id, session_id, round_index, trial_kind, parent_trial_id, params_json,
                is_metrics_json, oos_metrics_json, cost_json, stress_json, regime_json, symbol_json,
                neighborhood_json, equity_curve_json, single_score, plateau_score, composite_score,
                passed_hard_gate, reject_reasons_json, created_at_ms
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(t["trialId"].as_str().unwrap_or(""))
        .bind(t["sessionId"].as_str().unwrap_or(""))
        .bind(t["roundIndex"].as_i64().unwrap_or(0))
        .bind(t["trialKind"].as_str().unwrap_or("SEARCH"))
        .bind(t["parentTrialId"].as_str().unwrap_or(""))
        .bind(serde_json::to_string(&t["params"]).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(&t["isMetrics"]).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(&t["oosMetrics"]).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(&t["costBreakdown"]).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(&t["stress"]).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(&t["regimeAttribution"]).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(&t["symbolBreakdown"]).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(&t["neighborhood"]).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(&t["equityCurve"]).unwrap_or_else(|_| "[]".to_string()))
        .bind(t["singleScore"].as_f64())
        .bind(t["plateauScore"].as_f64())
        .bind(t["compositeScore"].as_f64())
        .bind(i64::from(t["passedHardGate"].as_bool().unwrap_or(false)))
        .bind(serde_json::to_string(&t["rejectReasons"]).unwrap_or_else(|_| "[]".to_string()))
        .bind(now_ms())
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    fn row_to_opt_trial(r: &sqlx::sqlite::SqliteRow) -> Value {
        let parse_obj = |col: &str| -> Value {
            let s: String = r.try_get(col).unwrap_or_else(|_| "{}".to_string());
            serde_json::from_str(&s).unwrap_or_else(|_| json!({}))
        };
        let eq_s: String = r
            .try_get("equity_curve_json")
            .unwrap_or_else(|_| "[]".to_string());
        let rr_s: String = r
            .try_get("reject_reasons_json")
            .unwrap_or_else(|_| "[]".to_string());
        json!({
            "trialId": r.try_get::<String, _>("trial_id").unwrap_or_default(),
            "sessionId": r.try_get::<String, _>("session_id").unwrap_or_default(),
            "roundIndex": r.try_get::<i64, _>("round_index").unwrap_or(0),
            "trialKind": r.try_get::<String, _>("trial_kind").unwrap_or_default(),
            "parentTrialId": r.try_get::<String, _>("parent_trial_id").unwrap_or_default(),
            "params": parse_obj("params_json"),
            "isMetrics": parse_obj("is_metrics_json"),
            "oosMetrics": parse_obj("oos_metrics_json"),
            "costBreakdown": parse_obj("cost_json"),
            "stress": parse_obj("stress_json"),
            "regimeAttribution": parse_obj("regime_json"),
            "symbolBreakdown": parse_obj("symbol_json"),
            "neighborhood": parse_obj("neighborhood_json"),
            "equityCurve": serde_json::from_str::<Vec<Value>>(&eq_s).unwrap_or_default(),
            "singleScore": r.try_get::<Option<f64>, _>("single_score").unwrap_or(None),
            "plateauScore": r.try_get::<Option<f64>, _>("plateau_score").unwrap_or(None),
            "compositeScore": r.try_get::<Option<f64>, _>("composite_score").unwrap_or(None),
            "passedHardGate": r.try_get::<i64, _>("passed_hard_gate").unwrap_or(0) != 0,
            "rejectReasons": serde_json::from_str::<Vec<String>>(&rr_s).unwrap_or_default(),
            "createdAtTs": r.try_get::<i64, _>("created_at_ms").unwrap_or(0),
        })
    }

    pub async fn get_opt_trial(&self, trial_id: &str) -> BotResult<Option<Value>> {
        let row = sqlx::query(
            "SELECT trial_id, session_id, round_index, trial_kind, parent_trial_id, params_json,
                    is_metrics_json, oos_metrics_json, cost_json, stress_json, regime_json, symbol_json,
                    neighborhood_json, equity_curve_json, single_score, plateau_score, composite_score,
                    passed_hard_gate, reject_reasons_json, created_at_ms
             FROM opt_trials WHERE trial_id = ?",
        )
        .bind(trial_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(row.as_ref().map(Self::row_to_opt_trial))
    }

    pub async fn list_opt_trials(&self, session_id: &str) -> BotResult<Vec<Value>> {
        let rows = sqlx::query(
            "SELECT trial_id, session_id, round_index, trial_kind, parent_trial_id, params_json,
                    is_metrics_json, oos_metrics_json, cost_json, stress_json, regime_json, symbol_json,
                    neighborhood_json, equity_curve_json, single_score, plateau_score, composite_score,
                    passed_hard_gate, reject_reasons_json, created_at_ms
             FROM opt_trials WHERE session_id = ? ORDER BY round_index ASC, trial_id ASC",
        )
        .bind(session_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(rows.iter().map(Self::row_to_opt_trial).collect())
    }

    pub async fn save_opt_wfa_folds(
        &self,
        session_id: &str,
        trial_id: &str,
        folds: &[Value],
    ) -> BotResult<()> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        sqlx::query("DELETE FROM opt_wfa_folds WHERE trial_id = ?")
            .bind(trial_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        for f in folds {
            sqlx::query(
                "INSERT INTO opt_wfa_folds (trial_id, session_id, fold_index, is_start_ms, is_end_ms,
                                            oos_start_ms, oos_end_ms, is_return_pct, oos_return_pct,
                                            oos_max_dd_pct, oos_trades, oos_profit_factor)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(trial_id)
            .bind(session_id)
            .bind(f["fold_index"].as_i64().or_else(|| f["foldIndex"].as_i64()).unwrap_or(0))
            .bind(f["is_start_ms"].as_i64().or_else(|| f["isStartMs"].as_i64()).unwrap_or(0))
            .bind(f["is_end_ms"].as_i64().or_else(|| f["isEndMs"].as_i64()).unwrap_or(0))
            .bind(f["oos_start_ms"].as_i64().or_else(|| f["oosStartMs"].as_i64()).unwrap_or(0))
            .bind(f["oos_end_ms"].as_i64().or_else(|| f["oosEndMs"].as_i64()).unwrap_or(0))
            .bind(f["is_return_pct"].as_f64().or_else(|| f["isReturnPct"].as_f64()).unwrap_or(0.0))
            .bind(f["oos_return_pct"].as_f64().or_else(|| f["oosReturnPct"].as_f64()).unwrap_or(0.0))
            .bind(f["oos_max_dd_pct"].as_f64().or_else(|| f["oosMaxDdPct"].as_f64()).unwrap_or(0.0))
            .bind(f["oos_trades"].as_i64().or_else(|| f["oosTrades"].as_i64()).unwrap_or(0))
            .bind(f["oos_profit_factor"].as_f64().or_else(|| f["oosProfitFactor"].as_f64()).unwrap_or(0.0))
            .execute(&mut *tx)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        }
        tx.commit()
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    pub async fn list_opt_wfa_folds(&self, trial_id: &str) -> BotResult<Vec<Value>> {
        let rows = sqlx::query(
            "SELECT fold_index, is_start_ms, is_end_ms, oos_start_ms, oos_end_ms,
                    is_return_pct, oos_return_pct, oos_max_dd_pct, oos_trades, oos_profit_factor
             FROM opt_wfa_folds WHERE trial_id = ? ORDER BY fold_index ASC",
        )
        .bind(trial_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(rows
            .into_iter()
            .map(|r| {
                json!({
                    "foldIndex": r.try_get::<i64, _>("fold_index").unwrap_or(0),
                    "isStartMs": r.try_get::<i64, _>("is_start_ms").unwrap_or(0),
                    "isEndMs": r.try_get::<i64, _>("is_end_ms").unwrap_or(0),
                    "oosStartMs": r.try_get::<i64, _>("oos_start_ms").unwrap_or(0),
                    "oosEndMs": r.try_get::<i64, _>("oos_end_ms").unwrap_or(0),
                    "isReturnPct": r.try_get::<f64, _>("is_return_pct").unwrap_or(0.0),
                    "oosReturnPct": r.try_get::<f64, _>("oos_return_pct").unwrap_or(0.0),
                    "oosMaxDdPct": r.try_get::<f64, _>("oos_max_dd_pct").unwrap_or(0.0),
                    "oosTrades": r.try_get::<i64, _>("oos_trades").unwrap_or(0),
                    "oosProfitFactor": r.try_get::<f64, _>("oos_profit_factor").unwrap_or(0.0),
                })
            })
            .collect())
    }

    pub async fn save_opt_trades(
        &self,
        session_id: &str,
        trial_id: &str,
        split: &str,
        trades: &[Value],
    ) -> BotResult<()> {
        if trades.is_empty() {
            return Ok(());
        }
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        for t in trades {
            let tid = t["trade_id"]
                .as_str()
                .or_else(|| t["tradeId"].as_str())
                .unwrap_or("");
            if tid.is_empty() {
                continue;
            }
            let full_tid = if split == "oos_independent" {
                format!("{tid}_indep")
            } else {
                tid.to_string()
            };
            sqlx::query(
                "INSERT OR REPLACE INTO opt_trades (
                    trade_id, session_id, trial_id, split, fold_index, symbol, side, regime,
                    entry_ts, exit_ts, hold_hours, entry_price, exit_price, qty, notional,
                    fee_usdt, slippage_usdt, funding_usdt, gross_pnl, net_pnl, r_multiple,
                    entry_atr_pct, entry_adx, stretch_atr, entry_reason, exit_reason
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(full_tid)
            .bind(session_id)
            .bind(trial_id)
            .bind(split)
            .bind(t["fold_index"].as_i64().unwrap_or(0))
            .bind(t["symbol"].as_str().unwrap_or(""))
            .bind(t["side"].as_str().unwrap_or(""))
            .bind(t["regime"].as_str().unwrap_or("SIDEWAYS"))
            .bind(t["entry_ts"].as_i64().unwrap_or(0))
            .bind(t["exit_ts"].as_i64().unwrap_or(0))
            .bind(t["hold_hours"].as_f64().unwrap_or(0.0))
            .bind(t["entry_price"].as_f64().unwrap_or(0.0))
            .bind(t["exit_price"].as_f64().unwrap_or(0.0))
            .bind(t["qty"].as_f64().unwrap_or(0.0))
            .bind(t["notional"].as_f64().unwrap_or(0.0))
            .bind(t["fee_usdt"].as_f64().unwrap_or(0.0))
            .bind(t["slippage_usdt"].as_f64().unwrap_or(0.0))
            .bind(t["funding_usdt"].as_f64().unwrap_or(0.0))
            .bind(t["gross_pnl"].as_f64().unwrap_or(0.0))
            .bind(t["net_pnl"].as_f64().unwrap_or(0.0))
            .bind(t["r_multiple"].as_f64().unwrap_or(0.0))
            .bind(t["entry_atr_pct"].as_f64().unwrap_or(0.0))
            .bind(t["entry_adx"].as_f64().unwrap_or(0.0))
            .bind(t["stretch_atr"].as_f64().unwrap_or(0.0))
            .bind(t["entry_reason"].as_str().unwrap_or(""))
            .bind(t["exit_reason"].as_str().unwrap_or(""))
            .execute(&mut *tx)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        }
        tx.commit()
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    pub async fn get_opt_trade(
        &self,
        session_id: &str,
        trade_id: &str,
    ) -> BotResult<Option<Value>> {
        let row = sqlx::query(
            "SELECT trade_id, session_id, trial_id, split, fold_index, symbol, side, regime, entry_ts, exit_ts,
                    hold_hours, entry_price, exit_price, qty, notional, fee_usdt, slippage_usdt, funding_usdt,
                    gross_pnl, net_pnl, r_multiple, entry_atr_pct, entry_adx, stretch_atr, entry_reason, exit_reason
             FROM opt_trades WHERE session_id = ? AND trade_id = ? AND split != 'holdout'",
        )
        .bind(session_id)
        .bind(trade_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(row.as_ref().map(Self::row_to_opt_trade))
    }

    pub async fn list_opt_trades_by_pnl(
        &self,
        trial_id: &str,
        split: &str,
        ascending: bool,
        limit: i64,
        symbol: Option<&str>,
        regime: Option<&str>,
    ) -> BotResult<Vec<Value>> {
        if split == "holdout" {
            return Ok(Vec::new());
        }
        let order = if ascending { "ASC" } else { "DESC" };
        let q = format!(
            "SELECT trade_id, session_id, trial_id, split, fold_index, symbol, side, regime, entry_ts, exit_ts,
                    hold_hours, entry_price, exit_price, qty, notional, fee_usdt, slippage_usdt, funding_usdt,
                    gross_pnl, net_pnl, r_multiple, entry_atr_pct, entry_adx, stretch_atr, entry_reason, exit_reason
             FROM opt_trades
             WHERE trial_id = ? AND split = ? AND split != 'holdout'
             ORDER BY net_pnl {order} LIMIT 500"
        );
        let rows = sqlx::query(&q)
            .bind(trial_id)
            .bind(split)
            .fetch_all(&self.pool)
            .await
            .map_err(|e| BotError::Storage(e.to_string()))?;
        let sym_f = symbol
            .map(|s| s.to_ascii_uppercase())
            .filter(|s| !s.is_empty());
        let reg_f = regime
            .map(|s| s.to_ascii_uppercase())
            .filter(|s| !s.is_empty());
        Ok(rows
            .iter()
            .map(Self::row_to_opt_trade)
            .filter(|v| {
                if let Some(sf) = &sym_f {
                    if !v["symbol"].as_str().unwrap_or("").eq_ignore_ascii_case(sf) {
                        return false;
                    }
                }
                if let Some(rf) = &reg_f {
                    if !v["regime"].as_str().unwrap_or("").eq_ignore_ascii_case(rf) {
                        return false;
                    }
                }
                true
            })
            .take(limit.clamp(1, 200) as usize)
            .collect())
    }

    fn row_to_opt_trade(r: &sqlx::sqlite::SqliteRow) -> Value {
        json!({
            "tradeId": r.try_get::<String, _>("trade_id").unwrap_or_default(),
            "sessionId": r.try_get::<String, _>("session_id").unwrap_or_default(),
            "trialId": r.try_get::<String, _>("trial_id").unwrap_or_default(),
            "split": r.try_get::<String, _>("split").unwrap_or_default(),
            "foldIndex": r.try_get::<i64, _>("fold_index").unwrap_or(0),
            "symbol": r.try_get::<String, _>("symbol").unwrap_or_default(),
            "side": r.try_get::<String, _>("side").unwrap_or_default(),
            "regime": r.try_get::<String, _>("regime").unwrap_or_default(),
            "entryTs": r.try_get::<i64, _>("entry_ts").unwrap_or(0),
            "exitTs": r.try_get::<i64, _>("exit_ts").unwrap_or(0),
            "holdHours": r.try_get::<f64, _>("hold_hours").unwrap_or(0.0),
            "entryPrice": r.try_get::<f64, _>("entry_price").unwrap_or(0.0),
            "exitPrice": r.try_get::<f64, _>("exit_price").unwrap_or(0.0),
            "qty": r.try_get::<f64, _>("qty").unwrap_or(0.0),
            "notional": r.try_get::<f64, _>("notional").unwrap_or(0.0),
            "feeUsdt": r.try_get::<f64, _>("fee_usdt").unwrap_or(0.0),
            "slippageUsdt": r.try_get::<f64, _>("slippage_usdt").unwrap_or(0.0),
            "fundingUsdt": r.try_get::<f64, _>("funding_usdt").unwrap_or(0.0),
            "grossPnl": r.try_get::<f64, _>("gross_pnl").unwrap_or(0.0),
            "netPnl": r.try_get::<f64, _>("net_pnl").unwrap_or(0.0),
            "net_pnl": r.try_get::<f64, _>("net_pnl").unwrap_or(0.0),
            "rMultiple": r.try_get::<f64, _>("r_multiple").unwrap_or(0.0),
            "r_multiple": r.try_get::<f64, _>("r_multiple").unwrap_or(0.0),
            "entryAtrPct": r.try_get::<f64, _>("entry_atr_pct").unwrap_or(0.0),
            "entryAdx": r.try_get::<f64, _>("entry_adx").unwrap_or(0.0),
            "stretchAtr": r.try_get::<f64, _>("stretch_atr").unwrap_or(0.0),
            "entryReason": r.try_get::<String, _>("entry_reason").unwrap_or_default(),
            "exitReason": r.try_get::<String, _>("exit_reason").unwrap_or_default(),
        })
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn save_opt_ai_decision(
        &self,
        session_id: &str,
        round_index: i64,
        attempt: i64,
        status: &str,
        prompt_summary: &Value,
        tool_calls: &[Value],
        raw_response: &str,
        parsed_decision: &Value,
        validation_errors: &[String],
    ) -> BotResult<()> {
        sqlx::query(
            "INSERT INTO opt_ai_decisions (session_id, round_index, attempt, status, prompt_summary_json,
                                           tool_calls_json, raw_response, parsed_decision_json,
                                           validation_errors_json, created_at_ms)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(session_id)
        .bind(round_index)
        .bind(attempt)
        .bind(status)
        .bind(serde_json::to_string(prompt_summary).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(tool_calls).unwrap_or_else(|_| "[]".to_string()))
        .bind(raw_response)
        .bind(serde_json::to_string(parsed_decision).unwrap_or_else(|_| "{}".to_string()))
        .bind(serde_json::to_string(validation_errors).unwrap_or_else(|_| "[]".to_string()))
        .bind(now_ms())
        .execute(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(())
    }

    pub async fn list_opt_ai_decisions(&self, session_id: &str) -> BotResult<Vec<Value>> {
        let rows = sqlx::query(
            "SELECT session_id, round_index, attempt, status, prompt_summary_json, tool_calls_json,
                    raw_response, parsed_decision_json, validation_errors_json, created_at_ms
             FROM opt_ai_decisions WHERE session_id = ? ORDER BY round_index ASC, attempt ASC",
        )
        .bind(session_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| BotError::Storage(e.to_string()))?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let ps: String = r.try_get("prompt_summary_json").unwrap_or_else(|_| "{}".to_string());
                let tc: String = r.try_get("tool_calls_json").unwrap_or_else(|_| "[]".to_string());
                let pd: String = r.try_get("parsed_decision_json").unwrap_or_else(|_| "{}".to_string());
                let ve: String = r.try_get("validation_errors_json").unwrap_or_else(|_| "[]".to_string());
                json!({
                    "sessionId": r.try_get::<String, _>("session_id").unwrap_or_default(),
                    "roundIndex": r.try_get::<i64, _>("round_index").unwrap_or(0),
                    "attempt": r.try_get::<i64, _>("attempt").unwrap_or(0),
                    "status": r.try_get::<String, _>("status").unwrap_or_default(),
                    "promptSummary": serde_json::from_str::<Value>(&ps).unwrap_or_else(|_| json!({})),
                    "toolCalls": serde_json::from_str::<Vec<Value>>(&tc).unwrap_or_default(),
                    "rawResponse": r.try_get::<String, _>("raw_response").unwrap_or_default(),
                    "parsedDecision": serde_json::from_str::<Value>(&pd).unwrap_or_else(|_| json!({})),
                    "validationErrors": serde_json::from_str::<Vec<String>>(&ve).unwrap_or_default(),
                    "createdAtTs": r.try_get::<i64, _>("created_at_ms").unwrap_or(0),
                })
            })
            .collect())
    }

    pub async fn link_session_to_chat_thread(
        &self,
        thread_id: &str,
        session_id: &str,
        append_card: bool,
        card_type: &str,
        summary: &str,
    ) -> BotResult<(Option<Value>, Option<Value>)> {
        let Some(mut thread) = self.get_chat_thread(thread_id).await? else {
            return Err(BotError::not_found("THREAD_NOT_FOUND", "对话线程不存在"));
        };
        let Some(sess) = self.get_opt_session(session_id).await? else {
            return Err(BotError::not_found("SESSION_NOT_FOUND", "优化会话不存在"));
        };
        let mut ctx = thread["context"].clone();
        if !ctx.is_object() {
            ctx = json!({});
        }
        let mut linked: Vec<String> = ctx["linkedSessionIds"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();
        if !linked.iter().any(|s| s == session_id) {
            linked.push(session_id.to_string());
            if linked.len() > 20 {
                linked.drain(0..linked.len() - 20);
            }
        }
        if let Some(obj) = ctx.as_object_mut() {
            obj.insert("activeSessionId".to_string(), json!(session_id));
            obj.insert("sessionId".to_string(), json!(session_id));
            obj.insert("linkedSessionIds".to_string(), json!(linked));
        }
        self.touch_chat_thread(thread_id, None, Some(&ctx)).await?;
        thread = self.get_chat_thread(thread_id).await?.unwrap_or(thread);

        let card_msg = if append_card {
            let meta = json!({
                "cardType": card_type,
                "sessionId": session_id,
                "status": sess["status"],
                "bestScore": sess["bestScore"],
                "summary": summary,
            });
            let content = if summary.trim().is_empty() {
                format!(
                    "已关联优化会话 `{session_id}`（状态：{}）。",
                    sess["status"].as_str().unwrap_or("")
                )
            } else {
                summary.to_string()
            };
            Some(
                self.add_chat_message(thread_id, "system", &content, &[], &meta, "system")
                    .await?,
            )
        } else {
            None
        };

        Ok((Some(thread), card_msg))
    }
}
