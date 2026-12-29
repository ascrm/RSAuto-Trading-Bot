use bot_domain::config::BotConfig;
use bot_domain::decimal_util::{dec_from_f64, dec_to_f64};
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RiskState {
    pub peak_equity: f64,
    pub daily_start_equity: f64,
    pub daily_utc_date: String,
    pub daily_loss_pct: f64,
    pub drawdown_pct: f64,
    pub daily_breaker_active: bool,
    pub system_halted: bool,
    pub halt_reason: String,
    pub kill_switch_triggered: bool,
}

impl Default for RiskState {
    fn default() -> Self {
        Self {
            peak_equity: 0.0,
            daily_start_equity: 0.0,
            daily_utc_date: String::new(),
            daily_loss_pct: 0.0,
            drawdown_pct: 0.0,
            daily_breaker_active: false,
            system_halted: false,
            halt_reason: String::new(),
            kill_switch_triggered: false,
        }
    }
}

#[derive(Debug, Clone)]
pub struct SizingOutcome {
    pub ok: bool,
    pub notional: Decimal,
    pub margin: Decimal,
    pub reason: String,
}

#[derive(Debug, Clone)]
pub struct DrawdownGuardOutput {
    pub state: RiskState,
}

// @AGENT_SECTION_BEGIN:risk_sizing
pub fn calc_position_sizing(
    total_equity: f64,
    entry_price: f64,
    stop_loss_price: f64,
    cfg: &BotConfig,
    available_margin: f64,
) -> SizingOutcome {
    if !total_equity.is_finite()
        || !entry_price.is_finite()
        || !stop_loss_price.is_finite()
        || !available_margin.is_finite()
    {
        return SizingOutcome {
            ok: false,
            notional: Decimal::ZERO,
            margin: Decimal::ZERO,
            reason: "净值、价格或可用保证金数值无效".to_string(),
        };
    }

    let equity = dec_from_f64(total_equity);
    let entry = dec_from_f64(entry_price);
    let stop_loss = dec_from_f64(stop_loss_price);
    let avail = dec_from_f64(available_margin);

    if equity <= Decimal::ZERO || entry <= Decimal::ZERO || stop_loss <= Decimal::ZERO {
        return SizingOutcome {
            ok: false,
            notional: Decimal::ZERO,
            margin: Decimal::ZERO,
            reason: "净值与价格必须大于 0".to_string(),
        };
    }

    let stop_dist = (entry - stop_loss).abs() / entry;
    if stop_dist <= Decimal::ZERO {
        return SizingOutcome {
            ok: false,
            notional: Decimal::ZERO,
            margin: Decimal::ZERO,
            reason: "止损价不能等于入场价".to_string(),
        };
    }

    let risk_usdt = equity * (dec_from_f64(cfg.risk_per_trade_pct) / dec!(100));
    let effective_stop_pct = stop_dist + dec!(0.002);
    let raw_notional = risk_usdt / effective_stop_pct;
    let cap_notional = equity * dec_from_f64(cfg.max_notional_equity_ratio);
    let mut final_notional = raw_notional.min(cap_notional);

    let leverage = Decimal::from(cfg.leverage.max(1));
    let denom = (Decimal::ONE / leverage) + dec_from_f64(cfg.fee_rate).max(Decimal::ZERO);
    let max_by_margin = (avail.max(Decimal::ZERO) / denom) * dec!(0.999);
    final_notional = final_notional.min(max_by_margin);

    if final_notional < dec!(10) {
        return SizingOutcome {
            ok: false,
            notional: Decimal::ZERO,
            margin: Decimal::ZERO,
            reason: format!(
                "计算名义仓位 {:.2} USDT 低于最小限制 10 USDT",
                dec_to_f64(final_notional)
            ),
        };
    }

    let margin_required = final_notional / leverage;
    SizingOutcome {
        ok: true,
        notional: final_notional,
        margin: margin_required,
        reason: "风控与以损定仓通过".to_string(),
    }
}

pub fn check_funding_rate_filter(
    side: &str,
    funding_rate: Option<f64>,
    next_funding_ms: Option<i64>,
    now_ms: i64,
    extreme_negative_rate: f64,
) -> (bool, String) {
    if !side.eq_ignore_ascii_case("SHORT") {
        return (true, "资金费率检查通过".to_string());
    }
    let Some(fr) = funding_rate else {
        return (true, "资金费率检查通过".to_string());
    };
    if !fr.is_finite() {
        return (true, "资金费率检查通过".to_string());
    }

    let rate = dec_from_f64(fr);
    let block_rate = if extreme_negative_rate.is_finite() {
        dec_from_f64(extreme_negative_rate)
    } else {
        dec!(-0.002)
    };
    if rate < block_rate {
        return (
            false,
            format!(
                "预测资金费率 {:.4}%<{:.2}%，禁止做空",
                dec_to_f64(rate * dec!(100)),
                dec_to_f64(block_rate * dec!(100))
            ),
        );
    }

    if rate < dec!(-0.001) {
        if let Some(next_ms) = next_funding_ms {
            if next_ms > 0 {
                let remain_ms = next_ms - now_ms;
                if (0..3_600_000).contains(&remain_ms) {
                    return (
                        false,
                        format!(
                            "预测资金费率 {:.4}%<-0.10% 且距结算不足 60 分钟，拦截做空",
                            dec_to_f64(rate * dec!(100))
                        ),
                    );
                }
            }
        }
    }

    (true, "资金费率检查通过".to_string())
}

