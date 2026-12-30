import { Controller, type Control, type FieldErrors } from "react-hook-form";
import { ChevronDown, ChevronRight, Lock, Unlock } from "lucide-react";
import { z } from "zod";
import {
  DEFAULT_RISK_PARAMS,
  DEFAULT_S1_PARAMS,
  mergeS1Params,
  mergeS2Params,
} from "@/components/backtest/strategyMeta";
import { StrategyName } from "@/constants/strategies";
import { NumberInput } from "@/components/ui/number-input";
import { Switch } from "@/components/ui/switch";
import { HelpTip, Tooltip } from "@/components/ui/tooltip";
import { useWatchlistStore } from "@/stores/useWatchlistStore";
import type {
  BacktestConfig,
  S1BacktestParams,
  S2BacktestParams,
} from "@/types/backtest";
import type { MarketType } from "@/types/market";
import { cn } from "@/utils/cn";
import { normalizeBinanceSymbol } from "@/utils/format";
import { toDec } from "@/utils/math";

const numField = (min: number, max: number, label: string, integer = false) => {
  let schema = z.coerce.number({ invalid_type_error: `${label}须为数字` });
  if (integer) schema = schema.int(`${label}须为整数`);
  return schema.min(min, `${label}须 ≥ ${min}`).max(max, `${label}须 ≤ ${max}`);
};

export const backtestFormSchema = z
  .object({
    strategy: z.enum(["s1_donchian", "s2_oi_funding"]),
    symbol: z.string().trim().min(3, "请从自选池中选择有效交易对"),
    market: z.enum(["futures", "spot"]),
    timeframe: z.enum(["5m", "15m", "1h", "4h", "1d"]),
    limit: z.coerce
      .number({ invalid_type_error: "请输入有效数字" })
      .int("K 线根数须为整数")
      .min(220, "K 线根数须在 220–5000 之间")
      .max(5000, "K 线根数须在 220–5000 之间"),
    days: z.coerce.number().catch(7),
    startDate: z.string().optional(),
    endDate: z.string().optional(),

    // 方向与仓位风控参数
    enableShort: z.boolean(),
    enable2a: z.boolean(),
    enable2b: z.boolean(),
    initialUsdt: z.coerce
      .number({ invalid_type_error: "请输入有效金额" })
      .min(10, "初始资金至少 10 USDT"),
    feeRatePct: numField(0, 2, "手续费率"),
    slippageRatePct: numField(0, 2, "滑点率"),
    leverage: numField(1, 10, "杠杆倍数", true),
    riskPerTradePct: numField(0.2, 10, "单笔风险"),
    maxNotionalEquityRatio: numField(0.1, 3, "单仓上限"),
    enableDrawdownGuard: z.boolean(),
    dailyMaxLossPct: numField(1, 30, "单日熔断"),
    maxDrawdownPct: numField(5, 60, "峰值熔断"),
    shortFundingBlockPct: numField(-5, 0, "费率拦截"),

    // 策略一（顺势突破追踪）完整参数（15 项）
    s1EmaPeriod: numField(20, 500, "EMA 周期", true),
    s1DcEntryPeriod: numField(5, 200, "DC 入场周期", true),
    s1DcExitPeriod: numField(0, 100, "DC 追踪周期", true),
    s1AtrPeriod: numField(5, 100, "ATR 周期", true),
    s1AdxPeriod: numField(5, 100, "ADX 周期", true),
    s1AdxThreshold: numField(0, 60, "ADX 阈值"),
    s1VolMaPeriod: numField(5, 200, "量均线周期", true),
    s1VolMultiplier: numField(0, 10, "放量倍数"),
    s1MaxStretchAtr: numField(0, 30, "最大偏离"),
    s1InitSlAtrMult: numField(0.5, 10, "初始止损倍数"),
    s1MinSlPct: numField(0.1, 10, "最小止损"),
    s1MaxSlPct: numField(0.5, 20, "最大止损"),
    s1BreakevenR: numField(0, 10, "保本触发"),
    s1TrailingAtrMult: numField(0.5, 10, "追踪回撤倍数"),
    s1CooldownHours: numField(0, 72, "止损冷却"),

    // 策略二（主力资金异动）完整参数（35 项）
    s2AtrPeriod: numField(5, 100, "ATR 周期", true),
    s2MinQuoteVolumeM: numField(0, 10000, "最小成交额"),
    s2aOi15mMinPct: numField(0, 100, "15m OI 增幅"),
    s2aOi1hMinPct: numField(0, 200, "1h OI 增幅"),
    s2aGainMinPct: numField(0, 50, "单根最小涨幅"),
    s2aGainMaxPct: numField(0.5, 100, "单根最大涨幅"),
    s2aBreakoutLookback: numField(2, 96, "突破回看根数", true),
    s2aTakerRatioMin: numField(0.1, 10, "买卖比下限"),
    s2aFundingMaxPct: numField(-1, 2, "费率上限"),
    s2aSlAtrMult: numField(0.5, 10, "止损 ATR 倍数"),
    s2aMinSlPct: numField(0.1, 10, "最小止损"),
    s2aMaxSlPct: numField(0.5, 20, "最大止损"),
    s2aTrailingActPct: numField(0, 50, "追踪激活"),
    s2aTrailingCallbackPct: numField(0.1, 20, "追踪回撤"),
    s2aOiExitDropPct: numField(0, 50, "OI 回落止盈"),
    s2aOiExitMinProfitPct: numField(0, 50, "OI 止盈最低浮盈"),
    s2aMaxHoldHours: numField(0, 168, "最长持仓"),
    s2aTimeStopMinProfitPct: numField(-10, 20, "超时最低浮盈"),
    s2bChange24hMinPct: numField(0, 300, "24h 最小涨幅"),
    s2bStallBars: numField(1, 24, "滞涨根数", true),
    s2bBreakLowLookback: numField(1, 48, "破低回看根数", true),
    s2bDropMinPct: numField(0, 50, "最小回落"),
    s2bDropMaxPct: numField(0.5, 80, "最大回落"),
    s2bOiDropMinPct: numField(0, 50, "OI 回落"),
    s2bTakerRatioMax: numField(0.05, 5, "买卖比上限"),
    s2bFundingMinPct: numField(-5, 1, "费率下限"),
    s2bSlAtrMult: numField(0.5, 10, "止损 ATR 倍数"),
    s2bMaxSlPct: numField(0.5, 20, "最大止损"),
    s2bPartialR: numField(0.5, 10, "分批止盈"),
    s2bPartialRatioPct: numField(10, 90, "分批比例"),
    s2bTrailingActPct: numField(0, 50, "追踪激活"),
    s2bTrailingCallbackPct: numField(0.1, 20, "追踪回撤"),
    s2bMaxHoldHours: numField(0, 168, "最长持仓"),
    s2bTimeStopMinProfitPct: numField(-10, 20, "超时最低浮盈"),
    s2bCooldownHours: numField(0, 168, "止损冷却"),
  })
  .superRefine((data, ctx) => {
    const wlItems = useWatchlistStore.getState().items;
    const normSym = normalizeBinanceSymbol(data.symbol);
    const effectiveMarket: MarketType =
      data.strategy === "s2_oi_funding" ? "futures" : data.market;
    const hit = wlItems.some(
      (item) =>
        normalizeBinanceSymbol(item.symbol) === normSym &&
        item.market === effectiveMarket
    );
    if (!hit) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["symbol"],
        message:
          data.strategy === "s2_oi_funding"
            ? "仅限选择自选池中的永续合约币种"
            : "仅限选择自选池中的币种，请先前往盘面添加自选",
      });
    }
    if (data.strategy === "s2_oi_funding" && !data.enable2a && !data.enable2b) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["enable2a"],
        message: "请至少开启一个交易方向",
      });
    }
    if (data.strategy === "s1_donchian") {
      if (data.timeframe === "5m") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["timeframe"],
          message: "顺势突破追踪支持 15m / 1h / 4h / 1d",
        });
      }
      if (data.s1MinSlPct >= data.s1MaxSlPct) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["s1MinSlPct"],
          message: "最小止损须小于最大止损",
        });
      }
    }
    if (data.strategy === "s2_oi_funding") {
      if (!Number.isInteger(data.days) || data.days < 2 || data.days > 180) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["days"],
          message: "回测天数须在 2–180 之间",
        });
      }
      if (data.timeframe === "1d") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["timeframe"],
          message: "主力资金异动支持 5m / 15m / 1h / 4h",
        });
      }
      if (data.s2aGainMinPct >= data.s2aGainMaxPct) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["s2aGainMinPct"],
          message: "2A 最小涨幅须小于最大涨幅",
        });
      }
      if (data.s2aMinSlPct >= data.s2aMaxSlPct) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["s2aMinSlPct"],
          message: "2A 最小止损须小于最大止损",
        });
      }
      if (data.s2bDropMinPct >= data.s2bDropMaxPct) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["s2bDropMinPct"],
          message: "2B 最小回落须小于最大回落",
        });
      }
    }
  });

