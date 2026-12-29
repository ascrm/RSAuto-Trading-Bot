-- RSAuto-Trading-Bot SQLite Schema (26 tables)
-- All financial amounts on orders/fills/closed_pnl/funding_fees/transfers/equity_snapshots/positions
-- are stored strictly as normalized Decimal TEXT strings.

-- 1. Key-value state
CREATE TABLE IF NOT EXISTS kv_state (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at_ms INTEGER NOT NULL
);

-- 2. Orders (native signal_price, sl_price, tp_price, meta_json; TEXT decimals)
CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_order_id TEXT NOT NULL UNIQUE,
    exchange_order_id TEXT NOT NULL DEFAULT '',
    symbol TEXT NOT NULL,
    side TEXT NOT NULL,
    order_type TEXT NOT NULL,
    price TEXT NOT NULL DEFAULT '0',
    signal_price TEXT NOT NULL DEFAULT '0',
    quantity TEXT NOT NULL DEFAULT '0',
    filled_qty TEXT NOT NULL DEFAULT '0',
    sl_price TEXT NOT NULL DEFAULT '0',
    tp_price TEXT NOT NULL DEFAULT '0',
    meta_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL,
    reduce_only INTEGER NOT NULL DEFAULT 0,
    strategy TEXT NOT NULL DEFAULT '',
    reason TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL DEFAULT 'PAPER',
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_mode_ts ON orders(mode, created_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_orders_symbol_ts ON orders(symbol, created_at_ms DESC);

-- 3. Fills (partial unique index prevents double-booking partial WS trades)
CREATE TABLE IF NOT EXISTS fills (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER,
    client_order_id TEXT NOT NULL DEFAULT '',
    exchange_trade_id TEXT NOT NULL DEFAULT '',
    symbol TEXT NOT NULL,
    side TEXT NOT NULL,
    price TEXT NOT NULL,
    quantity TEXT NOT NULL,
    quote_amount TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'TAKER',
    fee TEXT NOT NULL DEFAULT '0',
    fee_asset TEXT NOT NULL DEFAULT 'USDT',
    strategy TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL DEFAULT 'PAPER',
    ts_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fills_mode_ts ON fills(mode, ts_ms DESC);
CREATE INDEX IF NOT EXISTS idx_fills_symbol_ts ON fills(symbol, ts_ms DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_fills_mode_sym_trade
    ON fills(mode, symbol, exchange_trade_id)
    WHERE exchange_trade_id != '';

-- 4. Closed PnL
CREATE TABLE IF NOT EXISTS closed_pnl (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol TEXT NOT NULL,
    side TEXT NOT NULL,
    strategy TEXT NOT NULL DEFAULT '',
    open_ts_ms INTEGER NOT NULL,
    close_ts_ms INTEGER NOT NULL,
    hold_sec INTEGER NOT NULL DEFAULT 0,
    entry_price TEXT NOT NULL,
    exit_price TEXT NOT NULL,
    quantity TEXT NOT NULL,
    gross_pnl TEXT NOT NULL,
    fee_total TEXT NOT NULL,
    net_pnl TEXT NOT NULL,
    return_pct TEXT NOT NULL,
    close_reason TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL DEFAULT 'PAPER'
);
CREATE INDEX IF NOT EXISTS idx_closed_pnl_mode_ts ON closed_pnl(mode, close_ts_ms DESC);
CREATE INDEX IF NOT EXISTS idx_closed_pnl_symbol_ts ON closed_pnl(symbol, close_ts_ms DESC);
CREATE INDEX IF NOT EXISTS idx_closed_pnl_strategy_ts ON closed_pnl(strategy, close_ts_ms DESC);

-- 5. Funding fees
CREATE TABLE IF NOT EXISTS funding_fees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol TEXT NOT NULL,
    side TEXT NOT NULL,
    notional TEXT NOT NULL,
    funding_rate TEXT NOT NULL,
    amount TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'PAPER',
    ts_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_funding_mode_ts ON funding_fees(mode, ts_ms DESC);
CREATE INDEX IF NOT EXISTS idx_funding_symbol_ts ON funding_fees(symbol, ts_ms DESC);

-- 6. Transfers
CREATE TABLE IF NOT EXISTS transfers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    transfer_type TEXT NOT NULL,
    asset TEXT NOT NULL DEFAULT 'USDT',
    amount TEXT NOT NULL,
    balance_after TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'COMPLETED',
    note TEXT NOT NULL DEFAULT '',
    mode TEXT NOT NULL DEFAULT 'PAPER',
    ts_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_transfers_mode_ts ON transfers(mode, ts_ms DESC);

-- 7. Equity snapshots
CREATE TABLE IF NOT EXISTS equity_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mode TEXT NOT NULL DEFAULT 'PAPER',
    wallet_balance TEXT NOT NULL,
    available_balance TEXT NOT NULL,
    used_margin TEXT NOT NULL,
    unrealized_pnl TEXT NOT NULL,
    total_equity TEXT NOT NULL,
    drawdown_pct TEXT NOT NULL DEFAULT '0',
    position_count INTEGER NOT NULL DEFAULT 0,
    ts_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_equity_mode_ts ON equity_snapshots(mode, ts_ms DESC);

-- 8. Positions
CREATE TABLE IF NOT EXISTS positions (
    mode TEXT NOT NULL,
    symbol TEXT NOT NULL,
    side TEXT NOT NULL,
    strategy TEXT NOT NULL DEFAULT '',
    entry_price TEXT NOT NULL DEFAULT '0',
    qty TEXT NOT NULL DEFAULT '0',
    margin TEXT NOT NULL DEFAULT '0',
    leverage INTEGER NOT NULL DEFAULT 3,
    stop_loss TEXT NOT NULL DEFAULT '0',
    init_stop_loss TEXT NOT NULL DEFAULT '0',
    take_profit TEXT NOT NULL DEFAULT '0',
    stop_order_id TEXT NOT NULL DEFAULT '',
    take_profit_order_id TEXT NOT NULL DEFAULT '',
    peak_price TEXT NOT NULL DEFAULT '0',
    trough_price TEXT NOT NULL DEFAULT '0',
    entry_fee_share TEXT NOT NULL DEFAULT '0',
    opened_at_ms INTEGER NOT NULL DEFAULT 0,
    partial_closed INTEGER NOT NULL DEFAULT 0,
    trailing_activated INTEGER NOT NULL DEFAULT 0,
    extra_json TEXT NOT NULL DEFAULT '{}',
    updated_at_ms INTEGER NOT NULL,
    PRIMARY KEY (mode, symbol)
);
CREATE INDEX IF NOT EXISTS idx_positions_mode_ts ON positions(mode, updated_at_ms DESC);

-- 9. Runtime logs
CREATE TABLE IF NOT EXISTS logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    level TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'engine',
    symbol TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL,
    context_json TEXT NOT NULL DEFAULT '{}',
    ts_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_logs_ts ON logs(ts_ms DESC);
CREATE INDEX IF NOT EXISTS idx_logs_level_ts ON logs(level, ts_ms DESC);

-- 10. Bot settings (single-row authoritative source of truth)
CREATE TABLE IF NOT EXISTS bot_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    config_json TEXT NOT NULL,
    updated_at_ms INTEGER NOT NULL
);

-- 11. Settings audit log
CREATE TABLE IF NOT EXISTS settings_audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    diff_json TEXT NOT NULL,
    created_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_settings_audit_ts ON settings_audit_log(created_at_ms DESC);

-- 12. Backtest runs
CREATE TABLE IF NOT EXISTS backtest_runs (
    run_id TEXT PRIMARY KEY,
    strategy TEXT NOT NULL,
    symbol TEXT NOT NULL,
    market TEXT NOT NULL,
    timeframe TEXT NOT NULL,
    config_json TEXT NOT NULL,
    metrics_json TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_backtest_created ON backtest_runs(created_at_ms DESC);

-- 13. Watchlist groups
CREATE TABLE IF NOT EXISTS watchlist_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    updated_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_watchlist_groups_order ON watchlist_groups(sort_order ASC);

-- 14. Watchlist items
CREATE TABLE IF NOT EXISTS watchlist_items (
    symbol TEXT NOT NULL,
    market TEXT NOT NULL DEFAULT 'futures',
    label TEXT NOT NULL DEFAULT '',
    tag_ids_json TEXT NOT NULL DEFAULT '[]',
    added_at_ts INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    updated_at_ms INTEGER NOT NULL,
    PRIMARY KEY (symbol, market)
);
CREATE INDEX IF NOT EXISTS idx_watchlist_items_order ON watchlist_items(sort_order ASC);

-- 15. Watchlist group items (FK cascade)
CREATE TABLE IF NOT EXISTS watchlist_group_items (
    group_id TEXT NOT NULL,
    symbol TEXT NOT NULL,
    market TEXT NOT NULL DEFAULT 'futures',
    sort_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (group_id, symbol, market),
    FOREIGN KEY (group_id) REFERENCES watchlist_groups(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_watchlist_group_items_group_order ON watchlist_group_items(group_id, sort_order ASC);

-- 16. Watchlist tags
CREATE TABLE IF NOT EXISTS watchlist_tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT 'blue',
    sort_order INTEGER NOT NULL DEFAULT 0,
    updated_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_watchlist_tags_order ON watchlist_tags(sort_order ASC);

-- 17. Optimizer sessions
CREATE TABLE IF NOT EXISTS opt_sessions (
    session_id TEXT PRIMARY KEY,
    strategy TEXT NOT NULL,
    timeframe TEXT NOT NULL,
    symbols_json TEXT NOT NULL,
    status TEXT NOT NULL,
    config_json TEXT NOT NULL,
    dataset_fingerprint TEXT NOT NULL,
    dev_start_ms INTEGER NOT NULL,
    dev_end_ms INTEGER NOT NULL,
    holdout_end_ms INTEGER NOT NULL,
    current_round INTEGER NOT NULL DEFAULT 0,
    max_rounds INTEGER NOT NULL DEFAULT 4,
    best_trial_id TEXT NOT NULL DEFAULT '',
    best_score REAL,
    gate_result_json TEXT NOT NULL DEFAULT '{}',
    promoted_profile_id TEXT NOT NULL DEFAULT '',
    error_message TEXT NOT NULL DEFAULT '',
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_opt_sessions_created ON opt_sessions(created_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_opt_sessions_fingerprint ON opt_sessions(dataset_fingerprint);

-- 18. Optimizer rounds
CREATE TABLE IF NOT EXISTS opt_rounds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    round_index INTEGER NOT NULL,
    search_space_json TEXT NOT NULL,
    best_trial_id TEXT NOT NULL DEFAULT '',
    best_score REAL,
    oos_return_pct REAL,
    oos_max_dd_pct REAL,
    plateau_score REAL,
    summary TEXT NOT NULL DEFAULT '',
    created_at_ms INTEGER NOT NULL,
    UNIQUE(session_id, round_index)
);
CREATE INDEX IF NOT EXISTS idx_opt_rounds_session ON opt_rounds(session_id, round_index);

-- 19. Optimizer trials
CREATE TABLE IF NOT EXISTS opt_trials (
    trial_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    round_index INTEGER NOT NULL,
    trial_kind TEXT NOT NULL,
    parent_trial_id TEXT NOT NULL DEFAULT '',
    params_json TEXT NOT NULL,
    is_metrics_json TEXT NOT NULL,
    oos_metrics_json TEXT NOT NULL,
    cost_json TEXT NOT NULL,
    stress_json TEXT NOT NULL,
    regime_json TEXT NOT NULL,
    symbol_json TEXT NOT NULL,
    neighborhood_json TEXT NOT NULL DEFAULT '{}',
    equity_curve_json TEXT NOT NULL DEFAULT '[]',
    single_score REAL,
    plateau_score REAL,
    composite_score REAL,
    passed_hard_gate INTEGER NOT NULL DEFAULT 0,
    reject_reasons_json TEXT NOT NULL DEFAULT '[]',
    created_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_opt_trials_session_round ON opt_trials(session_id, round_index);

-- 20. Optimizer WFA folds
CREATE TABLE IF NOT EXISTS opt_wfa_folds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trial_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    fold_index INTEGER NOT NULL,
    is_start_ms INTEGER NOT NULL,
    is_end_ms INTEGER NOT NULL,
    oos_start_ms INTEGER NOT NULL,
    oos_end_ms INTEGER NOT NULL,
    is_return_pct REAL NOT NULL,
    oos_return_pct REAL NOT NULL,
    oos_max_dd_pct REAL NOT NULL,
    oos_trades INTEGER NOT NULL,
    oos_profit_factor REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_opt_wfa_folds_trial ON opt_wfa_folds(trial_id, fold_index);
CREATE INDEX IF NOT EXISTS idx_opt_wfa_folds_session ON opt_wfa_folds(session_id);

-- 21. Optimizer trades
CREATE TABLE IF NOT EXISTS opt_trades (
    trade_id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    trial_id TEXT NOT NULL,
    split TEXT NOT NULL,
    fold_index INTEGER NOT NULL DEFAULT 0,
    symbol TEXT NOT NULL,
    side TEXT NOT NULL,
    regime TEXT NOT NULL,
    entry_ts INTEGER NOT NULL,
    exit_ts INTEGER NOT NULL,
    hold_hours REAL NOT NULL,
    entry_price REAL NOT NULL,
    exit_price REAL NOT NULL,
    qty REAL NOT NULL,
    notional REAL NOT NULL,
    fee_usdt REAL NOT NULL,
    slippage_usdt REAL NOT NULL,
    funding_usdt REAL NOT NULL,
    gross_pnl REAL NOT NULL,
    net_pnl REAL NOT NULL,
    r_multiple REAL NOT NULL,
    entry_atr_pct REAL NOT NULL,
    entry_adx REAL NOT NULL,
    stretch_atr REAL NOT NULL,
    entry_reason TEXT NOT NULL,
    exit_reason TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_opt_trades_trial_split_pnl ON opt_trades(trial_id, split, net_pnl);
CREATE INDEX IF NOT EXISTS idx_opt_trades_session_split ON opt_trades(session_id, split);

-- 22. Optimizer AI decisions
CREATE TABLE IF NOT EXISTS opt_ai_decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    round_index INTEGER NOT NULL,
    attempt INTEGER NOT NULL,
    status TEXT NOT NULL,
    prompt_summary_json TEXT NOT NULL,
    tool_calls_json TEXT NOT NULL DEFAULT '[]',
    raw_response TEXT NOT NULL,
    parsed_decision_json TEXT NOT NULL DEFAULT '{}',
    validation_errors_json TEXT NOT NULL DEFAULT '[]',
    created_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_opt_ai_decisions_session ON opt_ai_decisions(session_id, round_index, attempt);

-- 23. Optimizer holdout audits (strict status state machine)
CREATE TABLE IF NOT EXISTS opt_holdout_audits (
    dataset_fingerprint TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    strategy TEXT NOT NULL,
    symbols_json TEXT NOT NULL,
    dev_end_ms INTEGER NOT NULL,
    holdout_end_ms INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('SEALED', 'UNSEALING', 'CONSUMED', 'CONSUMED_ERROR')),
    candidate_trial_id TEXT NOT NULL DEFAULT '',
    candidate_params_json TEXT NOT NULL DEFAULT '{}',
    holdout_metrics_json TEXT NOT NULL DEFAULT '{}',
    holdout_stress_json TEXT NOT NULL DEFAULT '{}',
    holdout_equity_json TEXT NOT NULL DEFAULT '[]',
    passed INTEGER NOT NULL DEFAULT 0,
    reject_reasons_json TEXT NOT NULL DEFAULT '[]',
    created_at_ms INTEGER NOT NULL,
    unsealed_at_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_opt_holdout_strategy ON opt_holdout_audits(strategy, status);

-- 24. Strategy profiles (at most one ACTIVE per strategy)
CREATE TABLE IF NOT EXISTS strategy_profiles (
    profile_id TEXT PRIMARY KEY,
    strategy TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL,
    session_id TEXT NOT NULL DEFAULT '',
    trial_id TEXT NOT NULL DEFAULT '',
    dataset_fingerprint TEXT NOT NULL DEFAULT '',
    params_json TEXT NOT NULL,
    oos_baseline_json TEXT NOT NULL,
    holdout_summary_json TEXT NOT NULL DEFAULT '{}',
    sha256 TEXT NOT NULL,
    created_at_ms INTEGER NOT NULL,
    activated_at_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_strategy_profiles_strat_ts ON strategy_profiles(strategy, created_at_ms DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_strategy_profiles_single_active
    ON strategy_profiles(strategy)
    WHERE status = 'ACTIVE';

-- 25. Agent chat threads
CREATE TABLE IF NOT EXISTS agent_chat_threads (
    thread_id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    context_json TEXT NOT NULL DEFAULT '{}',
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_chat_threads_updated ON agent_chat_threads(updated_at_ms DESC);

-- 26. Agent chat messages (FK cascade on thread deletion)
CREATE TABLE IF NOT EXISTS agent_chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    tool_calls_json TEXT NOT NULL DEFAULT '[]',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    model TEXT NOT NULL DEFAULT '',
    created_at_ms INTEGER NOT NULL,
    FOREIGN KEY (thread_id) REFERENCES agent_chat_threads(thread_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_agent_chat_messages_thread ON agent_chat_messages(thread_id, id ASC);
