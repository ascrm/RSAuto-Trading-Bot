use bot_core::S1Params;
use bot_domain::config::BotConfig;
use bot_domain::error::{BotError, BotResult};
use rand::seq::SliceRandom;
use rand::{Rng, SeedableRng};
use rand_chacha::ChaCha8Rng;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParamSpec {
    pub name: String,
    pub label: String,
    pub is_int: bool,
    pub default: f64,
    pub hard_min: f64,
    pub hard_max: f64,
    pub min: f64,
    pub max: f64,
    pub step: f64,
}

pub fn build_initial_s1_space() -> BTreeMap<String, ParamSpec> {
    let mut m = BTreeMap::new();
    m.insert(
        "dc_entry_period".to_string(),
        ParamSpec {
            name: "dc_entry_period".to_string(),
            label: "突破入场周期".to_string(),
            is_int: true,
            default: 20.0,
            hard_min: 12.0,
            hard_max: 48.0,
            min: 12.0,
            max: 48.0,
            step: 2.0,
        },
    );
    m.insert(
        "adx_threshold".to_string(),
        ParamSpec {
            name: "adx_threshold".to_string(),
            label: "ADX 过滤阈值".to_string(),
            is_int: false,
            default: 20.0,
            hard_min: 14.0,
            hard_max: 32.0,
            min: 14.0,
            max: 32.0,
            step: 2.0,
        },
    );
    m.insert(
        "init_sl_atr_mult".to_string(),
        ParamSpec {
            name: "init_sl_atr_mult".to_string(),
            label: "初始止损 ATR 倍数".to_string(),
            is_int: false,
            default: 2.0,
            hard_min: 1.5,
            hard_max: 3.5,
            min: 1.5,
            max: 3.5,
            step: 0.25,
        },
    );
    m.insert(
        "trailing_atr_mult".to_string(),
        ParamSpec {
            name: "trailing_atr_mult".to_string(),
            label: "追踪止盈 ATR 倍数".to_string(),
            is_int: false,
            default: 2.5,
            hard_min: 1.8,
            hard_max: 4.5,
            min: 1.8,
            max: 4.5,
            step: 0.25,
        },
    );
    m
}

pub fn locked_risk_invariants_json() -> Value {
    json!({
        "leverage": 3,
        "marginType": "ISOLATED",
        "maxRiskPerTradePct": 2.0,
        "maxNotionalEquityRatio": 0.80,
        "maxConcurrentPositions": 3,
        "dailyMaxLossPct": 6.0,
        "maxDrawdownPct": 20.0,
        "minFeeRate": 0.0005,
        "minSlippageRate": 0.0010,
        "shortFundingBlockRate": -0.002,
        "executionModel": "NEXT_BAR_OPEN",
        "warmupBars": 210
    })
}

pub fn build_optimizer_capabilities(min_oos_t_stat: f64) -> Value {
    json!({
        "strategies": ["s1_donchian"],
        "timeframes": ["1h", "4h"],
        "sampler": "pure_rust_lhs_tpe",
        "dualHaltModes": ["crossFoldHalt", "perFoldIndependent"],
        "minOosTStat": min_oos_t_stat,
        "plateauNeighbors": 12,
        "holdoutRatio": 0.20,
        "maxHoldoutOverlap": 0.50,
        "hardGateCount": 9,
        "promotionGateCount": 12
    })
}

/// Enforce non-negotiable risk invariants for all optimizer simulations.
pub fn enforce_risk_invariants(cfg: &BotConfig, slippage_override: Option<f64>) -> BotConfig {
    let mut out = cfg.clone();
    out.leverage = 3;
    out.risk_per_trade_pct = out.risk_per_trade_pct.clamp(0.2, 2.0);
    out.max_notional_equity_ratio = out.max_notional_equity_ratio.clamp(0.1, 0.80);
    out.max_concurrent_positions = out.max_concurrent_positions.clamp(1, 3);
    out.daily_max_loss_pct = out.daily_max_loss_pct.clamp(1.0, 6.0);
    out.max_drawdown_pct = out.max_drawdown_pct.clamp(5.0, 20.0);
    out.fee_rate = out.fee_rate.max(0.0005);
    let slip = slippage_override.unwrap_or(cfg.slippage_rate);
    out.slippage_rate = slip.max(0.0010);
    out
}

