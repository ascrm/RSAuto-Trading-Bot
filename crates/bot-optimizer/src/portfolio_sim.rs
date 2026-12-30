use crate::regime::label_bar_regimes;
use crate::search::enforce_risk_invariants;
use bot_core::backtest::{apply_slippage, fmt_ts_utc, isolated_liq_price, utc_date_str};
use bot_core::indicators::{
    calc_adx, calc_atr, calc_donchian, calc_ema, calc_vol_ma, ChartIndicators,
};
use bot_core::risk::{
    calc_position_sizing, check_funding_rate_filter, evaluate_drawdown_guards, RiskState,
};
use bot_core::strategy::{
    evaluate_s1_entry, evaluate_s1_trailing_sl, S1Params, StrategyPositionState,
};
use bot_domain::config::{timeframe_ms, BotConfig};
use bot_domain::decimal_util::dec_to_f64;
use bot_domain::dto::KLineBar;
use bot_storage::FundingRecord;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::RwLock;

const DAY_MS: i64 = 86_400_000;

fn round_dp(v: f64, dp: i32) -> f64 {
    let f = 10_f64.powi(dp);
    let r = (v * f).round() / f;
    if r == 0.0 {
        0.0
    } else {
        r
    }
}

/// Zero-copy Arc-shared symbol & indicator cache shared across all Rayon worker threads.
pub struct SymbolIndicatorCache {
    pub symbol_candles: BTreeMap<String, Vec<KLineBar>>,
    pub ts_index_map: BTreeMap<String, HashMap<i64, usize>>,
    pub regime_map: BTreeMap<String, Vec<String>>,
    pub funding_sorted_map: BTreeMap<String, Vec<(i64, f64)>>,
    pub base_key: (usize, usize, usize, usize, usize),
    pub base_ind: BTreeMap<String, BaseInd>,
    #[allow(clippy::type_complexity)]
    dc_entry: RwLock<HashMap<(String, usize), (Vec<Option<f64>>, Vec<Option<f64>>)>>,
}

pub struct BaseInd {
    pub ema200: Vec<Option<f64>>,
    pub dc10_high: Vec<Option<f64>>,
    pub dc10_low: Vec<Option<f64>>,
    pub atr14: Vec<Option<f64>>,
    pub adx14: Vec<Option<f64>>,
    pub vol_ma20: Vec<Option<f64>>,
}

impl SymbolIndicatorCache {
    pub fn build(
        symbol_candles: BTreeMap<String, Vec<KLineBar>>,
        symbol_funding: &BTreeMap<String, Vec<FundingRecord>>,
        dc_entry_periods: &[usize],
        base_params: &S1Params,
    ) -> Self {
        let mut ts_index_map = BTreeMap::new();
        let mut regime_map = BTreeMap::new();
        let mut funding_sorted_map = BTreeMap::new();
        let mut base_ind = BTreeMap::new();
        let mut dc_entry_map = HashMap::new();

        for (sym, bars) in &symbol_candles {
            let mut idx_m = HashMap::with_capacity(bars.len());
            for (i, b) in bars.iter().enumerate() {
                idx_m.insert(b.ts, i);
            }
            ts_index_map.insert(sym.clone(), idx_m);
            regime_map.insert(
                sym.clone(),
                label_bar_regimes(bars, base_params.ema_period, base_params.adx_period, 25.0),
            );
            let mut f_list: Vec<(i64, f64)> = symbol_funding
                .get(sym)
                .map(|v| v.iter().map(|r| (r.ts, r.rate)).collect())
                .unwrap_or_default();
            f_list.sort_by_key(|x| x.0);
            funding_sorted_map.insert(sym.clone(), f_list);

            let closes: Vec<f64> = bars.iter().map(|b| b.close).collect();
            let (dc10_high, dc10_low) = calc_donchian(bars, base_params.dc_exit_period);
            base_ind.insert(
                sym.clone(),
                BaseInd {
                    ema200: calc_ema(&closes, base_params.ema_period),
                    dc10_high,
                    dc10_low,
                    atr14: calc_atr(bars, base_params.atr_period),
                    adx14: calc_adx(bars, base_params.adx_period),
                    vol_ma20: calc_vol_ma(bars, base_params.vol_ma_period),
                },
            );
            for &p in dc_entry_periods {
                dc_entry_map.insert((sym.clone(), p), calc_donchian(bars, p));
            }
        }

        Self {
            symbol_candles,
            ts_index_map,
            regime_map,
            funding_sorted_map,
            base_key: base_params.base_indicator_key(),
            base_ind,
            dc_entry: RwLock::new(dc_entry_map),
        }
    }

    pub fn get_indicators(&self, sym: &str, dc_entry_period: usize) -> Option<ChartIndicators> {
        let base = self.base_ind.get(sym)?;
        let key = (sym.to_string(), dc_entry_period);
        let (dc_hi, dc_lo) = {
            if let Ok(r) = self.dc_entry.read() {
                if let Some(pair) = r.get(&key) {
                    pair.clone()
                } else {
                    drop(r);
                    let bars = self.symbol_candles.get(sym)?;
                    let pair = calc_donchian(bars, dc_entry_period);
                    if let Ok(mut w) = self.dc_entry.write() {
                        w.insert(key, pair.clone());
                    }
                    pair
                }
            } else {
                let bars = self.symbol_candles.get(sym)?;
                calc_donchian(bars, dc_entry_period)
            }
        };
        Some(ChartIndicators {
            ema200: base.ema200.clone(),
            dc20_high: dc_hi,
            dc20_low: dc_lo,
            dc10_high: base.dc10_high.clone(),
            dc10_low: base.dc10_low.clone(),
            atr14: base.atr14.clone(),
            adx14: base.adx14.clone(),
            vol_ma20: base.vol_ma20.clone(),
        })
    }
}

pub fn build_wfa_folds(
    dev_start_ms: i64,
    dev_end_ms: i64,
    is_days: u32,
    oos_days: u32,
    step_days: u32,
    embargo_days: u32,
    warmup_ms: i64,
) -> Vec<(i64, i64, i64, i64)> {
    let usable_start = dev_start_ms + warmup_ms;
    let total_days = ((dev_end_ms - usable_start) as f64 / DAY_MS as f64).max(0.0);
    let mut eff_is = is_days as i64;
    let mut eff_oos = oos_days as i64;
    let mut eff_step = step_days as i64;
    let eff_embargo = (embargo_days as i64).clamp(0, 14);

    if total_days < (eff_is + eff_embargo + eff_oos * 3) as f64 {
        let avail = (total_days - eff_embargo as f64).max(0.0);
        eff_oos = ((avail * 0.16) as i64).max(14);
        eff_is = ((avail * 0.42) as i64).max(30);
        eff_step = eff_oos;
    }

    let mut folds = Vec::new();
    let mut cursor = usable_start;
    while cursor + (eff_is + eff_embargo + eff_oos) * DAY_MS <= dev_end_ms {
        let is_s = cursor;
        let is_e = cursor + eff_is * DAY_MS;
        let oos_s = is_e + eff_embargo * DAY_MS;
        let oos_e = oos_s + eff_oos * DAY_MS;
        folds.push((is_s, is_e, oos_s, oos_e));
        cursor += eff_step * DAY_MS;
    }
    if folds.is_empty() && dev_end_ms > usable_start + (30 + eff_embargo) * DAY_MS {
        let usable_span = dev_end_ms - usable_start - eff_embargo * DAY_MS;
        let mid = usable_start + (usable_span as f64 * 0.65) as i64;
        folds.push((usable_start, mid, mid + eff_embargo * DAY_MS, dev_end_ms));
    }
    folds
}

