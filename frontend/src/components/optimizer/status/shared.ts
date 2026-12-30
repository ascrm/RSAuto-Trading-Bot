export const DRIFT_LEVEL_META: Record<
  string,
  { label: string; variant: "up" | "warn" | "down" }
> = {
  NORMAL: { label: "L0 正常", variant: "up" },
  WARN: { label: "L1 预警", variant: "warn" },
  REDUCED_RISK: { label: "L2 降仓 0.5x", variant: "warn" },
  PAUSED: { label: "L3 已停策略", variant: "down" },
};

export const PROFILE_STATUS_META: Record<
  string,
  { label: string; variant: "up" | "down" | "default" | "muted" }
> = {
  ACTIVE: { label: "生效中", variant: "up" },
  CANDIDATE: { label: "候选待激活", variant: "default" },
  TAMPERED: { label: "校验异常", variant: "down" },
  RETIRED: { label: "已归档", variant: "muted" },
};

export const RISK_LABEL_MAP: Record<string, string> = {
  leverage: "杠杆上限",
  marginType: "保证金模式",
  maxRiskPerTradePct: "单笔风险上限",
  maxNotionalEquityRatio: "最大名义敞口比",
  maxConcurrentPositions: "最大并发持仓数",
  dailyMaxLossPct: "单日最大亏损",
  maxDrawdownPct: "账户最大回撤红线",
  minFeeRate: "手续费下界",
  minSlippageRate: "滑点下界",
  shortFundingBlockRate: "做空资金费拦截线",
  executionModel: "撮合时序模型",
  warmupBars: "预热 K 线数",
};

export function formatRiskValue(key: string, val: string | number): string {
  if (key === "leverage") return `${val}x`;
  if (key === "marginType") return val === "ISOLATED" ? "逐仓" : String(val);
  if (key === "executionModel") return val === "NEXT_BAR_OPEN" ? "次根开盘成交" : String(val);
  if (key === "warmupBars") return `${val} 根`;
  if (typeof val === "number") {
    if (key.endsWith("Pct")) return `${val}%`;
    if (
      key === "minFeeRate" ||
      key === "minSlippageRate" ||
      key === "shortFundingBlockRate"
    ) {
      return `${(val * 100).toFixed(2)}%`;
    }
    if (key === "maxNotionalEquityRatio") return `${(val * 100).toFixed(0)}%`;
  }
  return String(val);
}

export type HealthTone = "up" | "warn" | "down" | "neutral";

export const HEALTH_TEXT_CLASS: Record<HealthTone, string> = {
  up: "text-up",
  warn: "text-warn",
  down: "text-down",
  neutral: "text-ink",
};

export const HEALTH_BAR_CLASS: Record<HealthTone, string> = {
  up: "bg-up",
  warn: "bg-warn",
  down: "bg-down",
  neutral: "bg-accent",
};
