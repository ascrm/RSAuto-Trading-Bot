import type { OptimizerMetrics } from "@/types/optimizer";
import { formatFullTime, formatPct } from "@/utils/format";

export const isNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

export const shortDate = (ts: number) =>
  ts > 0 ? formatFullTime(ts).slice(0, 10) : "--";

export const SESSION_STATUS_META: Record<
  string,
  { label: string; variant: "default" | "up" | "down" | "warn" }
> = {
  RUNNING: { label: "运行中", variant: "default" },
  GATE_PASSED: { label: "门禁通过", variant: "up" },
  GATE_FAILED: { label: "门禁未通过", variant: "down" },
  PROMOTED: { label: "盲测通过 · 已签发", variant: "up" },
  HOLDOUT_FAILED: { label: "盲测淘汰", variant: "down" },
  CANCELED: { label: "已取消", variant: "warn" },
  FAILED: { label: "运行失败", variant: "down" },
};

export const SIDE_LABEL: Record<string, string> = {
  LONG: "做多",
  SHORT: "做空",
};

export const REGIME_LABEL: Record<string, string> = {
  UPTREND: "单边上涨",
  DOWNTREND: "单边下跌",
  SIDEWAYS: "横盘震荡",
};

export const PARAM_META: Array<{ key: string; label: string }> = [
  { key: "dc_entry_period", label: "DC入场周期" },
  { key: "adx_threshold", label: "ADX阈值" },
  { key: "init_sl_atr_mult", label: "初始止损(ATR)" },
  { key: "trailing_atr_mult", label: "追踪止盈(ATR)" },
];

export const METRIC_COMPARE_ROWS: Array<{
  key: keyof OptimizerMetrics;
  label: string;
  format: (v: number | undefined) => string;
}> = [
  { key: "totalReturnPct", label: "总收益率", format: (v) => (isNum(v) ? formatPct(v) : "--") },
  { key: "annualizedReturnPct", label: "年化收益率", format: (v) => (isNum(v) ? formatPct(v) : "--") },
  { key: "calmarRatio", label: "卡尔玛比 (Calmar)", format: (v) => (isNum(v) ? v.toFixed(3) : "--") },
  { key: "sharpeRatio", label: "夏普比 (Sharpe)", format: (v) => (isNum(v) ? v.toFixed(3) : "--") },
  { key: "sortinoRatio", label: "索提诺比 (Sortino)", format: (v) => (isNum(v) ? v.toFixed(3) : "--") },
  { key: "maxDrawdownPct", label: "最大回撤", format: (v) => (isNum(v) ? `${v.toFixed(2)}%` : "--") },
  { key: "winRatePct", label: "胜率", format: (v) => (isNum(v) ? `${v.toFixed(2)}%` : "--") },
  { key: "payoffRatio", label: "盈亏比 (Payoff)", format: (v) => (isNum(v) ? v.toFixed(3) : "--") },
  { key: "profitFactor", label: "Profit Factor", format: (v) => (isNum(v) ? v.toFixed(3) : "--") },
  { key: "expectancyR", label: "单笔期望 R", format: (v) => (isNum(v) ? `${v.toFixed(4)}R` : "--") },
  { key: "stdR", label: "R 标准差", format: (v) => (isNum(v) ? v.toFixed(4) : "--") },
  { key: "tStat", label: "期望 t 检验", format: (v) => (isNum(v) ? `t=${v.toFixed(3)}` : "--") },
  { key: "closedTrades", label: "成交笔数", format: (v) => (isNum(v) ? `${v} 笔` : "--") },
  { key: "maxConsecutiveLosses", label: "最大连亏", format: (v) => (isNum(v) ? `${v} 笔` : "--") },
  { key: "initialUsdt", label: "初始资金", format: (v) => (isNum(v) ? `${v.toFixed(2)} USDT` : "--") },
  { key: "finalEquity", label: "期末净值", format: (v) => (isNum(v) ? `${v.toFixed(2)} USDT` : "--") },
];