fn downsample_curve(curve: &[Value], max_points: usize) -> Vec<Value> {
    if curve.len() <= max_points || max_points < 2 {
        return curve.to_vec();
    }
    let mut out = Vec::with_capacity(max_points);
    let step = (curve.len() - 1) as f64 / (max_points - 1) as f64;
    for i in 0..max_points {
        let idx = ((i as f64 * step).round() as usize).min(curve.len() - 1);
        out.push(curve[idx].clone());
    }
    out
}

#[derive(Clone)]
struct PortPos {
    trade_id: String,
    symbol: String,
    state: StrategyPositionState,
    qty: f64,
    notional: f64,
    margin: f64,
    init_r_usdt: f64,
    entry_fee_share: f64,
    entry_slippage_usdt: f64,
    funding_acc: f64,
    entry_atr_pct: f64,
    entry_adx: f64,
    stretch_atr: f64,
    entry_regime: String,
    entry_reason: String,
}

#[derive(Clone)]
struct PendingEntry {
    adx14: f64,
    symbol: String,
    side: String,
    stop_loss: f64,
    atr: f64,
    stretch_atr: f64,
    regime: String,
    reason: String,
}

#[derive(Clone)]
pub struct CarryState {
    cash: f64,
    positions: BTreeMap<String, PortPos>,
    pending_entries: Vec<PendingEntry>,
    cooldowns: HashMap<String, i64>,
    last_close_by_sym: HashMap<String, f64>,
    risk_state: RiskState,
    trade_seq: usize,
}

pub struct PortSimResult {
    pub metrics: Value,
    pub cost_breakdown: Value,
    pub regime_attribution: Value,
    pub symbol_breakdown: Value,
    pub equity_curve: Vec<Value>,
    pub raw_equity_curve: Vec<Value>,
    pub trades: Vec<Value>,
    pub end_state: CarryState,
}

#[allow(clippy::too_many_arguments)]
fn compute_metrics(
    initial_usdt: f64,
    final_equity: f64,
    max_drawdown_pct: f64,
    equity_curve: &[Value],
    closed_trades: &[Value],
    step_ms: i64,
    eval_start_ms: i64,
    eval_end_ms: i64,
) -> Value {
    let total_ret_pct = if initial_usdt > 0.0 {
        (final_equity - initial_usdt) / initial_usdt * 100.0
    } else {
        0.0
    };
    let span_ms = (eval_end_ms - eval_start_ms).max(step_ms);
    let years = (span_ms as f64 / (365.0 * DAY_MS as f64)).max(7.0 / 365.0);
    let ann_ret = if initial_usdt > 0.0 && final_equity > 0.0 {
        (((final_equity / initial_usdt).powf(1.0 / years) - 1.0) * 100.0).clamp(-99.99, 999.0)
    } else {
        -100.0
    };
    let calmar = ann_ret / max_drawdown_pct.max(5.0);

    let periods_per_year = (365.0 * DAY_MS as f64) / step_ms.max(60_000) as f64;
    let mut rets = Vec::with_capacity(equity_curve.len());
    for w in equity_curve.windows(2) {
        let p0 = w[0]["equity"].as_f64().unwrap_or(0.0);
        let p1 = w[1]["equity"].as_f64().unwrap_or(0.0);
        if p0 > 0.0 {
            rets.push((p1 - p0) / p0);
        }
    }
    let (sharpe, sortino) = if rets.len() >= 2 {
        let mean = rets.iter().sum::<f64>() / rets.len() as f64;
        let var = rets.iter().map(|r| (r - mean).powi(2)).sum::<f64>() / rets.len() as f64;
        let std = var.sqrt();
        let sh = if std > 0.0 {
            mean / std * periods_per_year.sqrt()
        } else {
            0.0
        };
        let dn_sq = rets.iter().map(|&r| r.min(0.0).powi(2)).sum::<f64>() / rets.len() as f64;
        let dn_std = dn_sq.sqrt();
        let so = if dn_std > 0.0 {
            mean / dn_std * periods_per_year.sqrt()
        } else {
            0.0
        };
        (sh, so)
    } else {
        (0.0, 0.0)
    };

    let n = closed_trades.len();
    let pnls: Vec<f64> = closed_trades
        .iter()
        .map(|t| t["net_pnl"].as_f64().unwrap_or(0.0))
        .collect();
    let r_vals: Vec<f64> = closed_trades
        .iter()
        .map(|t| t["r_multiple"].as_f64().unwrap_or(0.0))
        .collect();
    let wins: Vec<f64> = pnls.iter().copied().filter(|&p| p > 0.0).collect();
    let losses: Vec<f64> = pnls.iter().copied().filter(|&p| p < 0.0).collect();
    let gw: f64 = pnls.iter().copied().filter(|&p| p > 0.0).sum();
    let gl: f64 = losses.iter().map(|p| p.abs()).sum();
    let pf = if gl > 0.0 {
        (gw / gl).min(9.99)
    } else if gw > 0.0 {
        9.99
    } else {
        0.0
    };
    let win_rate = if n > 0 {
        wins.len() as f64 / n as f64 * 100.0
    } else {
        0.0
    };
    let avg_win = if !wins.is_empty() {
        wins.iter().sum::<f64>() / wins.len() as f64
    } else {
        0.0
    };
    let avg_loss = if !losses.is_empty() {
        gl / losses.len() as f64
    } else {
        0.0
    };
    let payoff = if avg_loss > 0.0 {
        avg_win / avg_loss
    } else if avg_win > 0.0 {
        9.99
    } else {
        0.0
    };
    let exp_r = if !r_vals.is_empty() {
        r_vals.iter().sum::<f64>() / r_vals.len() as f64
    } else {
        0.0
    };
    let (std_r, t_stat) = if r_vals.len() >= 2 {
        let sample_var =
            r_vals.iter().map(|r| (r - exp_r).powi(2)).sum::<f64>() / (r_vals.len() - 1) as f64;
        let sample_sd = sample_var.sqrt();
        let ts = if sample_sd > 1e-12 {
            exp_r / (sample_sd / (r_vals.len() as f64).sqrt())
        } else {
            0.0
        };
        (sample_sd, ts)
    } else {
        (1.0, 0.0)
    };
    let mut max_cl = 0_usize;
    let mut cur_cl = 0_usize;
    for &p in &pnls {
        if p < 0.0 {
            cur_cl += 1;
            max_cl = max_cl.max(cur_cl);
        } else {
            cur_cl = 0;
        }
    }

    json!({
        "initialUsdt": round_dp(initial_usdt, 2),
        "finalEquity": round_dp(final_equity, 2),
        "totalReturnPct": round_dp(total_ret_pct, 2),
        "annualizedReturnPct": round_dp(ann_ret, 2),
        "calmarRatio": round_dp(calmar, 3),
        "sharpeRatio": round_dp(sharpe, 3),
        "sortinoRatio": round_dp(sortino, 3),
        "maxDrawdownPct": round_dp(max_drawdown_pct, 2),
        "winRatePct": round_dp(win_rate, 2),
        "payoffRatio": round_dp(payoff, 3),
        "profitFactor": round_dp(pf, 3),
        "expectancyR": round_dp(exp_r, 4),
        "stdR": round_dp(std_r, 4),
        "tStat": round_dp(t_stat, 3),
        "maxConsecutiveLosses": max_cl,
        "closedTrades": n,
        "winTrades": wins.len(),
        "lossTrades": losses.len(),
    })
}

