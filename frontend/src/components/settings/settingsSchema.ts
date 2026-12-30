import { Bell, KeyRound, ShieldAlert } from "lucide-react";
import { z } from "zod";
import type { SettingsResponse } from "@/types/ledger";
import { toDec } from "@/utils/math";

export type SectionId = "account" | "strategy_risk" | "notify";

export const settingsSchema = z.object({
  mode: z.enum(["PAPER", "TESTNET", "LIVE"]),
  confirmLiveText: z.string(),
  proxy: z.string(),
  apiKey: z.string(),
  apiSecret: z.string(),
  testnetApiKey: z.string(),
  testnetApiSecret: z.string(),
  notifyWebhookUrl: z.string(),
  optLlmBaseUrl: z.string(),
  optLlmApiKey: z.string(),
  optLlmModel: z.string(),
  optLlmTimeoutSec: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .int("须为整数")
    .min(10, "超时范围 10–300 秒")
    .max(300, "超时范围 10–300 秒"),
  paper_initial_usdt: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(10, "模拟盘初始本金至少 10 USDT"),
  leverage: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .int("杠杆须为整数")
    .min(1, "杠杆范围 1–10x")
    .max(10, "杠杆范围 1–10x"),
  risk_per_trade_pct: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(0.2, "单笔风险比例范围 0.2–10%")
    .max(10, "单笔风险比例范围 0.2–10%"),
  max_notional_equity_ratio: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(0.1, "仓位/净值比范围 0.1–3")
    .max(3, "仓位/净值比范围 0.1–3"),
  max_concurrent_positions: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .int("须为整数")
    .min(1, "持仓数范围 1–10")
    .max(10, "持仓数范围 1–10"),
  daily_max_loss_pct: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(1, "单日最大亏损范围 1–30%")
    .max(30, "单日最大亏损范围 1–30%"),
  max_drawdown_pct: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(5, "最大回撤急停范围 5–60%")
    .max(60, "最大回撤急停范围 5–60%"),
  max_single_order_usdt: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(10, "单笔名义上限至少 10 USDT"),
  fat_finger_confirm_usdt: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(0, "胖手指阈值不能为负数"),
  fee_rate_pct: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(0, "手续费率范围 0–2%")
    .max(2, "手续费率范围 0–2%"),
  slippage_rate_pct: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(0, "滑点率范围 0–2%")
    .max(2, "滑点率范围 0–2%"),
  enable_s1_donchian: z.boolean(),
  s1_enable_short: z.boolean(),
  s1_min_quote_volume_m: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(0, "成交额不能为负数"),
  enable_s2a_squeeze_long: z.boolean(),
  enable_s2b_exhaustion_short: z.boolean(),
  s2_min_quote_volume_m: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .min(0, "成交额不能为负数"),
  include_watchlist_in_scan: z.boolean(),
  s1_pool_text: z.string(),
  poll_interval_sec: z.coerce
    .number({ invalid_type_error: "请输入数字" })
    .int("须为整数")
    .min(10, "扫描间隔范围 10–300 秒")
    .max(300, "扫描间隔范围 10–300 秒"),
  notify_on_fill: z.boolean(),
  notify_on_stop_loss: z.boolean(),
  notify_on_disconnect: z.boolean(),
  notify_on_error: z.boolean(),
  notify_sound: z.boolean(),
});

export type SettingsFormValues = z.infer<typeof settingsSchema>;

export const FIELD_SECTION_MAP: Partial<Record<keyof SettingsFormValues, SectionId>> = {
  mode: "account",
  confirmLiveText: "account",
  proxy: "account",
  apiKey: "account",
  apiSecret: "account",
  testnetApiKey: "account",
  testnetApiSecret: "account",
  optLlmBaseUrl: "account",
  optLlmApiKey: "account",
  optLlmModel: "account",
  optLlmTimeoutSec: "account",
  notifyWebhookUrl: "notify",
};

export const ADVANCED_STRATEGY_FIELDS: Array<keyof SettingsFormValues> = [
  "paper_initial_usdt",
  "max_notional_equity_ratio",
  "max_single_order_usdt",
  "fee_rate_pct",
  "slippage_rate_pct",
  "s1_min_quote_volume_m",
  "s2_min_quote_volume_m",
  "poll_interval_sec",
  "s1_pool_text",
];

