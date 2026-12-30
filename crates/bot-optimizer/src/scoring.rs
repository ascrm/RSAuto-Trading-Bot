use crate::search::{param_key, snap_to_step, ParamSpec};
use rand::Rng;
use rand::SeedableRng;
use rand_chacha::ChaCha8Rng;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};

pub const MIN_OOS_T_STAT: f64 = 1.50;

pub fn min_oos_t_stat_for_timeframe(timeframe: &str) -> f64 {
    if timeframe == "4h" {
        1.25
    } else {
        MIN_OOS_T_STAT
    }
}

fn round_dp(v: f64, dp: i32) -> f64 {
    let f = 10_f64.powi(dp);
    let r = (v * f).round() / f;
    if r == 0.0 {
        0.0
    } else {
        r
    }
}

pub fn compute_oos_t_stat(oos_metrics: &Value) -> f64 {
    if let Some(val) = oos_metrics.get("tStat").and_then(Value::as_f64) {
        if val.is_finite() {
            return val;
        }
    }
    let n = oos_metrics["closedTrades"].as_u64().unwrap_or(0) as usize;
    let exp_r = oos_metrics["expectancyR"].as_f64().unwrap_or(0.0);
    let std_r = oos_metrics["stdR"].as_f64().unwrap_or(0.0);
    if n < 2 || std_r <= 1e-12 {
        return 0.0;
    }
    round_dp(exp_r / (std_r / (n as f64).sqrt()), 3)
}

/// Layer 1: 9 hard gates.
pub fn evaluate_hard_gate(
    is_metrics: &Value,
    oos_metrics: &Value,
    stress: &Value,
    min_oos_trades: usize,
    min_oos_t_stat: f64,
) -> (bool, Vec<String>) {
    let mut reasons = Vec::new();
    let oos_trades = oos_metrics["closedTrades"].as_u64().unwrap_or(0) as usize;
    let oos_t = compute_oos_t_stat(oos_metrics);
    let oos_dd = oos_metrics["maxDrawdownPct"].as_f64().unwrap_or(0.0);
    let is_ann = is_metrics["annualizedReturnPct"].as_f64().unwrap_or(0.0);
    let oos_ann = oos_metrics["annualizedReturnPct"].as_f64().unwrap_or(0.0);

    let pos_fold = stress["positiveFoldRatio"].as_f64().unwrap_or(0.0);
    let pos_sym = stress["positiveSymbolRatio"].as_f64().unwrap_or(0.0);
    let active_sym_ratio = stress["activeSymbolRatio"].as_f64().unwrap_or(1.0);
    let traded_syms = stress["tradedSymbolCount"].as_u64();
    let total_syms = stress["totalSymbolCount"].as_u64().unwrap_or(0);
    let pos_sym_cnt = stress["positiveSymbolCount"].as_u64();
    let max_sym_share = stress["maxSymbolProfitShare"].as_f64().unwrap_or(1.0);
    let max_sym_share_cap = if pos_sym_cnt.is_some_and(|c| c <= 3) {
        0.50
    } else {
        0.40
    };
    let ret_2x = stress["doubleSlippageReturnPct"].as_f64().unwrap_or(0.0);
    let pf_2x = stress["doubleSlippageProfitFactor"].as_f64().unwrap_or(0.0);
    let ret_ex5 = stress["withoutTop5PctTradesReturnPct"]
        .as_f64()
        .unwrap_or(0.0);
    let pf_ex5 = stress["withoutTop5PctProfitFactor"].as_f64().unwrap_or(0.0);
    let dropped_top = stress["droppedTopTrades"].as_u64().unwrap_or(1);

    if oos_trades < min_oos_trades {
        reasons.push(format!(
            "OOS 成交笔数 {oos_trades} < 最低门槛 {min_oos_trades}"
        ));
    }
    if oos_t < min_oos_t_stat {
        reasons.push(format!(
            "OOS 期望 t 检验 {oos_t:.2} < {min_oos_t_stat:.2}（统计显著性不足）"
        ));
    }
    if pos_fold < 0.50 {
        reasons.push(format!("盈利 Fold 占比 {:.1}% < 50%", pos_fold * 100.0));
    }
    if oos_dd > 18.0 {
        reasons.push(format!("OOS 最大回撤 {oos_dd:.2}% > 18.0% 安全上限"));
    }
    if pos_sym < 0.50 {
        reasons.push(format!("正收益币种占比 {:.1}% < 50%", pos_sym * 100.0));
    }
    if let Some(traded) = traded_syms {
        if total_syms >= 3 && (traded < 3 || active_sym_ratio < 0.50) {
            reasons.push(format!(
                "活跃成交币种覆盖不足 ({traded}/{total_syms} = {:.1}%，需 ≥3 币且 ≥50%)",
                active_sym_ratio * 100.0
            ));
        }
    }
    if max_sym_share > max_sym_share_cap {
        reasons.push(format!(
            "单币最大盈利贡献 {:.1}% > {:.0}%",
            max_sym_share * 100.0,
            max_sym_share_cap * 100.0
        ));
    }
    if ret_2x <= 0.0 || pf_2x < 1.02 {
        reasons.push(format!(
            "2x 滑点压测未通过 (收益 {ret_2x:+.2}%, PF {pf_2x:.2})"
        ));
    }
    if ret_ex5 <= 0.0 || pf_ex5 < 1.00 {
        reasons.push(format!(
            "剔除前{dropped_top}笔最大盈利单后未通过 (收益 {ret_ex5:+.2}%, PF {pf_ex5:.2})"
        ));
    }
    if is_ann > 1.0 {
        let wfa_eff = oos_ann / is_ann;
        if wfa_eff < 0.45 {
            reasons.push(format!("WFA 样本外效率比 {wfa_eff:.2} < 0.45"));
        }
    } else if oos_ann <= 0.0 {
        reasons.push(format!(
            "WFA 样本内外均无正年化 (IS {is_ann:+.2}%, OOS {oos_ann:+.2}%)"
        ));
    }

    (reasons.is_empty(), reasons)
}