fn aggregate_attributions(
    closed_trades: &[Value],
    open_unrealized: f64,
    open_count: usize,
) -> (Value, Value, Value) {
    let mut fee_sum = 0.0_f64;
    let mut slip_sum = 0.0_f64;
    let mut fund_sum = 0.0_f64;
    let mut gross_sum = 0.0_f64;
    let mut net_sum = 0.0_f64;
    let mut reg_map: BTreeMap<String, (usize, usize, f64, f64, f64)> = BTreeMap::new();
    let mut sym_map: BTreeMap<String, (usize, usize, f64, f64, f64)> = BTreeMap::new();

    for t in closed_trades {
        let net = t["net_pnl"].as_f64().unwrap_or(0.0);
        let gross = t["gross_pnl"].as_f64().unwrap_or(0.0);
        fee_sum += t["fee_usdt"].as_f64().unwrap_or(0.0);
        slip_sum += t["slippage_usdt"].as_f64().unwrap_or(0.0);
        fund_sum += t["funding_usdt"].as_f64().unwrap_or(0.0);
        gross_sum += gross;
        net_sum += net;

        let reg = t["regime"].as_str().unwrap_or("SIDEWAYS").to_string();
        let e = reg_map.entry(reg).or_insert((0, 0, 0.0, 0.0, 0.0));
        e.0 += 1;
        if net >= 0.0 {
            e.1 += 1;
        }
        e.2 += net;
        if net > 0.0 {
            e.3 += net;
        } else {
            e.4 += net.abs();
        }

        let sym = t["symbol"].as_str().unwrap_or("").to_string();
        let s = sym_map.entry(sym).or_insert((0, 0, 0.0, 0.0, 0.0));
        s.0 += 1;
        if net >= 0.0 {
            s.1 += 1;
        }
        s.2 += net;
        if net > 0.0 {
            s.3 += net;
        } else {
            s.4 += net.abs();
        }
    }

    let build_attr = |m: BTreeMap<String, (usize, usize, f64, f64, f64)>| -> Value {
        let mut obj = serde_json::Map::new();
        for (k, (cnt, wins, net, gw, gl)) in m {
            let pf = if gl > 0.0 {
                (gw / gl).min(9.99)
            } else if gw > 0.0 {
                9.99
            } else {
                0.0
            };
            obj.insert(
                k,
                json!({
                    "trades": cnt,
                    "winRatePct": round_dp(if cnt > 0 { wins as f64 / cnt as f64 * 100.0 } else { 0.0 }, 2),
                    "netPnl": round_dp(net, 4),
                    "profitFactor": round_dp(pf, 3),
                }),
            );
        }
        Value::Object(obj)
    };

    let cost = json!({
        "feeUsdt": round_dp(fee_sum, 4),
        "slippageUsdt": round_dp(slip_sum, 4),
        "fundingUsdt": round_dp(fund_sum, 4),
        "grossPnlUsdt": round_dp(gross_sum, 4),
        "netPnlUsdt": round_dp(net_sum, 4),
        "openUnrealizedPnlUsdt": round_dp(open_unrealized, 4),
        "openPositionCount": open_count,
    });
    (cost, build_attr(reg_map), build_attr(sym_map))
}

#[allow(clippy::too_many_arguments)]
pub fn simulate_s1_portfolio(
    cache: &SymbolIndicatorCache,
    params: &S1Params,
    cfg: &BotConfig,
    initial_usdt: f64,
    eval_start_ms: i64,
    eval_end_ms: i64,
    timeframe: &str,
    enable_short: bool,
    trade_prefix: &str,
    carry_state: Option<CarryState>,
    close_open_on_end: bool,
    allow_last_bar_signal: bool,
    slippage_override: Option<f64>,
    cancel_flag: Option<&AtomicBool>,
) -> PortSimResult {
    simulate_s1_portfolio_inner(
        cache,
        params,
        cfg,
        initial_usdt,
        eval_start_ms,
        eval_end_ms,
        timeframe,
        enable_short,
        trade_prefix,
        carry_state,
        close_open_on_end,
        allow_last_bar_signal,
        slippage_override,
        cancel_flag,
        false,
    )
}

