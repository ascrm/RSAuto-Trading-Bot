#![allow(clippy::unwrap_used, clippy::expect_used)]

use bot_core::{
    calc_position_sizing, check_funding_rate_filter, compute_chart_indicators,
    evaluate_drawdown_guards, simulate_s1_backtest, simulate_s2_backtest, FundingPoint, OiPoint,
    RatioPoint, RiskState, S1Params, S2Params,
};
use bot_domain::config::BotConfig;
use bot_domain::decimal_util::format_decimal_norm;
use bot_domain::dto::KLineBar;
use rust_decimal::Decimal;
use serde_json::Value;
use std::path::PathBuf;
use std::str::FromStr;

fn fixture_path(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures")
        .join(name)
}

fn load_json(name: &str) -> Value {
    let raw = std::fs::read_to_string(fixture_path(name)).expect("fixture missing");
    serde_json::from_str(&raw).expect("invalid fixture json")
}

fn assert_opt_vec_close(actual: &[Option<f64>], expected: &Value, label: &str, tol: f64) {
    let arr = expected.as_array().expect("expected array");
    assert_eq!(actual.len(), arr.len(), "{label} len mismatch");
    for (i, (a, e)) in actual.iter().zip(arr.iter()).enumerate() {
        match (a, e.as_f64()) {
            (None, None) => {}
            (Some(av), Some(ev)) => {
                let diff = (av - ev).abs();
                let rel = diff / ev.abs().max(1.0);
                assert!(
                    diff < tol || rel < tol,
                    "{label}[{i}] mismatch: actual={av}, expected={ev}, diff={diff}, rel={rel}"
                );
            }
            _ => panic!("{label}[{i}] None/Some mismatch: actual={a:?}, expected={e:?}"),
        }
    }
}

#[test]
fn golden_s1_indicators_parity() {
    let data = load_json("s1_indicators.json");
    let candles: Vec<KLineBar> =
        serde_json::from_value(data["candles"].clone()).expect("candles decode");
    let ind = compute_chart_indicators(&candles, 200, 20, 10, 14, 14, 20);
    let exp = &data["indicators"];

    assert_opt_vec_close(&ind.ema200, &exp["ema200"], "ema200", 1e-9);
    assert_opt_vec_close(&ind.dc20_high, &exp["dc20_high"], "dc20_high", 1e-9);
    assert_opt_vec_close(&ind.dc20_low, &exp["dc20_low"], "dc20_low", 1e-9);
    assert_opt_vec_close(&ind.dc10_high, &exp["dc10_high"], "dc10_high", 1e-9);
    assert_opt_vec_close(&ind.dc10_low, &exp["dc10_low"], "dc10_low", 1e-9);
    assert_opt_vec_close(&ind.atr14, &exp["atr14"], "atr14", 1e-9);
    assert_opt_vec_close(&ind.adx14, &exp["adx14"], "adx14", 1e-9);
    assert_opt_vec_close(&ind.vol_ma20, &exp["vol_ma20"], "vol_ma20", 1e-9);
}

