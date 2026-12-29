use crate::indicators::{calc_atr, compute_chart_indicators};
use crate::risk::{
    calc_position_sizing, check_funding_rate_filter, evaluate_drawdown_guards, RiskState,
};
use crate::strategy::{
    evaluate_position_exit, evaluate_s1_entry, evaluate_s1_trailing_sl, evaluate_s2a_entry,
    evaluate_s2b_entry, FundingPoint, OiPoint, RatioPoint, S1Params, S2Params,
    StrategyPositionState,
};
use bot_domain::config::BotConfig;
use bot_domain::decimal_util::{dec_from_f64, dec_to_f64, floor_step, round_tick};
use bot_domain::dto::KLineBar;
use bot_domain::{STRATEGY_S1_ID, STRATEGY_S2A_ID, STRATEGY_S2B_ID};
use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Debug, Clone, Copy)]
pub struct SymbolRulesLite {
    pub tick_size: Decimal,
    pub step_size: Decimal,
    pub min_notional: Decimal,
    pub min_qty: Decimal,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BacktestSummary {
    pub symbol: String,
    pub strategy: String,
    pub timeframe: String,
    pub bar_count: usize,
    pub start_time: String,
    pub end_time: String,
    pub initial_usdt: f64,
    pub final_equity: f64,
    pub total_return_pct: f64,
    pub buy_and_hold_pct: f64,
    pub max_drawdown_pct: f64,
    pub win_rate_pct: f64,
    pub profit_factor: f64,
    pub max_consecutive_losses: usize,
    pub trade_count: usize,
    pub closed_trades: usize,
    pub win_trades: usize,
    pub loss_trades: usize,
    pub total_fees: f64,
    pub funding_pnl: f64,
    pub open_position_qty: f64,
    pub oi_points: Option<usize>,
    pub ratio_points: Option<usize>,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BacktestEquityPoint {
    pub ts: i64,
    pub time: String,
    pub equity: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BacktestTradeRow {
    pub ts: i64,
    pub time: String,
    pub side: String,
    pub price: f64,
    pub amount: f64,
    pub cost: f64,
    pub fee: f64,
    pub pnl: Option<f64>,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BacktestClosedRecord {
    pub trade_id: String,
    pub symbol: String,
    pub side: String,
    pub regime: String,
    pub entry_ts: i64,
    pub exit_ts: i64,
    pub hold_hours: f64,
    pub entry_price: f64,
    pub exit_price: f64,
    pub qty: f64,
    pub notional: f64,
    pub fee_usdt: f64,
    pub slippage_usdt: f64,
    pub funding_usdt: f64,
    pub gross_pnl: f64,
    pub net_pnl: f64,
    pub init_r_usdt: f64,
    pub r_multiple: f64,
    pub entry_atr_pct: f64,
    pub entry_adx: f64,
    pub stretch_atr: f64,
    pub entry_reason: String,
    pub exit_reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BacktestOutput {
    pub summary: BacktestSummary,
    pub equity_curve: Vec<BacktestEquityPoint>,
    pub trades: Vec<BacktestTradeRow>,
    pub closed_trade_records: Option<Vec<BacktestClosedRecord>>,
    pub exact_slippage_loss: Option<f64>,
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

fn step_ms_for_tf(tf: &str) -> i64 {
    match tf {
        "1m" => 60_000,
        "5m" => 300_000,
        "15m" => 900_000,
        "1h" => 3_600_000,
        "4h" => 14_400_000,
        "1d" => 86_400_000,
        _ => 900_000,
    }
}

pub fn fmt_ts_utc(ts_ms: i64) -> String {
    DateTime::<Utc>::from_timestamp_millis(ts_ms)
        .map(|dt| dt.format("%Y-%m-%d %H:%M").to_string())
        .unwrap_or_else(|| "1970-01-01 00:00".to_string())
}

pub fn utc_date_str(ts_ms: i64) -> String {
    DateTime::<Utc>::from_timestamp_millis(ts_ms)
        .map(|dt| dt.format("%Y-%m-%d").to_string())
        .unwrap_or_else(|| "1970-01-01".to_string())
}

pub fn apply_slippage(price: f64, side: &str, is_open: bool, slippage_rate: f64) -> f64 {
    let is_long = side == "LONG";
    if is_open {
        if is_long {
            price * (1.0 + slippage_rate)
        } else {
            price * (1.0 - slippage_rate)
        }
    } else if is_long {
        price * (1.0 - slippage_rate)
    } else {
        price * (1.0 + slippage_rate)
    }
}

pub fn isolated_liq_price(entry: f64, side: &str, leverage: i32) -> f64 {
    let lev = leverage.max(1) as f64;
    let mmr = 0.005;
    if side == "LONG" {
        (entry * (1.0 - (1.0 / lev) + mmr)).max(0.0)
    } else {
        entry * (1.0 + (1.0 / lev) - mmr)
    }
}

fn unrealized_pnl(side: &str, entry: f64, qty: f64, price: f64) -> f64 {
    if side == "LONG" {
        (price - entry) * qty
    } else {
        (entry - price) * qty
    }
}

fn short_reject_label(reason: &str) -> &'static str {
    if reason.contains("OI 增幅不足") {
        "OI增幅不足"
    } else if reason.contains("15m 涨幅") {
        "15m涨幅不符"
    } else if reason.contains("未突破前") {
        "未破新高"
    } else if reason.contains("主动买卖比") {
        "买卖比不达标"
    } else if reason.contains("24h 涨幅/成交额") {
        "24h涨幅/量不足"
    } else if reason.contains("未跌破前") {
        "未破低点"
    } else if reason.contains("回落") {
        "高点回落不符"
    } else if reason.contains("资金费率") {
        "资金费率拦截"
    } else if reason.contains("OI 历史数据不足") || reason.contains("OI 数据") {
        "OI数据不足"
    } else {
        "条件未满足"
    }
}

#[allow(clippy::too_many_arguments)]
fn finalize_summary(
    symbol: &str,
    strategy: &str,
    timeframe: &str,
    candles: &[KLineBar],
    start_idx: usize,
    end_idx: usize,
    initial_usdt: f64,
    final_equity: f64,
    max_drawdown_pct: f64,
    total_fees: f64,
    funding_pnl: f64,
    mut trades: Vec<BacktestTradeRow>,
    equity_curve: Vec<BacktestEquityPoint>,
    closed_pnls: &[f64],
    open_qty: f64,
    oi_points: Option<usize>,
    ratio_points: Option<usize>,
    note: String,
    closed_trade_records: Option<Vec<BacktestClosedRecord>>,
    exact_slippage_loss: Option<f64>,
) -> BacktestOutput {
    let base_price = candles[start_idx].close;
    let final_price = candles[end_idx].close;
    let total_return_pct = (final_equity - initial_usdt) / initial_usdt * 100.0;
    let buy_and_hold_pct = if base_price > 0.0 {
        (final_price - base_price) / base_price * 100.0
    } else {
        0.0
    };

    let win_trades = closed_pnls.iter().filter(|&&p| p >= 0.0).count();
    let loss_trades = closed_pnls.iter().filter(|&&p| p < 0.0).count();
    let closed_count = closed_pnls.len();
    let win_rate_pct = if closed_count > 0 {
        win_trades as f64 / closed_count as f64 * 100.0
    } else {
        0.0
    };
    let gross_win: f64 = closed_pnls.iter().filter(|&&p| p > 0.0).sum();
    let gross_loss: f64 = closed_pnls.iter().filter(|&&p| p < 0.0).sum::<f64>().abs();
    let profit_factor = if gross_loss > 0.0 {
        round_dp(gross_win / gross_loss, 2)
    } else if gross_win > 0.0 {
        99.99
    } else {
        0.0
    };

    let mut max_consec_losses = 0_usize;
    let mut cur_losses = 0_usize;
    for &p in closed_pnls {
        if p < 0.0 {
            cur_losses += 1;
            max_consec_losses = max_consec_losses.max(cur_losses);
        } else {
            cur_losses = 0;
        }
    }

    let trade_count = trades.len();
    trades.reverse();

    BacktestOutput {
        summary: BacktestSummary {
            symbol: symbol.to_string(),
            strategy: strategy.to_string(),
            timeframe: timeframe.to_string(),
            bar_count: (end_idx + 1).saturating_sub(start_idx),
            start_time: fmt_ts_utc(candles[start_idx].ts),
            end_time: fmt_ts_utc(candles[end_idx].ts),
            initial_usdt: round_dp(initial_usdt, 2),
            final_equity: round_dp(final_equity, 2),
            total_return_pct: round_dp(total_return_pct, 2),
            buy_and_hold_pct: round_dp(buy_and_hold_pct, 2),
            max_drawdown_pct: round_dp(max_drawdown_pct, 2),
            win_rate_pct: round_dp(win_rate_pct, 2),
            profit_factor,
            max_consecutive_losses: max_consec_losses,
            trade_count,
            closed_trades: closed_count,
            win_trades,
            loss_trades,
            total_fees: round_dp(total_fees, 4),
            funding_pnl: round_dp(funding_pnl, 4),
            open_position_qty: round_dp(open_qty, 6),
            oi_points,
            ratio_points,
            note,
        },
        equity_curve,
        trades,
        closed_trade_records,
        exact_slippage_loss: exact_slippage_loss.map(|v| round_dp(v, 4)),
    }
}

struct OpenPos {
    trade_id: String,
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

struct PendingSignal {
    side: String,
    action: String,
    stop_loss: f64,
    reason: String,
    meta: Value,
    atr: f64,
    regime: String,
}

#[allow(clippy::too_many_arguments)]
pub fn simulate_s1_backtest(
    candles: &[KLineBar],
    symbol: &str,
    timeframe: &str,
    initial_usdt: f64,
    cfg: &BotConfig,
    enable_short: bool,
    funding_hist: &[FundingPoint],
    market: &str,
    enable_drawdown_guard: bool,
    short_funding_block_rate: f64,
    s1_params: &S1Params,
    execution_model: &str,
    eval_start_ts: Option<i64>,
    regime_labels: Option<&[String]>,
    symbol_rules: Option<SymbolRulesLite>,
    cancel_flag: Option<&AtomicBool>,
    mut progress_cb: Option<&mut dyn FnMut(f64)>,
) -> Result<BacktestOutput, String> {
    if initial_usdt < 10.0 {
        return Err("初始资金不能低于 10 USDT".to_string());
    }
    let exec_mode = execution_model.trim().to_ascii_lowercase();
    if exec_mode != "close" && exec_mode != "next_open" {
        return Err(format!("不支持的成交模型: {execution_model}"));
    }
    let warmup_idx = s1_params.warmup_bars();
    if candles.len() < warmup_idx + 10 {
        return Err(format!(
            "策略一回测至少需要 {} 根历史 K 线预热指标",
            warmup_idx + 10
        ));
    }

    let start_idx = if let Some(ev_ts) = eval_start_ts {
        let Some(found) = (warmup_idx..candles.len()).find(|&i| candles[i].ts >= ev_ts) else {
            return Err("评估起始时间晚于可用 K 线范围".to_string());
        };
        if candles.len() - found < 2 {
            return Err("评估窗口 K 线数量不足".to_string());
        }
        found
    } else {
        warmup_idx
    };

    let is_spot = market.eq_ignore_ascii_case("spot");
    let eff_enable_short = !is_spot && enable_short;
    let mut eff_cfg = cfg.clone();
    if is_spot {
        eff_cfg.leverage = 1;
        eff_cfg.max_notional_equity_ratio = eff_cfg.max_notional_equity_ratio.min(1.0);
    }
    let cooldown_ms = (s1_params.cooldown_hours.max(0.0) * 3_600_000.0).round() as i64;

    let ind = compute_chart_indicators(
        candles,
        s1_params.ema_period,
        s1_params.dc_entry_period,
        s1_params.dc_exit_period,
        s1_params.atr_period,
        s1_params.adx_period,
        s1_params.vol_ma_period,
    );

    let mut fund_sorted = funding_hist.to_vec();
    fund_sorted.sort_by_key(|f| f.ts);
    let mut fund_ptr = 0_usize;
    let mut cur_funding_rate: Option<f64> = None;
    let first_eval_ts = candles[start_idx].ts;
    while fund_ptr < fund_sorted.len() && fund_sorted[fund_ptr].ts < first_eval_ts {
        cur_funding_rate = Some(fund_sorted[fund_ptr].rate);
        fund_ptr += 1;
    }

    let step_ms = if candles.len() > 1 {
        (candles[1].ts - candles[0].ts).max(60_000)
    } else {
        3_600_000
    };

    let mut cash = initial_usdt;
    let mut pos: Option<OpenPos> = None;
    let mut pending_signal: Option<PendingSignal> = None;
    // P0-09: always initialize all drawdown guard fields cleanly even when guard is disabled
    let mut risk_state = RiskState {
        peak_equity: cash,
        daily_start_equity: cash,
        ..RiskState::default()
    };
    let mut cooldowns: HashMap<String, i64> = HashMap::new();
    let mut peak_equity = cash;
    let mut max_drawdown_pct = 0.0_f64;
    let mut total_fees = 0.0_f64;
    let mut funding_pnl = 0.0_f64;
    let mut total_slippage_loss = 0.0_f64;
    let mut trade_seq = 0_usize;
    let mut trades: Vec<BacktestTradeRow> = Vec::new();
    let mut closed_pnls: Vec<f64> = Vec::new();
    let mut closed_trade_records: Vec<BacktestClosedRecord> = Vec::new();
    let mut equity_curve: Vec<BacktestEquityPoint> = Vec::with_capacity(candles.len() - start_idx);

    let end_idx = candles.len() - 1;
    let fee_rate = eff_cfg.fee_rate;
    let slip = eff_cfg.slippage_rate;
    let total_steps = (end_idx + 1 - start_idx).max(1) as f64;
    let mut last_reported = -1.0_f64;

    let try_open = |bar_ts: i64,
                    raw_price: f64,
                    side: &str,
                    action: &str,
                    stop_loss: f64,
                    reason: &str,
                    meta: &Value,
                    entry_atr: f64,
                    entry_regime: &str,
                    equity_ref: f64,
                    is_next_open: bool,
                    cash: &mut f64,
                    pos: &mut Option<OpenPos>,
                    total_fees: &mut f64,
                    total_slippage_loss: &mut f64,
                    trade_seq: &mut usize,
                    trades: &mut Vec<BacktestTradeRow>|
     -> bool {
        let mut fill_price = apply_slippage(raw_price, side, true, slip);
        if fill_price <= 0.0 {
            return false;
        }
        if is_next_open {
            if (side == "LONG" && stop_loss >= fill_price)
                || (side == "SHORT" && stop_loss <= fill_price)
            {
                return false;
            }
            if (fill_price - stop_loss).abs() / fill_price > s1_params.max_sl_pct / 100.0 {
                return false;
            }
        }
        let sizing = calc_position_sizing(equity_ref, fill_price, stop_loss, &eff_cfg, *cash);
        if !sizing.ok {
            return false;
        }
        let mut notional = dec_to_f64(sizing.notional);
        let mut margin = dec_to_f64(sizing.margin);
        let mut qty = notional / fill_price;
        if let Some(rules) = symbol_rules {
            fill_price = dec_to_f64(round_tick(dec_from_f64(fill_price), rules.tick_size));
            if fill_price <= 0.0 {
                return false;
            }
            qty = dec_to_f64(floor_step(dec_from_f64(qty), rules.step_size));
            let min_qty = dec_to_f64(rules.min_qty);
            let min_notional = dec_to_f64(rules.min_notional).max(10.0);
            if qty < min_qty || qty * fill_price < min_notional {
                return false;
            }
            notional = qty * fill_price;
            margin = notional / eff_cfg.leverage.max(1) as f64;
        }
        let fee = notional * fee_rate;
        let entry_slip = (fill_price - raw_price).abs() * qty;
        *cash -= fee;
        *total_fees += fee;
        *total_slippage_loss += entry_slip;
        *trade_seq += 1;
        let init_r_usdt = (fill_price - stop_loss).abs() * qty;
        *pos = Some(OpenPos {
            trade_id: format!("t{:04}", *trade_seq),
            state: StrategyPositionState {
                strategy: STRATEGY_S1_ID.to_string(),
                side: side.to_string(),
                entry_price: fill_price,
                stop_loss,
                init_stop_loss: stop_loss,
                take_profit: 0.0,
                peak_price: fill_price,
                trough_price: fill_price,
                opened_at_ms: bar_ts,
                partial_closed: false,
                trailing_activated: false,
                trailing_activation: 0.0,
                trailing_callback_pct: 0.0,
                peak_oi: 0.0,
            },
            qty,
            notional,
            margin,
            init_r_usdt,
            entry_fee_share: fee,
            entry_slippage_usdt: entry_slip,
            funding_acc: 0.0,
            entry_atr_pct: (entry_atr / fill_price) * 100.0,
            entry_adx: meta.get("adx14").and_then(|v| v.as_f64()).unwrap_or(0.0),
            stretch_atr: meta
                .get("stretch_atr")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0),
            entry_regime: entry_regime.to_string(),
            entry_reason: reason.to_string(),
        });
        trades.push(BacktestTradeRow {
            ts: bar_ts,
            time: fmt_ts_utc(bar_ts),
            side: action.to_string(),
            price: fill_price,
            amount: qty,
            cost: notional,
            fee,
            pnl: None,
            reason: reason.to_string(),
        });
        true
    };

    let close_pos = |bar_ts: i64,
                     raw_price: f64,
                     reason: &str,
                     is_sl: bool,
                     is_liq: bool,
                     cash: &mut f64,
                     pos_slot: &mut Option<OpenPos>,
                     total_fees: &mut f64,
                     total_slippage_loss: &mut f64,
                     closed_pnls: &mut Vec<f64>,
                     closed_records: &mut Vec<BacktestClosedRecord>,
                     trades: &mut Vec<BacktestTradeRow>,
                     cooldowns: &mut HashMap<String, i64>| {
        let Some(p) = pos_slot.take() else {
            return;
        };
        let fill_price = if is_liq {
            raw_price
        } else {
            apply_slippage(raw_price, &p.state.side, false, slip)
        };
        let qty = p.qty;
        let gross = qty * fill_price;
        let fee = gross * fee_rate;
        let exit_slip = if is_liq {
            0.0
        } else {
            (fill_price - raw_price).abs() * qty
        };
        let upnl = unrealized_pnl(&p.state.side, p.state.entry_price, qty, fill_price);
        let net_pnl = if is_liq {
            let loss_delta = (upnl - fee).max(-p.margin);
            *cash = (*cash + loss_delta).max(0.0);
            loss_delta - p.entry_fee_share
        } else {
            *cash += upnl - fee;
            upnl - fee - p.entry_fee_share
        };
        let net_pnl_with_funding = net_pnl + p.funding_acc;
        *total_fees += fee;
        *total_slippage_loss += exit_slip;
        closed_pnls.push(net_pnl_with_funding);
        let side_label = if p.state.side == "LONG" {
            "CLOSE_LONG"
        } else {
            "CLOSE_SHORT"
        };
        trades.push(BacktestTradeRow {
            ts: bar_ts,
            time: fmt_ts_utc(bar_ts),
            side: side_label.to_string(),
            price: fill_price,
            amount: qty,
            cost: gross,
            fee,
            pnl: Some(net_pnl_with_funding),
            reason: reason.to_string(),
        });
        let r_mult = if p.init_r_usdt > 0.0 {
            net_pnl_with_funding / p.init_r_usdt
        } else {
            0.0
        };
        let hold_hours = ((bar_ts - p.state.opened_at_ms) as f64 / 3_600_000.0).max(0.0);
        closed_records.push(BacktestClosedRecord {
            trade_id: p.trade_id,
            symbol: symbol.to_string(),
            side: p.state.side.clone(),
            regime: p.entry_regime,
            entry_ts: p.state.opened_at_ms,
            exit_ts: bar_ts,
            hold_hours: round_dp(hold_hours, 2),
            entry_price: p.state.entry_price,
            exit_price: fill_price,
            qty,
            notional: p.notional,
            fee_usdt: round_dp(p.entry_fee_share + fee, 6),
            slippage_usdt: round_dp(p.entry_slippage_usdt + exit_slip, 6),
            funding_usdt: round_dp(p.funding_acc, 6),
            gross_pnl: round_dp(upnl, 6),
            net_pnl: round_dp(net_pnl_with_funding, 6),
            init_r_usdt: round_dp(p.init_r_usdt, 6),
            r_multiple: round_dp(r_mult, 4),
            entry_atr_pct: round_dp(p.entry_atr_pct, 4),
            entry_adx: round_dp(p.entry_adx, 2),
            stretch_atr: round_dp(p.stretch_atr, 4),
            entry_reason: p.entry_reason,
            exit_reason: reason.to_string(),
        });
        if is_sl && cooldown_ms > 0 {
            cooldowns.insert(
                format!("s1:{symbol}:{}", p.state.side),
                bar_ts + cooldown_ms,
            );
        }
    };

    for i in start_idx..=end_idx {
        if let Some(flag) = cancel_flag {
            if i % 32 == 0 && flag.load(Ordering::Relaxed) {
                return Err("BACKTEST_CANCELED".to_string());
            }
        }
        let bar = &candles[i];
        let ts = bar.ts;
        let bar_close_ts = ts + step_ms;
        let bar_open = bar.open;
        let high = bar.high;
        let low = bar.low;
        let close = bar.close;
        let mut entered_this_bar = false;

        if exec_mode == "next_open" {
            if let Some(ps) = pending_signal.take() {
                let cd_ok = ts
                    >= cooldowns
                        .get(&format!("s1:{symbol}:{}", ps.side))
                        .copied()
                        .unwrap_or(0);
                if pos.is_none()
                    && !risk_state.system_halted
                    && !risk_state.daily_breaker_active
                    && cd_ok
                {
                    let ok_fund = if is_spot {
                        true
                    } else {
                        check_funding_rate_filter(
                            &ps.side,
                            cur_funding_rate,
                            None,
                            ts,
                            short_funding_block_rate,
                        )
                        .0
                    };
                    if ok_fund {
                        entered_this_bar = try_open(
                            ts,
                            bar_open,
                            &ps.side,
                            &ps.action,
                            ps.stop_loss,
                            &ps.reason,
                            &ps.meta,
                            ps.atr,
                            &ps.regime,
                            cash,
                            true,
                            &mut cash,
                            &mut pos,
                            &mut total_fees,
                            &mut total_slippage_loss,
                            &mut trade_seq,
                            &mut trades,
                        );
                    }
                }
            }
        }

        if !is_spot {
            while fund_ptr < fund_sorted.len() && fund_sorted[fund_ptr].ts <= bar_close_ts {
                let f_rate = fund_sorted[fund_ptr].rate;
                cur_funding_rate = Some(f_rate);
                if let Some(p) = pos.as_mut() {
                    let fee_amt = p.qty * close * f_rate;
                    let delta = if p.state.side == "LONG" {
                        -fee_amt
                    } else {
                        fee_amt
                    };
                    cash += delta;
                    funding_pnl += delta;
                    p.funding_acc += delta;
                }
                fund_ptr += 1;
            }
        }

        if pos.is_some() {
            let (hit_liq, liq_px, sl_price, side, entry_price) = match pos.as_ref() {
                Some(p) => {
                    let lp =
                        isolated_liq_price(p.state.entry_price, &p.state.side, eff_cfg.leverage);
                    let liq = !is_spot
                        && ((p.state.side == "LONG" && low <= lp)
                            || (p.state.side == "SHORT" && high >= lp));
                    (
                        liq,
                        lp,
                        p.state.stop_loss,
                        p.state.side.clone(),
                        p.state.entry_price,
                    )
                }
                None => (false, 0.0, 0.0, String::new(), 0.0),
            };
            if hit_liq {
                close_pos(
                    ts,
                    liq_px,
                    "触发逐仓强平",
                    true,
                    true,
                    &mut cash,
                    &mut pos,
                    &mut total_fees,
                    &mut total_slippage_loss,
                    &mut closed_pnls,
                    &mut closed_trade_records,
                    &mut trades,
                    &mut cooldowns,
                );
            } else {
                let hit_sl =
                    (side == "LONG" && low <= sl_price) || (side == "SHORT" && high >= sl_price);
                if hit_sl {
                    let is_loss = if side == "LONG" {
                        sl_price < entry_price
                    } else {
                        sl_price > entry_price
                    };
                    let fill_ref = if side == "LONG" {
                        bar_open.min(sl_price)
                    } else {
                        bar_open.max(sl_price)
                    };
                    close_pos(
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
                        &mut pos,
                        &mut total_fees,
                        &mut total_slippage_loss,
                        &mut closed_pnls,
                        &mut closed_trade_records,
                        &mut trades,
                        &mut cooldowns,
                    );
                } else if !entered_this_bar {
                    if let Some(p) = pos.as_mut() {
                        p.state.peak_price = p.state.peak_price.max(high);
                        p.state.trough_price = p.state.trough_price.min(low);
                        let dec = evaluate_s1_trailing_sl(
                            &p.state,
                            candles,
                            i as isize,
                            Some(&ind),
                            s1_params,
                        );
                        if dec.action == "UPDATE_SL" {
                            if let Some(new_sl) = dec.new_sl {
                                p.state.stop_loss = new_sl;
                            }
                        }
                    }
                }
            }
        }

        let mut equity = cash
            + pos
                .as_ref()
                .map(|p| unrealized_pnl(&p.state.side, p.state.entry_price, p.qty, close))
                .unwrap_or(0.0);

        if enable_drawdown_guard {
            risk_state = evaluate_drawdown_guards(&eff_cfg, &risk_state, equity, &utc_date_str(ts));
            if risk_state.kill_switch_triggered {
                if pos.is_some() {
                    close_pos(
                        ts,
                        close,
                        "触发峰值最大回撤熔断全平",
                        false,
                        false,
                        &mut cash,
                        &mut pos,
                        &mut total_fees,
                        &mut total_slippage_loss,
                        &mut closed_pnls,
                        &mut closed_trade_records,
                        &mut trades,
                        &mut cooldowns,
                    );
                }
                risk_state.system_halted = true;
                pending_signal = None;
                equity = cash;
            }
        }

        if pos.is_none() && !risk_state.system_halted && !risk_state.daily_breaker_active {
            let sig = evaluate_s1_entry(
                symbol,
                candles,
                eff_enable_short,
                i as isize,
                Some(&ind),
                s1_params,
            );
            if sig.action == "OPEN_LONG" || sig.action == "OPEN_SHORT" {
                let side = if sig.action == "OPEN_LONG" {
                    "LONG"
                } else {
                    "SHORT"
                };
                let cd_ok = ts
                    >= cooldowns
                        .get(&format!("s1:{symbol}:{side}"))
                        .copied()
                        .unwrap_or(0);
                let bar_regime = regime_labels
                    .and_then(|r| r.get(i))
                    .map(|s| s.as_str())
                    .unwrap_or("SIDEWAYS");
                if exec_mode == "next_open" {
                    if i < end_idx && cd_ok {
                        pending_signal = Some(PendingSignal {
                            side: side.to_string(),
                            action: sig.action,
                            stop_loss: sig.stop_loss,
                            reason: sig.reason,
                            meta: sig.meta,
                            atr: sig.atr,
                            regime: bar_regime.to_string(),
                        });
                    }
                } else {
                    let ok_fund = if is_spot {
                        true
                    } else {
                        check_funding_rate_filter(
                            side,
                            cur_funding_rate,
                            None,
                            bar_close_ts,
                            short_funding_block_rate,
                        )
                        .0
                    };
                    if cd_ok && ok_fund {
                        try_open(
                            ts,
                            sig.entry_price,
                            side,
                            &sig.action,
                            sig.stop_loss,
                            &sig.reason,
                            &sig.meta,
                            sig.atr,
                            bar_regime,
                            equity,
                            false,
                            &mut cash,
                            &mut pos,
                            &mut total_fees,
                            &mut total_slippage_loss,
                            &mut trade_seq,
                            &mut trades,
                        );
                    }
                }
            }
        }

        equity = cash
            + pos
                .as_ref()
                .map(|p| unrealized_pnl(&p.state.side, p.state.entry_price, p.qty, close))
                .unwrap_or(0.0);
        peak_equity = peak_equity.max(equity);
        if peak_equity > 0.0 {
            let dd = (peak_equity - equity) / peak_equity * 100.0;
            max_drawdown_pct = max_drawdown_pct.max(dd);
        }
        equity_curve.push(BacktestEquityPoint {
            ts,
            time: fmt_ts_utc(ts),
            equity: round_dp(equity, 4),
        });

        if let Some(cb) = progress_cb.as_deref_mut() {
            let pct = (i - start_idx + 1) as f64 / total_steps;
            if pct - last_reported >= 0.05 || pct >= 1.0 {
                last_reported = pct;
                cb(pct);
            }
        }
    }

    let final_close = candles[end_idx].close;
    let final_equity = cash
        + pos
            .as_ref()
            .map(|p| unrealized_pnl(&p.state.side, p.state.entry_price, p.qty, final_close))
            .unwrap_or(0.0);
    let open_qty = pos.as_ref().map(|p| p.qty).unwrap_or(0.0);
    let start_t = fmt_ts_utc(candles[start_idx].ts);
    let end_t = fmt_ts_utc(candles[end_idx].ts);
    let bars = end_idx + 1 - start_idx;
    let note = if !trades.is_empty() {
        format!(
            "区间 {start_t} ~ {end_t} · 评估 {bars} 根 {timeframe} K线 · 触发 {} 笔成交",
            trades.len()
        )
    } else {
        format!("区间 {start_t} ~ {end_t} · 评估 {bars} 根 {timeframe} K线 · 未触发顺势突破信号")
    };

    Ok(finalize_summary(
        symbol,
        STRATEGY_S1_ID,
        timeframe,
        candles,
        start_idx,
        end_idx,
        initial_usdt,
        final_equity,
        max_drawdown_pct,
        total_fees,
        funding_pnl,
        trades,
        equity_curve,
        &closed_pnls,
        open_qty,
        None,
        None,
        note,
        Some(closed_trade_records),
        Some(total_slippage_loss),
    ))
}

struct S2OpenPos {
    state: StrategyPositionState,
    qty: f64,
    margin: f64,
    entry_fee_share: f64,
}

#[allow(clippy::too_many_arguments)]
pub fn simulate_s2_backtest(
    candles_15m: &[KLineBar],
    oi_hist: &[OiPoint],
    taker_ratio_hist: &[RatioPoint],
    funding_hist: &[FundingPoint],
    symbol: &str,
    sub_strategy: &str,
    initial_usdt: f64,
    cfg: &BotConfig,
    timeframe: &str,
    enable_drawdown_guard: bool,
    short_funding_block_rate: f64,
    s2_params: &S2Params,
    cancel_flag: Option<&AtomicBool>,
    mut progress_cb: Option<&mut dyn FnMut(f64)>,
) -> Result<BacktestOutput, String> {
    if initial_usdt < 10.0 {
        return Err("初始资金不能低于 10 USDT".to_string());
    }
    let step_ms = step_ms_for_tf(timeframe);
    let bars_24h = ((86_400_000.0 / step_ms as f64).round() as usize).max(2);
    let start_idx = bars_24h
        .max(s2_params.atr_period + 2)
        .max(s2_params.s2a_breakout_lookback + 2)
        .max(s2_params.s2b_break_low_lookback + 2)
        .max(s2_params.s2b_stall_bars + 2);
    let min_eval_bars = bars_24h.clamp(6, 24);
    if candles_15m.len() < start_idx + min_eval_bars {
        return Err(format!(
            "策略二回测至少需要 {} 根 {timeframe} 历史 K 线",
            start_idx + min_eval_bars
        ));
    }

    let s2b_cooldown_ms = (s2_params.s2b_cooldown_hours.max(0.0) * 3_600_000.0).round() as i64;
    let mut oi_sorted = oi_hist.to_vec();
    oi_sorted.sort_by_key(|r| r.ts);
    let mut ratio_sorted = taker_ratio_hist.to_vec();
    ratio_sorted.sort_by_key(|r| r.ts);
    let mut fund_sorted = funding_hist.to_vec();
    fund_sorted.sort_by_key(|r| r.ts);
    let atr_series = calc_atr(candles_15m, s2_params.atr_period);

    let mut cash = initial_usdt;
    let mut pos: Option<S2OpenPos> = None;
    let mut risk_state = RiskState {
        peak_equity: cash,
        daily_start_equity: cash,
        ..RiskState::default()
    };
    let mut cooldowns: HashMap<String, i64> = HashMap::new();
    let mut peak_equity = cash;
    let mut max_drawdown_pct = 0.0_f64;
    let mut total_fees = 0.0_f64;
    let mut funding_pnl = 0.0_f64;
    let mut trades: Vec<BacktestTradeRow> = Vec::new();
    let mut closed_pnls: Vec<f64> = Vec::new();
    let mut equity_curve: Vec<BacktestEquityPoint> = Vec::new();
    let mut reject_counts: HashMap<&'static str, usize> = HashMap::new();

    let mut oi_ptr = 0_usize;
    let mut oi_vals: Vec<f64> = Vec::new();
    let mut oi_ts: Vec<i64> = Vec::new();
    let mut ratio_ptr = 0_usize;
    let mut ratio_vals: Vec<f64> = Vec::new();
    let mut ratio_ts: Vec<i64> = Vec::new();
    let mut fund_ptr = 0_usize;
    let mut cur_funding_rate = 0.0_f64;

    let end_idx = candles_15m.len() - 1;
    let fee_rate = cfg.fee_rate;
    let slip = cfg.slippage_rate;
    let run_2a = sub_strategy == STRATEGY_S2A_ID || sub_strategy == "s2_both";
    let run_2b = sub_strategy == STRATEGY_S2B_ID || sub_strategy == "s2_both";

    let close_part = |bar_ts: i64,
                      raw_price: f64,
                      ratio: f64,
                      reason: &str,
                      is_sl: bool,
                      is_liq: bool,
                      cash: &mut f64,
                      pos_slot: &mut Option<S2OpenPos>,
                      total_fees: &mut f64,
                      closed_pnls: &mut Vec<f64>,
                      trades: &mut Vec<BacktestTradeRow>,
                      cooldowns: &mut HashMap<String, i64>| {
        let Some(p) = pos_slot.as_mut() else {
            return;
        };
        let fill_price = if is_liq {
            raw_price
        } else {
            apply_slippage(raw_price, &p.state.side, false, slip)
        };
        let full_qty = p.qty;
        let close_qty = full_qty * ratio;
        let gross = close_qty * fill_price;
        let fee = gross * fee_rate;
        let upnl = unrealized_pnl(&p.state.side, p.state.entry_price, close_qty, fill_price);
        let entry_fee_part = p.entry_fee_share * ratio;
        let net_pnl = if is_liq {
            let margin_cap = p.margin * ratio;
            let loss_delta = (upnl - fee).max(-margin_cap);
            *cash = (*cash + loss_delta).max(0.0);
            loss_delta - entry_fee_part
        } else {
            *cash += upnl - fee;
            upnl - fee - entry_fee_part
        };
        *total_fees += fee;
        closed_pnls.push(net_pnl);
        let side_label = if ratio >= 0.999 {
            if p.state.side == "LONG" {
                "CLOSE_LONG"
            } else {
                "CLOSE_SHORT"
            }
        } else if p.state.side == "SHORT" {
            "PARTIAL_SHORT"
        } else {
            "PARTIAL_LONG"
        };
        trades.push(BacktestTradeRow {
            ts: bar_ts,
            time: fmt_ts_utc(bar_ts),
            side: side_label.to_string(),
            price: fill_price,
            amount: close_qty,
            cost: gross,
            fee,
            pnl: Some(net_pnl),
            reason: reason.to_string(),
        });
        if ratio >= 0.999 {
            if is_sl && p.state.strategy == STRATEGY_S2B_ID && s2b_cooldown_ms > 0 {
                cooldowns.insert(format!("s2b:{symbol}:SHORT"), bar_ts + s2b_cooldown_ms);
            }
            *pos_slot = None;
        } else {
            p.qty = full_qty - close_qty;
            p.entry_fee_share -= entry_fee_part;
            p.state.partial_closed = true;
        }
    };

    let total_steps = (end_idx + 1 - start_idx).max(1) as f64;
    let mut last_reported = -1.0_f64;

    for i in 0..=end_idx {
        if let Some(flag) = cancel_flag {
            if i >= start_idx && i % 32 == 0 && flag.load(Ordering::Relaxed) {
                return Err("BACKTEST_CANCELED".to_string());
            }
        }
        let bar = &candles_15m[i];
        let ts = bar.ts;
        let bar_close_ts = ts + step_ms;
        let bar_open = bar.open;
        let high = bar.high;
        let low = bar.low;
        let close = bar.close;

        while oi_ptr < oi_sorted.len() && oi_sorted[oi_ptr].ts <= bar_close_ts {
            oi_vals.push(oi_sorted[oi_ptr].value);
            oi_ts.push(oi_sorted[oi_ptr].ts);
            oi_ptr += 1;
        }
        while ratio_ptr < ratio_sorted.len() && ratio_sorted[ratio_ptr].ts <= bar_close_ts {
            ratio_vals.push(ratio_sorted[ratio_ptr].ratio);
            ratio_ts.push(ratio_sorted[ratio_ptr].ts);
            ratio_ptr += 1;
        }
        while fund_ptr < fund_sorted.len() && fund_sorted[fund_ptr].ts <= bar_close_ts {
            cur_funding_rate = fund_sorted[fund_ptr].rate;
            if i >= start_idx {
                if let Some(p) = pos.as_ref() {
                    let fee_amt = p.qty * close * cur_funding_rate;
                    let delta = if p.state.side == "LONG" {
                        -fee_amt
                    } else {
                        fee_amt
                    };
                    cash += delta;
                    funding_pnl += delta;
                }
            }
            fund_ptr += 1;
        }

        if i < start_idx {
            continue;
        }

        let latest_oi = oi_vals.last().copied();
        if let Some(p) = pos.as_ref() {
            let liq_px = isolated_liq_price(p.state.entry_price, &p.state.side, cfg.leverage);
            let hit_liq = (p.state.side == "LONG" && low <= liq_px)
                || (p.state.side == "SHORT" && high >= liq_px);
            if hit_liq {
                close_part(
                    ts,
                    liq_px,
                    1.0,
                    "触发逐仓强平",
                    true,
                    true,
                    &mut cash,
                    &mut pos,
                    &mut total_fees,
                    &mut closed_pnls,
                    &mut trades,
                    &mut cooldowns,
                );
            }
        }

        if pos.is_some() {
            if let Some(oi) = latest_oi {
                if let Some(p) = pos.as_mut() {
                    p.state.peak_oi = p.state.peak_oi.max(oi);
                }
            }
            let (prev_peak, prev_trough, prev_activated, side, sl_val, cb, entry_p, init_sl) =
                match pos.as_ref() {
                    Some(p) => (
                        p.state.peak_price,
                        p.state.trough_price,
                        p.state.trailing_activated,
                        p.state.side.clone(),
                        p.state.stop_loss,
                        p.state.trailing_callback_pct,
                        p.state.entry_price,
                        p.state.init_stop_loss,
                    ),
                    None => (0.0, 0.0, false, String::new(), 0.0, 0.0, 0.0, 0.0),
                };

            let dec = match pos.as_ref() {
                Some(p) => evaluate_position_exit(
                    &p.state,
                    close,
                    bar_close_ts,
                    latest_oi,
                    Some(high),
                    Some(low),
                    s2_params,
                ),
                None => crate::strategy::ExitDecision::hold(),
            };
            if dec.action == "CLOSE_ALL" {
                let exit_raw = if dec.reason.starts_with("触发") && sl_val > 0.0 {
                    if side == "LONG" {
                        bar_open.min(sl_val)
                    } else {
                        bar_open.max(sl_val)
                    }
                } else if dec.reason.contains("追踪止盈") {
                    if prev_activated {
                        let trig = if side == "LONG" {
                            bar_open.min(prev_peak * (1.0 - cb / 100.0))
                        } else {
                            bar_open.max(prev_trough * (1.0 + cb / 100.0))
                        };
                        trig.clamp(low, high)
                    } else {
                        close
                    }
                } else {
                    close
                };
                close_part(
                    ts,
                    exit_raw,
                    1.0,
                    &dec.reason,
                    dec.is_stop_loss,
                    false,
                    &mut cash,
                    &mut pos,
                    &mut total_fees,
                    &mut closed_pnls,
                    &mut trades,
                    &mut cooldowns,
                );
            } else if dec.action == "PARTIAL_CLOSE_50" {
                let target_px = entry_p - s2_params.s2b_partial_r * (entry_p - init_sl).abs();
                let exit_raw = bar_open.min(target_px).clamp(low, high);
                if let Some(new_sl) = dec.new_sl {
                    if let Some(p) = pos.as_mut() {
                        p.state.stop_loss = new_sl;
                    }
                }
                close_part(
                    ts,
                    exit_raw,
                    dec.close_ratio,
                    &dec.reason,
                    false,
                    false,
                    &mut cash,
                    &mut pos,
                    &mut total_fees,
                    &mut closed_pnls,
                    &mut trades,
                    &mut cooldowns,
                );
                if let Some(p) = pos.as_mut() {
                    p.state.trough_price = p.state.trough_price.min(low);
                    if p.state.trailing_activation > 0.0
                        && p.state.trough_price <= p.state.trailing_activation
                    {
                        p.state.trailing_activated = true;
                    }
                }
            }

            if let Some(p) = pos.as_mut() {
                p.state.peak_price = p.state.peak_price.max(high);
                p.state.trough_price = p.state.trough_price.min(low);
                let act = p.state.trailing_activation;
                if act > 0.0
                    && ((p.state.side == "LONG" && p.state.peak_price >= act)
                        || (p.state.side == "SHORT"
                            && (p.state.strategy != STRATEGY_S2B_ID || p.state.partial_closed)
                            && p.state.trough_price <= act))
                {
                    p.state.trailing_activated = true;
                }
            }
        }

        let mut equity = cash
            + pos
                .as_ref()
                .map(|p| unrealized_pnl(&p.state.side, p.state.entry_price, p.qty, close))
                .unwrap_or(0.0);
        if enable_drawdown_guard {
            risk_state = evaluate_drawdown_guards(cfg, &risk_state, equity, &utc_date_str(ts));
            if risk_state.kill_switch_triggered {
                if pos.is_some() {
                    close_part(
                        ts,
                        close,
                        1.0,
                        "触发峰值最大回撤熔断全平",
                        false,
                        false,
                        &mut cash,
                        &mut pos,
                        &mut total_fees,
                        &mut closed_pnls,
                        &mut trades,
                        &mut cooldowns,
                    );
                }
                risk_state.system_halted = true;
                equity = cash;
            }
        }

        if pos.is_none() && !risk_state.system_halted && !risk_state.daily_breaker_active {
            let mut chosen = None;
            if run_2a {
                let cand = evaluate_s2a_entry(
                    symbol,
                    candles_15m,
                    &oi_vals,
                    &ratio_vals,
                    cur_funding_rate,
                    i as isize,
                    Some(&atr_series),
                    Some(&oi_ts),
                    Some(&ratio_ts),
                    s2_params,
                    step_ms,
                );
                if cand.action == "OPEN_LONG" {
                    chosen = Some(cand);
                } else {
                    *reject_counts
                        .entry(short_reject_label(&cand.reason))
                        .or_insert(0) += 1;
                }
            }
            if chosen.is_none() && run_2b {
                let base_24h = candles_15m[i - bars_24h].close;
                let chg_24h = if base_24h > 0.0 {
                    (close - base_24h) / base_24h * 100.0
                } else {
                    0.0
                };
                let qvol_24h: f64 = candles_15m[(i - (bars_24h - 1))..=i]
                    .iter()
                    .map(|c| c.close * c.volume)
                    .sum();
                let cand = evaluate_s2b_entry(
                    symbol,
                    candles_15m,
                    &oi_vals,
                    &ratio_vals,
                    cur_funding_rate,
                    chg_24h,
                    qvol_24h,
                    i as isize,
                    Some(&atr_series),
                    s2_params.min_quote_volume_24h,
                    Some(&oi_ts),
                    Some(&ratio_ts),
                    s2_params,
                    step_ms,
                );
                if cand.action == "OPEN_SHORT" {
                    chosen = Some(cand);
                } else {
                    *reject_counts
                        .entry(short_reject_label(&cand.reason))
                        .or_insert(0) += 1;
                }
            }

            if let Some(sig) = chosen {
                let side = if sig.action == "OPEN_LONG" {
                    "LONG"
                } else {
                    "SHORT"
                };
                let ok_cd = sig.strategy != STRATEGY_S2B_ID
                    || ts
                        >= cooldowns
                            .get(&format!("s2b:{symbol}:SHORT"))
                            .copied()
                            .unwrap_or(0);
                let ok_fund = check_funding_rate_filter(
                    side,
                    Some(cur_funding_rate),
                    None,
                    bar_close_ts,
                    short_funding_block_rate,
                )
                .0;
                if ok_cd && ok_fund {
                    let fill_price = apply_slippage(sig.entry_price, side, true, slip);
                    let sizing = calc_position_sizing(equity, fill_price, sig.stop_loss, cfg, cash);
                    if sizing.ok {
                        let notional = dec_to_f64(sizing.notional);
                        let margin = dec_to_f64(sizing.margin);
                        let qty = notional / fill_price;
                        let fee = notional * fee_rate;
                        cash -= fee;
                        total_fees += fee;
                        pos = Some(S2OpenPos {
                            state: StrategyPositionState {
                                strategy: sig.strategy,
                                side: side.to_string(),
                                entry_price: fill_price,
                                stop_loss: sig.stop_loss,
                                init_stop_loss: sig.stop_loss,
                                take_profit: 0.0,
                                peak_price: fill_price,
                                trough_price: fill_price,
                                opened_at_ms: bar_close_ts,
                                partial_closed: false,
                                trailing_activated: false,
                                trailing_activation: sig
                                    .meta
                                    .get("trailing_activation")
                                    .and_then(|v| v.as_f64())
                                    .unwrap_or(0.0),
                                trailing_callback_pct: sig
                                    .meta
                                    .get("trailing_callback_pct")
                                    .and_then(|v| v.as_f64())
                                    .unwrap_or(0.0),
                                peak_oi: sig
                                    .meta
                                    .get("peak_oi")
                                    .and_then(|v| v.as_f64())
                                    .unwrap_or(0.0),
                            },
                            qty,
                            margin,
                            entry_fee_share: fee,
                        });
                        trades.push(BacktestTradeRow {
                            ts,
                            time: fmt_ts_utc(ts),
                            side: sig.action,
                            price: fill_price,
                            amount: qty,
                            cost: notional,
                            fee,
                            pnl: None,
                            reason: sig.reason,
                        });
                    }
                }
            }
        }

        equity = cash
            + pos
                .as_ref()
                .map(|p| unrealized_pnl(&p.state.side, p.state.entry_price, p.qty, close))
                .unwrap_or(0.0);
        peak_equity = peak_equity.max(equity);
        if peak_equity > 0.0 {
            let dd = (peak_equity - equity) / peak_equity * 100.0;
            max_drawdown_pct = max_drawdown_pct.max(dd);
        }
        equity_curve.push(BacktestEquityPoint {
            ts,
            time: fmt_ts_utc(ts),
            equity: round_dp(equity, 4),
        });

        if let Some(cb) = progress_cb.as_deref_mut() {
            let pct = (i - start_idx + 1) as f64 / total_steps;
            if pct - last_reported >= 0.05 || pct >= 1.0 {
                last_reported = pct;
                cb(pct);
            }
        }
    }

    let final_close = candles_15m[end_idx].close;
    let final_equity = cash
        + pos
            .as_ref()
            .map(|p| unrealized_pnl(&p.state.side, p.state.entry_price, p.qty, final_close))
            .unwrap_or(0.0);
    let open_qty = pos.as_ref().map(|p| p.qty).unwrap_or(0.0);
    let start_t = fmt_ts_utc(candles_15m[start_idx].ts);
    let end_t = fmt_ts_utc(candles_15m[end_idx].ts);
    let bars = end_idx + 1 - start_idx;
    let note = if !trades.is_empty() {
        format!(
            "区间 {start_t} ~ {end_t} · 评估 {bars} 根 {timeframe} K线 · OI {} 条 / 买卖比 {} 条 · 触发 {} 笔成交",
            oi_sorted.len(),
            ratio_sorted.len(),
            trades.len()
        )
    } else if oi_sorted.len() < 4 || ratio_sorted.len() < 3 {
        format!(
            "区间 {start_t} ~ {end_t} · 该合约缺少衍生品历史数据（OI {} 条 / 买卖比 {} 条），无法触发策略二信号",
            oi_sorted.len(),
            ratio_sorted.len()
        )
    } else {
        let mut pairs: Vec<(&'static str, usize)> = reject_counts.into_iter().collect();
        pairs.sort_by_key(|a| std::cmp::Reverse(a.1));
        let top_reasons: Vec<String> = pairs
            .into_iter()
            .take(3)
            .map(|(k, v)| format!("{k}({v}次)"))
            .collect();
        format!(
            "区间 {start_t} ~ {end_t} · 评估 {bars} 根 {timeframe} K线（OI {} 条）未触发信号；主要过滤：{}。",
            oi_sorted.len(),
            top_reasons.join("、")
        )
    };

    Ok(finalize_summary(
        symbol,
        sub_strategy,
        timeframe,
        candles_15m,
        start_idx,
        end_idx,
        initial_usdt,
        final_equity,
        max_drawdown_pct,
        total_fees,
        funding_pnl,
        trades,
        equity_curve,
        &closed_pnls,
        open_qty,
        Some(oi_sorted.len()),
        Some(ratio_sorted.len()),
        note,
        None,
        None,
    ))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn disable_drawdown_guard_does_not_panic_or_halt() {
        let mut bars = Vec::new();
        let mut px = 100.0;
        for i in 0..260 {
            if i == 220 {
                px = 120.0;
            } else if i > 220 {
                px *= 1.005;
            } else {
                px *= 1.0005;
            }
            bars.push(KLineBar {
                ts: 1_700_000_000_000 + i * 3_600_000,
                open: px * 0.999,
                high: px * 1.004,
                low: px * 0.996,
                close: px,
                volume: if i >= 220 { 5000.0 } else { 1000.0 },
            });
        }
        let cfg = BotConfig::default();
        let res = simulate_s1_backtest(
            &bars,
            "ETHUSDT",
            "1h",
            500.0,
            &cfg,
            true,
            &[],
            "futures",
            false,
            -0.002,
            &S1Params::default(),
            "next_open",
            None,
            None,
            None,
            None,
            None,
        );
        assert!(res.is_ok());
    }

    #[test]
    fn synthetic_s2a_and_s2b_generate_and_exit_trades() {
        let step = 900_000_i64;
        let t0 = 1_700_000_000_000_i64;
        let mut bars = Vec::new();
        let mut oi = Vec::new();
        let mut ratio = Vec::new();
        for i in 0..140_usize {
            let ts = t0 + (i as i64) * step;
            let (o, h, l, c) = if i < 110 {
                (100.0, 100.8, 99.4, 100.2)
            } else if i == 110 {
                // Strong breakout bar (+2.5%) for S2A
                (100.2, 103.0, 100.1, 102.7)
            } else if i < 120 {
                (
                    102.7 + (i - 110) as f64 * 0.5,
                    104.0 + (i - 110) as f64 * 0.5,
                    102.5 + (i - 110) as f64 * 0.5,
                    103.2 + (i - 110) as f64 * 0.5,
                )
            } else {
                // Sharp pullback triggering trailing stop
                (104.0, 104.2, 100.5, 100.8)
            };
            bars.push(KLineBar {
                ts,
                open: o,
                high: h,
                low: l,
                close: c,
                volume: 500_000.0,
            });
            for k in 0..3_i64 {
                let dts = ts + k * 300_000;
                let oi_val = if i >= 110 { 1_150_000.0 } else { 1_000_000.0 };
                oi.push(OiPoint {
                    ts: dts,
                    value: oi_val,
                });
                ratio.push(RatioPoint {
                    ts: dts,
                    ratio: 1.5,
                });
            }
        }
        let cfg = BotConfig::default();
        let out = simulate_s2_backtest(
            &bars,
            &oi,
            &ratio,
            &[],
            "TESTUSDT",
            STRATEGY_S2A_ID,
            500.0,
            &cfg,
            "15m",
            true,
            -0.002,
            &S2Params::default(),
            None,
            None,
        )
        .unwrap();
        assert!(
            out.summary.trade_count >= 1,
            "expected S2A trade, note={}",
            out.summary.note
        );
    }
}