pub fn snap_to_step(val: f64, step: f64, hard_min: f64, hard_max: f64, is_int: bool) -> f64 {
    let clamped = val.clamp(hard_min, hard_max);
    let steps = ((clamped - hard_min) / step).round();
    let snapped = (hard_min + steps * step).clamp(hard_min, hard_max);
    if is_int {
        snapped.round()
    } else {
        (snapped * 1_000_000.0).round() / 1_000_000.0
    }
}

pub fn build_s1_params(overrides: &BTreeMap<String, f64>) -> S1Params {
    let mut p = S1Params::default();
    if let Some(&v) = overrides.get("dc_entry_period") {
        p.dc_entry_period = v.round() as usize;
    }
    if let Some(&v) = overrides.get("adx_threshold") {
        p.adx_threshold = v;
    }
    if let Some(&v) = overrides.get("init_sl_atr_mult") {
        p.init_sl_atr_mult = v;
    }
    if let Some(&v) = overrides.get("trailing_atr_mult") {
        p.trailing_atr_mult = v;
    }
    p
}

pub fn default_s1_param_map() -> BTreeMap<String, f64> {
    let mut m = BTreeMap::new();
    m.insert("dc_entry_period".to_string(), 20.0);
    m.insert("adx_threshold".to_string(), 20.0);
    m.insert("init_sl_atr_mult".to_string(), 2.0);
    m.insert("trailing_atr_mult".to_string(), 2.5);
    m
}

pub fn apply_search_space_override(
    base: &BTreeMap<String, ParamSpec>,
    overrides: &HashMap<String, (f64, f64)>,
) -> BotResult<BTreeMap<String, ParamSpec>> {
    let mut space = base.clone();
    for (k, &(raw_min, raw_max)) in overrides {
        let Some(spec) = space.get_mut(k) else {
            return Err(BotError::InvalidInput(format!("不允许调节的参数: {k}")));
        };
        if !raw_min.is_finite() || !raw_max.is_finite() {
            return Err(BotError::InvalidInput(format!(
                "参数 {k} 边界必须是有限数字"
            )));
        }
        let lo = snap_to_step(
            raw_min,
            spec.step,
            spec.hard_min,
            spec.hard_max,
            spec.is_int,
        );
        let hi = snap_to_step(
            raw_max,
            spec.step,
            spec.hard_min,
            spec.hard_max,
            spec.is_int,
        );
        if hi - lo < 2.0 * spec.step - 1e-9 {
            return Err(BotError::InvalidInput(format!(
                "参数 {k} 区间 [{lo}, {hi}] 宽度不足 2 个步长 ({})",
                spec.step
            )));
        }
        spec.min = lo;
        spec.max = hi;
    }
    Ok(space)
}

pub fn space_is_converged(space: &BTreeMap<String, ParamSpec>) -> bool {
    space
        .values()
        .all(|s| (s.max - s.min) / s.step <= 3.0 + 1e-6)
}

pub fn discrete_values(spec: &ParamSpec) -> Vec<f64> {
    let mut out = Vec::new();
    let mut idx = 0_usize;
    loop {
        let val = spec.min + idx as f64 * spec.step;
        if val > spec.max + 1e-9 {
            break;
        }
        out.push(if spec.is_int {
            val.round()
        } else {
            (val * 1_000_000.0).round() / 1_000_000.0
        });
        idx += 1;
        if idx > 1000 {
            break;
        }
    }
    if out.is_empty() {
        out.push(spec.default);
    }
    out
}

pub fn param_key(params: &BTreeMap<String, f64>) -> Vec<(String, i64)> {
    params
        .iter()
        .map(|(k, v)| (k.clone(), (*v * 1_000_000.0).round() as i64))
        .collect()
}