#[test]
fn golden_risk_parity() {
    let data = load_json("risk_cases.json");
    let base_cfg = BotConfig {
        mode: "PAPER".to_string(),
        leverage: 3,
        risk_per_trade_pct: 2.0,
        max_notional_equity_ratio: 0.8,
        max_concurrent_positions: 3,
        daily_max_loss_pct: 6.0,
        max_drawdown_pct: 20.0,
        fee_rate: 0.0005,
        slippage_rate: 0.0008,
        ..BotConfig::default()
    };

    for (idx, c) in data["sizing"].as_array().unwrap().iter().enumerate() {
        let inp = &c["input"];
        let mut cfg = base_cfg.clone();
        cfg.leverage = inp["leverage"].as_i64().unwrap() as i32;
        cfg.risk_per_trade_pct = inp["riskPct"].as_f64().unwrap();
        cfg.max_notional_equity_ratio = inp["ratio"].as_f64().unwrap();
        cfg.fee_rate = inp["feeRate"].as_f64().unwrap();

        let res = calc_position_sizing(
            inp["equity"].as_str().unwrap().parse().unwrap(),
            inp["entry"].as_str().unwrap().parse().unwrap(),
            inp["stopLoss"].as_str().unwrap().parse().unwrap(),
            &cfg,
            inp["avail"].as_str().unwrap().parse().unwrap(),
        );
        assert_eq!(res.ok, c["ok"].as_bool().unwrap(), "sizing[{idx}] ok");
        let exp_not = Decimal::from_str(c["notional"].as_str().unwrap()).unwrap();
        let exp_mar = Decimal::from_str(c["margin"].as_str().unwrap()).unwrap();
        let diff_n = (res.notional - exp_not).abs();
        let diff_m = (res.margin - exp_mar).abs();
        assert!(
            diff_n < Decimal::from_str("1e-12").unwrap(),
            "sizing[{idx}] notional mismatch: {} vs {}",
            format_decimal_norm(res.notional),
            exp_not
        );
        assert!(
            diff_m < Decimal::from_str("1e-12").unwrap(),
            "sizing[{idx}] margin mismatch: {} vs {}",
            format_decimal_norm(res.margin),
            exp_mar
        );
    }

    for (idx, c) in data["funding"].as_array().unwrap().iter().enumerate() {
        let (ok, _) = check_funding_rate_filter(
            c["side"].as_str().unwrap(),
            c["fundingRate"].as_f64(),
            c["nextFundingMs"].as_i64(),
            c["nowMs"].as_i64().unwrap(),
            c["extremeNegativeRate"].as_f64().unwrap(),
        );
        assert_eq!(ok, c["ok"].as_bool().unwrap(), "funding[{idx}] ok");
    }

    for (idx, c) in data["drawdown"].as_array().unwrap().iter().enumerate() {
        let st = &c["state"];
        let rs = RiskState {
            peak_equity: st["peak_equity"].as_str().unwrap().parse().unwrap(),
            daily_start_equity: st["daily_start_equity"].as_str().unwrap().parse().unwrap(),
            daily_utc_date: st["daily_utc_date"].as_str().unwrap().to_string(),
            system_halted: st["system_halted"].as_bool().unwrap(),
            ..RiskState::default()
        };
        let out = evaluate_drawdown_guards(
            &base_cfg,
            &rs,
            c["equity"].as_str().unwrap().parse().unwrap(),
            c["utcDate"].as_str().unwrap(),
        );
        let exp = &c["output"];
        assert_eq!(
            out.daily_breaker_active,
            exp["daily_breaker_active"].as_bool().unwrap(),
            "drawdown[{idx}] breaker"
        );
        assert_eq!(
            out.kill_switch_triggered,
            exp["kill_switch_triggered"].as_bool().unwrap(),
            "drawdown[{idx}] kill_switch"
        );
        let exp_dd: f64 = exp["drawdown_pct"].as_f64().unwrap();
        assert!(
            (out.drawdown_pct - exp_dd).abs() < 1e-10,
            "drawdown[{idx}] dd_pct {} vs {exp_dd}",
            out.drawdown_pct
        );
    }
}

