use rust_decimal::prelude::ToPrimitive;
use rust_decimal::{Decimal, RoundingStrategy};
use std::str::FromStr;

pub fn parse_decimal(val: &str, default: Decimal) -> Decimal {
    let trimmed = val.trim();
    if trimmed.is_empty() {
        return default;
    }
    if let Ok(d) = Decimal::from_str(trimmed) {
        return d;
    }
    if let Ok(f) = trimmed.parse::<f64>() {
        if f.is_finite() {
            if let Some(d) = Decimal::from_f64_retain(f) {
                return d;
            }
            if let Ok(d) = Decimal::from_str(&format!("{f}")) {
                return d;
            }
            if let Ok(d) = Decimal::from_str(&format!("{f:.12}")) {
                return d.normalize();
            }
        }
    }
    default
}

pub fn parse_decimal_opt(val: Option<&str>) -> Decimal {
    match val {
        Some(s) => parse_decimal(s, Decimal::ZERO),
        None => Decimal::ZERO,
    }
}

pub fn dec_from_f64(val: f64) -> Decimal {
    if !val.is_finite() {
        return Decimal::ZERO;
    }
    // Use Python Decimal(str(f)) parity: shortest decimal representation via Display
    let s = format!("{val}");
    Decimal::from_str(&s)
        .or_else(|_| Decimal::from_str(&format!("{val:.12}")))
        .unwrap_or(Decimal::ZERO)
}

pub fn dec_from_f64_opt(val: Option<f64>) -> Option<Decimal> {
    val.and_then(|v| {
        if v.is_finite() {
            Some(dec_from_f64(v))
        } else {
            None
        }
    })
}

pub fn dec_to_f64(val: Decimal) -> f64 {
    val.to_f64().unwrap_or(0.0)
}

pub fn dec_to_f64_round(val: Decimal, places: u32) -> f64 {
    val.round_dp_with_strategy(places, RoundingStrategy::MidpointAwayFromZero)
        .to_f64()
        .unwrap_or(0.0)
}

pub fn format_decimal_norm(val: Decimal) -> String {
    let n = val.normalize();
    if n.is_zero() {
        "0".to_string()
    } else {
        n.to_string()
    }
}

pub fn floor_step(qty: Decimal, step_size: Decimal) -> Decimal {
    let step = if step_size > Decimal::ZERO {
        step_size
    } else {
        Decimal::new(1, 6)
    };
    let units = (qty / step).floor();
    let res = units * step;
    res.normalize()
}

pub fn round_tick(price: Decimal, tick_size: Decimal) -> Decimal {
    let tick = if tick_size > Decimal::ZERO {
        tick_size
    } else {
        Decimal::new(1, 4)
    };
    let units = (price / tick).round_dp_with_strategy(0, RoundingStrategy::MidpointAwayFromZero);
    let res = units * tick;
    res.normalize()
}

pub fn quantize_usdt(val: Decimal) -> Decimal {
    val.round_dp_with_strategy(6, RoundingStrategy::MidpointAwayFromZero)
}