pub fn evaluate_drawdown_guards(
    cfg: &BotConfig,
    risk_state: &RiskState,
    total_equity: f64,
    utc_date_str: &str,
) -> RiskState {
    let mut updated = risk_state.clone();
    let equity = if total_equity.is_finite() && total_equity > 0.0 {
        dec_from_f64(total_equity)
    } else {
        Decimal::ZERO
    };
    let saved_peak = dec_from_f64(updated.peak_equity.max(0.0));
    let peak = saved_peak.max(equity);

    let mut saved_date = updated.daily_utc_date.clone();
    let mut daily_start = dec_from_f64(updated.daily_start_equity.max(0.0));
    if equity > Decimal::ZERO && (saved_date != utc_date_str || daily_start <= Decimal::ZERO) {
        daily_start = equity;
        saved_date = utc_date_str.to_string();
    }

    if equity <= Decimal::ZERO && peak <= Decimal::ZERO {
        updated.peak_equity = 0.0;
        updated.daily_start_equity = dec_to_f64(daily_start);
        updated.daily_utc_date = if saved_date.is_empty() {
            utc_date_str.to_string()
        } else {
            saved_date
        };
        updated.daily_loss_pct = 0.0;
        updated.drawdown_pct = 0.0;
        updated.daily_breaker_active = false;
        updated.kill_switch_triggered = false;
        return updated;
    }

    let daily_loss_pct = if daily_start > Decimal::ZERO && equity > Decimal::ZERO {
        ((daily_start - equity) / daily_start * dec!(100)).max(Decimal::ZERO)
    } else {
        Decimal::ZERO
    };
    let drawdown_pct = if peak > Decimal::ZERO {
        ((peak - equity) / peak * dec!(100)).max(Decimal::ZERO)
    } else {
        Decimal::ZERO
    };

    let daily_breaker_active = daily_loss_pct >= dec_from_f64(cfg.daily_max_loss_pct);
    let kill_switch_triggered =
        (!updated.system_halted) && (drawdown_pct >= dec_from_f64(cfg.max_drawdown_pct));

    updated.peak_equity = dec_to_f64(peak);
    updated.daily_start_equity = dec_to_f64(daily_start);
    updated.daily_utc_date = if saved_date.is_empty() {
        utc_date_str.to_string()
    } else {
        saved_date
    };
    updated.daily_loss_pct = dec_to_f64(daily_loss_pct);
    updated.drawdown_pct = dec_to_f64(drawdown_pct);
    updated.daily_breaker_active = daily_breaker_active;
    updated.kill_switch_triggered = kill_switch_triggered;
    updated
}

#[allow(clippy::too_many_arguments)]
pub fn check_entry_risk(
    cfg: &BotConfig,
    risk_state: &RiskState,
    open_symbols: &HashSet<String>,
    symbol: &str,
    side: &str,
    entry_price: f64,
    stop_loss_price: f64,
    total_equity: f64,
    available_margin: f64,
    now_ms: i64,
    strategy_group: &str,
    cooldowns: &HashMap<String, i64>,
    funding_rate: Option<f64>,
    next_funding_ms: Option<i64>,
    extreme_negative_rate: f64,
) -> SizingOutcome {
    if risk_state.system_halted {
        return SizingOutcome {
            ok: false,
            notional: Decimal::ZERO,
            margin: Decimal::ZERO,
            reason: "系统已触发 Kill Switch 熔断停机，需人工解除".to_string(),
        };
    }

    if risk_state.daily_breaker_active {
        return SizingOutcome {
            ok: false,
            notional: Decimal::ZERO,
            margin: Decimal::ZERO,
            reason: format!(
                "当日净值回撤已达 {:.2}%，停止开新仓",
                risk_state.daily_loss_pct
            ),
        };
    }

    if !strategy_group.is_empty() {
        let cd_key = format!("{strategy_group}:{symbol}:{}", side.to_ascii_uppercase());
        if let Some(&expire_ms) = cooldowns.get(&cd_key) {
            if now_ms < expire_ms {
                let remain_min = ((expire_ms - now_ms) / 60_000).max(1);
                return SizingOutcome {
                    ok: false,
                    notional: Decimal::ZERO,
                    margin: Decimal::ZERO,
                    reason: format!("{symbol} 处于冷却期，剩余约 {remain_min} 分钟"),
                };
            }
        }
    }

    if open_symbols.contains(symbol) {
        return SizingOutcome {
            ok: false,
            notional: Decimal::ZERO,
            margin: Decimal::ZERO,
            reason: format!("{symbol} 当前已有持仓，禁止重复开仓或双向冲突"),
        };
    }

    if open_symbols.len() >= cfg.max_concurrent_positions {
        return SizingOutcome {
            ok: false,
            notional: Decimal::ZERO,
            margin: Decimal::ZERO,
            reason: format!(
                "已达全账户并发持仓上限 ({} 仓)",
                cfg.max_concurrent_positions
            ),
        };
    }

    let (ok_fund, fund_msg) = check_funding_rate_filter(
        side,
        funding_rate,
        next_funding_ms,
        now_ms,
        extreme_negative_rate,
    );
    if !ok_fund {
        return SizingOutcome {
            ok: false,
            notional: Decimal::ZERO,
            margin: Decimal::ZERO,
            reason: fund_msg,
        };
    }

    calc_position_sizing(
        total_equity,
        entry_price,
        stop_loss_price,
        cfg,
        available_margin,
    )
}
// @AGENT_SECTION_END:risk_sizing
