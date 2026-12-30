use bot_core::source_sections::get_strategy_implementation;
use serde_json::{json, Value};

pub fn read_strategy_impl(section: &str) -> Value {
    match get_strategy_implementation(section) {
        Ok(v) => v,
        Err(msg) => json!({"error": msg}),
    }
}