export type BacktestFormValues = z.infer<typeof backtestFormSchema>;

export const RISK_FIELD_KEYS: Array<keyof BacktestFormValues> = [
  "initialUsdt",
  "feeRatePct",
  "slippageRatePct",
  "leverage",
  "riskPerTradePct",
  "maxNotionalEquityRatio",
  "enableDrawdownGuard",
  "dailyMaxLossPct",
  "maxDrawdownPct",
  "shortFundingBlockPct",
  "enableShort",
  "enable2a",
  "enable2b",
];

export const S1_FIELD_KEYS: Array<keyof BacktestFormValues> = [
  "s1EmaPeriod",
  "s1DcEntryPeriod",
  "s1DcExitPeriod",
  "s1AtrPeriod",
  "s1AdxPeriod",
  "s1AdxThreshold",
  "s1VolMaPeriod",
  "s1VolMultiplier",
  "s1MaxStretchAtr",
  "s1InitSlAtrMult",
  "s1MinSlPct",
  "s1MaxSlPct",
  "s1BreakevenR",
  "s1TrailingAtrMult",
  "s1CooldownHours",
];

export const S2_FIELD_KEYS: Array<keyof BacktestFormValues> = [
  "s2AtrPeriod",
  "s2MinQuoteVolumeM",
  "s2aOi15mMinPct",
  "s2aOi1hMinPct",
  "s2aGainMinPct",
  "s2aGainMaxPct",
  "s2aBreakoutLookback",
  "s2aTakerRatioMin",
  "s2aFundingMaxPct",
  "s2aSlAtrMult",
  "s2aMinSlPct",
  "s2aMaxSlPct",
  "s2aTrailingActPct",
  "s2aTrailingCallbackPct",
  "s2aOiExitDropPct",
  "s2aOiExitMinProfitPct",
  "s2aMaxHoldHours",
  "s2aTimeStopMinProfitPct",
  "s2bChange24hMinPct",
  "s2bStallBars",
  "s2bBreakLowLookback",
  "s2bDropMinPct",
  "s2bDropMaxPct",
  "s2bOiDropMinPct",
  "s2bTakerRatioMax",
  "s2bFundingMinPct",
  "s2bSlAtrMult",
  "s2bMaxSlPct",
  "s2bPartialR",
  "s2bPartialRatioPct",
  "s2bTrailingActPct",
  "s2bTrailingCallbackPct",
  "s2bMaxHoldHours",
  "s2bTimeStopMinProfitPct",
  "s2bCooldownHours",
];

export function buildDefaultS1FormPatch(raw?: Partial<S1BacktestParams>) {
  const s1 = mergeS1Params(raw);
  return {
    s1EmaPeriod: s1.emaPeriod,
    s1DcEntryPeriod: s1.dcEntryPeriod,
    s1DcExitPeriod: s1.dcExitPeriod,
    s1AtrPeriod: s1.atrPeriod,
    s1AdxPeriod: s1.adxPeriod,
    s1AdxThreshold: s1.adxThreshold,
    s1VolMaPeriod: s1.volMaPeriod,
    s1VolMultiplier: s1.volMultiplier,
    s1MaxStretchAtr: s1.maxStretchAtr,
    s1InitSlAtrMult: s1.initSlAtrMult,
    s1MinSlPct: s1.minSlPct,
    s1MaxSlPct: s1.maxSlPct,
    s1BreakevenR: s1.breakevenR,
    s1TrailingAtrMult: s1.trailingAtrMult,
    s1CooldownHours: s1.cooldownHours,
  };
}

