import type { UTCTimestamp } from "lightweight-charts";
import type { KLineBar } from "@/types/market";

export interface LineDatum {
  time: UTCTimestamp;
  value: number;
}

export interface HistogramDatum {
  time: UTCTimestamp;
  value: number;
  color: string;
}

export function toUtcSec(tsMs: number): UTCTimestamp {
  return Math.floor(tsMs / 1000) as UTCTimestamp;
}

export function calcSMA(bars: KLineBar[], period: number): LineDatum[] {
  const out: LineDatum[] = [];
  if (period < 1 || bars.length < period) return out;
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].close;
    if (i >= period) sum -= bars[i - period].close;
    if (i >= period - 1) {
      out.push({ time: toUtcSec(bars[i].ts), value: sum / period });
    }
  }
  return out;
}

export function calcEMA(bars: KLineBar[], period: number): LineDatum[] {
  const out: LineDatum[] = [];
  if (period < 1 || bars.length < period) return out;
  let sma = 0;
  for (let i = 0; i < period; i++) sma += bars[i].close;
  let prev = sma / period;
  const k = 2 / (period + 1);
  out.push({ time: toUtcSec(bars[period - 1].ts), value: prev });
  for (let i = period; i < bars.length; i++) {
    const curr = bars[i].close * k + prev * (1 - k);
    out.push({ time: toUtcSec(bars[i].ts), value: curr });
    prev = curr;
  }
  return out;
}

export function calcBollingerBands(
  bars: KLineBar[],
  period: number = 20,
  stdMult: number = 2
): { upper: LineDatum[]; middle: LineDatum[]; lower: LineDatum[] } {
  const upper: LineDatum[] = [];
  const middle: LineDatum[] = [];
  const lower: LineDatum[] = [];
  if (bars.length < period) return { upper, middle, lower };
  for (let i = period - 1; i < bars.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += bars[j].close;
    const mean = sum / period;
    let varSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const diff = bars[j].close - mean;
      varSum += diff * diff;
    }
    const std = Math.sqrt(varSum / period);
    const t = toUtcSec(bars[i].ts);
    upper.push({ time: t, value: mean + stdMult * std });
    middle.push({ time: t, value: mean });
    lower.push({ time: t, value: mean - stdMult * std });
  }
  return { upper, middle, lower };
}

export function calcDonchian(
  bars: KLineBar[],
  period: number = 20
): { high: LineDatum[]; low: LineDatum[] } {
  const high: LineDatum[] = [];
  const low: LineDatum[] = [];
  if (bars.length <= period) return { high, low };
  for (let i = period; i < bars.length; i++) {
    let maxH = -Infinity;
    let minL = Infinity;
    for (let j = i - period; j < i; j++) {
      if (bars[j].high > maxH) maxH = bars[j].high;
      if (bars[j].low < minL) minL = bars[j].low;
    }
    const t = toUtcSec(bars[i].ts);
    high.push({ time: t, value: maxH });
    low.push({ time: t, value: minL });
  }
  return { high, low };
}

export function calcMACD(
  bars: KLineBar[],
  fast: number = 12,
  slow: number = 26,
  signal: number = 9
): { dif: LineDatum[]; dea: LineDatum[]; hist: HistogramDatum[] } {
  const fastEma = calcEMA(bars, fast);
  const slowEma = calcEMA(bars, slow);
  const fastMap = new Map<number, number>();
  for (const item of fastEma) fastMap.set(item.time, item.value);

  const dif: LineDatum[] = [];
  for (const item of slowEma) {
    const fVal = fastMap.get(item.time);
    if (fVal !== undefined) {
      dif.push({ time: item.time, value: fVal - item.value });
    }
  }
  const dea: LineDatum[] = [];
  const hist: HistogramDatum[] = [];
  if (dif.length < signal) return { dif, dea, hist };

  let sum = 0;
  for (let i = 0; i < signal; i++) sum += dif[i].value;
  let prevDea = sum / signal;
  const k = 2 / (signal + 1);
  for (let i = signal - 1; i < dif.length; i++) {
    const currDea = i === signal - 1 ? prevDea : dif[i].value * k + prevDea * (1 - k);
    const h = (dif[i].value - currDea) * 2;
    dea.push({ time: dif[i].time, value: currDea });
    hist.push({
      time: dif[i].time,
      value: h,
      color: h >= 0 ? "rgba(14, 203, 129, 0.72)" : "rgba(246, 70, 93, 0.72)",
    });
    prevDea = currDea;
  }
  return { dif, dea, hist };
}

export interface EmaLiveState {
  prevValue: number;
  lastTime: UTCTimestamp;
  lastValue: number;
}

export interface MacdLiveState {
  fast: EmaLiveState;
  slow: EmaLiveState;
  dea: EmaLiveState;
}

const MACD_POS_COLOR = "rgba(14, 203, 129, 0.72)";
const MACD_NEG_COLOR = "rgba(246, 70, 93, 0.72)";

export function calcSMATail(bars: KLineBar[], period: number): LineDatum | null {
  if (period < 1 || bars.length < period) return null;
  let sum = 0;
  for (let i = bars.length - period; i < bars.length; i++) {
    sum += bars[i].close;
  }
  return { time: toUtcSec(bars[bars.length - 1].ts), value: sum / period };
}

