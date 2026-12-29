export enum StrategyId {
  S1_TREND_BREAKOUT = "s1_donchian",
  S2_CAPITAL_FLOW = "s2_oi_funding",
  S2_BOTH = "s2_both",
  S2A_SQUEEZE_LONG = "s2a_squeeze_long",
  S2B_EXHAUSTION_SHORT = "s2b_exhaustion_short",
}

export enum StrategyName {
  S1_TREND_BREAKOUT = "顺势突破追踪",
  S2_CAPITAL_FLOW = "主力资金异动",
  S2A_SQUEEZE_LONG = "主力资金异动 · 轧空做多",
  S2B_EXHAUSTION_SHORT = "主力资金异动 · 撤退做空",
  MANUAL = "手动交易",
  EXCHANGE = "交易所成交",
}

export const STRATEGY_DISPLAY_NAME: Record<string, string> = {
  [StrategyId.S1_TREND_BREAKOUT]: StrategyName.S1_TREND_BREAKOUT,
  [StrategyId.S2_CAPITAL_FLOW]: StrategyName.S2_CAPITAL_FLOW,
  [StrategyId.S2_BOTH]: StrategyName.S2_CAPITAL_FLOW,
  [StrategyId.S2A_SQUEEZE_LONG]: StrategyName.S2A_SQUEEZE_LONG,
  [StrategyId.S2B_EXHAUSTION_SHORT]: StrategyName.S2B_EXHAUSTION_SHORT,
  manual: StrategyName.MANUAL,
  exchange: StrategyName.EXCHANGE,
};

export function getStrategyDisplayName(
  strategy: string | null | undefined,
  fallback?: string
): string {
  if (!strategy) return fallback ?? StrategyName.MANUAL;
  return STRATEGY_DISPLAY_NAME[strategy] ?? fallback ?? strategy;
}