export function buildDefaultS2FormPatch(raw?: Partial<S2BacktestParams>) {
  const s2 = mergeS2Params(raw);
  return {
    s2AtrPeriod: s2.atrPeriod,
    s2MinQuoteVolumeM: Number(toDec(s2.minQuoteVolume24h).div(1_000_000).toFixed(2)),
    s2aOi15mMinPct: s2.s2aOi15mMinPct,
    s2aOi1hMinPct: s2.s2aOi1hMinPct,
    s2aGainMinPct: s2.s2aGainMinPct,
    s2aGainMaxPct: s2.s2aGainMaxPct,
    s2aBreakoutLookback: s2.s2aBreakoutLookback,
    s2aTakerRatioMin: s2.s2aTakerRatioMin,
    s2aFundingMaxPct: s2.s2aFundingMaxPct,
    s2aSlAtrMult: s2.s2aSlAtrMult,
    s2aMinSlPct: s2.s2aMinSlPct,
    s2aMaxSlPct: s2.s2aMaxSlPct,
    s2aTrailingActPct: s2.s2aTrailingActPct,
    s2aTrailingCallbackPct: s2.s2aTrailingCallbackPct,
    s2aOiExitDropPct: s2.s2aOiExitDropPct,
    s2aOiExitMinProfitPct: s2.s2aOiExitMinProfitPct,
    s2aMaxHoldHours: s2.s2aMaxHoldHours,
    s2aTimeStopMinProfitPct: s2.s2aTimeStopMinProfitPct,
    s2bChange24hMinPct: s2.s2bChange24hMinPct,
    s2bStallBars: s2.s2bStallBars,
    s2bBreakLowLookback: s2.s2bBreakLowLookback,
    s2bDropMinPct: s2.s2bDropMinPct,
    s2bDropMaxPct: s2.s2bDropMaxPct,
    s2bOiDropMinPct: s2.s2bOiDropMinPct,
    s2bTakerRatioMax: s2.s2bTakerRatioMax,
    s2bFundingMinPct: s2.s2bFundingMinPct,
    s2bSlAtrMult: s2.s2bSlAtrMult,
    s2bMaxSlPct: s2.s2bMaxSlPct,
    s2bPartialR: s2.s2bPartialR,
    s2bPartialRatioPct: s2.s2bPartialRatioPct,
    s2bTrailingActPct: s2.s2bTrailingActPct,
    s2bTrailingCallbackPct: s2.s2bTrailingCallbackPct,
    s2bMaxHoldHours: s2.s2bMaxHoldHours,
    s2bTimeStopMinProfitPct: s2.s2bTimeStopMinProfitPct,
    s2bCooldownHours: s2.s2bCooldownHours,
  };
}

export function buildDefaultRiskFormPatch(cfg?: Partial<BacktestConfig> | null) {
  return {
    initialUsdt: cfg?.initialUsdt ?? DEFAULT_RISK_PARAMS.initialUsdt,
    feeRatePct: Number(
      toDec(cfg?.feeRate ?? DEFAULT_RISK_PARAMS.feeRatePct / 100)
        .mul(100)
        .toFixed(4)
    ),
    slippageRatePct: Number(
      toDec(cfg?.slippageRate ?? DEFAULT_RISK_PARAMS.slippageRatePct / 100)
        .mul(100)
        .toFixed(4)
    ),
    leverage: cfg?.leverage ?? DEFAULT_RISK_PARAMS.leverage,
    riskPerTradePct: cfg?.riskPerTradePct ?? DEFAULT_RISK_PARAMS.riskPerTradePct,
    maxNotionalEquityRatio:
      cfg?.maxNotionalEquityRatio ?? DEFAULT_RISK_PARAMS.maxNotionalEquityRatio,
    enableDrawdownGuard:
      cfg?.enableDrawdownGuard ?? DEFAULT_RISK_PARAMS.enableDrawdownGuard,
    dailyMaxLossPct: cfg?.dailyMaxLossPct ?? DEFAULT_RISK_PARAMS.dailyMaxLossPct,
    maxDrawdownPct: cfg?.maxDrawdownPct ?? DEFAULT_RISK_PARAMS.maxDrawdownPct,
    shortFundingBlockPct:
      cfg?.shortFundingBlockPct ?? DEFAULT_RISK_PARAMS.shortFundingBlockPct,
    enableShort: cfg?.enableShort ?? true,
    enable2a: cfg?.enable2a ?? true,
    enable2b: cfg?.enable2b ?? true,
  };
}

export function buildDefaultBacktestFormValues(
  lastConfig: Partial<BacktestConfig> | null,
  startDate: string,
  endDate: string
): BacktestFormValues {
  const strategy =
    lastConfig?.strategy === "s2_oi_funding" ? "s2_oi_funding" : "s1_donchian";
  const tf = lastConfig?.timeframe;
  const timeframe: BacktestFormValues["timeframe"] =
    strategy === "s2_oi_funding"
      ? tf === "5m" || tf === "15m" || tf === "1h" || tf === "4h"
        ? tf
        : "15m"
      : tf === "15m" || tf === "1h" || tf === "4h" || tf === "1d"
        ? tf
        : "1h";
  return {
    strategy,
    symbol: (lastConfig?.symbol as string | undefined) ?? "ETHUSDT",
    market: (lastConfig?.market as MarketType | undefined) ?? "futures",
    timeframe,
    limit: lastConfig?.limit ?? 720,
    days: Math.min(180, Math.max(2, Math.round(Number(lastConfig?.days) || 7))),
    startDate,
    endDate,
    ...buildDefaultRiskFormPatch(lastConfig),
    ...buildDefaultS1FormPatch(lastConfig?.s1Params),
    ...buildDefaultS2FormPatch(lastConfig?.s2Params),
  };
}

export function extractS1Params(values: BacktestFormValues): S1BacktestParams {
  return {
    emaPeriod: values.s1EmaPeriod,
    dcEntryPeriod: values.s1DcEntryPeriod,
    dcExitPeriod: values.s1DcExitPeriod,
    atrPeriod: values.s1AtrPeriod,
    adxPeriod: values.s1AdxPeriod,
    adxThreshold: values.s1AdxThreshold,
    volMaPeriod: values.s1VolMaPeriod,
    volMultiplier: values.s1VolMultiplier,
    maxStretchAtr: values.s1MaxStretchAtr,
    initSlAtrMult: values.s1InitSlAtrMult,
    minSlPct: values.s1MinSlPct,
    maxSlPct: values.s1MaxSlPct,
    breakevenR: values.s1BreakevenR,
    trailingAtrMult: values.s1TrailingAtrMult,
    cooldownHours: values.s1CooldownHours,
  };
}

