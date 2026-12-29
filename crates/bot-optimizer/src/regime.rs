use bot_core::indicators::{calc_adx, calc_ema};
use bot_domain::dto::KLineBar;

pub const REGIME_UPTREND: &str = "UPTREND";
pub const REGIME_DOWNTREND: &str = "DOWNTREND";
pub const REGIME_SIDEWAYS: &str = "SIDEWAYS";

pub fn label_bar_regimes(
    candles: &[KLineBar],
    ema_period: usize,
    adx_period: usize,
    adx_trend_cutoff: f64,
) -> Vec<String> {
    let closes: Vec<f64> = candles.iter().map(|b| b.close).collect();
    let ema = calc_ema(&closes, ema_period);
    let adx = calc_adx(candles, adx_period);
    let mut labels = Vec::with_capacity(candles.len());
    for (i, bar) in candles.iter().enumerate() {
        let label = match (ema.get(i).copied().flatten(), adx.get(i).copied().flatten()) {
            (Some(e), Some(a)) if a >= adx_trend_cutoff => {
                let c = bar.close;
                if c > e {
                    REGIME_UPTREND
                } else if c < e {
                    REGIME_DOWNTREND
                } else {
                    REGIME_SIDEWAYS
                }
            }
            _ => REGIME_SIDEWAYS,
        };
        labels.push(label.to_string());
    }
    labels
}
