use serde_json::{json, Value};

pub const ALLOWED_AGENT_SECTIONS: &[&str] = &[
    "s1_spec",
    "s1_entry",
    "s1_exit",
    "s2a_entry",
    "s2b_entry",
    "position_exit",
    "risk_sizing",
    "portfolio_execution",
];

const STRATEGY_SRC: &str = include_str!("strategy.rs");
const RISK_SRC: &str = include_str!("risk.rs");
const PORTFOLIO_EXEC_DOC: &str = r#"// @AGENT_SECTION_BEGIN:portfolio_execution
// Portfolio WFA execution model (implemented in bot-optimizer/src/portfolio_sim.rs):
// 1. NEXT_BAR_OPEN execution: closed-bar signals queue into pending_entries and fill on next bar open
//    with entry slippage applied: LONG open * (1 + slip), SHORT open * (1 - slip).
// 2. Concurrent signal priority: sorted by (-adx14, symbol).
// 3. Shared isolated margin pool: max_concurrent_positions <= 3, leverage = 3, risk_per_trade <= 2%,
//    max_notional_equity_ratio <= 0.80, fee_rate >= 0.0005, slippage_rate >= 0.0005.
// 4. Per-bar order: pending entries -> funding settlement -> isolated liquidation (mmr=0.005)
//    -> hard SL/trailing TP (gap-aware) -> trailing SL update (skipped on entry bar)
//    -> 2-tier drawdown guards (6% daily breaker, 20% peak kill switch) -> next signal scan.
// 5. Dual halt modes: crossFoldHalt (carries positions & halt state across contiguous folds)
//    and perFoldIndependent (fresh initial capital per fold for diagnostic comparison).
// @AGENT_SECTION_END:portfolio_execution"#;

fn extract_section(src: &str, name: &str) -> Option<String> {
    let begin = format!("// @AGENT_SECTION_BEGIN:{name}");
    let end = format!("// @AGENT_SECTION_END:{name}");
    let start_pos = src.find(&begin)?;
    let after_begin = src[start_pos..].find('\n').map(|o| start_pos + o + 1)?;
    let end_pos = src[after_begin..].find(&end).map(|o| after_begin + o)?;
    let body = src[after_begin..end_pos].trim();
    if body.is_empty() {
        None
    } else {
        Some(body.to_string())
    }
}

pub fn build_s1_strategy_spec() -> Value {
    json!({
        "strategy": "s1_donchian",
        "name": "顺势突破追踪",
        "supportedTimeframes": ["1h", "4h"],
        "tunableParams": [
            {"name": "dc_entry_period", "label": "突破入场周期", "min": 12, "max": 48, "step": 2, "default": 20},
            {"name": "adx_threshold", "label": "ADX 过滤阈值", "min": 14.0, "max": 32.0, "step": 2.0, "default": 20.0},
            {"name": "init_sl_atr_mult", "label": "初始止损 ATR 倍数", "min": 1.5, "max": 3.5, "step": 0.25, "default": 2.0},
            {"name": "trailing_atr_mult", "label": "追踪止盈 ATR 倍数", "min": 1.75, "max": 4.5, "step": 0.25, "default": 2.5}
        ],
        "lockedParams": {
            "ema_period": 200,
            "dc_exit_period": 0,
            "atr_period": 14,
            "adx_period": 14,
            "vol_ma_period": 20,
            "vol_multiplier": 1.2,
            "max_stretch_atr": 8.0,
            "min_sl_pct": 1.5,
            "max_sl_pct": 8.0,
            "breakeven_r": 1.5,
            "cooldown_hours": 4.0
        },
        "warnings": [
            "min_sl_pct(1.5%) 与 max_sl_pct(8.0%) 会钳位或直接弃单，降低 init_sl_atr_mult 在低波币种可能受 1.5% 下限钳位。",
            "默认 dc_exit_period=0 采用纯 ATR 追踪；若显式设为正数，则会与 trailing_atr_mult 取更紧止损。",
            "breakeven_r=1.5 默认偏移 0.30% 以覆盖常规往返手续费与滑点；在极高滑点压测下仍可能产生微亏。",
            "若结构性瓶颈位于锁死规则内且样本外无正期望，应果断输出 STOP_NO_EDGE 而非反复微调区间。"
        ]
    })
}

pub fn get_strategy_implementation(section: &str) -> Result<Value, String> {
    let key = section.trim();
    if key == "s1_spec" {
        return Ok(json!({
            "section": "s1_spec",
            "spec": build_s1_strategy_spec(),
        }));
    }
    let code = match key {
        "s1_entry" | "s1_exit" | "s2a_entry" | "s2b_entry" | "position_exit" => {
            extract_section(STRATEGY_SRC, key)
        }
        "risk_sizing" => extract_section(RISK_SRC, key),
        "portfolio_execution" => extract_section(PORTFOLIO_EXEC_DOC, key),
        _ => return Err(format!("不支持的源码区段: {section}")),
    }
    .ok_or_else(|| format!("未找到源码切片标记: {key}"))?;

    Ok(json!({
        "section": key,
        "code": code,
    }))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn all_eight_agent_sections_exist_and_non_empty() {
        for &sec in ALLOWED_AGENT_SECTIONS {
            let val = get_strategy_implementation(sec).unwrap();
            assert_eq!(val["section"], sec);
            if sec == "s1_spec" {
                assert!(val["spec"]["tunableParams"].as_array().unwrap().len() == 4);
            } else {
                let code = val["code"].as_str().unwrap();
                assert!(!code.trim().is_empty(), "section {sec} was empty");
            }
        }
    }
}