export function extractS2Params(values: BacktestFormValues): S2BacktestParams {
  return {
    atrPeriod: values.s2AtrPeriod,
    minQuoteVolume24h: Number(
      toDec(values.s2MinQuoteVolumeM).mul(1_000_000).toFixed(0)
    ),
    s2aOi15mMinPct: values.s2aOi15mMinPct,
    s2aOi1hMinPct: values.s2aOi1hMinPct,
    s2aGainMinPct: values.s2aGainMinPct,
    s2aGainMaxPct: values.s2aGainMaxPct,
    s2aBreakoutLookback: values.s2aBreakoutLookback,
    s2aTakerRatioMin: values.s2aTakerRatioMin,
    s2aFundingMaxPct: values.s2aFundingMaxPct,
    s2aSlAtrMult: values.s2aSlAtrMult,
    s2aMinSlPct: values.s2aMinSlPct,
    s2aMaxSlPct: values.s2aMaxSlPct,
    s2aTrailingActPct: values.s2aTrailingActPct,
    s2aTrailingCallbackPct: values.s2aTrailingCallbackPct,
    s2aOiExitDropPct: values.s2aOiExitDropPct,
    s2aOiExitMinProfitPct: values.s2aOiExitMinProfitPct,
    s2aMaxHoldHours: values.s2aMaxHoldHours,
    s2aTimeStopMinProfitPct: values.s2aTimeStopMinProfitPct,
    s2bChange24hMinPct: values.s2bChange24hMinPct,
    s2bStallBars: values.s2bStallBars,
    s2bBreakLowLookback: values.s2bBreakLowLookback,
    s2bDropMinPct: values.s2bDropMinPct,
    s2bDropMaxPct: values.s2bDropMaxPct,
    s2bOiDropMinPct: values.s2bOiDropMinPct,
    s2bTakerRatioMax: values.s2bTakerRatioMax,
    s2bFundingMinPct: values.s2bFundingMinPct,
    s2bSlAtrMult: values.s2bSlAtrMult,
    s2bMaxSlPct: values.s2bMaxSlPct,
    s2bPartialR: values.s2bPartialR,
    s2bPartialRatioPct: values.s2bPartialRatioPct,
    s2bTrailingActPct: values.s2bTrailingActPct,
    s2bTrailingCallbackPct: values.s2bTrailingCallbackPct,
    s2bMaxHoldHours: values.s2bMaxHoldHours,
    s2bTimeStopMinProfitPct: values.s2bTimeStopMinProfitPct,
    s2bCooldownHours: values.s2bCooldownHours,
  };
}

export function calcS1WarmupBars(values: BacktestFormValues): number {
  return (
    Math.max(
      Number(values.s1EmaPeriod) || DEFAULT_S1_PARAMS.emaPeriod,
      Number(values.s1DcEntryPeriod) || DEFAULT_S1_PARAMS.dcEntryPeriod,
      Number(values.s1DcExitPeriod) || DEFAULT_S1_PARAMS.dcExitPeriod,
      (Number(values.s1AdxPeriod) || DEFAULT_S1_PARAMS.adxPeriod) * 2,
      Number(values.s1VolMaPeriod) || DEFAULT_S1_PARAMS.volMaPeriod,
      Number(values.s1AtrPeriod) || DEFAULT_S1_PARAMS.atrPeriod
    ) + 5
  );
}

export function isRiskParamsModified(values: BacktestFormValues, isS2: boolean): boolean {
  const base =
    Number(values.initialUsdt) !== DEFAULT_RISK_PARAMS.initialUsdt ||
    Number(values.feeRatePct) !== DEFAULT_RISK_PARAMS.feeRatePct ||
    Number(values.slippageRatePct) !== DEFAULT_RISK_PARAMS.slippageRatePct ||
    Number(values.leverage) !== DEFAULT_RISK_PARAMS.leverage ||
    Number(values.riskPerTradePct) !== DEFAULT_RISK_PARAMS.riskPerTradePct ||
    Number(values.maxNotionalEquityRatio) !== DEFAULT_RISK_PARAMS.maxNotionalEquityRatio ||
    Boolean(values.enableDrawdownGuard) !== DEFAULT_RISK_PARAMS.enableDrawdownGuard ||
    Number(values.dailyMaxLossPct) !== DEFAULT_RISK_PARAMS.dailyMaxLossPct ||
    Number(values.maxDrawdownPct) !== DEFAULT_RISK_PARAMS.maxDrawdownPct ||
    Number(values.shortFundingBlockPct) !== DEFAULT_RISK_PARAMS.shortFundingBlockPct;
  const dir = isS2
    ? !values.enable2a || !values.enable2b
    : !values.enableShort;
  return base || dir;
}

export function isStrategyParamsModified(values: BacktestFormValues, isS2: boolean): boolean {
  if (!isS2) {
    const def = buildDefaultS1FormPatch();
    return (Object.keys(def) as Array<keyof typeof def>).some(
      (k) => Number(values[k]) !== Number(def[k])
    );
  }
  const def = buildDefaultS2FormPatch();
  return (Object.keys(def) as Array<keyof typeof def>).some(
    (k) => Number(values[k]) !== Number(def[k])
  );
}

export const S1_CORE_PARAM_KEYS = [
  "dc_entry_period",
  "adx_threshold",
  "init_sl_atr_mult",
  "trailing_atr_mult",
];

export const S1_ALL_SNAKE_KEYS = [
  "ema_period",
  "dc_entry_period",
  "dc_exit_period",
  "atr_period",
  "adx_period",
  "adx_threshold",
  "vol_ma_period",
  "vol_multiplier",
  "max_stretch_atr",
  "init_sl_atr_mult",
  "min_sl_pct",
  "max_sl_pct",
  "breakeven_r",
  "trailing_atr_mult",
  "cooldown_hours",
];

export const S2_CORE_PARAM_KEYS = [
  "s2a_oi_15m_min_pct",
  "s2a_taker_ratio_min",
  "s2a_sl_atr_mult",
  "s2a_trailing_callback_pct",
  "s2b_change_24h_min_pct",
  "s2b_sl_atr_mult",
];

