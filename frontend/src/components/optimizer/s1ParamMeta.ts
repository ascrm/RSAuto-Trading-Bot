import { StrategyId, StrategyName } from "@/constants/strategies";

export interface S1ParamMetaItem {
  key: string;
  label: string;
  unit: string;
  tunable: boolean;
  sessionOverridable?: boolean;
}

export const S1_ALL_PARAM_META: S1ParamMetaItem[] = [
  // 可优化 4 维白名单
  { key: "dc_entry_period", label: "突破入场周期", unit: "根", tunable: true },
  { key: "adx_threshold", label: "ADX 过滤阈值", unit: "", tunable: true },
  { key: "init_sl_atr_mult", label: "初始止损 ATR 倍数", unit: "ATR", tunable: true },
  { key: "trailing_atr_mult", label: "追踪止盈 ATR 倍数", unit: "ATR", tunable: true },
  // 会话级可覆写 4 维行为参数（不进入 4 维自动搜索）
  { key: "dc_exit_period", label: "反向通道平仓周期", unit: "根", tunable: false, sessionOverridable: true },
  { key: "max_stretch_atr", label: "防追高乖离上限", unit: "ATR", tunable: false, sessionOverridable: true },
  { key: "breakeven_r", label: "保本止损触发倍数", unit: "R", tunable: false, sessionOverridable: true },
  { key: "vol_multiplier", label: "突破放量门槛", unit: "x", tunable: false, sessionOverridable: true },
  // 底层锁死 7 维固定参数
  { key: "ema_period", label: "EMA 趋势周期", unit: "根", tunable: false },
  { key: "atr_period", label: "ATR 周期", unit: "根", tunable: false },
  { key: "adx_period", label: "ADX 周期", unit: "根", tunable: false },
  { key: "vol_ma_period", label: "量能均线周期", unit: "根", tunable: false },
  { key: "min_sl_pct", label: "最小止损距离", unit: "%", tunable: false },
  { key: "max_sl_pct", label: "最大止损距离", unit: "%", tunable: false },
  { key: "cooldown_hours", label: "止损冷却时长", unit: "h", tunable: false },
];

export interface SessionOverrideFieldMeta {
  key: string;
  label: string;
  group: "risk" | "strategy";
  hint: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  isInt: boolean;
  defaultVal: number;
  allowedZero?: boolean;
  nonzeroMin?: number;
}

export const SESSION_OVERRIDE_FIELD_META: SessionOverrideFieldMeta[] = [
  {
    key: "riskPerTradePct",
    label: "单笔风险比例",
    group: "risk",
    hint: "每笔止损最多亏掉账户本金的比例；调低可显著减少撞上 20% 熔断线",
    unit: "%",
    min: 0.25,
    max: 2.0,
    step: 0.05,
    isInt: false,
    defaultVal: 2.0,
  },
  {
    key: "maxConcurrentPositions",
    label: "最大同时持仓数",
    group: "risk",
    hint: "同一时刻最多同时持有的币种仓位数；降低可减小同涨同跌回撤",
    unit: "个",
    min: 1,
    max: 3,
    step: 1,
    isInt: true,
    defaultVal: 3,
  },
  {
    key: "dc_exit_period",
    label: "反向通道平仓周期",
    group: "strategy",
    hint: "0=关闭（纯移动止损拿波段）；6~30=跌破近期反向通道提前落袋",
    unit: "根",
    min: 0,
    max: 30,
    step: 1,
    isInt: true,
    defaultVal: 0,
    allowedZero: true,
    nonzeroMin: 6,
  },
  {
    key: "max_stretch_atr",
    label: "防追高乖离上限",
    group: "strategy",
    hint: "价格偏离 EMA200 超过 N 倍波幅时不开仓；调低可减少高位接盘",
    unit: "ATR",
    min: 2.0,
    max: 8.0,
    step: 0.5,
    isInt: false,
    defaultVal: 8.0,
  },
  {
    key: "breakeven_r",
    label: "保本止损触发倍数",
    group: "strategy",
    hint: "0=关闭；浮盈达到初始风险 N 倍后移损至保本价",
    unit: "R",
    min: 0.0,
    max: 3.0,
    step: 0.25,
    isInt: false,
    defaultVal: 1.5,
    allowedZero: true,
    nonzeroMin: 0.5,
  },
  {
    key: "vol_multiplier",
    label: "突破放量门槛",
    group: "strategy",
    hint: "0=不限；突破 K 线成交量需达到近期均量的 N 倍，调低可增加成交数",
    unit: "x",
    min: 0.0,
    max: 2.5,
    step: 0.1,
    isInt: false,
    defaultVal: 1.2,
  },
];