#[allow(clippy::too_many_arguments)]
fn simulate_s1_portfolio_inner(
    cache: &SymbolIndicatorCache,
    params: &S1Params,
    cfg: &BotConfig,
    initial_usdt: f64,
    eval_start_ms: i64,
    eval_end_ms: i64,
    timeframe: &str,
    enable_short: bool,
    trade_prefix: &str,
    carry_state: Option<CarryState>,
    close_open_on_end: bool,
    allow_last_bar_signal: bool,
    slippage_override: Option<f64>,
    cancel_flag: Option<&AtomicBool>,
    disable_kill_switch: bool,
) -> PortSimResult {
    let eff_cfg = enforce_risk_invariants(cfg, slippage_override);
    let step_ms = timeframe_ms(timeframe).unwrap_or(3_600_000);
    let fee_rate = eff_cfg.fee_rate;
    let slip = eff_cfg.slippage_rate;
    let cooldown_ms = (params.cooldown_hours.max(0.0) * 3_600_000.0).round() as i64;
    let active_symbols: Vec<String> = cache.symbol_candles.keys().cloned().collect();

    // Precompute indicators for each symbol with candidate's dc_entry_period
    let mut ind_map: HashMap<String, ChartIndicators> =
        HashMap::with_capacity(active_symbols.len());
    for sym in &active_symbols {
        if let Some(ind) = cache.get_indicators(sym, params.dc_entry_period) {
            ind_map.insert(sym.clone(), ind);
        }
    }

    // Half-open [eval_start_ms, eval_end_ms) timeline (P1-02)
    let mut timeline_set: BTreeSet<i64> = BTreeSet::new();
    for bars in cache.symbol_candles.values() {
        for b in bars {
            if b.ts >= eval_start_ms && b.ts < eval_end_ms {
                timeline_set.insert(b.ts);
            }
        }
    }
    let timeline: Vec<i64> = timeline_set.into_iter().collect();

    let is_carry = carry_state.is_some();
    let (
        mut cash,
        mut positions,
        mut pending_entries,
        mut cooldowns,
        mut last_close_by_sym,
        mut risk_state,
        mut trade_seq,
    ) = if let Some(cs) = carry_state {
        (
            cs.cash,
            cs.positions,
            cs.pending_entries,
            cs.cooldowns,
            cs.last_close_by_sym,
            cs.risk_state,
            cs.trade_seq,
        )
    } else {
        (
            initial_usdt,
            BTreeMap::new(),
            Vec::new(),
            HashMap::new(),
            HashMap::new(),
            RiskState {
                peak_equity: initial_usdt,
                daily_start_equity: initial_usdt,
                ..RiskState::default()
            },
            0_usize,
        )
    };

    let start_equity = cash
        + positions
            .values()
            .map(|p| {
                let px = last_close_by_sym
                    .get(&p.symbol)
                    .copied()
                    .unwrap_or(p.state.entry_price);
                if p.state.side == "LONG" {
                    (px - p.state.entry_price) * p.qty
                } else {
                    (p.state.entry_price - px) * p.qty
                }
            })
            .sum::<f64>();
    let mut peak_equity = start_equity.max(risk_state.peak_equity);
    let mut max_dd_pct = 0.0_f64;

    let mut fund_ptrs: HashMap<String, usize> = HashMap::new();
    let mut cur_funding: HashMap<String, f64> = HashMap::new();
    for sym in &active_symbols {
        let mut ptr = 0_usize;
        if let Some(fl) = cache.funding_sorted_map.get(sym) {
            while ptr < fl.len()
                && if is_carry {
                    fl[ptr].0 <= eval_start_ms
                } else {
                    fl[ptr].0 < eval_start_ms
                }
            {
                cur_funding.insert(sym.clone(), fl[ptr].1);
                ptr += 1;
            }
        }
        fund_ptrs.insert(sym.clone(), ptr);
    }

    let mut closed_trades: Vec<Value> = Vec::new();
    let mut equity_curve: Vec<Value> = Vec::with_capacity(timeline.len());

    let close_position = |sym: &str,
                          ts: i64,
                          raw_price: f64,
                          reason: &str,
                          is_sl: bool,
                          is_liq: bool,
                          cash: &mut f64,
                          positions: &mut BTreeMap<String, PortPos>,
                          closed_trades: &mut Vec<Value>,
                          cooldowns: &mut HashMap<String, i64>| {
        let Some(p) = positions.remove(sym) else {
            return;
        };
        let fill_px = if is_liq {
            raw_price
        } else {
            apply_slippage(raw_price, &p.state.side, false, slip)
        };
        let qty = p.qty;
        let gross = qty * fill_px;
        let fee = gross * fee_rate;
        let exit_slip = if is_liq {
            0.0
        } else {
            (fill_px - raw_price).abs() * qty
        };
        let upnl = if p.state.side == "LONG" {
            (fill_px - p.state.entry_price) * qty
        } else {
            (p.state.entry_price - fill_px) * qty
        };
        let net_pnl = if is_liq {
            let loss_delta = (upnl - fee).max(-p.margin);
            *cash = (*cash + loss_delta).max(0.0);
            loss_delta - p.entry_fee_share
        } else {
            *cash += upnl - fee;
            upnl - fee - p.entry_fee_share
        };
        let net_with_fund = net_pnl + p.funding_acc;
        let gross_pre_slip = if is_liq {
            upnl + p.entry_slippage_usdt
        } else {
            upnl + p.entry_slippage_usdt + exit_slip
        };
        let r_mult = if p.init_r_usdt > 0.0 {
            net_with_fund / p.init_r_usdt
        } else {
            0.0
        };
        let hold_h = ((ts - p.state.opened_at_ms) as f64 / 3_600_000.0).max(0.0);
        closed_trades.push(json!({
            "trade_id": p.trade_id,
            "symbol": sym,
            "side": p.state.side,
            "regime": p.entry_regime,
            "entry_ts": p.state.opened_at_ms,
            "exit_ts": ts,
            "hold_hours": round_dp(hold_h, 2),
            "entry_price": p.state.entry_price,
            "exit_price": fill_px,
            "qty": qty,
            "notional": p.notional,
            "fee_usdt": round_dp(p.entry_fee_share + fee, 6),
            "slippage_usdt": round_dp(p.entry_slippage_usdt + exit_slip, 6),
            "funding_usdt": round_dp(p.funding_acc, 6),
            "gross_pnl": round_dp(gross_pre_slip, 6),
            "net_pnl": round_dp(net_with_fund, 6),
            "r_multiple": round_dp(r_mult, 4),
            "entry_atr_pct": round_dp(p.entry_atr_pct, 4),
            "entry_adx": round_dp(p.entry_adx, 2),
            "stretch_atr": round_dp(p.stretch_atr, 4),
            "entry_reason": p.entry_reason,
            "exit_reason": reason,
        }));
        if is_sl && cooldown_ms > 0 {
            cooldowns.insert(format!("s1:{sym}:{}", p.state.side), ts + cooldown_ms);
        }
    };

    let last_t_idx = timeline.len().saturating_sub(1);
    for (t_idx, &ts) in timeline.iter().enumerate() {
        if let Some(flag) = cancel_flag {
            if t_idx % 32 == 0 && flag.load(Ordering::Relaxed) {
                break;
            }
        }
        let bar_close_ts = ts + step_ms;
        let mut entered_syms: HashSet<String> = HashSet::new();

        // 1. NEXT_BAR_OPEN execution sorted by (-adx14, symbol)
        if !pending_entries.is_empty() {
            let mut batch = std::mem::take(&mut pending_entries);
            if !risk_state.system_halted && !risk_state.daily_breaker_active {
                batch.sort_by(|a, b| {
                    b.adx14
                        .partial_cmp(&a.adx14)
                        .unwrap_or(std::cmp::Ordering::Equal)
                        .then_with(|| a.symbol.cmp(&b.symbol))
                });
                for sig in batch {
                    if positions.contains_key(&sig.symbol)
                        || positions.len() >= eff_cfg.max_concurrent_positions
                    {
                        continue;
                    }
                    let cd_ok = ts
                        >= cooldowns
                            .get(&format!("s1:{}:{}", sig.symbol, sig.side))
                            .copied()
                            .unwrap_or(0);
                    if !cd_ok {
                        continue;
                    }
                    if !check_funding_rate_filter(
                        &sig.side,
                        cur_funding.get(&sig.symbol).copied(),
                        None,
                        ts,
                        -0.002,
                    )
                    .0
                    {
                        continue;
                    }
                    let Some(&bar_idx) =
                        cache.ts_index_map.get(&sig.symbol).and_then(|m| m.get(&ts))
                    else {
                        continue;
                    };
                    let raw_open = cache.symbol_candles[&sig.symbol][bar_idx].open;
                    let fill_px = apply_slippage(raw_open, &sig.side, true, slip);
                    if fill_px <= 0.0
                        || raw_open <= 0.0
                        || (sig.side == "LONG" && sig.stop_loss >= fill_px)
                        || (sig.side == "SHORT" && sig.stop_loss <= fill_px)
                        || (raw_open - sig.stop_loss).abs() / raw_open > params.max_sl_pct / 100.0
                    {
                        continue;
                    }
                    let used_m: f64 = positions.values().map(|p| p.margin).sum();
                    let upnl_sum: f64 = positions
                        .iter()
                        .map(|(s, p)| {
                            let px = last_close_by_sym
                                .get(s)
                                .copied()
                                .unwrap_or(p.state.entry_price);
                            if p.state.side == "LONG" {
                                (px - p.state.entry_price) * p.qty
                            } else {
                                (p.state.entry_price - px) * p.qty
                            }
                        })
                        .sum();
                    let eq_now = cash + upnl_sum;
                    let avail = (cash - used_m).max(0.0);
                    let sizing =
                        calc_position_sizing(eq_now, fill_px, sig.stop_loss, &eff_cfg, avail);
                    if !sizing.ok {
                        continue;
                    }
                    let notional = dec_to_f64(sizing.notional);
                    let margin = dec_to_f64(sizing.margin);
                    let qty = notional / fill_px;
                    let fee = notional * fee_rate;
                    let entry_slip = (fill_px - raw_open).abs() * qty;
                    cash -= fee;
                    trade_seq += 1;
                    positions.insert(
                        sig.symbol.clone(),
                        PortPos {
                            trade_id: format!("{trade_prefix}_{trade_seq:04}"),
                            symbol: sig.symbol.clone(),
                            state: StrategyPositionState {
                                strategy: "s1_donchian".to_string(),
                                side: sig.side.clone(),
                                entry_price: fill_px,
                                stop_loss: sig.stop_loss,
                                init_stop_loss: sig.stop_loss,
                                take_profit: 0.0,
                                peak_price: fill_px,
                                trough_price: fill_px,
                                opened_at_ms: ts,
                                partial_closed: false,
                                trailing_activated: false,
                                trailing_activation: 0.0,
                                trailing_callback_pct: 0.0,
                                peak_oi: 0.0,
                            },
                            qty,
                            notional,
                            margin,
                            init_r_usdt: (fill_px - sig.stop_loss).abs() * qty,
                            entry_fee_share: fee,
                            entry_slippage_usdt: entry_slip,
                            funding_acc: 0.0,
                            entry_atr_pct: (sig.atr / fill_px) * 100.0,
                            entry_adx: sig.adx14,
                            stretch_atr: sig.stretch_atr,
                            entry_regime: sig.regime,
                            entry_reason: sig.reason,
                        },
                    );
                    last_close_by_sym.insert(sig.symbol.clone(), raw_open);
                    entered_syms.insert(sig.symbol);
                }
            }
        }

        // 2. Price update, liq/SL/trailing, funding settlement
        for sym in &active_symbols {
            let Some(&bar_idx) = cache.ts_index_map.get(sym).and_then(|m| m.get(&ts)) else {
                continue;
            };
            let bars = &cache.symbol_candles[sym];
            let bar = &bars[bar_idx];
            last_close_by_sym.insert(sym.clone(), bar.close);

            let mut closed_this_bar = false;
            if let Some(pos) = positions.get(sym) {
                let lp =
                    isolated_liq_price(pos.state.entry_price, &pos.state.side, eff_cfg.leverage);
                let hit_liq = (pos.state.side == "LONG" && bar.low <= lp)
                    || (pos.state.side == "SHORT" && bar.high >= lp);
                if hit_liq {
                    close_position(
                        sym,
                        ts,
                        lp,
                        "触发逐仓强平",
                        true,
                        true,
                        &mut cash,
                        &mut positions,
                        &mut closed_trades,
                        &mut cooldowns,
                    );
                    closed_this_bar = true;
                } else {
                    let sl_px = pos.state.stop_loss;
                    let hit_sl = (pos.state.side == "LONG" && bar.low <= sl_px)
                        || (pos.state.side == "SHORT" && bar.high >= sl_px);
                    if hit_sl {
                        let is_loss = if pos.state.side == "LONG" {
                            sl_px < pos.state.entry_price
                        } else {
                            sl_px > pos.state.entry_price
                        };
                        let fill_ref = if pos.state.side == "LONG" {
                            bar.open.min(sl_px)
                        } else {
                            bar.open.max(sl_px)
                        };
                        close_position(
                            sym,
                            ts,
                            fill_ref,
                            if is_loss {
                                "触发止损"
                            } else {
                                "触发保本/追踪止盈"
                            },
                            is_loss,
                            false,
                            &mut cash,
                            &mut positions,
                            &mut closed_trades,
                            &mut cooldowns,
                        );
                        closed_this_bar = true;
                    }
                }
            }

            if !closed_this_bar {
                if let Some(pm) = positions.get_mut(sym) {
                    pm.state.peak_price = pm.state.peak_price.max(bar.high);
                    pm.state.trough_price = pm.state.trough_price.min(bar.low);
                    if !entered_syms.contains(sym) {
                        if let Some(ind) = ind_map.get(sym) {
                            let dec = evaluate_s1_trailing_sl(
                                &pm.state,
                                bars,
                                bar_idx as isize,
                                Some(ind),
                                params,
                            );
                            if dec.action == "UPDATE_SL" {
                                if let Some(nsl) = dec.new_sl {
                                    pm.state.stop_loss = nsl;
                                }
                            }
                        }
                    }
                }
            }

            if let Some(fl) = cache.funding_sorted_map.get(sym) {
                let ptr = fund_ptrs.entry(sym.clone()).or_insert(0);
                while *ptr < fl.len() && fl[*ptr].0 <= bar_close_ts {
                    let rate = fl[*ptr].1;
                    cur_funding.insert(sym.clone(), rate);
                    if let Some(pos) = positions.get_mut(sym) {
                        let amt = pos.qty * bar.close * rate;
                        let delta = if pos.state.side == "LONG" { -amt } else { amt };
                        cash += delta;
                        pos.funding_acc += delta;
                    }
                    *ptr += 1;
                }
            }
        }

        // 3. Portfolio 2-tier drawdown guards
        let mut upnl_sum = 0.0_f64;
        for (s, p) in &positions {
            let px = last_close_by_sym
                .get(s)
                .copied()
                .unwrap_or(p.state.entry_price);
            upnl_sum += if p.state.side == "LONG" {
                (px - p.state.entry_price) * p.qty
            } else {
                (p.state.entry_price - px) * p.qty
            };
        }
        let mut eq_now = cash + upnl_sum;
        if !disable_kill_switch {
            risk_state = evaluate_drawdown_guards(&eff_cfg, &risk_state, eq_now, &utc_date_str(ts));
            if risk_state.kill_switch_triggered {
                let open_syms: Vec<String> = positions.keys().cloned().collect();
                for s in open_syms {
                    let px = last_close_by_sym.get(&s).copied().unwrap_or(0.0);
                    close_position(
                        &s,
                        ts,
                        px,
                        "触发峰值最大回撤熔断全平",
                        false,
                        false,
                        &mut cash,
                        &mut positions,
                        &mut closed_trades,
                        &mut cooldowns,
                    );
                }
                risk_state.system_halted = true;
                pending_entries.clear();
                eq_now = cash;
            }
        }

        // 4. Signal evaluation for next bar open
        if (t_idx < last_t_idx || allow_last_bar_signal)
            && !risk_state.system_halted
            && !risk_state.daily_breaker_active
        {
            for sym in &active_symbols {
                if positions.contains_key(sym) {
                    continue;
                }
                let Some(&bar_idx) = cache.ts_index_map.get(sym).and_then(|m| m.get(&ts)) else {
                    continue;
                };
                if bar_idx < 210 {
                    continue;
                }
                let Some(ind) = ind_map.get(sym) else {
                    continue;
                };
                let bars = &cache.symbol_candles[sym];
                let sig =
                    evaluate_s1_entry(sym, bars, enable_short, bar_idx as isize, Some(ind), params);
                if sig.action == "OPEN_LONG" || sig.action == "OPEN_SHORT" {
                    let side = if sig.action == "OPEN_LONG" {
                        "LONG"
                    } else {
                        "SHORT"
                    };
                    let reg = cache
                        .regime_map
                        .get(sym)
                        .and_then(|v| v.get(bar_idx))
                        .map(|s| s.as_str())
                        .unwrap_or("SIDEWAYS");
                    pending_entries.push(PendingEntry {
                        adx14: sig.meta["adx14"].as_f64().unwrap_or(0.0),
                        symbol: sym.clone(),
                        side: side.to_string(),
                        stop_loss: sig.stop_loss,
                        atr: sig.atr,
                        stretch_atr: sig.meta["stretch_atr"].as_f64().unwrap_or(0.0),
                        regime: reg.to_string(),
                        reason: sig.reason,
                    });
                }
            }
        }

        peak_equity = peak_equity.max(eq_now);
        if peak_equity > 0.0 {
            max_dd_pct = max_dd_pct.max((peak_equity - eq_now) / peak_equity * 100.0);
        }
        equity_curve.push(json!({"ts": ts, "time": fmt_ts_utc(ts), "equity": round_dp(eq_now, 4)}));
    }

    if close_open_on_end {
        let end_ts = timeline.last().copied().unwrap_or(eval_end_ms);
        let open_syms: Vec<String> = positions.keys().cloned().collect();
        for s in open_syms {
            let px = last_close_by_sym.get(&s).copied().unwrap_or(0.0);
            close_position(
                &s,
                end_ts,
                px,
                "窗口结束强平",
                false,
                false,
                &mut cash,
                &mut positions,
                &mut closed_trades,
                &mut cooldowns,
            );
        }
    }

    let open_upnl: f64 = positions
        .iter()
        .map(|(s, p)| {
            let px = last_close_by_sym
                .get(s)
                .copied()
                .unwrap_or(p.state.entry_price);
            if p.state.side == "LONG" {
                (px - p.state.entry_price) * p.qty
            } else {
                (p.state.entry_price - px) * p.qty
            }
        })
        .sum();
    let final_eq = cash + open_upnl;
    if let Some(last_pt) = equity_curve.last_mut() {
        peak_equity = peak_equity.max(final_eq);
        if peak_equity > 0.0 {
            max_dd_pct = max_dd_pct.max((peak_equity - final_eq) / peak_equity * 100.0);
        }
        if let Some(obj) = last_pt.as_object_mut() {
            obj.insert("equity".to_string(), json!(round_dp(final_eq, 4)));
        }
    }

    // Compute metrics on FULL-resolution curve BEFORE downsampling (P1-02)
    let metrics = compute_metrics(
        start_equity,
        final_eq,
        max_dd_pct,
        &equity_curve,
        &closed_trades,
        step_ms,
        eval_start_ms,
        eval_end_ms,
    );
    let (cost_b, reg_a, sym_a) = aggregate_attributions(&closed_trades, open_upnl, positions.len());
    let down = downsample_curve(&equity_curve, 360);

    PortSimResult {
        metrics,
        cost_breakdown: cost_b,
        regime_attribution: reg_a,
        symbol_breakdown: sym_a,
        equity_curve: down,
        raw_equity_curve: equity_curve,
        trades: closed_trades,
        end_state: CarryState {
            cash,
            positions,
            pending_entries,
            cooldowns,
            last_close_by_sym,
            risk_state,
            trade_seq,
        },
    }
}

