pub mod backtest;
pub mod indicators;
pub mod risk;
pub mod source_sections;
pub mod strategy;

pub use backtest::{
    simulate_s1_backtest, simulate_s2_backtest, BacktestClosedRecord, BacktestEquityPoint,
    BacktestOutput, BacktestSummary, BacktestTradeRow, SymbolRulesLite,
};
pub use indicators::{
    calc_adx, calc_atr, calc_donchian, calc_ema, calc_vol_ma, compute_chart_indicators,
    ChartIndicators,
};
pub use risk::{
    calc_position_sizing, check_entry_risk, check_funding_rate_filter, evaluate_drawdown_guards,
    DrawdownGuardOutput, RiskState, SizingOutcome,
};
pub use source_sections::{
    build_s1_strategy_spec, get_strategy_implementation, ALLOWED_AGENT_SECTIONS,
};
pub use strategy::{
    evaluate_position_exit, evaluate_s1_entry, evaluate_s1_trailing_sl, evaluate_s2a_entry,
    evaluate_s2b_entry, ExitDecision, FundingPoint, OiPoint, RatioPoint, S1Params, S2Params,
    SignalDecision, StrategyPositionState,
};
