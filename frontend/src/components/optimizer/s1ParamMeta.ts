import { StrategyId, StrategyName } from "@/constants/strategies";

export interface S1ParamMetaItem {
  key: string;
  label: string;
  unit: string;
  tunable: boolean;
}

export const S1_ALL_PARAM_META: S1ParamMetaItem[] = [
  // 可优化 4 维白名单
  { key: "dc_entry_period", label: "突破入场周期", unit: "根", tunable: true },
  { key: "adx_threshold", label: "ADX 过滤阈值", unit: "", tunable: true },
  { key: "init_sl_atr_mult", label: "初始止损 ATR 倍数", unit: "ATR", tunable: true },
  { key: "trailing_atr_mult", label: "追踪止盈 ATR 倍数", unit: "ATR", tunable: true },
  // 锁死 11 维底座参数
  { key: "ema_period", label: "EMA 趋势周期", unit: "根", tunable: false },
  { key: "dc_exit_period", label: "通道追踪周期", unit: "根", tunable: false },
  { key: "atr_period", label: "ATR 周期", unit: "根", tunable: false },
  { key: "adx_period", label: "ADX 周期", unit: "根", tunable: false },
  { key: "vol_ma_period", label: "量能均线周期", unit: "根", tunable: false },
  { key: "vol_multiplier", label: "放量倍数", unit: "x", tunable: false },
  { key: "max_stretch_atr", label: "最大偏离 EMA", unit: "ATR", tunable: false },
  { key: "min_sl_pct", label: "最小止损距离", unit: "%", tunable: false },
  { key: "max_sl_pct", label: "最大止损距离", unit: "%", tunable: false },
  { key: "breakeven_r", label: "保本触发盈亏比", unit: "R", tunable: false },
  { key: "cooldown_hours", label: "止损冷却时长", unit: "h", tunable: false },
];

export const S1_PARAM_META_MAP: Record<string, S1ParamMetaItem> = Object.fromEntries(
  S1_ALL_PARAM_META.map((item) => [item.key, item])
);

export function formatS1ParamValue(val: number | undefined, unit: string): string {
  if (val === undefined || val === null || !Number.isFinite(Number(val))) return "--";
  return unit ? `${val}${unit === "根" || unit === "h" ? ` ${unit}` : unit}` : String(val);
}

export const STRATEGY_SWITCH_LABELS: Record<string, { label: string; note?: string }> = {
  [StrategyId.S1_TREND_BREAKOUT]: { label: StrategyName.S1_TREND_BREAKOUT },
  s1_enable_short: { label: "顺势突破追踪 · 允许做空" },
  [StrategyId.S2A_SQUEEZE_LONG]: { label: StrategyName.S2A_SQUEEZE_LONG, note: "仅实盘/模拟盘扫描" },
  [StrategyId.S2B_EXHAUSTION_SHORT]: { label: StrategyName.S2B_EXHAUSTION_SHORT, note: "仅实盘/模拟盘扫描" },
};

export const RUNTIME_RISK_META: Array<{
  key: string;
  label: string;
  format: (v: number) => string;
}> = [
  { key: "paper_initial_usdt", label: "模拟初始资金", format: (v) => `${v} USDT` },
  { key: "leverage", label: "配置杠杆", format: (v) => `${v}x` },
  { key: "risk_per_trade_pct", label: "单笔风险占比", format: (v) => `${v}%` },
  {
    key: "max_notional_equity_ratio",
    label: "最大名义敞口比",
    format: (v) => `${(v * 100).toFixed(0)}%`,
  },
  { key: "max_concurrent_positions", label: "最大并发持仓数", format: (v) => `${v}` },
  { key: "daily_max_loss_pct", label: "单日最大亏损", format: (v) => `${v}%` },
  { key: "max_drawdown_pct", label: "账户最大回撤红线", format: (v) => `${v}%` },
  { key: "fee_rate", label: "当前配置手续费率", format: (v) => `${(v * 100).toFixed(3)}%` },
  { key: "slippage_rate", label: "当前配置滑点率", format: (v) => `${(v * 100).toFixed(3)}%` },
];