export function calcBollingerTail(
  bars: KLineBar[],
  period: number = 20,
  stdMult: number = 2
): { upper: LineDatum; middle: LineDatum; lower: LineDatum } | null {
  if (period < 1 || bars.length < period) return null;
  const start = bars.length - period;
  let sum = 0;
  for (let i = start; i < bars.length; i++) sum += bars[i].close;
  const mean = sum / period;
  let varSum = 0;
  for (let i = start; i < bars.length; i++) {
    const diff = bars[i].close - mean;
    varSum += diff * diff;
  }
  const std = Math.sqrt(varSum / period);
  const t = toUtcSec(bars[bars.length - 1].ts);
  return {
    upper: { time: t, value: mean + stdMult * std },
    middle: { time: t, value: mean },
    lower: { time: t, value: mean - stdMult * std },
  };
}

export function calcDonchianTail(
  bars: KLineBar[],
  period: number = 20
): { high: LineDatum; low: LineDatum } | null {
  if (period < 1 || bars.length <= period) return null;
  const end = bars.length - 1;
  const start = end - period;
  let maxH = -Infinity;
  let minL = Infinity;
  for (let i = start; i < end; i++) {
    if (bars[i].high > maxH) maxH = bars[i].high;
    if (bars[i].low < minL) minL = bars[i].low;
  }
  const t = toUtcSec(bars[end].ts);
  return {
    high: { time: t, value: maxH },
    low: { time: t, value: minL },
  };
}

export function calcEMAWithState(
  bars: KLineBar[],
  period: number
): { data: LineDatum[]; state: EmaLiveState | null } {
  const data = calcEMA(bars, period);
  if (data.length < 2) {
    return { data, state: null };
  }
  const prev = data[data.length - 2];
  const last = data[data.length - 1];
  return {
    data,
    state: {
      prevValue: prev.value,
      lastTime: last.time,
      lastValue: last.value,
    },
  };
}

export function stepEmaState(
  state: EmaLiveState,
  time: UTCTimestamp,
  value: number,
  period: number
): LineDatum {
  const k = 2 / (period + 1);
  if (time > state.lastTime) {
    state.prevValue = state.lastValue;
    state.lastTime = time;
  }
  const next = value * k + state.prevValue * (1 - k);
  state.lastValue = next;
  return { time, value: next };
}

export function calcMACDWithState(
  bars: KLineBar[],
  fast: number = 12,
  slow: number = 26,
  signal: number = 9
): {
  dif: LineDatum[];
  dea: LineDatum[];
  hist: HistogramDatum[];
  state: MacdLiveState | null;
} {
  const fastRes = calcEMAWithState(bars, fast);
  const slowRes = calcEMAWithState(bars, slow);
  const fastMap = new Map<number, number>();
  for (const item of fastRes.data) fastMap.set(item.time, item.value);

  const dif: LineDatum[] = [];
  for (const item of slowRes.data) {
    const fVal = fastMap.get(item.time);
    if (fVal !== undefined) {
      dif.push({ time: item.time, value: fVal - item.value });
    }
  }
  const dea: LineDatum[] = [];
  const hist: HistogramDatum[] = [];
  if (dif.length < signal) return { dif, dea, hist, state: null };

  let sum = 0;
  for (let i = 0; i < signal; i++) sum += dif[i].value;
  let prevDea = sum / signal;
  const k = 2 / (signal + 1);
  for (let i = signal - 1; i < dif.length; i++) {
    const currDea = i === signal - 1 ? prevDea : dif[i].value * k + prevDea * (1 - k);
    const h = (dif[i].value - currDea) * 2;
    dea.push({ time: dif[i].time, value: currDea });
    hist.push({
      time: dif[i].time,
      value: h,
      color: h >= 0 ? MACD_POS_COLOR : MACD_NEG_COLOR,
    });
    prevDea = currDea;
  }

  const state: MacdLiveState | null =
    fastRes.state && slowRes.state && dea.length >= 2
      ? {
          fast: fastRes.state,
          slow: slowRes.state,
          dea: {
            prevValue: dea[dea.length - 2].value,
            lastTime: dea[dea.length - 1].time,
            lastValue: dea[dea.length - 1].value,
          },
        }
      : null;

  return { dif, dea, hist, state };
}

export function stepMacdState(
  state: MacdLiveState,
  time: UTCTimestamp,
  close: number,
  fast: number = 12,
  slow: number = 26,
  signal: number = 9
): { dif: LineDatum; dea: LineDatum; hist: HistogramDatum } {
  const f = stepEmaState(state.fast, time, close, fast);
  const s = stepEmaState(state.slow, time, close, slow);
  const difVal = f.value - s.value;
  const d = stepEmaState(state.dea, time, difVal, signal);
  const h = (difVal - d.value) * 2;
  return {
    dif: { time, value: difVal },
    dea: d,
    hist: {
      time,
      value: h,
      color: h >= 0 ? MACD_POS_COLOR : MACD_NEG_COLOR,
    },
  };
}