/// Layer 2: single-point robust utility `U(theta)`.
pub fn compute_single_utility(
    is_metrics: &Value,
    oos_metrics: &Value,
    stress: &Value,
    min_oos_trades: usize,
    include_2x_stress: bool,
) -> f64 {
    let oos_ann = oos_metrics["annualizedReturnPct"].as_f64().unwrap_or(0.0);
    let oos_dd = oos_metrics["maxDrawdownPct"].as_f64().unwrap_or(0.0);
    let oos_sortino = oos_metrics["sortinoRatio"].as_f64().unwrap_or(0.0);
    let oos_sharpe = oos_metrics["sharpeRatio"].as_f64().unwrap_or(0.0);
    let is_sharpe = is_metrics["sharpeRatio"].as_f64().unwrap_or(0.1);
    let oos_pf = oos_metrics["profitFactor"].as_f64().unwrap_or(0.0);
    let oos_trades = oos_metrics["closedTrades"].as_u64().unwrap_or(0) as f64;

    let oos_ret = oos_metrics["totalReturnPct"].as_f64().unwrap_or(0.0);
    let ret_2x = stress["doubleSlippageReturnPct"].as_f64().unwrap_or(0.0);
    let ret_ex5 = stress["withoutTop5PctTradesReturnPct"]
        .as_f64()
        .unwrap_or(0.0);
    let pos_sym = stress["positiveSymbolRatio"].as_f64().unwrap_or(0.0);
    let max_sym_share = stress["maxSymbolProfitShare"].as_f64().unwrap_or(1.0);
    let halted = stress["halted"].as_bool().unwrap_or(false);

    let c_tilde = ((oos_ann / oos_dd.max(5.0)) * 0.5).tanh();
    let s_tilde = (oos_sortino / 2.5).tanh();
    let pf_tilde = if oos_pf >= 1.0 {
        (oos_pf - 1.0).max(0.0).tanh()
    } else {
        -(1.0 - oos_pf).tanh()
    };
    let r_stress = if include_2x_stress {
        0.5 * (ret_2x / 20.0).tanh() + 0.5 * (ret_ex5 / 20.0).tanh()
    } else {
        0.5 * (oos_ret / 20.0).tanh() + 0.5 * (ret_ex5 / 20.0).tanh()
    };

    let p_dd = 0.50 * ((oos_dd - 14.0).max(0.0) / 6.0).powi(2);
    // Bounded IS/OOS Sharpe drop penalty (prevents explosion when is_sharpe <= 0.1).
    let p_gap = if is_sharpe > 0.25 {
        let drop_ratio = (1.0 - (oos_sharpe / is_sharpe)).clamp(0.0, 1.5);
        0.30 * (drop_ratio / 1.5)
    } else {
        0.0
    };
    let p_halt = if halted { 0.60 } else { 0.0 };
    let p_conc = 0.20 * (max_sym_share - 0.35).max(0.0) + 0.15 * (0.65 - pos_sym).max(0.0);
    let soft_cap = (min_oos_trades + 40).max(80) as f64;
    let p_freq = 0.15 * (1.0 - oos_trades / soft_cap).max(0.0);

    let u = 0.35 * c_tilde + 0.25 * s_tilde + 0.20 * pf_tilde + 0.20 * r_stress
        - p_dd
        - p_gap
        - p_halt
        - p_conc
        - p_freq;
    round_dp(u, 5)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NeighborSpec {
    pub params: BTreeMap<String, f64>,
    pub axis: String,
    pub tag: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NeighborEval {
    pub axis: String,
    pub tag: String,
    pub params: BTreeMap<String, f64>,
    pub single_score: f64,
    pub oos_return_pct: f64,
    pub oos_max_dd_pct: f64,
}

pub fn generate_neighbors(
    center: &BTreeMap<String, f64>,
    specs: &BTreeMap<String, ParamSpec>,
    seed: u64,
    max_neighbors: usize,
) -> Vec<NeighborSpec> {
    let mut seen: HashSet<Vec<(String, i64)>> = HashSet::new();
    seen.insert(param_key(center));
    let mut out = Vec::new();

    for (pname, spec) in specs {
        let base_val = center.get(pname).copied().unwrap_or(spec.default);
        for (factor, tag) in [(0.85_f64, "minus15Pct"), (1.15_f64, "plus15Pct")] {
            let mut cv = snap_to_step(
                base_val * factor,
                spec.step,
                spec.hard_min,
                spec.hard_max,
                spec.is_int,
            );
            if (cv - base_val).abs() < 1e-9 {
                let delta = if factor > 1.0 { spec.step } else { -spec.step };
                cv = snap_to_step(
                    base_val + delta,
                    spec.step,
                    spec.hard_min,
                    spec.hard_max,
                    spec.is_int,
                );
                if (cv - base_val).abs() < 1e-9 {
                    cv = snap_to_step(
                        base_val - 2.0 * delta,
                        spec.step,
                        spec.hard_min,
                        spec.hard_max,
                        spec.is_int,
                    );
                }
            }
            let mut cand = center.clone();
            cand.insert(pname.clone(), cv);
            if seen.insert(param_key(&cand)) {
                out.push(NeighborSpec {
                    params: cand,
                    axis: pname.clone(),
                    tag: tag.to_string(),
                });
            }
        }
    }

    let mut rng = ChaCha8Rng::seed_from_u64(seed);
    let names: Vec<String> = specs.keys().cloned().collect();
    let factors = [0.85_f64, 1.15_f64];
    for _ in 0..30 {
        if out.len() >= max_neighbors {
            break;
        }
        let mut cand = center.clone();
        for pname in &names {
            let spec = &specs[pname];
            let base_val = center.get(pname).copied().unwrap_or(spec.default);
            let f = factors[rng.gen_range(0..factors.len())];
            cand.insert(
                pname.clone(),
                snap_to_step(
                    base_val * f,
                    spec.step,
                    spec.hard_min,
                    spec.hard_max,
                    spec.is_int,
                ),
            );
        }
        if seen.insert(param_key(&cand)) {
            out.push(NeighborSpec {
                params: cand,
                axis: "diagonal".to_string(),
                tag: "diag".to_string(),
            });
        }
    }

    out.truncate(max_neighbors);
    out
}

fn linear_percentile(values: &[f64], pct: f64) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut ordered = values.to_vec();
    ordered.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let idx = (ordered.len() - 1) as f64 * pct.clamp(0.0, 1.0);
    let lo = idx.floor() as usize;
    let hi = (lo + 1).min(ordered.len() - 1);
    let frac = idx - lo as f64;
    ordered[lo] * (1.0 - frac) + ordered[hi] * frac
}

/// Layer 3: Plateau score `J(theta)` with symmetric 1x utility comparison.
pub fn compute_plateau_score(center_u: f64, neighbors: &[NeighborEval]) -> Value {
    if neighbors.is_empty() {
        let spike = (center_u.max(0.0)) * 0.5;
        return json!({
            "centerScore": round_dp(center_u, 4),
            "neighborMeanScore": 0.0,
            "neighborQ20Score": 0.0,
            "neighborMinScore": 0.0,
            "neighborPositiveRatio": 0.0,
            "neighborProfitableRatio": 0.0,
            "neighborDdPassRatio": 0.0,
            "spikePenalty": round_dp(spike, 4),
            "compositeScore": round_dp(center_u * 0.3, 4),
            "paramSensitivity": {},
            "points": [],
        });
    }

    let u_vals: Vec<f64> = neighbors.iter().map(|n| n.single_score).collect();
    let mean_u = u_vals.iter().sum::<f64>() / u_vals.len() as f64;
    let q20_u = linear_percentile(&u_vals, 0.20);
    let min_u = u_vals.iter().copied().fold(f64::INFINITY, f64::min);

    let pos_cnt = neighbors
        .iter()
        .filter(|n| n.oos_return_pct > 0.0 && n.oos_max_dd_pct <= 20.0)
        .count();
    let prof_cnt = neighbors.iter().filter(|n| n.oos_return_pct > 0.0).count();
    let dd_pass_cnt = neighbors
        .iter()
        .filter(|n| n.oos_max_dd_pct <= 20.0)
        .count();
    let n_len = neighbors.len() as f64;
    let rho_pos = pos_cnt as f64 / n_len;
    let rho_prof = prof_cnt as f64 / n_len;
    let rho_dd = dd_pass_cnt as f64 / n_len;

    let spike_penalty = 0.50 * (center_u - mean_u).max(0.0);
    let composite = 0.30 * center_u + 0.45 * mean_u + 0.25 * q20_u - spike_penalty;

    let mut sens = serde_json::Map::new();
    for n in neighbors {
        if !n.axis.is_empty()
            && n.axis != "diagonal"
            && (n.tag == "minus15Pct" || n.tag == "plus15Pct")
        {
            let entry = sens
                .entry(n.axis.clone())
                .or_insert_with(|| json!({"center": round_dp(center_u, 4)}));
            if let Some(obj) = entry.as_object_mut() {
                obj.insert(n.tag.clone(), json!(round_dp(n.single_score, 4)));
            }
        }
    }

    json!({
        "centerScore": round_dp(center_u, 4),
        "neighborMeanScore": round_dp(mean_u, 4),
        "neighborQ20Score": round_dp(q20_u, 4),
        "neighborMinScore": round_dp(min_u, 4),
        "neighborPositiveRatio": round_dp(rho_pos, 4),
        "neighborProfitableRatio": round_dp(rho_prof, 4),
        "neighborDdPassRatio": round_dp(rho_dd, 4),
        "spikePenalty": round_dp(spike_penalty, 4),
        "compositeScore": round_dp(composite, 4),
        "paramSensitivity": Value::Object(sens),
        "points": neighbors,
    })
}

/// Complete 12-check promotion gate (9 hard gates + 3 plateau gates).
pub fn evaluate_promotion_gate(best_trial: &Value, min_oos_trades: usize) -> Value {
    evaluate_promotion_gate_with_t_stat(best_trial, min_oos_trades, MIN_OOS_T_STAT)
}

pub fn evaluate_promotion_gate_with_t_stat(
    best_trial: &Value,
    min_oos_trades: usize,
    min_oos_t_stat: f64,
) -> Value {
    let (hard_ok, mut reasons) = evaluate_hard_gate(
        &best_trial["isMetrics"],
        &best_trial["oosMetrics"],
        &best_trial["stress"],
        min_oos_trades,
        min_oos_t_stat,
    );
    let nb = &best_trial["neighborhood"];
    let has_neighbors = nb["points"].as_array().is_some_and(|a| !a.is_empty());
    let pos_ratio = nb["neighborPositiveRatio"].as_f64().unwrap_or(0.0);
    let mean_score = nb["neighborMeanScore"].as_f64().unwrap_or(0.0);
    let comp_score = best_trial["compositeScore"]
        .as_f64()
        .or_else(|| nb["compositeScore"].as_f64())
        .unwrap_or(0.0);

    if !has_neighbors {
        reasons.push("缺少高原邻域评估数据".to_string());
    }
    if pos_ratio < 0.75 {
        reasons.push(format!(
            "高原正期望邻域占比 {:.1}% < 75%",
            pos_ratio * 100.0
        ));
    }
    if mean_score <= 0.0 {
        reasons.push(format!("邻域平均得分 {mean_score:.4} <= 0"));
    }
    if comp_score <= 0.10 {
        reasons.push(format!("高原综合分 J={comp_score:.4} <= 0.10"));
    }

    let passed = hard_ok && reasons.is_empty();
    json!({
        "passed": passed,
        "hardGatePassed": hard_ok,
        "neighborPositiveRatio": pos_ratio,
        "neighborMeanScore": mean_score,
        "compositeScore": comp_score,
        "rejectReasons": reasons,
    })
}