export const S2_ALL_SNAKE_KEYS = [
  "atr_period",
  "min_quote_volume_24h",
  "s2a_oi_15m_min_pct",
  "s2a_oi_1h_min_pct",
  "s2a_gain_min_pct",
  "s2a_gain_max_pct",
  "s2a_breakout_lookback",
  "s2a_taker_ratio_min",
  "s2a_funding_max_pct",
  "s2a_sl_atr_mult",
  "s2a_min_sl_pct",
  "s2a_max_sl_pct",
  "s2a_trailing_act_pct",
  "s2a_trailing_callback_pct",
  "s2a_oi_exit_drop_pct",
  "s2a_oi_exit_min_profit_pct",
  "s2a_max_hold_hours",
  "s2a_time_stop_min_profit_pct",
  "s2b_change_24h_min_pct",
  "s2b_stall_bars",
  "s2b_break_low_lookback",
  "s2b_drop_min_pct",
  "s2b_drop_max_pct",
  "s2b_oi_drop_min_pct",
  "s2b_taker_ratio_max",
  "s2b_funding_min_pct",
  "s2b_sl_atr_mult",
  "s2b_max_sl_pct",
  "s2b_partial_r",
  "s2b_partial_ratio_pct",
  "s2b_trailing_act_pct",
  "s2b_trailing_callback_pct",
  "s2b_max_hold_hours",
  "s2b_time_stop_min_profit_pct",
  "s2b_cooldown_hours",
];

interface ParamNumberFieldProps {
  control: Control<BacktestFormValues>;
  errors: FieldErrors<BacktestFormValues>;
  name: keyof BacktestFormValues;
  label: string;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  allowNegative?: boolean;
  disabled?: boolean;
  overrideValue?: string | number;
  help?: string;
  lockKey?: string;
  unlocked?: boolean;
  onToggleLock?: (key: string) => void;
}

function ParamNumberField({
  control,
  errors,
  name,
  label,
  unit,
  min,
  max,
  step = 0.1,
  integer = false,
  allowNegative = false,
  disabled = false,
  overrideValue,
  help,
  lockKey,
  unlocked = false,
  onToggleLock,
}: ParamNumberFieldProps) {
  const errMsg = errors[name]?.message;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-1">
        <div className="flex min-w-0 items-center gap-1">
          <label className="min-w-0 truncate text-[11px] font-medium text-muted">
            {label}
          </label>
          {help ? <HelpTip content={help} /> : null}
        </div>
        {lockKey && onToggleLock ? (
          <Tooltip
            content={
              unlocked
                ? "AI 可改此参数（点击锁定）"
                : "已锁定，AI 不可改（点击解锁）"
            }
          >
            <button
              type="button"
              disabled={disabled}
              onClick={() => onToggleLock(lockKey)}
              aria-label={unlocked ? `锁定 ${label}` : `允许 AI 修改 ${label}`}
              className={cn(
                "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded transition-colors disabled:opacity-40",
                unlocked
                  ? "text-accent-soft hover:bg-accent/15"
                  : "text-muted/50 hover:bg-hover hover:text-muted"
              )}
            >
              {unlocked ? (
                <Unlock className="h-2.5 w-2.5" />
              ) : (
                <Lock className="h-2.5 w-2.5" />
              )}
            </button>
          </Tooltip>
        ) : null}
      </div>
      <Controller
        control={control}
        name={name}
        render={({ field }) => (
          <NumberInput
            size="sm"
            unit={unit}
            min={min}
            max={max}
            step={step}
            integer={integer}
            allowNegative={allowNegative}
            disabled={disabled}
            value={
              overrideValue !== undefined
                ? overrideValue
                : (field.value as string | number)
            }
            onValueChange={field.onChange}
            onBlur={field.onBlur}
            name={field.name}
            invalid={Boolean(errMsg)}
            className="h-7 px-2 text-xs"
          />
        )}
      />
      {typeof errMsg === "string" ? (
        <p className="text-[10px] leading-tight text-down">{errMsg}</p>
      ) : null}
    </div>
  );
}

interface BacktestParamsSectionsProps {
  control: Control<BacktestFormValues>;
  errors: FieldErrors<BacktestFormValues>;
  values: BacktestFormValues;
  isS2: boolean;
  isSpot: boolean;
  isRunning: boolean;
  riskOpen: boolean;
  strategyOpen: boolean;
  unlockedParams?: string[];
  onToggleParamLock?: (key: string) => void;
  onApplyLockPreset?: (preset: "core" | "all" | "none") => void;
  onToggleRisk: () => void;
  onToggleStrategy: () => void;
  onResetRisk: () => void;
  onResetStrategy: () => void;
}

