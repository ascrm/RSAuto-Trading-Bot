import Decimal from "decimal.js";

export type NumericInput = number | string | Decimal | null | undefined;

export function toDec(value: NumericInput, fallback: string = "0"): Decimal {
  if (value instanceof Decimal) {
    return value.isFinite() ? value : new Decimal(fallback);
  }
  if (value === null || value === undefined || value === "") {
    return new Decimal(fallback);
  }
  try {
    const parsed = new Decimal(value);
    return parsed.isFinite() ? parsed : new Decimal(fallback);
  } catch {
    return new Decimal(fallback);
  }
}

export function calcNotional(price: NumericInput, qty: NumericInput): Decimal {
  return toDec(price).mul(toDec(qty));
}

export function calcMargin(notional: NumericInput, leverage: NumericInput): Decimal {
  const lev = Decimal.max(new Decimal(1), toDec(leverage, "1"));
  return toDec(notional).div(lev);
}

export function calcFee(notional: NumericInput, feeRate: NumericInput = "0.0005"): Decimal {
  return toDec(notional).mul(toDec(feeRate));
}

export function calcUnrealizedPnl(
  side: "LONG" | "SHORT",
  entryPrice: NumericInput,
  markPrice: NumericInput,
  qty: NumericInput
): Decimal {
  const entry = toDec(entryPrice);
  const mark = toDec(markPrice);
  const q = toDec(qty);
  return side === "LONG" ? mark.minus(entry).mul(q) : entry.minus(mark).mul(q);
}

export function calcRoePct(unrealizedPnl: NumericInput, margin: NumericInput): Decimal {
  const m = toDec(margin);
  if (m.lte(0)) return new Decimal(0);
  return toDec(unrealizedPnl).div(m).mul(100);
}

export function calcRiskRewardRatio(
  side: "LONG" | "SHORT",
  entryPrice: NumericInput,
  tpPrice: NumericInput,
  slPrice: NumericInput
): Decimal | null {
  const entry = toDec(entryPrice);
  const tp = toDec(tpPrice);
  const sl = toDec(slPrice);
  if (entry.lte(0) || tp.lte(0) || sl.lte(0)) return null;
  const reward = side === "LONG" ? tp.minus(entry) : entry.minus(tp);
  const risk = side === "LONG" ? entry.minus(sl) : sl.minus(entry);
  if (reward.lte(0) || risk.lte(0)) return null;
  return reward.div(risk);
}

export function calcOrderQuantityFromPercent(
  availableUsdt: NumericInput,
  percent: NumericInput,
  leverage: NumericInput,
  price: NumericInput,
  feeRate: NumericInput = "0.0005"
): Decimal {
  const px = toDec(price);
  if (px.lte(0)) return new Decimal(0);
  const lev = Decimal.max(new Decimal(1), toDec(leverage, "1"));
  const pct = Decimal.min(new Decimal(100), Decimal.max(new Decimal(0), toDec(percent)));
  const budget = toDec(availableUsdt).mul(pct).div(100);
  const denom = new Decimal(1).div(lev).plus(toDec(feeRate));
  if (denom.lte(0)) return new Decimal(0);
  const maxNotional = budget.div(denom);
  return maxNotional.div(px).toDecimalPlaces(4, Decimal.ROUND_DOWN);
}

export function sumDecimals(values: NumericInput[]): Decimal {
  return values.reduce<Decimal>((acc, v) => acc.plus(toDec(v)), new Decimal(0));
}
