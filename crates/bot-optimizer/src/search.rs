use bot_core::{S1Params, S2Params};
use serde_json::{json, Value};
use std::collections::HashMap;

fn normalize_param_key(k: &str) -> String {
    k.chars()
        .filter(|c| *c != '_')
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

pub fn merge_params_flexible(mut base_val: Value, raw: &Value) -> Value {
    let (Some(base_obj), Some(raw_obj)) = (base_val.as_object_mut(), raw.as_object()) else {
        return base_val;
    };
    let lookup: HashMap<String, String> = base_obj
        .keys()
        .map(|k| (normalize_param_key(k), k.clone()))
        .collect();
    for (rk, rv) in raw_obj {
        let Some(target_key) = lookup.get(&normalize_param_key(rk)) else {
            continue;
        };
        let Some(num) = rv.as_f64().filter(|x| x.is_finite()) else {
            continue;
        };
        let is_int = base_obj
            .get(target_key)
            .is_some_and(|v| v.is_u64() || v.is_i64());
        if is_int {
            base_obj.insert(target_key.clone(), json!(num.round().max(0.0) as u64));
        } else {
            base_obj.insert(target_key.clone(), json!(num));
        }
    }
    base_val
}

pub fn parse_s1_params_flexible(base: &S1Params, raw: &Value) -> S1Params {
    let merged = merge_params_flexible(serde_json::to_value(base).unwrap_or_else(|_| json!({})), raw);
    let mut p: S1Params = serde_json::from_value(merged).unwrap_or_else(|_| base.clone());
    p.ema_period = p.ema_period.clamp(20, 400);
    p.dc_entry_period = p.dc_entry_period.clamp(5, 120);
    if p.dc_exit_period != 0 {
        p.dc_exit_period = p.dc_exit_period.clamp(3, 80);
    }
    p.atr_period = p.atr_period.clamp(5, 50);
    p.adx_period = p.adx_period.clamp(5, 50);
    p.adx_threshold = p.adx_threshold.clamp(0.0, 60.0);
    p.vol_ma_period = p.vol_ma_period.clamp(5, 100);
    p.vol_multiplier = p.vol_multiplier.clamp(0.0, 5.0);
    p.max_stretch_atr = p.max_stretch_atr.clamp(1.0, 20.0);
    p.init_sl_atr_mult = p.init_sl_atr_mult.clamp(0.5, 8.0);
    p.min_sl_pct = p.min_sl_pct.clamp(0.2, 20.0);
    p.max_sl_pct = p.max_sl_pct.clamp(p.min_sl_pct.max(0.5), 30.0);
    p.breakeven_r = p.breakeven_r.clamp(0.0, 10.0);
    p.trailing_atr_mult = p.trailing_atr_mult.clamp(0.5, 10.0);
    p.cooldown_hours = p.cooldown_hours.clamp(0.0, 72.0);
    p
}

pub fn parse_s2_params_flexible(base: &S2Params, raw: &Value) -> S2Params {
    let merged = merge_params_flexible(serde_json::to_value(base).unwrap_or_else(|_| json!({})), raw);
    let mut p: S2Params = serde_json::from_value(merged).unwrap_or_else(|_| base.clone());
    p.atr_period = p.atr_period.clamp(5, 50);
    p.min_quote_volume_24h = p.min_quote_volume_24h.max(0.0);
    p.s2a_oi_15m_min_pct = p.s2a_oi_15m_min_pct.clamp(0.5, 50.0);
    p.s2a_oi_1h_min_pct = p.s2a_oi_1h_min_pct.clamp(0.5, 80.0);
    p.s2a_gain_min_pct = p.s2a_gain_min_pct.clamp(0.1, 20.0);
    p.s2a_gain_max_pct = p.s2a_gain_max_pct.clamp(p.s2a_gain_min_pct, 40.0);
    p.s2a_breakout_lookback = p.s2a_breakout_lookback.clamp(3, 96);
    p.s2a_taker_ratio_min = p.s2a_taker_ratio_min.clamp(0.5, 5.0);
    p.s2a_sl_atr_mult = p.s2a_sl_atr_mult.clamp(0.5, 8.0);
    p.s2a_min_sl_pct = p.s2a_min_sl_pct.clamp(0.2, 15.0);
    p.s2a_max_sl_pct = p.s2a_max_sl_pct.clamp(p.s2a_min_sl_pct, 20.0);
    p.s2a_trailing_act_pct = p.s2a_trailing_act_pct.clamp(0.3, 25.0);
    p.s2a_trailing_callback_pct = p.s2a_trailing_callback_pct.clamp(0.2, 15.0);
    p.s2a_max_hold_hours = p.s2a_max_hold_hours.clamp(0.5, 72.0);
    p.s2b_change_24h_min_pct = p.s2b_change_24h_min_pct.clamp(5.0, 120.0);
    p.s2b_stall_bars = p.s2b_stall_bars.clamp(1, 20);
    p.s2b_break_low_lookback = p.s2b_break_low_lookback.clamp(2, 48);
    p.s2b_drop_min_pct = p.s2b_drop_min_pct.clamp(0.5, 25.0);
    p.s2b_drop_max_pct = p.s2b_drop_max_pct.clamp(p.s2b_drop_min_pct, 40.0);
    p.s2b_oi_drop_min_pct = p.s2b_oi_drop_min_pct.clamp(0.5, 40.0);
    p.s2b_taker_ratio_max = p.s2b_taker_ratio_max.clamp(0.1, 2.0);
    p.s2b_sl_atr_mult = p.s2b_sl_atr_mult.clamp(0.5, 8.0);
    p.s2b_max_sl_pct = p.s2b_max_sl_pct.clamp(0.5, 25.0);
    p.s2b_partial_r = p.s2b_partial_r.clamp(0.5, 10.0);
    p.s2b_partial_ratio_pct = p.s2b_partial_ratio_pct.clamp(0.0, 100.0);
    p.s2b_trailing_act_pct = p.s2b_trailing_act_pct.clamp(0.5, 30.0);
    p.s2b_trailing_callback_pct = p.s2b_trailing_callback_pct.clamp(0.3, 15.0);
    p.s2b_max_hold_hours = p.s2b_max_hold_hours.clamp(0.5, 96.0);
    p.s2b_cooldown_hours = p.s2b_cooldown_hours.clamp(0.0, 72.0);
    p
}
