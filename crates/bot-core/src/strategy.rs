use crate::indicators::{calc_atr, compute_chart_indicators, ChartIndicators};
use bot_domain::dto::{KLineBar, S1BacktestParamsDto, S2BacktestParamsDto};
use bot_domain::{STRATEGY_S1_ID, STRATEGY_S2A_ID, STRATEGY_S2B_ID};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const S1_COOLDOWN_MS: i64 = 4 * 3_600_000;
pub const S2B_COOLDOWN_MS: i64 = 12 * 3_600_000;
pub const S2A_MAX_HOLD_MS: i64 = 4 * 3_600_000;
pub const S2B_MAX_HOLD_MS: i64 = 12 * 3_600_000;

/// S1 parameters in **snake_case** (matches `strategy_profiles.params` JSON contract).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct S1Params {
    pub ema_period: usize,
    pub dc_entry_period: usize,
    pub dc_exit_period: usize,
    pub atr_period: usize,
    pub adx_period: usize,
    pub adx_threshold: f64,
    pub vol_ma_period: usize,
    pub vol_multiplier: f64,
    pub max_stretch_atr: f64,
    pub init_sl_atr_mult: f64,
    pub min_sl_pct: f64,
    pub max_sl_pct: f64,
    pub breakeven_r: f64,
    pub trailing_atr_mult: f64,
    pub cooldown_hours: f64,
}

impl Default for S1Params {
    fn default() -> Self {
        Self {
            ema_period: 200,
            dc_entry_period: 20,
            dc_exit_period: 0,
            atr_period: 14,
            adx_period: 14,
            adx_threshold: 20.0,
            vol_ma_period: 20,
            vol_multiplier: 1.2,
            max_stretch_atr: 8.0,
            init_sl_atr_mult: 2.0,
            min_sl_pct: 1.5,
            max_sl_pct: 8.0,
            breakeven_r: 1.5,
            trailing_atr_mult: 2.5,
            cooldown_hours: 4.0,
        }
    }
}

impl S1Params {
    pub fn warmup_bars(&self) -> usize {
        self.ema_period
            .max(self.dc_entry_period)
            .max(self.dc_exit_period)
            .max(self.adx_period * 2)
            .max(self.vol_ma_period)
            .max(self.atr_period)
    }

    pub fn from_dto(d: &S1BacktestParamsDto) -> Self {
        Self {
            ema_period: d.ema_period,
            dc_entry_period: d.dc_entry_period,
            dc_exit_period: d.dc_exit_period,
            atr_period: d.atr_period,
            adx_period: d.adx_period,
            adx_threshold: d.adx_threshold,
            vol_ma_period: d.vol_ma_period,
            vol_multiplier: d.vol_multiplier,
            max_stretch_atr: d.max_stretch_atr,
            init_sl_atr_mult: d.init_sl_atr_mult,
            min_sl_pct: d.min_sl_pct,
            max_sl_pct: d.max_sl_pct,
            breakeven_r: d.breakeven_r,
            trailing_atr_mult: d.trailing_atr_mult,
            cooldown_hours: d.cooldown_hours,
        }
    }

