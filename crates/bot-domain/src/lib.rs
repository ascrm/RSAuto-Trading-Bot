pub mod config;
pub mod decimal_util;
pub mod dto;
pub mod enums;
pub mod error;
pub mod logging;

pub use config::{
    is_masked_secret, mask_secret, mask_url_credentials, normalize_market, normalize_symbol,
    to_binance_symbol, AppPaths, BotConfig, EnvSettings, DEFAULT_S1_POOL, MAX_S1_POOL_SIZE,
    MAX_WATCHLIST_GROUPS, MAX_WATCHLIST_SIZE, MAX_WATCHLIST_TAGS, TIMEFRAME_MS,
};
pub use decimal_util::{
    dec_to_f64, dec_to_f64_round, floor_step, format_decimal_norm, parse_decimal,
    parse_decimal_opt, quantize_usdt, round_tick,
};
pub use enums::*;
pub use error::{BotError, BotResult};
pub use logging::{redact_text, setup_logging};