export const NAV_ITEMS: Array<{
  id: SectionId;
  label: string;
  subtitle: string;
  icon: typeof KeyRound;
}> = [
  {
    id: "account",
    label: "账户与连接",
    subtitle: "密钥与代理均以脱敏占位符回显；留空或未修改时保存将保留原值。",
    icon: KeyRound,
  },
  {
    id: "strategy_risk",
    label: "策略与风控",
    subtitle: "配置交易策略开关、核心风控红线及底层扫描模拟参数。",
    icon: ShieldAlert,
  },
  {
    id: "notify",
    label: "告警通知",
    subtitle: "配置告警 Webhook 推送地址与各类事件提醒开关。",
    icon: Bell,
  },
];

export const DEFAULT_SETTINGS_VALUES: SettingsFormValues = {
  mode: "PAPER",
  confirmLiveText: "",
  proxy: "",
  apiKey: "",
  apiSecret: "",
  testnetApiKey: "",
  testnetApiSecret: "",
  notifyWebhookUrl: "",
  optLlmBaseUrl: "",
  optLlmApiKey: "",
  optLlmModel: "deepseek-chat",
  optLlmTimeoutSec: 90,
  paper_initial_usdt: 500,
  leverage: 3,
  risk_per_trade_pct: 2,
  max_notional_equity_ratio: 0.8,
  max_concurrent_positions: 3,
  daily_max_loss_pct: 6,
  max_drawdown_pct: 20,
  max_single_order_usdt: 500,
  fat_finger_confirm_usdt: 200,
  fee_rate_pct: 0.05,
  slippage_rate_pct: 0.08,
  enable_s1_donchian: true,
  s1_enable_short: true,
  s1_min_quote_volume_m: 100,
  enable_s2a_squeeze_long: true,
  enable_s2b_exhaustion_short: true,
  s2_min_quote_volume_m: 30,
  include_watchlist_in_scan: true,
  s1_pool_text: "BTCUSDT,ETHUSDT,SOLUSDT",
  poll_interval_sec: 30,
  notify_on_fill: true,
  notify_on_stop_loss: true,
  notify_on_disconnect: true,
  notify_on_error: true,
  notify_sound: false,
};

export function secretToSend(raw: string): string | undefined {
  const val = raw.trim();
  if (!val || val.includes("****")) return undefined;
  return val;
}

export function buildFormValues(data: SettingsResponse): SettingsFormValues {
  const c = data.config;
  return {
    mode: data.mode,
    confirmLiveText: "",
    proxy: data.proxy,
    apiKey: data.apiKeyMasked,
    apiSecret: data.apiSecretMasked,
    testnetApiKey: data.testnetApiKeyMasked,
    testnetApiSecret: data.testnetApiSecretMasked,
    notifyWebhookUrl: data.notifyWebhookUrlMasked,
    optLlmBaseUrl: data.optLlmBaseUrl ?? "",
    optLlmApiKey: data.optLlmApiKeyMasked ?? "",
    optLlmModel: data.optLlmModel ?? "deepseek-chat",
    optLlmTimeoutSec: data.optLlmTimeoutSec ?? 90,
    paper_initial_usdt: c.paper_initial_usdt,
    leverage: c.leverage,
    risk_per_trade_pct: c.risk_per_trade_pct,
    max_notional_equity_ratio: c.max_notional_equity_ratio,
    max_concurrent_positions: c.max_concurrent_positions,
    daily_max_loss_pct: c.daily_max_loss_pct,
    max_drawdown_pct: c.max_drawdown_pct,
    max_single_order_usdt: c.max_single_order_usdt,
    fat_finger_confirm_usdt: c.fat_finger_confirm_usdt,
    fee_rate_pct: Number(toDec(c.fee_rate).mul(100).toFixed(4)),
    slippage_rate_pct: Number(toDec(c.slippage_rate).mul(100).toFixed(4)),
    enable_s1_donchian: c.enable_s1_donchian,
    s1_enable_short: c.s1_enable_short,
    s1_min_quote_volume_m: Number(toDec(c.s1_min_quote_volume).div(1_000_000).toFixed(2)),
    enable_s2a_squeeze_long: c.enable_s2a_squeeze_long,
    enable_s2b_exhaustion_short: c.enable_s2b_exhaustion_short,
    s2_min_quote_volume_m: Number(toDec(c.s2_min_quote_volume).div(1_000_000).toFixed(2)),
    include_watchlist_in_scan: c.include_watchlist_in_scan,
    s1_pool_text: (c.s1_pool ?? []).join(","),
    poll_interval_sec: c.poll_interval_sec,
    notify_on_fill: c.notify_on_fill,
    notify_on_stop_loss: c.notify_on_stop_loss,
    notify_on_disconnect: c.notify_on_disconnect,
    notify_on_error: c.notify_on_error,
    notify_sound: c.notify_sound,
  };
}