export const SESSION_OVERRIDE_META_MAP: Record<string, SessionOverrideFieldMeta> =
  Object.fromEntries(SESSION_OVERRIDE_FIELD_META.map((item) => [item.key, item]));

export const PROMOTION_GATE_META: Array<{
  key: string;
  label: string;
  format: (v: number) => string;
}> = [
  { key: "minOosTStat1h", label: "1h OOS t 检验下限", format: (v) => `≥ ${v.toFixed(2)}` },
  { key: "minOosTStat4h", label: "4h OOS t 检验下限", format: (v) => `≥ ${v.toFixed(2)}` },
  { key: "maxOosDrawdownPct", label: "OOS 最大回撤上限", format: (v) => `≤ ${v.toFixed(1)}%` },
  { key: "minPositiveFoldRatio", label: "盈利 Fold 占比下限", format: (v) => `≥ ${(v * 100).toFixed(0)}%` },
  { key: "minPositiveSymbolRatio", label: "正收益币种占比下限", format: (v) => `≥ ${(v * 100).toFixed(0)}%` },
  { key: "minActiveSymbolRatio", label: "活跃成交币种占比", format: (v) => `≥ ${(v * 100).toFixed(0)}%` },
  { key: "maxSymbolProfitShare", label: "单币最大盈利贡献", format: (v) => `≤ ${(v * 100).toFixed(0)}%` },
  { key: "maxSymbolProfitShareSmallPool", label: "小币池单币贡献上限", format: (v) => `≤ ${(v * 100).toFixed(0)}%` },
  { key: "minDoubleSlippagePf", label: "2x 滑点压测 PF 下限", format: (v) => `≥ ${v.toFixed(2)}` },
  { key: "exTopTradesDropPct", label: "极值剔除比例", format: (v) => `${(v * 100).toFixed(0)}%（至少1笔）` },
  { key: "minExTopPf", label: "去极值压测 PF 下限", format: (v) => `≥ ${v.toFixed(2)}` },
  { key: "minWfaEfficiencyRatio", label: "WFA 样本外效率比", format: (v) => `≥ ${v.toFixed(2)}` },
  { key: "minNeighborPositiveRatio", label: "高原正期望邻域占比", format: (v) => `≥ ${(v * 100).toFixed(0)}%` },
  { key: "minNeighborMeanScore", label: "邻域平均得分", format: (v) => `> ${v.toFixed(2)}` },
  { key: "minCompositeScore", label: "高原综合分 J", format: (v) => `> ${v.toFixed(2)}` },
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
  [StrategyId.S2A_SQUEEZE_LONG]: { label: StrategyName.S2A_SQUEEZE_LONG, note: "仅实盘/模拟盘扫描" },
  [StrategyId.S2B_EXHAUSTION_SHORT]: { label: StrategyName.S2B_EXHAUSTION_SHORT, note: "仅实盘/模拟盘扫描" },
};

export const RUNTIME_RISK_META: Array<{
  key: string;
  label: string;
  format: (v: number) => string;
}> = [
  { key: "leverage", label: "配置杠杆", format: (v) => `${v}x` },
  { key: "riskPerTradePct", label: "单笔风险占比", format: (v) => `${v}%` },
  {
    key: "maxNotionalEquityRatio",
    label: "最大名义敞口比",
    format: (v) => `${(v * 100).toFixed(0)}%`,
  },
  { key: "maxConcurrentPositions", label: "最大并发持仓数", format: (v) => `${v}` },
  { key: "dailyMaxLossPct", label: "单日最大亏损", format: (v) => `${v}%` },
  { key: "maxDrawdownPct", label: "账户最大回撤红线", format: (v) => `${v}%` },
  { key: "feeRate", label: "当前配置手续费率", format: (v) => `${(v * 100).toFixed(3)}%` },
  { key: "slippageRate", label: "当前配置滑点率", format: (v) => `${(v * 100).toFixed(3)}%` },
];