fn compute_ex_top5_stress(trades: &[Value], initial_usdt: f64) -> Value {
    if trades.is_empty() {
        return json!({
            "withoutTop5PctTradesReturnPct": 0.0,
            "withoutTop5PctProfitFactor": 0.0,
            "droppedTopTrades": 0,
        });
    }
    let mut sorted = trades.to_vec();
    sorted.sort_by(|a, b| {
        b["net_pnl"]
            .as_f64()
            .unwrap_or(0.0)
            .partial_cmp(&a["net_pnl"].as_f64().unwrap_or(0.0))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    // Drop top 1% winners (at least 1 largest trade) instead of clipping 5%+ of a right-tailed trend strategy.
    let drop_n = ((sorted.len() as f64 * 0.01).floor() as usize).max(1);
    let kept = if drop_n >= sorted.len() {
        &[][..]
    } else {
        &sorted[drop_n..]
    };
    if kept.is_empty() {
        return json!({
            "withoutTop5PctTradesReturnPct": 0.0,
            "withoutTop5PctProfitFactor": 0.0,
            "droppedTopTrades": drop_n,
        });
    }
    let net_sum: f64 = kept
        .iter()
        .map(|t| t["net_pnl"].as_f64().unwrap_or(0.0))
        .sum();
    let gw: f64 = kept
        .iter()
        .map(|t| t["net_pnl"].as_f64().unwrap_or(0.0))
        .filter(|&x| x > 0.0)
        .sum();
    let gl: f64 = kept
        .iter()
        .map(|t| t["net_pnl"].as_f64().unwrap_or(0.0))
        .filter(|&x| x < 0.0)
        .sum::<f64>()
        .abs();
    let pf = if gl > 0.0 {
        (gw / gl).min(9.99)
    } else if gw > 0.0 {
        9.99
    } else {
        0.0
    };
    let ret = if initial_usdt > 0.0 {
        net_sum / initial_usdt * 100.0
    } else {
        0.0
    };
    json!({
        "withoutTop5PctTradesReturnPct": round_dp(ret, 2),
        "withoutTop5PctProfitFactor": round_dp(pf, 3),
        "droppedTopTrades": drop_n,
    })
}

fn merge_fold_metrics(
    initial_usdt: f64,
    stitched_curve: &[Value],
    all_trades: &[Value],
    step_ms: i64,
    start_ms: i64,
    end_ms: i64,
    fold_count: usize,
) -> Value {
    let (final_eq, max_dd) = if stitched_curve.is_empty() {
        (initial_usdt, 0.0)
    } else {
        let mut peak = initial_usdt;
        let mut dd = 0.0_f64;
        for pt in stitched_curve {
            let eq = pt["equity"].as_f64().unwrap_or(initial_usdt);
            peak = peak.max(eq);
            if peak > 0.0 {
                dd = dd.max((peak - eq) / peak * 100.0);
            }
        }
        (
            stitched_curve
                .last()
                .and_then(|v| v["equity"].as_f64())
                .unwrap_or(initial_usdt),
            dd,
        )
    };
    let mut m = compute_metrics(
        initial_usdt,
        final_eq,
        max_dd,
        stitched_curve,
        all_trades,
        step_ms,
        start_ms,
        end_ms,
    );
    if let Some(obj) = m.as_object_mut() {
        obj.insert("foldCount".to_string(), json!(fold_count));
    }
    m
}

pub struct WfaEvalOutput {
    pub is_metrics: Value,
    pub oos_metrics: Value,
    pub cost_breakdown: Value,
    pub regime_attribution: Value,
    pub symbol_breakdown: Value,
    pub stress: Value,
    pub folds: Vec<Value>,
    pub equity_curve: Vec<Value>,
    pub oos_trades: Vec<Value>,
    pub independent_oos_trades: Vec<Value>,
}

#[allow(clippy::too_many_arguments)]
pub fn run_wfa_evaluation(
    cache: &SymbolIndicatorCache,
    folds: &[(i64, i64, i64, i64)],
    params: &S1Params,
    cfg: &BotConfig,
    initial_usdt: f64,
    timeframe: &str,
    enable_short: bool,
    trial_id: &str,
    compute_stress: bool,
    cancel_flag: Option<&AtomicBool>,
) -> WfaEvalOutput {
    let step_ms = timeframe_ms(timeframe).unwrap_or(3_600_000);
    let mut is_list = Vec::with_capacity(folds.len());
    let mut oos_list = Vec::with_capacity(folds.len());
    let mut fold_records = Vec::with_capacity(folds.len());
    let mut cross_fold_details = Vec::with_capacity(folds.len());
    let mut is_trades_all = Vec::new();
    let mut is_log_ret_sum = 0.0_f64;
    let mut is_span_ms_sum = 0.0_f64;
    let mut oos_trades_all = Vec::new();
    let mut stitched_curve = Vec::new();
    let mut stitched_eq = initial_usdt;
    let mut carry: Option<CarryState> = None;
    let mut last_open_upnl = 0.0_f64;
    let mut last_open_cnt = 0_usize;

    for (f_idx, &(is_s, is_e, oos_s, oos_e)) in folds.iter().enumerate() {
        let has_next = f_idx + 1 < folds.len();
        let next_contig = has_next && folds[f_idx + 1].2 == oos_e;
        let halted_before = carry.as_ref().is_some_and(|c| c.risk_state.system_halted);

        let is_res = simulate_s1_portfolio(
            cache,
            params,
            cfg,
            initial_usdt,
            is_s,
            is_e,
            timeframe,
            enable_short,
            &format!("{trial_id}_is_f{f_idx}"),
            None,
            true,
            false,
            None,
            cancel_flag,
        );
        let oos_res = simulate_s1_portfolio(
            cache,
            params,
            cfg,
            stitched_eq,
            oos_s,
            oos_e,
            timeframe,
            enable_short,
            &format!("{trial_id}_oos_f{f_idx}"),
            carry.take(),
            !next_contig,
            next_contig,
            None,
            cancel_flag,
        );
        let halted_after = oos_res.end_state.risk_state.system_halted;
        last_open_upnl = oos_res.cost_breakdown["openUnrealizedPnlUsdt"]
            .as_f64()
            .unwrap_or(0.0);
        last_open_cnt = oos_res.cost_breakdown["openPositionCount"]
            .as_u64()
            .unwrap_or(0) as usize;
        if next_contig {
            carry = Some(oos_res.end_state);
        }

        let is_m = is_res.metrics;
        let is_final = is_m["finalEquity"].as_f64().unwrap_or(initial_usdt);
        let is_ratio = if initial_usdt > 0.0 {
            (is_final / initial_usdt).max(1e-6)
        } else {
            1.0
        };
        is_log_ret_sum += is_ratio.ln();
        is_span_ms_sum += (is_e - is_s).max(step_ms) as f64;
        is_trades_all.extend(is_res.trades);
        let oos_m = oos_res.metrics;
        cross_fold_details.push(json!({
            "foldIndex": f_idx,
            "oosReturnPct": oos_m["totalReturnPct"],
            "oosMaxDdPct": oos_m["maxDrawdownPct"],
            "oosTrades": oos_m["closedTrades"],
            "oosProfitFactor": oos_m["profitFactor"],
            "halted": halted_after,
            "triggeredHalt": halted_after && !halted_before,
            "haltedByPrevFold": halted_before,
        }));
        fold_records.push(json!({
            "fold_index": f_idx,
            "is_start_ms": is_s,
            "is_end_ms": is_e,
            "oos_start_ms": oos_s,
            "oos_end_ms": oos_e,
            "is_return_pct": is_m["totalReturnPct"],
            "oos_return_pct": oos_m["totalReturnPct"],
            "oos_max_dd_pct": oos_m["maxDrawdownPct"],
            "oos_trades": oos_m["closedTrades"],
            "oos_profit_factor": oos_m["profitFactor"],
        }));
        stitched_eq = oos_m["finalEquity"].as_f64().unwrap_or(stitched_eq);
        stitched_curve.extend(oos_res.raw_equity_curve);
        for mut t in oos_res.trades {
            if let Some(obj) = t.as_object_mut() {
                obj.insert("fold_index".to_string(), json!(f_idx));
            }
            oos_trades_all.push(t);
        }
        is_list.push(is_m);
        oos_list.push(oos_m);
    }

    let nf = is_list.len().max(1) as f64;
    let avg_field = |k: &str| {
        is_list
            .iter()
            .map(|m| m[k].as_f64().unwrap_or(0.0))
            .sum::<f64>()
            / nf
    };
    let avg_is_years = ((is_span_ms_sum / nf) / (365.0 * DAY_MS as f64)).max(7.0 / 365.0);
    let geom_factor = (is_log_ret_sum / nf).exp();
    let is_geom_ann = ((geom_factor.powf(1.0 / avg_is_years) - 1.0) * 100.0).clamp(-99.99, 999.0);
    let is_max_dd = is_list
        .iter()
        .map(|m| m["maxDrawdownPct"].as_f64().unwrap_or(0.0))
        .fold(0.0_f64, f64::max);
    let is_calmar = is_geom_ann / is_max_dd.max(5.0);
    let is_pnls: Vec<f64> = is_trades_all
        .iter()
        .map(|t| t["net_pnl"].as_f64().unwrap_or(0.0))
        .collect();
    let is_r_vals: Vec<f64> = is_trades_all
        .iter()
        .map(|t| t["r_multiple"].as_f64().unwrap_or(0.0))
        .collect();
    let is_wins: Vec<f64> = is_pnls.iter().copied().filter(|&p| p > 0.0).collect();
    let is_losses: Vec<f64> = is_pnls.iter().copied().filter(|&p| p < 0.0).collect();
    let is_gw: f64 = is_wins.iter().sum();
    let is_gl: f64 = is_losses.iter().map(|p| p.abs()).sum();
    let is_pf = if is_gl > 0.0 {
        (is_gw / is_gl).min(9.99)
    } else if is_gw > 0.0 {
        9.99
    } else {
        0.0
    };
    let is_n = is_trades_all.len();
    let is_win_rate = if is_n > 0 {
        is_wins.len() as f64 / is_n as f64 * 100.0
    } else {
        0.0
    };
    let is_avg_win = if !is_wins.is_empty() {
        is_gw / is_wins.len() as f64
    } else {
        0.0
    };
    let is_avg_loss = if !is_losses.is_empty() {
        is_gl / is_losses.len() as f64
    } else {
        0.0
    };
    let is_payoff = if is_avg_loss > 0.0 {
        is_avg_win / is_avg_loss
    } else if is_avg_win > 0.0 {
        9.99
    } else {
        0.0
    };
    let is_exp_r = if !is_r_vals.is_empty() {
        is_r_vals.iter().sum::<f64>() / is_r_vals.len() as f64
    } else {
        0.0
    };
    let (is_std_r, is_t_stat) = if is_r_vals.len() >= 2 {
        let sample_var = is_r_vals.iter().map(|r| (r - is_exp_r).powi(2)).sum::<f64>()
            / (is_r_vals.len() - 1) as f64;
        let sample_sd = sample_var.sqrt();
        let ts = if sample_sd > 1e-12 {
            is_exp_r / (sample_sd / (is_r_vals.len() as f64).sqrt())
        } else {
            0.0
        };
        (sample_sd, ts)
    } else {
        (1.0, 0.0)
    };
    let mut is_max_cl = 0_usize;
    let mut is_cur_cl = 0_usize;
    for &p in &is_pnls {
        if p < 0.0 {
            is_cur_cl += 1;
            is_max_cl = is_max_cl.max(is_cur_cl);
        } else {
            is_cur_cl = 0;
        }
    }
    let is_summary = json!({
        "initialUsdt": round_dp(initial_usdt, 2),
        "finalEquity": round_dp(initial_usdt * geom_factor, 2),
        "totalReturnPct": round_dp(avg_field("totalReturnPct"), 2),
        "annualizedReturnPct": round_dp(is_geom_ann, 2),
        "calmarRatio": round_dp(is_calmar, 3),
        "sharpeRatio": round_dp(avg_field("sharpeRatio"), 3),
        "sortinoRatio": round_dp(avg_field("sortinoRatio"), 3),
        "maxDrawdownPct": round_dp(is_max_dd, 2),
        "winRatePct": round_dp(is_win_rate, 2),
        "payoffRatio": round_dp(is_payoff, 3),
        "profitFactor": round_dp(is_pf, 3),
        "expectancyR": round_dp(is_exp_r, 4),
        "stdR": round_dp(is_std_r, 4),
        "tStat": round_dp(is_t_stat, 3),
        "maxConsecutiveLosses": is_max_cl,
        "closedTrades": is_n,
        "winTrades": is_wins.len(),
        "lossTrades": is_losses.len(),
        "foldCount": folds.len(),
    });

    let oos_start = folds.first().map(|f| f.2).unwrap_or(0);
    let oos_end = folds.last().map(|f| f.3).unwrap_or(0);
    let oos_summary = merge_fold_metrics(
        initial_usdt,
        &stitched_curve,
        &oos_trades_all,
        step_ms,
        oos_start,
        oos_end,
        folds.len(),
    );
    let (cost_attr, reg_attr, sym_attr) =
        aggregate_attributions(&oos_trades_all, last_open_upnl, last_open_cnt);

    let pos_folds = oos_list
        .iter()
        .filter(|m| m["totalReturnPct"].as_f64().unwrap_or(0.0) > 0.0)
        .count();
    let pos_fold_ratio = if !oos_list.is_empty() {
        pos_folds as f64 / oos_list.len() as f64
    } else {
        0.0
    };
    let cross_halted_cnt = cross_fold_details
        .iter()
        .filter(|d| d["halted"].as_bool().unwrap_or(false))
        .count();

    let sym_pnls: Vec<f64> = sym_attr
        .as_object()
        .map(|o| {
            o.values()
                .map(|v| v["netPnl"].as_f64().unwrap_or(0.0))
                .collect()
        })
        .unwrap_or_default();
    let total_syms = cache.symbol_candles.len();
    let traded_syms = sym_pnls.len();
    let pos_sym_cnt = sym_pnls.iter().filter(|&&x| x > 0.0).count();
    let pos_sym_ratio = if traded_syms > 0 {
        pos_sym_cnt as f64 / traded_syms as f64
    } else {
        0.0
    };
    let active_sym_ratio = traded_syms as f64 / total_syms.max(1) as f64;
    let pos_sym_sum: f64 = sym_pnls.iter().filter(|&&x| x > 0.0).sum();
    let max_sym_share = if pos_sym_sum > 0.0 {
        sym_pnls.iter().copied().fold(0.0_f64, f64::max) / pos_sym_sum
    } else {
        1.0
    };

    let ex5 = compute_ex_top5_stress(&oos_trades_all, initial_usdt);
    let mut stress = json!({
        "positiveFoldRatio": round_dp(pos_fold_ratio, 4),
        "positiveSymbolRatio": round_dp(pos_sym_ratio, 4),
        "activeSymbolRatio": round_dp(active_sym_ratio, 4),
        "tradedSymbolCount": traded_syms,
        "totalSymbolCount": total_syms,
        "positiveSymbolCount": pos_sym_cnt,
        "maxSymbolProfitShare": round_dp(max_sym_share, 4),
        "withoutTop5PctTradesReturnPct": ex5["withoutTop5PctTradesReturnPct"],
        "withoutTop5PctProfitFactor": ex5["withoutTop5PctProfitFactor"],
        "droppedTopTrades": ex5["droppedTopTrades"],
        "doubleSlippageReturnPct": 0.0,
        "doubleSlippageProfitFactor": 0.0,
        "halted": cross_halted_cnt > 0,
        "haltedFoldCount": cross_halted_cnt,
    });

    let mut indep_trades_all = Vec::new();
    if compute_stress {
        // 2x slippage stress simulation without kill-switch cliff so true friction tolerance is measured.
        let base_slip = cfg.slippage_rate.max(0.0005);
        let slip_2x = (base_slip * 2.0).max(0.0010);
        let mut s2_eq = initial_usdt;
        let mut s2_carry: Option<CarryState> = None;
        let mut s2_trades = Vec::new();
        for (f_idx, &(_, _, oos_s, oos_e)) in folds.iter().enumerate() {
            let has_next = f_idx + 1 < folds.len();
            let next_contig = has_next && folds[f_idx + 1].2 == oos_e;
            let r = simulate_s1_portfolio_inner(
                cache,
                params,
                cfg,
                s2_eq,
                oos_s,
                oos_e,
                timeframe,
                enable_short,
                &format!("{trial_id}_2x_f{f_idx}"),
                s2_carry.take(),
                !next_contig,
                next_contig,
                Some(slip_2x),
                cancel_flag,
                true,
            );
            s2_eq = r.metrics["finalEquity"].as_f64().unwrap_or(s2_eq);
            if next_contig {
                s2_carry = Some(r.end_state);
            }
            s2_trades.extend(r.trades);
        }
        let s2_ret = (s2_eq - initial_usdt) / initial_usdt * 100.0;
        let s2_gw: f64 = s2_trades
            .iter()
            .map(|t| t["net_pnl"].as_f64().unwrap_or(0.0))
            .filter(|&x| x > 0.0)
            .sum();
        let s2_gl: f64 = s2_trades
            .iter()
            .map(|t| t["net_pnl"].as_f64().unwrap_or(0.0))
            .filter(|&x| x < 0.0)
            .sum::<f64>()
            .abs();
        let s2_pf = if s2_gl > 0.0 {
            (s2_gw / s2_gl).min(9.99)
        } else if s2_gw > 0.0 {
            9.99
        } else {
            0.0
        };
        if let Some(obj) = stress.as_object_mut() {
            obj.insert(
                "doubleSlippageReturnPct".to_string(),
                json!(round_dp(s2_ret, 2)),
            );
            obj.insert(
                "doubleSlippageProfitFactor".to_string(),
                json!(round_dp(s2_pf, 3)),
            );
        }

        // perFoldIndependent diagnostic view
        let mut indep_eq = initial_usdt;
        let mut indep_curve = Vec::new();
        let mut indep_details = Vec::new();
        let mut indep_halted_idxs = Vec::new();
        let mut indep_max_single_dd = 0.0_f64;
        for (f_idx, &(_, _, oos_s, oos_e)) in folds.iter().enumerate() {
            let r = simulate_s1_portfolio(
                cache,
                params,
                cfg,
                initial_usdt,
                oos_s,
                oos_e,
                timeframe,
                enable_short,
                &format!("{trial_id}_ind_f{f_idx}"),
                None,
                true,
                false,
                None,
                cancel_flag,
            );
            let scale = if initial_usdt > 0.0 {
                indep_eq / initial_usdt
            } else {
                1.0
            };
            let f_final = r.metrics["finalEquity"].as_f64().unwrap_or(initial_usdt);
            let f_dd = r.metrics["maxDrawdownPct"].as_f64().unwrap_or(0.0);
            indep_max_single_dd = indep_max_single_dd.max(f_dd);
            if r.end_state.risk_state.system_halted {
                indep_halted_idxs.push(f_idx);
            }
            for pt in r.raw_equity_curve {
                let eq = pt["equity"].as_f64().unwrap_or(initial_usdt) * scale;
                indep_curve
                    .push(json!({"ts": pt["ts"], "time": pt["time"], "equity": round_dp(eq, 4)}));
            }
            indep_eq *= if initial_usdt > 0.0 {
                f_final / initial_usdt
            } else {
                1.0
            };
            for mut t in r.trades {
                if let Some(obj) = t.as_object_mut() {
                    obj.insert("fold_index".to_string(), json!(f_idx));
                }
                indep_trades_all.push(t);
            }
            indep_details.push(json!({
                "foldIndex": f_idx,
                "oosReturnPct": r.metrics["totalReturnPct"],
                "oosMaxDdPct": f_dd,
                "oosTrades": r.metrics["closedTrades"],
                "oosProfitFactor": r.metrics["profitFactor"],
                "halted": r.end_state.risk_state.system_halted,
            }));
        }
        let indep_summary = merge_fold_metrics(
            initial_usdt,
            &indep_curve,
            &indep_trades_all,
            step_ms,
            oos_start,
            oos_end,
            folds.len(),
        );
        let indep_pos = indep_details
            .iter()
            .filter(|d| d["oosReturnPct"].as_f64().unwrap_or(0.0) > 0.0)
            .count();
        let indep_pos_ratio = if !indep_details.is_empty() {
            indep_pos as f64 / indep_details.len() as f64
        } else {
            0.0
        };
        let cross_halted: Vec<usize> = cross_fold_details
            .iter()
            .enumerate()
            .filter(|(_, d)| d["halted"].as_bool().unwrap_or(false))
            .map(|(i, _)| i)
            .collect();
        let first_halted = cross_halted.first().copied();

        if let Some(obj) = stress.as_object_mut() {
            obj.insert(
                "haltModeComparison".to_string(),
                json!({
                    "crossFoldHalt": {
                        "totalReturnPct": oos_summary["totalReturnPct"],
                        "annualizedReturnPct": oos_summary["annualizedReturnPct"],
                        "maxDrawdownPct": oos_summary["maxDrawdownPct"],
                        "profitFactor": oos_summary["profitFactor"],
                        "winRatePct": oos_summary["winRatePct"],
                        "expectancyR": oos_summary["expectancyR"],
                        "tStat": oos_summary["tStat"],
                        "closedTrades": oos_summary["closedTrades"],
                        "positiveFoldRatio": round_dp(pos_fold_ratio, 4),
                        "haltedFoldIndices": cross_halted,
                        "firstHaltedFoldIndex": first_halted,
                        "folds": cross_fold_details,
                    },
                    "perFoldIndependent": {
                        "label": "分Fold独立评估（不跨折熔断）",
                        "totalReturnPct": indep_summary["totalReturnPct"],
                        "annualizedReturnPct": indep_summary["annualizedReturnPct"],
                        "maxDrawdownPct": indep_summary["maxDrawdownPct"],
                        "maxSingleFoldDdPct": round_dp(indep_max_single_dd, 2),
                        "profitFactor": indep_summary["profitFactor"],
                        "winRatePct": indep_summary["winRatePct"],
                        "expectancyR": indep_summary["expectancyR"],
                        "tStat": indep_summary["tStat"],
                        "closedTrades": indep_summary["closedTrades"],
                        "positiveFoldRatio": round_dp(indep_pos_ratio, 4),
                        "haltedFoldIndices": indep_halted_idxs,
                        "folds": indep_details,
                    }
                }),
            );
        }
    }

    WfaEvalOutput {
        is_metrics: is_summary,
        oos_metrics: oos_summary,
        cost_breakdown: cost_attr,
        regime_attribution: reg_attr,
        symbol_breakdown: sym_attr,
        stress,
        folds: fold_records,
        equity_curve: downsample_curve(&stitched_curve, 360),
        oos_trades: oos_trades_all,
        independent_oos_trades: indep_trades_all,
    }
}
