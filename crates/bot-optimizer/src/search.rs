use bot_core::S1Params;
use bot_domain::config::BotConfig;
use bot_domain::dto::{S1FixedParamsOverrideDto, SessionRiskOverrideDto};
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
            hard_min: 1.75,
            hard_max: 4.5,
            min: 1.75,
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
        "minSlippageRate": 0.0005,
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
        "minOosTStatByTimeframe": {"1h": min_oos_t_stat, "4h": 1.25},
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
    out.slippage_rate = slip.max(0.0005);
    out
}

/// Effective risk & cost snapshot persisted into each session config.
pub fn effective_risk_json(cfg: &BotConfig) -> Value {
    let eff = enforce_risk_invariants(cfg, None);
    json!({
        "leverage": eff.leverage,
        "marginType": "ISOLATED",
        "riskPerTradePct": eff.risk_per_trade_pct,
        "maxNotionalEquityRatio": eff.max_notional_equity_ratio,
        "maxConcurrentPositions": eff.max_concurrent_positions,
        "dailyMaxLossPct": eff.daily_max_loss_pct,
        "maxDrawdownPct": eff.max_drawdown_pct,
        "feeRate": eff.fee_rate,
        "slippageRate": eff.slippage_rate,
        "shortFundingBlockRate": -0.002,
        "executionModel": "NEXT_BAR_OPEN",
        "warmupBars": 210
    })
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

pub fn promotion_gate_rules_json() -> Value {
    json!({
        "minOosTStat1h": 1.50,
        "minOosTStat4h": 1.25,
        "maxOosDrawdownPct": 18.0,
        "minPositiveFoldRatio": 0.50,
        "minPositiveSymbolRatio": 0.50,
        "minActiveSymbolRatio": 0.50,
        "maxSymbolProfitShare": 0.40,
        "maxSymbolProfitShareSmallPool": 0.50,
        "minDoubleSlippagePf": 1.02,
        "exTopTradesDropPct": 0.01,
        "minExTopPf": 1.00,
        "minWfaEfficiencyRatio": 0.45,
        "minNeighborPositiveRatio": 0.75,
        "minNeighborMeanScore": 0.0,
        "minCompositeScore": 0.10
    })
}

pub fn session_override_specs_json() -> Value {
    json!({
        "riskPerTradePct": {
            "group": "risk",
            "label": "单笔风险比例",
            "min": 0.25,
            "max": 2.0,
            "step": 0.05,
            "unit": "%",
            "isInt": false
        },
        "maxConcurrentPositions": {
            "group": "risk",
            "label": "最大同时持仓数",
            "min": 1,
            "max": 3,
            "step": 1,
            "unit": "个",
            "isInt": true
        },
        "dc_exit_period": {
            "group": "strategy",
            "label": "反向通道平仓周期",
            "min": 0,
            "max": 30,
            "allowedZero": true,
            "nonzeroMin": 6,
            "step": 1,
            "default": 0,
            "unit": "根",
            "isInt": true
        },
        "max_stretch_atr": {
            "group": "strategy",
            "label": "防追高乖离上限",
            "min": 2.0,
            "max": 8.0,
            "step": 0.5,
            "default": 8.0,
            "unit": "ATR",
            "isInt": false
        },
        "breakeven_r": {
            "group": "strategy",
            "label": "保本止损触发倍数",
            "min": 0.0,
            "max": 3.0,
            "allowedZero": true,
            "nonzeroMin": 0.5,
            "step": 0.25,
            "default": 1.5,
            "unit": "R",
            "isInt": false
        },
        "vol_multiplier": {
            "group": "strategy",
            "label": "突破放量门槛",
            "min": 0.0,
            "max": 2.5,
            "step": 0.1,
            "default": 1.2,
            "unit": "x",
            "isInt": false
        }
    })
}

pub fn apply_session_risk_override(
    cfg: &BotConfig,
    ov: Option<&SessionRiskOverrideDto>,
) -> BotResult<BotConfig> {
    let mut out = cfg.clone();
    if let Some(r) = ov {
        if let Some(v) = r.risk_per_trade_pct {
            if !v.is_finite() || !(0.25..=2.0).contains(&v) {
                return Err(BotError::InvalidInput(
                    "会话级单笔风险比例须在 0.25% ~ 2.0% 之间".to_string(),
                ));
            }
            out.risk_per_trade_pct = v;
        }
        if let Some(n) = r.max_concurrent_positions {
            if !(1..=3).contains(&n) {
                return Err(BotError::InvalidInput(
                    "会话级最大同时持仓数须在 1 ~ 3 之间".to_string(),
                ));
            }
            out.max_concurrent_positions = n;
        }
    }
    Ok(enforce_risk_invariants(&out, None))
}

pub fn apply_s1_fixed_override(ov: Option<&S1FixedParamsOverrideDto>) -> BotResult<S1Params> {
    let mut p = S1Params::default();
    if let Some(f) = ov {
        if let Some(v) = f.dc_exit_period {
            if v != 0 && !(6..=30).contains(&v) {
                return Err(BotError::InvalidInput(
                    "反向通道平仓周期须为 0（关闭）或 6 ~ 30 之间的整数".to_string(),
                ));
            }
            p.dc_exit_period = v;
        }
        if let Some(v) = f.max_stretch_atr {
            if !v.is_finite() || !(2.0..=8.0).contains(&v) {
                return Err(BotError::InvalidInput(
                    "防追高乖离上限须在 2.0 ~ 8.0 之间".to_string(),
                ));
            }
            p.max_stretch_atr = v;
        }
        if let Some(v) = f.breakeven_r {
            if !v.is_finite() || (v != 0.0 && !(0.5..=3.0).contains(&v)) {
                return Err(BotError::InvalidInput(
                    "保本止损触发倍数须为 0（关闭）或 0.5 ~ 3.0 之间".to_string(),
                ));
            }
            p.breakeven_r = v;
        }
        if let Some(v) = f.vol_multiplier {
            if !v.is_finite() || !(0.0..=2.5).contains(&v) {
                return Err(BotError::InvalidInput(
                    "突破放量门槛须在 0.0 ~ 2.5 之间".to_string(),
                ));
            }
            p.vol_multiplier = v;
        }
    }
    Ok(p)
}

pub fn build_s1_params_from_base(base: &S1Params, overrides: &BTreeMap<String, f64>) -> S1Params {
    let mut p = base.clone();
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

pub fn build_s1_params(overrides: &BTreeMap<String, f64>) -> S1Params {
    build_s1_params_from_base(&S1Params::default(), overrides)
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

/// Gently shrink search bounds toward top-quartile elites (at most 35% per side per round).
pub fn shrink_search_space_around_elites(
    current: &BTreeMap<String, ParamSpec>,
    past_trials: &[(BTreeMap<String, f64>, f64)],
) -> BTreeMap<String, ParamSpec> {
    if past_trials.len() < 12 {
        return current.clone();
    }
    let mut sorted = past_trials.to_vec();
    sorted.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    let elite_n = (sorted.len() / 4).max(4).min(sorted.len());
    let elite = &sorted[..elite_n];

    let mut next = current.clone();
    for (name, spec) in next.iter_mut() {
        let mut e_min = f64::INFINITY;
        let mut e_max = f64::NEG_INFINITY;
        for (pmap, _) in elite {
            if let Some(&v) = pmap.get(name) {
                if v.is_finite() {
                    e_min = e_min.min(v);
                    e_max = e_max.max(v);
                }
            }
        }
        if !e_min.is_finite() || !e_max.is_finite() {
            continue;
        }
        let width = (spec.max - spec.min).max(spec.step);
        let max_shrink = width * 0.35;
        let raw_lo = (e_min - spec.step).clamp(spec.min, spec.min + max_shrink);
        let raw_hi = (e_max + spec.step).clamp(spec.max - max_shrink, spec.max);
        let mut lo = snap_to_step(raw_lo, spec.step, spec.min, spec.max, spec.is_int);
        let mut hi = snap_to_step(raw_hi, spec.step, spec.min, spec.max, spec.is_int);
        if hi - lo < 2.0 * spec.step - 1e-9 {
            let mid = snap_to_step((lo + hi) * 0.5, spec.step, spec.min, spec.max, spec.is_int);
            lo = snap_to_step(mid - spec.step, spec.step, spec.min, spec.max, spec.is_int);
            hi = snap_to_step(mid + spec.step, spec.step, spec.min, spec.max, spec.is_int);
            if hi - lo < 2.0 * spec.step - 1e-9 {
                lo = spec.min;
                hi = spec.max;
            }
        }
        spec.min = lo;
        spec.max = hi;
    }
    next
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
