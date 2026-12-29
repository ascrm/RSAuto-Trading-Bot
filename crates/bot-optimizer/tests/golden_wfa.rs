#![allow(clippy::unwrap_used, clippy::expect_used)]

use bot_core::S1Params;
use bot_domain::config::BotConfig;
use bot_domain::dto::KLineBar;
use bot_optimizer::{
    build_s1_params, build_wfa_folds, compute_plateau_score, compute_single_utility,
    evaluate_hard_gate, run_wfa_evaluation, NeighborEval, SymbolIndicatorCache, MIN_OOS_T_STAT,
};
use bot_storage::FundingRecord;
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::PathBuf;

fn load_fixture(name: &str) -> Value {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures")
        .join(name);
    let raw = std::fs::read_to_string(p).expect("fixture missing");
    serde_json::from_str(&raw).expect("invalid json")
}

#[test]
fn golden_wfa_portfolio_and_scoring_parity() {
    let data = load_fixture("wfa_portfolio.json");
    let sym_candles: BTreeMap<String, Vec<KLineBar>> =
        serde_json::from_value(data["symbolCandles"].clone()).unwrap();
    let sym_funding: BTreeMap<String, Vec<FundingRecord>> =
        serde_json::from_value(data["symbolFunding"].clone()).unwrap();
    let dev_start = data["devStartMs"].as_i64().unwrap();
    let dev_end = data["devEndMs"].as_i64().unwrap();
    let tf = data["timeframe"].as_str().unwrap();
    let initial = data["initialUsdt"].as_f64().unwrap();
    let min_trades = data["minOosTrades"].as_u64().unwrap() as usize;

    let folds = build_wfa_folds(dev_start, dev_end, 60, 20, 20, 0, 210 * 3_600_000);
    let exp_folds = data["folds"].as_array().unwrap();
    assert_eq!(folds.len(), exp_folds.len(), "fold count mismatch");
    for (i, (af, ef)) in folds.iter().zip(exp_folds.iter()).enumerate() {
        let ea = ef.as_array().unwrap();
        assert_eq!(af.0, ea[0].as_i64().unwrap(), "fold[{i}] is_s");
        assert_eq!(af.1, ea[1].as_i64().unwrap(), "fold[{i}] is_e");
        assert_eq!(af.2, ea[2].as_i64().unwrap(), "fold[{i}] oos_s");
        assert_eq!(af.3, ea[3].as_i64().unwrap(), "fold[{i}] oos_e");
    }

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
    let s1 = S1Params::default();
    let cache = SymbolIndicatorCache::build(sym_candles, &sym_funding, &[16, 18, 20, 22, 24], &s1);
    let res = run_wfa_evaluation(
        &cache, &folds, &s1, &cfg, initial, tf, true, "trial", true, None,
    );

    let eo = &data["oosMetrics"];
    assert_eq!(
        res.oos_metrics["closedTrades"].as_u64(),
        eo["closedTrades"].as_u64(),
        "oos closedTrades mismatch"
    );
    for field in [
        "finalEquity",
        "totalReturnPct",
        "maxDrawdownPct",
        "profitFactor",
        "sharpeRatio",
        "sortinoRatio",
        "tStat",
    ] {
        let a = res.oos_metrics[field].as_f64().unwrap();
        let e = eo[field].as_f64().unwrap();
        assert!(
            (a - e).abs() < 1e-4,
            "oosMetrics.{field} mismatch: actual={a} expected={e}"
        );
    }

    let (gate_ok, _) = evaluate_hard_gate(
        &res.is_metrics,
        &res.oos_metrics,
        &res.stress,
        min_trades,
        MIN_OOS_T_STAT,
    );
    assert_eq!(
        gate_ok,
        data["gatePassed"].as_bool().unwrap(),
        "hard gate mismatch"
    );

    let u2 = compute_single_utility(
        &res.is_metrics,
        &res.oos_metrics,
        &res.stress,
        min_trades,
        true,
    );
    let un = compute_single_utility(
        &res.is_metrics,
        &res.oos_metrics,
        &res.stress,
        min_trades,
        false,
    );
    assert!(
        (u2 - data["singleScore"].as_f64().unwrap()).abs() < 1e-4,
        "singleScore {u2} vs {}",
        data["singleScore"]
    );
    assert!(
        (un - data["singleScoreNo2x"].as_f64().unwrap()).abs() < 1e-4,
        "singleScoreNo2x {un} vs {}",
        data["singleScoreNo2x"]
    );

    let exp_nbs = data["neighbors"].as_array().unwrap();
    let mut nb_evals = Vec::new();
    for en in exp_nbs {
        let pmap: BTreeMap<String, f64> = serde_json::from_value(en["params"].clone()).unwrap();
        let np = build_s1_params(&pmap);
        let nr = run_wfa_evaluation(
            &cache, &folds, &np, &cfg, initial, tf, true, "nb", false, None,
        );
        let nu = compute_single_utility(
            &nr.is_metrics,
            &nr.oos_metrics,
            &nr.stress,
            min_trades,
            false,
        );
        nb_evals.push(NeighborEval {
            axis: en["axis"].as_str().unwrap().to_string(),
            tag: en["tag"].as_str().unwrap().to_string(),
            params: pmap,
            single_score: nu,
            oos_return_pct: nr.oos_metrics["totalReturnPct"].as_f64().unwrap(),
            oos_max_dd_pct: nr.oos_metrics["maxDrawdownPct"].as_f64().unwrap(),
        });
    }
    let plateau = compute_plateau_score(un, &nb_evals);
    assert!(
        (plateau["compositeScore"].as_f64().unwrap()
            - data["plateau"]["compositeScore"].as_f64().unwrap())
        .abs()
            < 1e-4,
        "plateau composite mismatch: {} vs {}",
        plateau["compositeScore"],
        data["plateau"]["compositeScore"]
    );
}
