pub mod chat_agent;
pub mod orchestrator;
pub mod portfolio_sim;
pub mod profiles;
pub mod read_tools;
pub mod regime;
pub mod scoring;
pub mod search;
pub mod validator;
pub mod vault;

pub use chat_agent::{sanitize_chat_context, IncrementalUtf8Decoder, QuantChatAgent, SseEvent};
pub use orchestrator::OptimizerOrchestrator;
pub use portfolio_sim::{
    build_wfa_folds, run_wfa_evaluation, simulate_s1_portfolio, SymbolIndicatorCache,
};
pub use profiles::{sign_profile, StrategyProfileStore};
pub use regime::{label_bar_regimes, REGIME_DOWNTREND, REGIME_SIDEWAYS, REGIME_UPTREND};
pub use scoring::{
    compute_plateau_score, compute_single_utility, evaluate_hard_gate, evaluate_promotion_gate,
    evaluate_promotion_gate_with_t_stat, generate_neighbors, min_oos_t_stat_for_timeframe,
    NeighborEval, MIN_OOS_T_STAT,
};
pub use search::{
    apply_s1_fixed_override, apply_search_space_override, apply_session_risk_override,
    build_initial_s1_space, build_optimizer_capabilities, build_s1_params,
    build_s1_params_from_base, effective_risk_json, locked_risk_invariants_json,
    promotion_gate_rules_json, sample_candidates, session_override_specs_json,
    shrink_search_space_around_elites, space_to_json, ParamSpec,
};
pub use validator::{AIOptimizationDecision, HypothesisValidator};
pub use vault::{
    check_and_seal_holdout, compute_holdout_overlap, SplitSpec, VaultSealedMarketReader,
};