fn check_s1_model(
    candles: &[KLineBar],
    funding: &[FundingPoint],
    cfg: &BotConfig,
    mode: &str,
    exp: &Value,
) {
    let actual = simulate_s1_backtest(
        candles,
        "ETHUSDT",
        "1h",
        500.0,
        cfg,
        true,
        funding,
        "futures",
        true,
        -0.002,
        &S1Params::default(),
        mode,
        None,
        None,
        None,
        None,
        None,
    )
    .unwrap();

    let exp_sum = &exp["summary"];
    assert_eq!(
        actual.summary.closed_trades,
        exp_sum["closed_trades"].as_u64().unwrap() as usize,
        "{mode} closed_trades"
    );
    assert_eq!(
        actual.summary.trade_count,
        exp_sum["trade_count"].as_u64().unwrap() as usize,
        "{mode} trade_count"
    );
    assert_eq!(
        actual.summary.final_equity,
        exp_sum["final_equity"].as_f64().unwrap(),
        "{mode} final_equity"
    );
    assert_eq!(
        actual.summary.max_drawdown_pct,
        exp_sum["max_drawdown_pct"].as_f64().unwrap(),
        "{mode} max_drawdown_pct"
    );

    let exp_trades = exp["trades"].as_array().unwrap();
    assert_eq!(actual.trades.len(), exp_trades.len(), "{mode} trades len");
    for (i, (at, et)) in actual.trades.iter().zip(exp_trades.iter()).enumerate() {
        assert_eq!(at.ts, et["ts"].as_i64().unwrap(), "{mode} trade[{i}] ts");
        assert_eq!(
            at.side,
            et["side"].as_str().unwrap(),
            "{mode} trade[{i}] side"
        );
        assert_eq!(
            at.reason,
            et["reason"].as_str().unwrap(),
            "{mode} trade[{i}] reason"
        );
        let ep = et["price"].as_f64().unwrap();
        let rel_p = (at.price - ep).abs() / ep.abs().max(1.0);
        assert!(rel_p < 1e-8, "{mode} trade[{i}] price {} vs {ep}", at.price);
    }

    let exp_eq = exp["equity_curve"].as_array().unwrap();
    assert_eq!(
        actual.equity_curve.len(),
        exp_eq.len(),
        "{mode} equity_curve len"
    );
    for (i, (ae, ee)) in actual.equity_curve.iter().zip(exp_eq.iter()).enumerate() {
        assert_eq!(ae.ts, ee["ts"].as_i64().unwrap());
        let ev = ee["equity"].as_f64().unwrap();
        let rel = (ae.equity - ev).abs() / ev.abs().max(1.0);
        assert!(rel < 1e-7, "{mode} eq[{i}] {} vs {ev}", ae.equity);
    }
}

#[test]
fn golden_s1_backtest_parity() {
    let data = load_json("s1_backtest.json");
    let candles: Vec<KLineBar> = serde_json::from_value(data["candles"].clone()).unwrap();
    let funding: Vec<FundingPoint> = serde_json::from_value(data["funding"].clone()).unwrap();
    let cfg = BotConfig {
        mode: "PAPER".to_string(),
        leverage: 3,
        risk_per_trade_pct: 2.0,
        max_notional_equity_ratio: 0.8,
        max_concurrent_positions: 3,
        daily_max_loss_pct: 6.0,
        max_drawdown_pct: 20.0,
        fee_rate: 0.0005,
        slippage_rate: 0.0008,
        ..BotConfig::default()
    };
    check_s1_model(&candles, &funding, &cfg, "close", &data["closeModel"]);
    check_s1_model(
        &candles,
        &funding,
        &cfg,
        "next_open",
        &data["nextOpenModel"],
    );
}

#[test]
fn golden_s2_backtest_parity() {
    let data = load_json("s2_backtest.json");
    let candles: Vec<KLineBar> = serde_json::from_value(data["candles"].clone()).unwrap();
    let oi: Vec<OiPoint> = serde_json::from_value(data["oi"].clone()).unwrap();
    let ratio: Vec<RatioPoint> = serde_json::from_value(data["takerRatio"].clone()).unwrap();
    let funding: Vec<FundingPoint> = serde_json::from_value(data["funding"].clone()).unwrap();
    let cfg = BotConfig {
        mode: "PAPER".to_string(),
        leverage: 3,
        risk_per_trade_pct: 2.0,
        max_notional_equity_ratio: 0.8,
        max_concurrent_positions: 3,
        daily_max_loss_pct: 6.0,
        max_drawdown_pct: 20.0,
        fee_rate: 0.0005,
        slippage_rate: 0.0008,
        ..BotConfig::default()
    };
    let actual = simulate_s2_backtest(
        &candles,
        &oi,
        &ratio,
        &funding,
        data["symbol"].as_str().unwrap(),
        "s2_both",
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
    let exp_sum = &data["result"]["summary"];
    assert_eq!(
        actual.summary.bar_count,
        exp_sum["bar_count"].as_u64().unwrap() as usize
    );
    assert_eq!(
        actual.summary.closed_trades,
        exp_sum["closed_trades"].as_u64().unwrap() as usize
    );
    assert_eq!(
        actual.summary.final_equity,
        exp_sum["final_equity"].as_f64().unwrap()
    );
}