/// Pure-Rust deterministic LHS + lightweight TPE-guided candidate sampler (zero Optuna dependency).
pub fn sample_candidates(
    space: &BTreeMap<String, ParamSpec>,
    n_trials: usize,
    seed: u64,
    past_trials: &[(BTreeMap<String, f64>, f64)],
) -> Vec<BTreeMap<String, f64>> {
    let names: Vec<String> = space.keys().cloned().collect();
    let domains: Vec<Vec<f64>> = names.iter().map(|k| discrete_values(&space[k])).collect();
    let max_combos: usize = domains
        .iter()
        .fold(1_usize, |acc, d| acc.saturating_mul(d.len()));
    let target = n_trials.max(1).min(max_combos);

    let mut seen: HashSet<Vec<(String, i64)>> =
        past_trials.iter().map(|(p, _)| param_key(p)).collect();
    let mut out: Vec<BTreeMap<String, f64>> = Vec::with_capacity(target);
    let mut rng = ChaCha8Rng::seed_from_u64(seed);

    // Small domain -> shuffle full Cartesian grid
    if max_combos <= target * 2 {
        let mut grid: Vec<BTreeMap<String, f64>> = vec![BTreeMap::new()];
        for (idx, name) in names.iter().enumerate() {
            let mut next = Vec::with_capacity(grid.len() * domains[idx].len());
            for g in &grid {
                for &val in &domains[idx] {
                    let mut c = g.clone();
                    c.insert(name.clone(), val);
                    next.push(c);
                }
            }
            grid = next;
        }
        grid.shuffle(&mut rng);
        for cand in grid {
            if out.len() >= target {
                break;
            }
            if seen.insert(param_key(&cand)) {
                out.push(cand);
            }
        }
        return out;
    }

    // Lightweight TPE-guided proposals for top half when history exists (>= 12 trials)
    if past_trials.len() >= 12 {
        let mut sorted = past_trials.to_vec();
        sorted.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
        let elite_n = (sorted.len() / 4).max(3).min(sorted.len());
        let elite = &sorted[..elite_n];
        let tpe_quota = target / 2;
        for _ in 0..(tpe_quota * 4) {
            if out.len() >= tpe_quota {
                break;
            }
            let base = &elite[rng.gen_range(0..elite.len())].0;
            let mut cand = BTreeMap::new();
            for (idx, name) in names.iter().enumerate() {
                let dom = &domains[idx];
                let center = base.get(name).copied().unwrap_or(space[name].default);
                let c_pos = dom
                    .iter()
                    .enumerate()
                    .min_by(|a, b| {
                        (a.1 - center)
                            .abs()
                            .partial_cmp(&(b.1 - center).abs())
                            .unwrap_or(std::cmp::Ordering::Equal)
                    })
                    .map(|(i, _)| i)
                    .unwrap_or(0);
                let offset: isize = rng.gen_range(-2..=2);
                let picked = (c_pos as isize + offset).clamp(0, (dom.len() - 1) as isize) as usize;
                cand.insert(name.clone(), dom[picked]);
            }
            if seen.insert(param_key(&cand)) {
                out.push(cand);
            }
        }
    }

    // Stratified Latin Hypercube Sampling for remainder
    let remain = target.saturating_sub(out.len());
    if remain > 0 {
        let mut buckets: Vec<Vec<usize>> = Vec::with_capacity(names.len());
        for _ in &names {
            let mut b: Vec<usize> = (0..remain).collect();
            b.shuffle(&mut rng);
            buckets.push(b);
        }
        #[allow(clippy::needless_range_loop)]
        for i in 0..remain {
            let mut cand = BTreeMap::new();
            for (n_idx, name) in names.iter().enumerate() {
                let frac = (buckets[n_idx][i] as f64 + rng.gen::<f64>()) / remain as f64;
                let dom = &domains[n_idx];
                let d_idx = ((frac * dom.len() as f64).floor() as usize).min(dom.len() - 1);
                cand.insert(name.clone(), dom[d_idx]);
            }
            if seen.insert(param_key(&cand)) {
                out.push(cand);
            }
        }
    }

    // Deterministic random fill for any dedup shortfall
    for _ in 0..(target * 6) {
        if out.len() >= target {
            break;
        }
        let mut cand = BTreeMap::new();
        for (idx, name) in names.iter().enumerate() {
            let dom = &domains[idx];
            let v = dom[rng.gen_range(0..dom.len())];
            cand.insert(name.clone(), v);
        }
        if seen.insert(param_key(&cand)) {
            out.push(cand);
        }
    }

    out
}

pub fn space_to_json(space: &BTreeMap<String, ParamSpec>) -> Value {
    let mut map = serde_json::Map::new();
    for (k, v) in space {
        map.insert(
            k.clone(),
            serde_json::to_value(v).unwrap_or_else(|_| json!({})),
        );
    }
    Value::Object(map)
}