    pub fn base_indicator_key(&self) -> (usize, usize, usize, usize, usize) {
        (
            self.ema_period,
            self.dc_exit_period,
            self.atr_period,
            self.adx_period,
            self.vol_ma_period,
        )
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct S2Params {
    pub atr_period: usize,
    pub min_quote_volume_24h: f64,
    pub s2a_oi_15m_min_pct: f64,
    pub s2a_oi_1h_min_pct: f64,
    pub s2a_gain_min_pct: f64,
    pub s2a_gain_max_pct: f64,
    pub s2a_breakout_lookback: usize,
    pub s2a_taker_ratio_min: f64,
    pub s2a_funding_max_pct: f64,
    pub s2a_sl_atr_mult: f64,
    pub s2a_min_sl_pct: f64,
    pub s2a_max_sl_pct: f64,
    pub s2a_trailing_act_pct: f64,
    pub s2a_trailing_callback_pct: f64,
    pub s2a_oi_exit_drop_pct: f64,
    pub s2a_oi_exit_min_profit_pct: f64,
    pub s2a_max_hold_hours: f64,
    pub s2a_time_stop_min_profit_pct: f64,
    pub s2b_change_24h_min_pct: f64,
    pub s2b_stall_bars: usize,
    pub s2b_break_low_lookback: usize,
    pub s2b_drop_min_pct: f64,
    pub s2b_drop_max_pct: f64,
    pub s2b_oi_drop_min_pct: f64,
    pub s2b_taker_ratio_max: f64,
    pub s2b_funding_min_pct: f64,
    pub s2b_sl_atr_mult: f64,
    pub s2b_max_sl_pct: f64,
    pub s2b_partial_r: f64,
    pub s2b_partial_ratio_pct: f64,
    pub s2b_trailing_act_pct: f64,
    pub s2b_trailing_callback_pct: f64,
    pub s2b_max_hold_hours: f64,
    pub s2b_time_stop_min_profit_pct: f64,
    pub s2b_cooldown_hours: f64,
}

impl Default for S2Params {
    fn default() -> Self {
        Self {
            atr_period: 14,
            min_quote_volume_24h: 30_000_000.0,
            s2a_oi_15m_min_pct: 5.0,
            s2a_oi_1h_min_pct: 10.0,
            s2a_gain_min_pct: 1.5,
            s2a_gain_max_pct: 5.0,
            s2a_breakout_lookback: 12,
            s2a_taker_ratio_min: 1.30,
            s2a_funding_max_pct: 0.01,
            s2a_sl_atr_mult: 1.5,
            s2a_min_sl_pct: 1.2,
            s2a_max_sl_pct: 3.5,
            s2a_trailing_act_pct: 3.0,
            s2a_trailing_callback_pct: 1.8,
            s2a_oi_exit_drop_pct: 4.0,
            s2a_oi_exit_min_profit_pct: 1.0,
            s2a_max_hold_hours: 4.0,
            s2a_time_stop_min_profit_pct: 0.5,
            s2b_change_24h_min_pct: 25.0,
            s2b_stall_bars: 2,
            s2b_break_low_lookback: 4,
            s2b_drop_min_pct: 3.0,
            s2b_drop_max_pct: 8.0,
            s2b_oi_drop_min_pct: 3.0,
            s2b_taker_ratio_max: 0.80,
            s2b_funding_min_pct: -0.10,
            s2b_sl_atr_mult: 2.0,
            s2b_max_sl_pct: 4.0,
            s2b_partial_r: 2.0,
            s2b_partial_ratio_pct: 50.0,
            s2b_trailing_act_pct: 6.0,
            s2b_trailing_callback_pct: 2.5,
            s2b_max_hold_hours: 12.0,
            s2b_time_stop_min_profit_pct: 1.0,
            s2b_cooldown_hours: 12.0,
        }
    }
}

impl S2Params {
    pub fn from_dto(d: &S2BacktestParamsDto) -> Self {
        Self {
            atr_period: d.atr_period,
            min_quote_volume_24h: d.min_quote_volume_24h,
            s2a_oi_15m_min_pct: d.s2a_oi_15m_min_pct,
            s2a_oi_1h_min_pct: d.s2a_oi_1h_min_pct,
            s2a_gain_min_pct: d.s2a_gain_min_pct,
            s2a_gain_max_pct: d.s2a_gain_max_pct,
            s2a_breakout_lookback: d.s2a_breakout_lookback,
            s2a_taker_ratio_min: d.s2a_taker_ratio_min,
            s2a_funding_max_pct: d.s2a_funding_max_pct,
            s2a_sl_atr_mult: d.s2a_sl_atr_mult,
            s2a_min_sl_pct: d.s2a_min_sl_pct,
            s2a_max_sl_pct: d.s2a_max_sl_pct,
            s2a_trailing_act_pct: d.s2a_trailing_act_pct,
            s2a_trailing_callback_pct: d.s2a_trailing_callback_pct,
            s2a_oi_exit_drop_pct: d.s2a_oi_exit_drop_pct,
            s2a_oi_exit_min_profit_pct: d.s2a_oi_exit_min_profit_pct,
            s2a_max_hold_hours: d.s2a_max_hold_hours,
            s2a_time_stop_min_profit_pct: d.s2a_time_stop_min_profit_pct,
            s2b_change_24h_min_pct: d.s2b_change_24h_min_pct,
            s2b_stall_bars: d.s2b_stall_bars,
            s2b_break_low_lookback: d.s2b_break_low_lookback,
            s2b_drop_min_pct: d.s2b_drop_min_pct,
            s2b_drop_max_pct: d.s2b_drop_max_pct,
            s2b_oi_drop_min_pct: d.s2b_oi_drop_min_pct,
            s2b_taker_ratio_max: d.s2b_taker_ratio_max,
            s2b_funding_min_pct: d.s2b_funding_min_pct,
            s2b_sl_atr_mult: d.s2b_sl_atr_mult,
            s2b_max_sl_pct: d.s2b_max_sl_pct,
            s2b_partial_r: d.s2b_partial_r,
            s2b_partial_ratio_pct: d.s2b_partial_ratio_pct,
            s2b_trailing_act_pct: d.s2b_trailing_act_pct,
            s2b_trailing_callback_pct: d.s2b_trailing_callback_pct,
            s2b_max_hold_hours: d.s2b_max_hold_hours,
            s2b_time_stop_min_profit_pct: d.s2b_time_stop_min_profit_pct,
            s2b_cooldown_hours: d.s2b_cooldown_hours,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct FundingPoint {
    pub ts: i64,
    pub rate: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct OiPoint {
    pub ts: i64,
    pub value: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct RatioPoint {
    pub ts: i64,
    pub ratio: f64,
}

#[derive(Debug, Clone)]
pub struct SignalDecision {
    pub action: String,
    pub strategy: String,
    pub symbol: String,
    pub entry_price: f64,
    pub stop_loss: f64,
    pub atr: f64,
    pub reason: String,
    pub meta: Value,
}

impl SignalDecision {
    pub fn hold(strategy: &str, symbol: &str, reason: impl Into<String>) -> Self {
        Self {
            action: "HOLD".to_string(),
            strategy: strategy.to_string(),
            symbol: symbol.to_string(),
            entry_price: 0.0,
            stop_loss: 0.0,
            atr: 0.0,
            reason: reason.into(),
            meta: json!({}),
        }
    }
}

#[derive(Debug, Clone)]
pub struct ExitDecision {
    pub action: String,
    pub reason: String,
    pub new_sl: Option<f64>,
    pub close_ratio: f64,
    pub is_stop_loss: bool,
}

impl ExitDecision {
    pub fn hold() -> Self {
        Self {
            action: "HOLD".to_string(),
            reason: String::new(),
            new_sl: None,
            close_ratio: 0.0,
            is_stop_loss: false,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct StrategyPositionState {
    pub strategy: String,
    pub side: String,
    pub entry_price: f64,
    pub stop_loss: f64,
    pub init_stop_loss: f64,
    pub take_profit: f64,
    pub peak_price: f64,
    pub trough_price: f64,
    pub opened_at_ms: i64,
    pub partial_closed: bool,
    pub trailing_activated: bool,
    pub trailing_activation: f64,
    pub trailing_callback_pct: f64,
    pub peak_oi: f64,
}

fn resolve_idx(len: usize, bar_idx: isize) -> Option<usize> {
    let idx = if bar_idx < 0 {
        len as isize + bar_idx
    } else {
        bar_idx
    };
    if idx < 0 || idx as usize >= len {
        None
    } else {
        Some(idx as usize)
    }
}

// @AGENT_SECTION_BEGIN:s1_entry
pub fn evaluate_s1_entry(
    symbol: &str,
    candles: &[KLineBar],
    enable_short: bool,
    bar_idx: isize,
    indicators: Option<&ChartIndicators>,
    params: &S1Params,
) -> SignalDecision {
    let Some(idx) = resolve_idx(candles.len(), bar_idx) else {
        return SignalDecision::hold(STRATEGY_S1_ID, symbol, "K 线索引越界");
    };
    if idx < params.warmup_bars() {
        return SignalDecision::hold(STRATEGY_S1_ID, symbol, "预热 K 线不足");
    }

    let owned_ind;
    let ind = match indicators {
        Some(i) => i,
        None => {
            owned_ind = compute_chart_indicators(
                candles,
                params.ema_period,
                params.dc_entry_period,
                params.dc_exit_period,
                params.atr_period,
                params.adx_period,
                params.vol_ma_period,
            );
            &owned_ind
        }
    };

    let (Some(ema200), Some(dc_hi), Some(dc_lo), Some(atr14), Some(adx14), Some(vol_ma)) = (
        ind.ema200.get(idx).copied().flatten(),
        ind.dc20_high.get(idx).copied().flatten(),
        ind.dc20_low.get(idx).copied().flatten(),
        ind.atr14.get(idx).copied().flatten(),
        ind.adx14.get(idx).copied().flatten(),
        ind.vol_ma20.get(idx).copied().flatten(),
    ) else {
        return SignalDecision::hold(STRATEGY_S1_ID, symbol, "指标尚未就绪");
    };

    let bar = &candles[idx];
    let close = bar.close;
    let volume = bar.volume;
    if !close.is_finite() || close <= 0.0 || !atr14.is_finite() || atr14 <= 0.0 {
        return SignalDecision::hold(STRATEGY_S1_ID, symbol, "价格或 ATR 无效");
    }

    if params.vol_multiplier > 0.0 && volume <= params.vol_multiplier * vol_ma {
        return SignalDecision::hold(STRATEGY_S1_ID, symbol, "成交量未满足放量阈值");
    }
    if params.adx_threshold > 0.0 && adx14 <= params.adx_threshold {
        return SignalDecision::hold(STRATEGY_S1_ID, symbol, "ADX 趋势强度不足");
    }

    let min_sl = params.min_sl_pct / 100.0;
    let max_sl = params.max_sl_pct / 100.0;

    if close > ema200 && close > dc_hi {
        let stretch = (close - ema200) / atr14;
        if params.max_stretch_atr > 0.0 && stretch >= params.max_stretch_atr {
            return SignalDecision::hold(STRATEGY_S1_ID, symbol, "乖离过大禁止追高");
        }
        let mut init_sl = close - params.init_sl_atr_mult * atr14;
        let sl_pct = (close - init_sl).abs() / close;
        if sl_pct < min_sl {
            init_sl = close * (1.0 - min_sl);
        } else if sl_pct > max_sl {
            return SignalDecision::hold(STRATEGY_S1_ID, symbol, "初始止损距离超过上限，放弃开多");
        }
        return SignalDecision {
            action: "OPEN_LONG".to_string(),
            strategy: STRATEGY_S1_ID.to_string(),
            symbol: symbol.to_string(),
            entry_price: close,
            stop_loss: init_sl,
            atr: atr14,
            reason: format!("突破DC{}高点且ADX={adx14:.1}放量", params.dc_entry_period),
            meta: json!({
                "ema200": ema200,
                "dc_entry_high": dc_hi,
                "adx14": adx14,
                "stretch_atr": stretch,
                "vol_ratio": if vol_ma > 0.0 { volume / vol_ma } else { 0.0 }
            }),
        };
    }

    if enable_short && close < ema200 && close < dc_lo {
        let stretch = (ema200 - close) / atr14;
        if params.max_stretch_atr > 0.0 && stretch >= params.max_stretch_atr {
            return SignalDecision::hold(STRATEGY_S1_ID, symbol, "乖离过大禁止追空");
        }
        let mut init_sl = close + params.init_sl_atr_mult * atr14;
        let sl_pct = (init_sl - close).abs() / close;
        if sl_pct < min_sl {
            init_sl = close * (1.0 + min_sl);
        } else if sl_pct > max_sl {
            return SignalDecision::hold(STRATEGY_S1_ID, symbol, "初始止损距离超过上限，放弃开空");
        }
        return SignalDecision {
            action: "OPEN_SHORT".to_string(),
            strategy: STRATEGY_S1_ID.to_string(),
            symbol: symbol.to_string(),
            entry_price: close,
            stop_loss: init_sl,
            atr: atr14,
            reason: format!("跌破DC{}低点且ADX={adx14:.1}放量", params.dc_entry_period),
            meta: json!({
                "ema200": ema200,
                "dc_entry_low": dc_lo,
                "adx14": adx14,
                "stretch_atr": stretch,
                "vol_ratio": if vol_ma > 0.0 { volume / vol_ma } else { 0.0 }
            }),
        };
    }

    SignalDecision::hold(STRATEGY_S1_ID, symbol, "未触发突破信号")
}
// @AGENT_SECTION_END:s1_entry

// @AGENT_SECTION_BEGIN:s1_exit
pub fn evaluate_s1_trailing_sl(
    pos: &StrategyPositionState,
    candles: &[KLineBar],
    bar_idx: isize,
    indicators: Option<&ChartIndicators>,
    params: &S1Params,
) -> ExitDecision {
    let Some(idx) = resolve_idx(candles.len(), bar_idx) else {
        return ExitDecision::hold();
    };
    let owned_ind;
    let ind = match indicators {
        Some(i) => i,
        None => {
            owned_ind = compute_chart_indicators(
                candles,
                params.ema_period,
                params.dc_entry_period,
                params.dc_exit_period,
                params.atr_period,
                params.adx_period,
                params.vol_ma_period,
            );
            &owned_ind
        }
    };

    let Some(atr14) = ind.atr14.get(idx).copied().flatten() else {
        return ExitDecision::hold();
    };
    let dc10_hi = if params.dc_exit_period > 0 {
        ind.dc10_high.get(idx).copied().flatten()
    } else {
        None
    };
    let dc10_lo = if params.dc_exit_period > 0 {
        ind.dc10_low.get(idx).copied().flatten()
    } else {
        None
    };

    let entry = pos.entry_price;
    let init_r = (entry - pos.init_stop_loss).abs();
    let cur_sl = pos.stop_loss;
    let bar = &candles[idx];
    let close = bar.close;
    if init_r <= 0.0 || close <= 0.0 {
        return ExitDecision::hold();
    }

    if pos.side == "LONG" {
        let peak_high = pos.peak_price.max(bar.high);
        let atr_trail = peak_high - params.trailing_atr_mult * atr14;
        let mut candidate = dc10_lo.map_or(atr_trail, |d| d.max(atr_trail));
        let be_triggered =
            params.breakeven_r > 0.0 && (peak_high - entry) >= params.breakeven_r * init_r;
        let be_sl = entry * 1.0030;
        if be_triggered {
            candidate = candidate.max(be_sl);
        }
        candidate = candidate.min(close * 0.999);

        let moved_be = be_triggered && cur_sl < be_sl && candidate >= be_sl;
        let moved_ratchet = candidate > cur_sl * 1.002;
        if moved_be || moved_ratchet {
            return ExitDecision {
                action: "UPDATE_SL".to_string(),
                reason: if moved_be {
                    "触发保本移损"
                } else {
                    "追踪止损上移"
                }
                .to_string(),
                new_sl: Some(candidate),
                close_ratio: 0.0,
                is_stop_loss: false,
            };
        }
    } else {
        let trough_low = if pos.trough_price > 0.0 {
            pos.trough_price.min(bar.low)
        } else {
            bar.low
        };
        let atr_trail = trough_low + params.trailing_atr_mult * atr14;
        let mut candidate = dc10_hi.map_or(atr_trail, |d| d.min(atr_trail));
        let be_triggered =
            params.breakeven_r > 0.0 && (entry - trough_low) >= params.breakeven_r * init_r;
        let be_sl = entry * 0.9970;
        if be_triggered {
            candidate = candidate.min(be_sl);
        }
        candidate = candidate.max(close * 1.001);

        let moved_be = be_triggered && cur_sl > be_sl && candidate <= be_sl;
        let moved_ratchet = cur_sl <= 0.0 || candidate < cur_sl * 0.998;
        if moved_be || moved_ratchet {
            return ExitDecision {
                action: "UPDATE_SL".to_string(),
                reason: if moved_be {
                    "触发保本移损"
                } else {
                    "追踪止损下移"
                }
                .to_string(),
                new_sl: Some(candidate),
                close_ratio: 0.0,
                is_stop_loss: false,
            };
        }
    }

    ExitDecision::hold()
}
// @AGENT_SECTION_END:s1_exit

pub fn check_derivatives_freshness(
    candle_ts: i64,
    bar_step_ms: i64,
    oi_timestamps: Option<&[i64]>,
    ratio_timestamps: Option<&[i64]>,
) -> Result<(), String> {
    let bar_close_ms = candle_ts + bar_step_ms.max(60_000);
    if let Some(oi_ts) = oi_timestamps {
        if oi_ts.len() < 4 {
            return Err("OI 历史数据不足（新鲜度校验）".to_string());
        }
        let last = oi_ts[oi_ts.len() - 1];
        let prev4 = oi_ts[oi_ts.len() - 4];
        if bar_close_ms - last > 30 * 60_000 {
            return Err("OI 数据过期，禁止开仓".to_string());
        }
        if last - prev4 > 25 * 60_000 {
            return Err("OI 采样间隔断档，禁止开仓".to_string());
        }
    }
    if let Some(r_ts) = ratio_timestamps {
        if r_ts.len() < 3 {
            return Err("主动买卖比数据不足（新鲜度校验）".to_string());
        }
        let last = r_ts[r_ts.len() - 1];
        if bar_close_ms - last > 30 * 60_000 {
            return Err("主动买卖比数据过期，禁止开仓".to_string());
        }
    }
    Ok(())
}

// @AGENT_SECTION_BEGIN:s2a_entry
#[allow(clippy::too_many_arguments)]
pub fn evaluate_s2a_entry(
    symbol: &str,
    candles: &[KLineBar],
    oi_values: &[f64],
    taker_ratios: &[f64],
    funding_rate: f64,
    bar_idx: isize,
    atr_series: Option<&[Option<f64>]>,
    oi_timestamps: Option<&[i64]>,
    ratio_timestamps: Option<&[i64]>,
    params: &S2Params,
    bar_step_ms: i64,
) -> SignalDecision {
    let Some(idx) = resolve_idx(candles.len(), bar_idx) else {
        return SignalDecision::hold(STRATEGY_S2A_ID, symbol, "K 线索引越界");
    };
    if idx < params.s2a_breakout_lookback.max(params.atr_period) {
        return SignalDecision::hold(STRATEGY_S2A_ID, symbol, "预热 K 线不足");
    }
    if oi_values.len() < 4 || oi_values[oi_values.len() - 4] <= 0.0 {
        return SignalDecision::hold(STRATEGY_S2A_ID, symbol, "OI 历史数据不足");
    }
    if taker_ratios.len() < 3 {
        return SignalDecision::hold(STRATEGY_S2A_ID, symbol, "主动买卖比历史数据不足");
    }
    let bar = &candles[idx];
    if let Err(msg) =
        check_derivatives_freshness(bar.ts, bar_step_ms, oi_timestamps, ratio_timestamps)
    {
        return SignalDecision::hold(STRATEGY_S2A_ID, symbol, msg);
    }

    let oi_last = oi_values[oi_values.len() - 1];
    let oi_prev_15m = oi_values[oi_values.len() - 4];
    let oi_15m_chg = (oi_last - oi_prev_15m) / oi_prev_15m;
    let oi_1h_chg = if oi_values.len() >= 13 && oi_values[oi_values.len() - 13] > 0.0 {
        (oi_last - oi_values[oi_values.len() - 13]) / oi_values[oi_values.len() - 13]
    } else {
        0.0
    };
    if oi_15m_chg < params.s2a_oi_15m_min_pct / 100.0
        && oi_1h_chg < params.s2a_oi_1h_min_pct / 100.0
    {
        return SignalDecision::hold(STRATEGY_S2A_ID, symbol, "OI 增幅不足");
    }

    if bar.open <= 0.0 || bar.close <= 0.0 {
        return SignalDecision::hold(STRATEGY_S2A_ID, symbol, "价格无效");
    }
    let bar_gain = (bar.close - bar.open) / bar.open;
    if bar_gain < params.s2a_gain_min_pct / 100.0 || bar_gain > params.s2a_gain_max_pct / 100.0 {
        return SignalDecision::hold(STRATEGY_S2A_ID, symbol, "15m 涨幅不在有效区间");
    }

    let prev_high = candles[(idx - params.s2a_breakout_lookback)..idx]
        .iter()
        .map(|b| b.high)
        .fold(f64::NEG_INFINITY, f64::max);
    if bar.close <= prev_high {
        return SignalDecision::hold(
            STRATEGY_S2A_ID,
            symbol,
            format!("未突破前 {} 根新高", params.s2a_breakout_lookback),
        );
    }

    let avg_ratio = taker_ratios[taker_ratios.len() - 3..].iter().sum::<f64>() / 3.0;
    if avg_ratio <= params.s2a_taker_ratio_min {
        return SignalDecision::hold(STRATEGY_S2A_ID, symbol, "主动买卖比未达标");
    }

    if funding_rate > params.s2a_funding_max_pct / 100.0 {
        return SignalDecision::hold(STRATEGY_S2A_ID, symbol, "资金费率偏高拦截追多");
    }

    let owned_atr;
    let atr_slice = match atr_series {
        Some(s) => s,
        None => {
            owned_atr = calc_atr(candles, params.atr_period);
            &owned_atr
        }
    };
    let Some(atr14) = atr_slice.get(idx).copied().flatten() else {
        return SignalDecision::hold(STRATEGY_S2A_ID, symbol, "ATR 未就绪");
    };
    if atr14 <= 0.0 {
        return SignalDecision::hold(STRATEGY_S2A_ID, symbol, "ATR 无效");
    }

    let mut init_sl = (bar.low * 0.998).min(bar.close - params.s2a_sl_atr_mult * atr14);
    let sl_pct = (bar.close - init_sl) / bar.close;
    if sl_pct < params.s2a_min_sl_pct / 100.0 {
        init_sl = bar.close * (1.0 - params.s2a_min_sl_pct / 100.0);
    } else if sl_pct > params.s2a_max_sl_pct / 100.0 {
        return SignalDecision::hold(STRATEGY_S2A_ID, symbol, "初始止损距离超过上限");
    }

    SignalDecision {
        action: "OPEN_LONG".to_string(),
        strategy: STRATEGY_S2A_ID.to_string(),
        symbol: symbol.to_string(),
        entry_price: bar.close,
        stop_loss: init_sl,
        atr: atr14,
        reason: format!(
            "主力轧空做多 (OI15m={:+.1}%, 买卖比={avg_ratio:.2})",
            oi_15m_chg * 100.0
        ),
        meta: json!({
            "trailing_activation": bar.close * (1.0 + params.s2a_trailing_act_pct / 100.0),
            "trailing_callback_pct": params.s2a_trailing_callback_pct,
            "peak_oi": oi_last,
            "funding_rate": funding_rate
        }),
    }
}
// @AGENT_SECTION_END:s2a_entry

// @AGENT_SECTION_BEGIN:s2b_entry
#[allow(clippy::too_many_arguments)]
pub fn evaluate_s2b_entry(
    symbol: &str,
    candles: &[KLineBar],
    oi_values: &[f64],
    taker_ratios: &[f64],
    funding_rate: f64,
    change_24h_pct: f64,
    quote_volume_24h: f64,
    bar_idx: isize,
    atr_series: Option<&[Option<f64>]>,
    min_quote_volume: f64,
    oi_timestamps: Option<&[i64]>,
    ratio_timestamps: Option<&[i64]>,
    params: &S2Params,
    bar_step_ms: i64,
) -> SignalDecision {
    let Some(idx) = resolve_idx(candles.len(), bar_idx) else {
        return SignalDecision::hold(STRATEGY_S2B_ID, symbol, "K 线索引越界");
    };
    if idx
        < params
            .s2b_break_low_lookback
            .max(params.s2b_stall_bars)
            .max(params.atr_period)
    {
        return SignalDecision::hold(STRATEGY_S2B_ID, symbol, "预热 K 线不足");
    }
    if oi_values.len() < 4 {
        return SignalDecision::hold(STRATEGY_S2B_ID, symbol, "OI 历史数据不足");
    }
    if taker_ratios.len() < 3 {
        return SignalDecision::hold(STRATEGY_S2B_ID, symbol, "主动买卖比历史数据不足");
    }
    let bar = &candles[idx];
    if let Err(msg) =
        check_derivatives_freshness(bar.ts, bar_step_ms, oi_timestamps, ratio_timestamps)
    {
        return SignalDecision::hold(STRATEGY_S2B_ID, symbol, msg);
    }

    if change_24h_pct < params.s2b_change_24h_min_pct || quote_volume_24h < min_quote_volume {
        return SignalDecision::hold(STRATEGY_S2B_ID, symbol, "24h 涨幅/成交额不足");
    }

    let step = bar_step_ms.max(60_000) as f64;
    let bars_24h = ((86_400_000.0 / step).round() as usize).max(2);
    let win_start = (idx + 1).saturating_sub(bars_24h);
    let h_max = candles[win_start..=idx]
        .iter()
        .map(|b| b.high)
        .fold(f64::NEG_INFINITY, f64::max);
    if h_max <= 0.0 {
        return SignalDecision::hold(STRATEGY_S2B_ID, symbol, "24h 高点无效");
    }

    for k in 0..params.s2b_stall_bars {
        if candles[idx - k].high >= h_max {
            return SignalDecision::hold(STRATEGY_S2B_ID, symbol, "未出现滞涨结构");
        }
    }

    let prev_low = candles[(idx - params.s2b_break_low_lookback)..idx]
        .iter()
        .map(|b| b.low)
        .fold(f64::INFINITY, f64::min);
    if bar.close >= prev_low {
        return SignalDecision::hold(
            STRATEGY_S2B_ID,
            symbol,
            format!("未跌破前 {} 根低点", params.s2b_break_low_lookback),
        );
    }

    let drop_pct = (h_max - bar.close) / h_max;
    if drop_pct < params.s2b_drop_min_pct / 100.0 || drop_pct > params.s2b_drop_max_pct / 100.0 {
        return SignalDecision::hold(STRATEGY_S2B_ID, symbol, "高点回落幅度不在区间");
    }

    let oi_start = oi_values.len().saturating_sub(24);
    let oi_peak = oi_values[oi_start..]
        .iter()
        .copied()
        .filter(|&v| v > 0.0)
        .fold(0.0_f64, f64::max);
    let oi_last = oi_values[oi_values.len() - 1];
    if oi_peak <= 0.0 || (oi_peak - oi_last) / oi_peak < params.s2b_oi_drop_min_pct / 100.0 {
        return SignalDecision::hold(STRATEGY_S2B_ID, symbol, "OI 回落幅度不足");
    }

    let avg_ratio = taker_ratios[taker_ratios.len() - 3..].iter().sum::<f64>() / 3.0;
    if avg_ratio >= params.s2b_taker_ratio_max {
        return SignalDecision::hold(STRATEGY_S2B_ID, symbol, "主动买卖比未转空");
    }

    if funding_rate <= params.s2b_funding_min_pct / 100.0 {
        return SignalDecision::hold(STRATEGY_S2B_ID, symbol, "资金费率过低拦截做空");
    }

    let owned_atr;
    let atr_slice = match atr_series {
        Some(s) => s,
        None => {
            owned_atr = calc_atr(candles, params.atr_period);
            &owned_atr
        }
    };
    let Some(atr14) = atr_slice.get(idx).copied().flatten() else {
        return SignalDecision::hold(STRATEGY_S2B_ID, symbol, "ATR 未就绪");
    };
    if atr14 <= 0.0 {
        return SignalDecision::hold(STRATEGY_S2B_ID, symbol, "ATR 无效");
    }

    let init_sl = (h_max * 1.005).min(bar.close + params.s2b_sl_atr_mult * atr14);
    let sl_pct = (init_sl - bar.close) / bar.close;
    if sl_pct <= 0.0 || sl_pct > params.s2b_max_sl_pct / 100.0 {
        return SignalDecision::hold(STRATEGY_S2B_ID, symbol, "初始止损距离超过上限");
    }

    SignalDecision {
        action: "OPEN_SHORT".to_string(),
        strategy: STRATEGY_S2B_ID.to_string(),
        symbol: symbol.to_string(),
        entry_price: bar.close,
        stop_loss: init_sl,
        atr: atr14,
        reason: format!(
            "主力撤退做空 (回落={:.1}%, 买卖比={avg_ratio:.2})",
            drop_pct * 100.0
        ),
        meta: json!({
            "trailing_activation": bar.close * (1.0 - params.s2b_trailing_act_pct / 100.0),
            "trailing_callback_pct": params.s2b_trailing_callback_pct,
            "h_max": h_max,
            "funding_rate": funding_rate
        }),
    }
}
// @AGENT_SECTION_END:s2b_entry

// @AGENT_SECTION_BEGIN:position_exit
pub fn evaluate_position_exit(
    pos: &StrategyPositionState,
    current_price: f64,
    now_ms: i64,
    current_oi: Option<f64>,
    bar_high: Option<f64>,
    bar_low: Option<f64>,
    params: &S2Params,
) -> ExitDecision {
    if current_price <= 0.0 || pos.entry_price <= 0.0 {
        return ExitDecision::hold();
    }
    let low_check = bar_low.unwrap_or(current_price);
    let high_check = bar_high.unwrap_or(current_price);
    let entry = pos.entry_price;
    let is_long = pos.side == "LONG";

    // 1. Hard stop loss
    if pos.stop_loss > 0.0 {
        let hit_sl = if is_long {
            low_check <= pos.stop_loss
        } else {
            high_check >= pos.stop_loss
        };
        if hit_sl {
            let is_loss = if is_long {
                pos.stop_loss < entry
            } else {
                pos.stop_loss > entry
            };
            return ExitDecision {
                action: "CLOSE_ALL".to_string(),
                reason: if is_loss {
                    "触发止损"
                } else {
                    "触发保本/追踪止盈"
                }
                .to_string(),
                new_sl: None,
                close_ratio: 1.0,
                is_stop_loss: is_loss,
            };
        }
    }

    // 2. Fixed take profit
    if pos.take_profit > 0.0 {
        let hit_tp = if is_long {
            high_check >= pos.take_profit
        } else {
            low_check <= pos.take_profit
        };
        if hit_tp {
            return ExitDecision {
                action: "CLOSE_ALL".to_string(),
                reason: "触发固定止盈".to_string(),
                new_sl: None,
                close_ratio: 1.0,
                is_stop_loss: false,
            };
        }
    }

    let pnl_pct = if is_long {
        (current_price - entry) / entry * 100.0
    } else {
        (entry - current_price) / entry * 100.0
    };
    let hold_ms = (now_ms - pos.opened_at_ms).max(0);
    let init_r = (entry - pos.init_stop_loss).abs();

    // 3. S2B exit rules
    if pos.strategy == STRATEGY_S2B_ID && !is_long {
        if !pos.partial_closed
            && init_r > 0.0
            && (entry - low_check) >= params.s2b_partial_r * init_r
        {
            let ratio = (params.s2b_partial_ratio_pct / 100.0).clamp(0.1, 0.9);
            let be = entry * 0.9985;
            let new_sl = if pos.stop_loss > 0.0 {
                pos.stop_loss.min(be)
            } else {
                be
            };
            return ExitDecision {
                action: "PARTIAL_CLOSE_50".to_string(),
                reason: format!("S2B 达 {:.1}R 分批止盈并移保本", params.s2b_partial_r),
                new_sl: Some(new_sl),
                close_ratio: ratio,
                is_stop_loss: false,
            };
        }
        if pos.partial_closed {
            let cb = pos.trailing_callback_pct;
            if pos.trailing_activated {
                if cb > 0.0 && high_check >= pos.trough_price * (1.0 + cb / 100.0) {
                    return ExitDecision {
                        action: "CLOSE_ALL".to_string(),
                        reason: "S2B 追踪止盈触发".to_string(),
                        new_sl: None,
                        close_ratio: 1.0,
                        is_stop_loss: false,
                    };
                }
            } else {
                let trough = if pos.trough_price > 0.0 {
                    pos.trough_price.min(low_check)
                } else {
                    low_check
                };
                if pos.trailing_activation > 0.0
                    && trough <= pos.trailing_activation
                    && cb > 0.0
                    && current_price >= trough * (1.0 + cb / 100.0)
                {
                    return ExitDecision {
                        action: "CLOSE_ALL".to_string(),
                        reason: "S2B 追踪止盈触发".to_string(),
                        new_sl: None,
                        close_ratio: 1.0,
                        is_stop_loss: false,
                    };
                }
            }
        }
        let max_hold_ms = (params.s2b_max_hold_hours * 3_600_000.0).round() as i64;
        if max_hold_ms > 0
            && hold_ms >= max_hold_ms
            && pnl_pct < params.s2b_time_stop_min_profit_pct
        {
            return ExitDecision {
                action: "CLOSE_ALL".to_string(),
                reason: "S2B 超时时间止损".to_string(),
                new_sl: None,
                close_ratio: 1.0,
                is_stop_loss: pnl_pct < 0.0,
            };
        }
    }

    // 4. S2A exit rules
    if pos.strategy == STRATEGY_S2A_ID && is_long {
        let cb = pos.trailing_callback_pct;
        if pos.trailing_activated {
            if cb > 0.0 && low_check <= pos.peak_price * (1.0 - cb / 100.0) {
                return ExitDecision {
                    action: "CLOSE_ALL".to_string(),
                    reason: "S2A 追踪止盈触发".to_string(),
                    new_sl: None,
                    close_ratio: 1.0,
                    is_stop_loss: false,
                };
            }
        } else {
            let peak = pos.peak_price.max(high_check);
            if pos.trailing_activation > 0.0
                && peak >= pos.trailing_activation
                && cb > 0.0
                && current_price <= peak * (1.0 - cb / 100.0)
            {
                return ExitDecision {
                    action: "CLOSE_ALL".to_string(),
                    reason: "S2A 追踪止盈触发".to_string(),
                    new_sl: None,
                    close_ratio: 1.0,
                    is_stop_loss: false,
                };
            }
        }
        if let Some(oi) = current_oi {
            if pos.peak_oi > 0.0
                && params.s2a_oi_exit_drop_pct > 0.0
                && pnl_pct >= params.s2a_oi_exit_min_profit_pct
                && (pos.peak_oi - oi) / pos.peak_oi >= params.s2a_oi_exit_drop_pct / 100.0
            {
                return ExitDecision {
                    action: "CLOSE_ALL".to_string(),
                    reason: "S2A OI 回落止盈".to_string(),
                    new_sl: None,
                    close_ratio: 1.0,
                    is_stop_loss: false,
                };
            }
        }
        let max_hold_ms = (params.s2a_max_hold_hours * 3_600_000.0).round() as i64;
        if max_hold_ms > 0
            && hold_ms >= max_hold_ms
            && pnl_pct < params.s2a_time_stop_min_profit_pct
        {
            return ExitDecision {
                action: "CLOSE_ALL".to_string(),
                reason: "S2A 超时时间止损".to_string(),
                new_sl: None,
                close_ratio: 1.0,
                is_stop_loss: pnl_pct < 0.0,
            };
        }
    }

    ExitDecision::hold()
}
// @AGENT_SECTION_END:position_exit
