use bot_domain::dto::KLineBar;
use std::collections::VecDeque;

#[derive(Debug, Clone, Default)]
pub struct ChartIndicators {
    pub ema200: Vec<Option<f64>>,
    pub dc20_high: Vec<Option<f64>>,
    pub dc20_low: Vec<Option<f64>>,
    pub dc10_high: Vec<Option<f64>>,
    pub dc10_low: Vec<Option<f64>>,
    pub atr14: Vec<Option<f64>>,
    pub adx14: Vec<Option<f64>>,
    pub vol_ma20: Vec<Option<f64>>,
}

pub fn calc_ema(closes: &[f64], period: usize) -> Vec<Option<f64>> {
    let n = closes.len();
    let mut out = vec![None; n];
    if period == 0 || n < period {
        return out;
    }
    let seed: f64 = closes[..period].iter().sum::<f64>() / period as f64;
    out[period - 1] = Some(seed);
    let k = 2.0 / (period as f64 + 1.0);
    let mut prev = seed;
    for i in period..n {
        let cur = closes[i] * k + prev * (1.0 - k);
        out[i] = Some(cur);
        prev = cur;
    }
    out
}

pub fn calc_atr(candles: &[KLineBar], period: usize) -> Vec<Option<f64>> {
    let n = candles.len();
    let mut out = vec![None; n];
    if period == 0 || n < period {
        return out;
    }
    let mut tr = Vec::with_capacity(n);
    for i in 0..n {
        let h = candles[i].high;
        let l = candles[i].low;
        if i == 0 {
            tr.push((h - l).max(0.0));
        } else {
            let pc = candles[i - 1].close;
            tr.push((h - l).max((h - pc).abs()).max((l - pc).abs()));
        }
    }
    let seed: f64 = tr[..period].iter().sum::<f64>() / period as f64;
    out[period - 1] = Some(seed);
    let p_f = period as f64;
    let mut prev = seed;
    for i in period..n {
        let cur = (prev * (p_f - 1.0) + tr[i]) / p_f;
        out[i] = Some(cur);
        prev = cur;
    }
    out
}

pub fn calc_adx(candles: &[KLineBar], period: usize) -> Vec<Option<f64>> {
    let n = candles.len();
    let mut out = vec![None; n];
    if period < 2 || n < period * 2 {
        return out;
    }
    let mut tr = vec![0.0; n];
    let mut plus_dm = vec![0.0; n];
    let mut minus_dm = vec![0.0; n];

    for i in 1..n {
        let up = candles[i].high - candles[i - 1].high;
        let down = candles[i - 1].low - candles[i].low;
        if up > down && up > 0.0 {
            plus_dm[i] = up;
        }
        if down > up && down > 0.0 {
            minus_dm[i] = down;
        }
        let pc = candles[i - 1].close;
        tr[i] = (candles[i].high - candles[i].low)
            .max((candles[i].high - pc).abs())
            .max((candles[i].low - pc).abs());
    }

    let mut tr_s: f64 = tr[1..=period].iter().sum();
    let mut plus_s: f64 = plus_dm[1..=period].iter().sum();
    let mut minus_s: f64 = minus_dm[1..=period].iter().sum();
    let p_f = period as f64;

    let mut dx = vec![0.0; n];
    for i in period..n {
        if i > period {
            tr_s = tr_s - (tr_s / p_f) + tr[i];
            plus_s = plus_s - (plus_s / p_f) + plus_dm[i];
            minus_s = minus_s - (minus_s / p_f) + minus_dm[i];
        }
        let plus_di = if tr_s > 0.0 {
            100.0 * plus_s / tr_s
        } else {
            0.0
        };
        let minus_di = if tr_s > 0.0 {
            100.0 * minus_s / tr_s
        } else {
            0.0
        };
        let denom = plus_di + minus_di;
        dx[i] = if denom > 0.0 {
            100.0 * (plus_di - minus_di).abs() / denom
        } else {
            0.0
        };
    }

    let seed_idx = period * 2 - 1;
    let seed: f64 = dx[period..=seed_idx].iter().sum::<f64>() / p_f;
    out[seed_idx] = Some(seed);
    let mut prev = seed;
    for i in (seed_idx + 1)..n {
        let cur = (prev * (p_f - 1.0) + dx[i]) / p_f;
        out[i] = Some(cur);
        prev = cur;
    }
    out
}

/// O(N) monotonic deque Donchian channel strictly excluding current bar `j`.
pub fn calc_donchian(candles: &[KLineBar], period: usize) -> (Vec<Option<f64>>, Vec<Option<f64>>) {
    let n = candles.len();
    let mut high_out = vec![None; n];
    let mut low_out = vec![None; n];
    if period == 0 || n <= period {
        return (high_out, low_out);
    }

    let mut max_dq: VecDeque<usize> = VecDeque::with_capacity(period + 1);
    let mut min_dq: VecDeque<usize> = VecDeque::with_capacity(period + 1);

    for j in 0..n {
        if j >= period {
            let win_start = j - period;
            while let Some(&front) = max_dq.front() {
                if front < win_start {
                    max_dq.pop_front();
                } else {
                    break;
                }
            }
            while let Some(&front) = min_dq.front() {
                if front < win_start {
                    min_dq.pop_front();
                } else {
                    break;
                }
            }
            if let Some(&idx) = max_dq.front() {
                high_out[j] = Some(candles[idx].high);
            }
            if let Some(&idx) = min_dq.front() {
                low_out[j] = Some(candles[idx].low);
            }
        }

        let h = candles[j].high;
        while let Some(&back) = max_dq.back() {
            if candles[back].high <= h {
                max_dq.pop_back();
            } else {
                break;
            }
        }
        max_dq.push_back(j);

        let l = candles[j].low;
        while let Some(&back) = min_dq.back() {
            if candles[back].low >= l {
                min_dq.pop_back();
            } else {
                break;
            }
        }
        min_dq.push_back(j);
    }

    (high_out, low_out)
}

/// Rolling volume average strictly excluding current bar `i`.
pub fn calc_vol_ma(candles: &[KLineBar], period: usize) -> Vec<Option<f64>> {
    let n = candles.len();
    let mut out = vec![None; n];
    if period == 0 || n <= period {
        return out;
    }
    let mut sum = 0.0;
    for i in 0..n {
        if i >= period {
            out[i] = Some(sum / period as f64);
            sum -= candles[i - period].volume;
        }
        sum += candles[i].volume;
    }
    out
}

pub fn compute_chart_indicators(
    candles: &[KLineBar],
    ema_period: usize,
    dc_entry_period: usize,
    dc_exit_period: usize,
    atr_period: usize,
    adx_period: usize,
    vol_ma_period: usize,
) -> ChartIndicators {
    let closes: Vec<f64> = candles.iter().map(|b| b.close).collect();
    let (dc20_high, dc20_low) = calc_donchian(candles, dc_entry_period);
    let (dc10_high, dc10_low) = calc_donchian(candles, dc_exit_period);
    ChartIndicators {
        ema200: calc_ema(&closes, ema_period),
        dc20_high,
        dc20_low,
        dc10_high,
        dc10_low,
        atr14: calc_atr(candles, atr_period),
        adx14: calc_adx(candles, adx_period),
        vol_ma20: calc_vol_ma(candles, vol_ma_period),
    }
}