export function BacktestParamsSections({
  control,
  errors,
  values,
  isS2,
  isSpot,
  isRunning,
  riskOpen,
  strategyOpen,
  unlockedParams = [],
  onToggleParamLock,
  onApplyLockPreset,
  onToggleRisk,
  onToggleStrategy,
  onResetRisk,
  onResetStrategy,
}: BacktestParamsSectionsProps) {
  const riskModified = isRiskParamsModified(values, isS2);
  const strategyModified = isStrategyParamsModified(values, isS2);
  const allSnakeKeys = isS2 ? S2_ALL_SNAKE_KEYS : S1_ALL_SNAKE_KEYS;
  const unlockedSet = new Set(unlockedParams);
  const unlockedCount = allSnakeKeys.filter((k) => unlockedSet.has(k)).length;
  const lockProps = (key: string) => ({
    lockKey: key,
    unlocked: unlockedSet.has(key),
    onToggleLock: onToggleParamLock,
  });

  const riskSummary = isSpot
    ? `${Number(values.initialUsdt) || 500} USDT · 现货1x · 风险 ${Number(values.riskPerTradePct || 0).toFixed(1)}% · 费率 ${Number(values.feeRatePct || 0).toFixed(2)}%`
    : `${Number(values.initialUsdt) || 500} USDT · ${values.leverage}x · 风险 ${Number(values.riskPerTradePct || 0).toFixed(1)}% · 熔断${values.enableDrawdownGuard ? "开" : "关"}`;

  const strategySummary = isS2
    ? `ATR${values.s2AtrPeriod} · 量≥${values.s2MinQuoteVolumeM}M · 2A OI+${values.s2aOi15mMinPct}% · 2B 涨≥${values.s2bChange24hMinPct}%`
    : `EMA${values.s1EmaPeriod} · DC${values.s1DcEntryPeriod}/${values.s1DcExitPeriod} · ADX>${values.s1AdxThreshold} · SL ${values.s1InitSlAtrMult}ATR`;

  return (
    <div className="space-y-3 pt-0.5">
      {/* 区块 1：方向与仓位风控 */}
      <div className="space-y-2 border-t border-line/60 pt-2.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onToggleRisk}
            className="inline-flex min-w-0 items-center gap-1.5 text-left text-xs font-medium text-muted transition-colors hover:text-ink"
          >
            {riskOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>仓位与风控</span>
            {riskModified ? (
              <Tooltip content="已修改默认风控参数">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
              </Tooltip>
            ) : null}
          </button>
          {riskModified && !isRunning ? (
            <button
              type="button"
              onClick={onResetRisk}
              className="shrink-0 text-[10px] text-muted hover:text-ink"
            >
              重置
            </button>
          ) : null}
        </div>

        {!riskOpen ? (
          <p className="num pl-5 text-[11px] leading-relaxed text-muted">{riskSummary}</p>
        ) : (
          <div className="space-y-2.5 pt-1">
            {isS2 ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-ink">{StrategyName.S2A_SQUEEZE_LONG}</span>
                  <Controller
                    control={control}
                    name="enable2a"
                    render={({ field }) => (
                      <Switch
                        checked={field.value}
                        disabled={isRunning}
                        onCheckedChange={field.onChange}
                      />
                    )}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-ink">{StrategyName.S2B_EXHAUSTION_SHORT}</span>
                  <Controller
                    control={control}
                    name="enable2b"
                    render={({ field }) => (
                      <Switch
                        checked={field.value}
                        disabled={isRunning}
                        onCheckedChange={field.onChange}
                      />
                    )}
                  />
                </div>
                {errors.enable2a?.message ? (
                  <p className="text-[10px] text-down">{errors.enable2a.message}</p>
                ) : null}
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className={cn("inline-flex items-center gap-1 text-xs", isSpot ? "text-muted" : "text-ink")}>
                    允许顺势做空
                    {isSpot ? (
                      <HelpTip content="现货无杠杆且不可做空，已自动按 1x 仅做多回测。" />
                    ) : null}
                  </span>
                  <Controller
                    control={control}
                    name="enableShort"
                    render={({ field }) => (
                      <Switch
                        checked={isSpot ? false : field.value}
                        disabled={isRunning || isSpot}
                        onCheckedChange={field.onChange}
                      />
                    )}
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <ParamNumberField
                control={control}
                errors={errors}
                name="initialUsdt"
                label="初始资金"
                unit="USDT"
                min={10}
                step={50}
                disabled={isRunning}
              />
              <ParamNumberField
                control={control}
                errors={errors}
                name="leverage"
                label="杠杆倍数"
                unit="x"
                min={1}
                max={10}
                step={1}
                integer
                disabled={isRunning || isSpot}
                overrideValue={isSpot ? 1 : undefined}
              />
              <ParamNumberField
                control={control}
                errors={errors}
                name="riskPerTradePct"
                label="单笔风险"
                unit="%"
                min={0.2}
                max={10}
                step={0.1}
                disabled={isRunning}
              />
              <ParamNumberField
                control={control}
                errors={errors}
                name="maxNotionalEquityRatio"
                label="单仓上限"
                unit="×净值"
                min={0.1}
                max={isSpot ? 1 : 3}
                step={0.1}
                disabled={isRunning}
              />
              <ParamNumberField
                control={control}
                errors={errors}
                name="feeRatePct"
                label="手续费率"
                unit="%"
                min={0}
                max={2}
                step={0.01}
                disabled={isRunning}
              />
              <ParamNumberField
                control={control}
                errors={errors}
                name="slippageRatePct"
                label="滑点率"
                unit="%"
                min={0}
                max={2}
                step={0.01}
                disabled={isRunning}
              />
            </div>

            <ParamNumberField
              control={control}
              errors={errors}
              name="shortFundingBlockPct"
              label="做空负费率拦截阈值"
              unit="%"
              min={-5}
              max={0}
              step={0.05}
              allowNegative
              disabled={isRunning || isSpot}
              help="合约预测资金费率低于该阈值时禁止做空，默认 -0.20%。"
            />

            <div className="space-y-2 rounded-md border border-line/60 bg-canvas/50 p-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink">
                  启用两级回撤熔断
                  <HelpTip content="开启后按单日亏损和峰值回撤执行停机保护；关闭则完整回放整个区间信号。" />
                </span>
                <Controller
                  control={control}
                  name="enableDrawdownGuard"
                  render={({ field }) => (
                    <Switch
                      checked={field.value}
                      disabled={isRunning}
                      onCheckedChange={field.onChange}
                    />
                  )}
                />
              </div>
              {values.enableDrawdownGuard ? (
                <div className="grid grid-cols-2 gap-2">
                  <ParamNumberField
                    control={control}
                    errors={errors}
                    name="dailyMaxLossPct"
                    label="单日熔断"
                    unit="%"
                    min={1}
                    max={30}
                    step={0.5}
                    disabled={isRunning}
                  />
                  <ParamNumberField
                    control={control}
                    errors={errors}
                    name="maxDrawdownPct"
                    label="峰值熔断"
                    unit="%"
                    min={5}
                    max={60}
                    step={1}
                    disabled={isRunning}
                  />
                </div>
              ) : null}
            </div>
          </div>
        )}
      </div>

      {/* 区块 2：策略核心参数 */}
      <div className="space-y-2 border-t border-line/60 pt-2.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onToggleStrategy}
            className="inline-flex min-w-0 items-center gap-1.5 text-left text-xs font-medium text-muted transition-colors hover:text-ink"
          >
            {strategyOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>策略核心参数</span>
            {strategyModified ? (
              <Tooltip content="已修改默认策略参数">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
              </Tooltip>
            ) : null}
          </button>
          {strategyModified && !isRunning ? (
            <button
              type="button"
              onClick={onResetStrategy}
              className="shrink-0 text-[10px] text-muted hover:text-ink"
            >
              重置
            </button>
          ) : null}
        </div>

        {!strategyOpen ? (
          <p className="num pl-5 text-[11px] leading-relaxed text-muted">{strategySummary}</p>
        ) : (
          <div className="space-y-3 pt-1">
            {onApplyLockPreset ? (
              <div className="flex items-center justify-between gap-2 rounded-md border border-line/60 bg-canvas/50 px-2 py-1.5">
                <span className="inline-flex items-center gap-1 text-[10.5px] text-muted">
                  <Unlock className="h-3 w-3 text-accent-soft" />
                  AI 可调
                  <span className="num font-medium text-ink">
                    {unlockedCount}/{allSnakeKeys.length}
                  </span>
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => onApplyLockPreset("core")}
                    className="rounded border border-line bg-control px-1.5 py-0.5 text-[10px] text-muted transition-colors hover:border-accent/50 hover:text-ink disabled:opacity-40"
                  >
                    核心
                  </button>
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => onApplyLockPreset("all")}
                    className="rounded border border-line bg-control px-1.5 py-0.5 text-[10px] text-muted transition-colors hover:border-accent/50 hover:text-ink disabled:opacity-40"
                  >
                    全开
                  </button>
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => onApplyLockPreset("none")}
                    className="rounded border border-line bg-control px-1.5 py-0.5 text-[10px] text-muted transition-colors hover:border-line-strong hover:text-ink disabled:opacity-40"
                  >
                    全锁
                  </button>
                </div>
              </div>
            ) : null}
            {!isS2 ? (
              <>
            <div className="space-y-2">
              <div className="text-[10px] font-medium tracking-wide text-muted">
                趋势与通道指标
              </div>
              <div className="grid grid-cols-2 gap-2">
                <ParamNumberField control={control} errors={errors} name="s1EmaPeriod" label="EMA 周期" unit="根" min={20} max={500} step={10} integer disabled={isRunning} {...lockProps("ema_period")} />
                <ParamNumberField control={control} errors={errors} name="s1DcEntryPeriod" label="DC 入场周期" unit="根" min={5} max={200} step={1} integer disabled={isRunning} {...lockProps("dc_entry_period")} />
                <ParamNumberField control={control} errors={errors} name="s1DcExitPeriod" label="DC 追踪周期" unit="根" min={0} max={100} step={1} integer disabled={isRunning} help="0 表示关闭（纯 ATR 追踪止损）。" {...lockProps("dc_exit_period")} />
                <ParamNumberField control={control} errors={errors} name="s1AtrPeriod" label="ATR 周期" unit="根" min={5} max={100} step={1} integer disabled={isRunning} {...lockProps("atr_period")} />
                <ParamNumberField control={control} errors={errors} name="s1AdxPeriod" label="ADX 周期" unit="根" min={5} max={100} step={1} integer disabled={isRunning} {...lockProps("adx_period")} />
                <ParamNumberField control={control} errors={errors} name="s1AdxThreshold" label="ADX 阈值" min={0} max={60} step={1} disabled={isRunning} help="0 表示关闭 ADX 过滤。" {...lockProps("adx_threshold")} />
                <ParamNumberField control={control} errors={errors} name="s1VolMaPeriod" label="量能均线周期" unit="根" min={5} max={200} step={1} integer disabled={isRunning} {...lockProps("vol_ma_period")} />
                <ParamNumberField control={control} errors={errors} name="s1VolMultiplier" label="放量倍数" unit="x" min={0} max={10} step={0.1} disabled={isRunning} help="0 表示关闭放量过滤。" {...lockProps("vol_multiplier")} />
                <ParamNumberField control={control} errors={errors} name="s1MaxStretchAtr" label="最大偏离" unit="ATR" min={0} max={30} step={0.5} disabled={isRunning} help="防追高/追空，0 表示不限制。" {...lockProps("max_stretch_atr")} />
              </div>
            </div>

            <div className="space-y-2 border-t border-line/40 pt-2">
              <div className="text-[10px] font-medium tracking-wide text-muted">
                止损与追踪止盈
              </div>
              <div className="grid grid-cols-2 gap-2">
                <ParamNumberField control={control} errors={errors} name="s1InitSlAtrMult" label="初始止损" unit="ATR" min={0.5} max={10} step={0.1} disabled={isRunning} {...lockProps("init_sl_atr_mult")} />
                <ParamNumberField control={control} errors={errors} name="s1TrailingAtrMult" label="追踪回撤" unit="ATR" min={0.5} max={10} step={0.1} disabled={isRunning} {...lockProps("trailing_atr_mult")} />
                <ParamNumberField control={control} errors={errors} name="s1MinSlPct" label="最小止损" unit="%" min={0.1} max={10} step={0.1} disabled={isRunning} {...lockProps("min_sl_pct")} />
                <ParamNumberField control={control} errors={errors} name="s1MaxSlPct" label="最大止损" unit="%" min={0.5} max={20} step={0.5} disabled={isRunning} {...lockProps("max_sl_pct")} />
                <ParamNumberField control={control} errors={errors} name="s1BreakevenR" label="保本触发" unit="R" min={0} max={10} step={0.1} disabled={isRunning} help="0 表示关闭保本触发。" {...lockProps("breakeven_r")} />
                <ParamNumberField control={control} errors={errors} name="s1CooldownHours" label="止损冷却" unit="h" min={0} max={72} step={1} disabled={isRunning} {...lockProps("cooldown_hours")} />
              </div>
            </div>
              </>
            ) : (
              <>
            <div className="space-y-2">
              <div className="text-[10px] font-medium tracking-wide text-muted">公共门槛</div>
              <div className="grid grid-cols-2 gap-2">
                <ParamNumberField control={control} errors={errors} name="s2AtrPeriod" label="ATR 周期" unit="根" min={5} max={100} step={1} integer disabled={isRunning} {...lockProps("atr_period")} />
                <ParamNumberField control={control} errors={errors} name="s2MinQuoteVolumeM" label="24h 最小成交额" unit="M" min={0} max={10000} step={5} disabled={isRunning} help="单位：百万 USDT，默认 30M。" {...lockProps("min_quote_volume_24h")} />
              </div>
            </div>

            <div
              className={cn(
                "space-y-2 border-t border-line/40 pt-2 transition-opacity",
                !values.enable2a && "opacity-50"
              )}
            >
              <div className="flex items-center justify-between text-[10px] font-medium tracking-wide text-muted">
                <span>{StrategyName.S2A_SQUEEZE_LONG}</span>
                {!values.enable2a ? <span>未开启</span> : null}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <ParamNumberField control={control} errors={errors} name="s2aOi15mMinPct" label="15m OI 增幅" unit="%" min={0} max={100} step={0.5} disabled={isRunning} {...lockProps("s2a_oi_15m_min_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2aOi1hMinPct" label="1h OI 增幅" unit="%" min={0} max={200} step={1} disabled={isRunning} {...lockProps("s2a_oi_1h_min_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2aGainMinPct" label="单根最小涨幅" unit="%" min={0} max={50} step={0.1} disabled={isRunning} {...lockProps("s2a_gain_min_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2aGainMaxPct" label="单根最大涨幅" unit="%" min={0.5} max={100} step={0.5} disabled={isRunning} {...lockProps("s2a_gain_max_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2aBreakoutLookback" label="突破前 N 根" unit="根" min={2} max={96} step={1} integer disabled={isRunning} {...lockProps("s2a_breakout_lookback")} />
                <ParamNumberField control={control} errors={errors} name="s2aTakerRatioMin" label="买卖比下限" min={0.1} max={10} step={0.05} disabled={isRunning} {...lockProps("s2a_taker_ratio_min")} />
                <ParamNumberField control={control} errors={errors} name="s2aFundingMaxPct" label="费率上限" unit="%" min={-1} max={2} step={0.01} allowNegative disabled={isRunning} {...lockProps("s2a_funding_max_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2aSlAtrMult" label="止损倍数" unit="ATR" min={0.5} max={10} step={0.1} disabled={isRunning} {...lockProps("s2a_sl_atr_mult")} />
                <ParamNumberField control={control} errors={errors} name="s2aMinSlPct" label="最小止损" unit="%" min={0.1} max={10} step={0.1} disabled={isRunning} {...lockProps("s2a_min_sl_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2aMaxSlPct" label="最大止损" unit="%" min={0.5} max={20} step={0.5} disabled={isRunning} {...lockProps("s2a_max_sl_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2aTrailingActPct" label="追踪激活" unit="%" min={0} max={50} step={0.5} disabled={isRunning} {...lockProps("s2a_trailing_act_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2aTrailingCallbackPct" label="追踪回撤" unit="%" min={0.1} max={20} step={0.1} disabled={isRunning} {...lockProps("s2a_trailing_callback_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2aOiExitDropPct" label="OI 回落止盈" unit="%" min={0} max={50} step={0.5} disabled={isRunning} help="0 表示关闭 OI 回落止盈。" {...lockProps("s2a_oi_exit_drop_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2aOiExitMinProfitPct" label="OI 止盈门槛" unit="%" min={0} max={50} step={0.5} disabled={isRunning} {...lockProps("s2a_oi_exit_min_profit_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2aMaxHoldHours" label="最长持仓" unit="h" min={0} max={168} step={1} disabled={isRunning} help="0 表示关闭时间止损。" {...lockProps("s2a_max_hold_hours")} />
                <ParamNumberField control={control} errors={errors} name="s2aTimeStopMinProfitPct" label="超时最低浮盈" unit="%" min={-10} max={20} step={0.5} allowNegative disabled={isRunning} {...lockProps("s2a_time_stop_min_profit_pct")} />
              </div>
            </div>

            <div
              className={cn(
                "space-y-2 border-t border-line/40 pt-2 transition-opacity",
                !values.enable2b && "opacity-50"
              )}
            >
              <div className="flex items-center justify-between text-[10px] font-medium tracking-wide text-muted">
                <span>{StrategyName.S2B_EXHAUSTION_SHORT}</span>
                {!values.enable2b ? <span>未开启</span> : null}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <ParamNumberField control={control} errors={errors} name="s2bChange24hMinPct" label="24h 最小涨幅" unit="%" min={0} max={300} step={1} disabled={isRunning} {...lockProps("s2b_change_24h_min_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2bStallBars" label="滞涨根数" unit="根" min={1} max={24} step={1} integer disabled={isRunning} {...lockProps("s2b_stall_bars")} />
                <ParamNumberField control={control} errors={errors} name="s2bBreakLowLookback" label="破低前 N 根" unit="根" min={1} max={48} step={1} integer disabled={isRunning} {...lockProps("s2b_break_low_lookback")} />
                <ParamNumberField control={control} errors={errors} name="s2bOiDropMinPct" label="OI 峰值回落" unit="%" min={0} max={50} step={0.5} disabled={isRunning} {...lockProps("s2b_oi_drop_min_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2bDropMinPct" label="最小回落" unit="%" min={0} max={50} step={0.5} disabled={isRunning} {...lockProps("s2b_drop_min_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2bDropMaxPct" label="最大回落" unit="%" min={0.5} max={80} step={0.5} disabled={isRunning} {...lockProps("s2b_drop_max_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2bTakerRatioMax" label="买卖比上限" min={0.05} max={5} step={0.05} disabled={isRunning} {...lockProps("s2b_taker_ratio_max")} />
                <ParamNumberField control={control} errors={errors} name="s2bFundingMinPct" label="费率下限" unit="%" min={-5} max={1} step={0.05} allowNegative disabled={isRunning} {...lockProps("s2b_funding_min_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2bSlAtrMult" label="止损倍数" unit="ATR" min={0.5} max={10} step={0.1} disabled={isRunning} {...lockProps("s2b_sl_atr_mult")} />
                <ParamNumberField control={control} errors={errors} name="s2bMaxSlPct" label="最大止损" unit="%" min={0.5} max={20} step={0.5} disabled={isRunning} {...lockProps("s2b_max_sl_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2bPartialR" label="分批止盈" unit="R" min={0.5} max={10} step={0.5} disabled={isRunning} {...lockProps("s2b_partial_r")} />
                <ParamNumberField control={control} errors={errors} name="s2bPartialRatioPct" label="分批比例" unit="%" min={10} max={90} step={5} disabled={isRunning} {...lockProps("s2b_partial_ratio_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2bTrailingActPct" label="追踪激活" unit="%" min={0} max={50} step={0.5} disabled={isRunning} {...lockProps("s2b_trailing_act_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2bTrailingCallbackPct" label="追踪回撤" unit="%" min={0.1} max={20} step={0.1} disabled={isRunning} {...lockProps("s2b_trailing_callback_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2bMaxHoldHours" label="最长持仓" unit="h" min={0} max={168} step={1} disabled={isRunning} help="0 表示关闭时间止损。" {...lockProps("s2b_max_hold_hours")} />
                <ParamNumberField control={control} errors={errors} name="s2bTimeStopMinProfitPct" label="超时最低浮盈" unit="%" min={-10} max={20} step={0.5} allowNegative disabled={isRunning} {...lockProps("s2b_time_stop_min_profit_pct")} />
                <ParamNumberField control={control} errors={errors} name="s2bCooldownHours" label="止损冷却" unit="h" min={0} max={168} step={1} disabled={isRunning} {...lockProps("s2b_cooldown_hours")} />
              </div>
            </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
