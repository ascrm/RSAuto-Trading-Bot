import { Controller, type UseFormReturn } from "react-hook-form";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { SettingsFormValues } from "@/components/settings/settingsSchema";
import { StrategyName } from "@/constants/strategies";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Switch } from "@/components/ui/switch";
import { HelpTip } from "@/components/ui/tooltip";
import { cn } from "@/utils/cn";

export interface StrategyRiskSectionProps {
  form: UseFormReturn<SettingsFormValues>;
  activeProfileId?: string;
  watchEnableS1: boolean;
  watchPaperInit: number;
  watchPollSec: number;
  watchFeeRatePct: number;
  advancedStrategyOpen: boolean;
  onToggleAdvancedStrategy: () => void;
}

export function StrategyRiskSection({
  form,
  activeProfileId,
  watchEnableS1,
  watchPaperInit,
  watchPollSec,
  watchFeeRatePct,
  advancedStrategyOpen,
  onToggleAdvancedStrategy,
}: StrategyRiskSectionProps) {
  const errors = form.formState.errors;

  const switchRow = (
    name:
      | "enable_s1_donchian"
      | "s1_enable_short"
      | "enable_s2a_squeeze_long"
      | "enable_s2b_exhaustion_short"
      | "include_watchlist_in_scan",
    label: string,
    opts?: { disabled?: boolean; indent?: boolean }
  ) => (
    <div
      className={cn(
        "flex items-center justify-between gap-4 py-3",
        opts?.indent && "pl-6",
        opts?.disabled && "opacity-45"
      )}
    >
      <span className="min-w-0 text-[13px] font-medium text-ink">{label}</span>
      <Controller
        control={form.control}
        name={name}
        render={({ field }) => (
          <Switch
            checked={field.value}
            disabled={opts?.disabled}
            onCheckedChange={field.onChange}
          />
        )}
      />
    </div>
  );

  const numField = (
    name:
      | "paper_initial_usdt"
      | "leverage"
      | "risk_per_trade_pct"
      | "max_notional_equity_ratio"
      | "max_concurrent_positions"
      | "daily_max_loss_pct"
      | "max_drawdown_pct"
      | "max_single_order_usdt"
      | "fat_finger_confirm_usdt"
      | "fee_rate_pct"
      | "slippage_rate_pct"
      | "s1_min_quote_volume_m"
      | "s2_min_quote_volume_m"
      | "poll_interval_sec",
    label: string,
    opts?: {
      step?: number;
      min?: number;
      max?: number;
      unit?: string;
      integer?: boolean;
      stepper?: boolean;
      hint?: string;
    }
  ) => {
    const errMsg = errors[name]?.message;
    return (
      <FormField
        label={label}
        extra={opts?.hint ? <span className="num">{opts.hint}</span> : undefined}
        error={errMsg}
      >
        <Controller
          control={form.control}
          name={name}
          render={({ field }) => (
            <NumberInput
              value={field.value}
              onValueChange={(val) => field.onChange(val)}
              onBlur={field.onBlur}
              name={field.name}
              step={opts?.step}
              min={opts?.min}
              max={opts?.max}
              unit={opts?.unit}
              integer={opts?.integer}
              stepper={opts?.stepper}
              invalid={Boolean(errMsg)}
            />
          )}
        />
      </FormField>
    );
  };

  return (
    <>
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-muted">策略运行开关</h3>
          <span className="num text-[11px] text-muted">
            当前 S1 参数包：{activeProfileId || "默认 S1 参数"}
          </span>
        </div>
        <div className="divide-y divide-line-subtle">
          {switchRow("enable_s1_donchian", StrategyName.S1_TREND_BREAKOUT)}
          {switchRow("s1_enable_short", "允许顺势做空", {
            indent: true,
            disabled: !watchEnableS1,
          })}
          {switchRow("enable_s2a_squeeze_long", StrategyName.S2A_SQUEEZE_LONG)}
          {switchRow("enable_s2b_exhaustion_short", StrategyName.S2B_EXHAUSTION_SHORT)}
          {switchRow("include_watchlist_in_scan", "将自选币纳入扫描范围")}
        </div>
      </section>

      <section className="space-y-3 border-t border-line pt-5">
        <h3 className="text-xs font-semibold text-muted">核心风控红线</h3>
        <div className="grid gap-x-4 gap-y-2 md:grid-cols-3">
          {numField("leverage", "默认逐仓杠杆", {
            unit: "x",
            min: 1,
            max: 10,
            step: 1,
            integer: true,
            stepper: true,
            hint: "1–10x",
          })}
          {numField("risk_per_trade_pct", "单笔风险比例", {
            unit: "%",
            min: 0.2,
            max: 10,
            step: 0.1,
            hint: "0.2–10%",
          })}
          {numField("max_concurrent_positions", "最大同时持仓", {
            unit: "个",
            min: 1,
            max: 10,
            step: 1,
            integer: true,
            stepper: true,
            hint: "1–10",
          })}
          {numField("daily_max_loss_pct", "单日亏损熔断", {
            unit: "%",
            min: 1,
            max: 30,
            step: 0.5,
            hint: "1–30%",
          })}
          {numField("max_drawdown_pct", "总回撤急停", {
            unit: "%",
            min: 5,
            max: 60,
            step: 0.5,
            hint: "5–60%",
          })}
          {numField("fat_finger_confirm_usdt", "胖手指确认阈值", {
            unit: "USDT",
            min: 0,
            step: 50,
            hint: "≥ 0",
          })}
        </div>
      </section>

      <section className="border-t border-line pt-4">
        <button
          type="button"
          onClick={onToggleAdvancedStrategy}
          className="flex w-full items-center justify-between gap-2 text-left"
        >
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-ink">
            {advancedStrategyOpen ? (
              <ChevronDown className="h-4 w-4 text-muted" />
            ) : (
              <ChevronRight className="h-4 w-4 text-muted" />
            )}
            高级扫描与模拟参数
          </span>
        </button>

        {!advancedStrategyOpen ? (
          <p className="num mt-1 pl-5 text-xs text-muted">
            模拟本金 {Number(watchPaperInit) || 500} USDT · 轮询 {Number(watchPollSec) || 30}s ·
            费率 {Number(watchFeeRatePct || 0).toFixed(2)}%
          </p>
        ) : (
          <div className="mt-4 space-y-5">
            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold text-muted">仓位与模拟成本</h4>
              <div className="grid gap-x-4 gap-y-2 md:grid-cols-3">
                {numField("paper_initial_usdt", "模拟盘初始本金", {
                  unit: "USDT",
                  min: 10,
                  step: 50,
                  hint: "≥ 10",
                })}
                {numField("max_notional_equity_ratio", "最大名义仓位/净值比", {
                  unit: "x",
                  min: 0.1,
                  max: 3,
                  step: 0.1,
                  hint: "0.1–3",
                })}
                {numField("max_single_order_usdt", "单笔名义上限", {
                  unit: "USDT",
                  min: 10,
                  step: 50,
                  hint: "≥ 10",
                })}
                {numField("fee_rate_pct", "模拟手续费率", {
                  unit: "%",
                  min: 0,
                  max: 2,
                  step: 0.01,
                  hint: "0–2%",
                })}
                {numField("slippage_rate_pct", "模拟滑点率", {
                  unit: "%",
                  min: 0,
                  max: 2,
                  step: 0.01,
                  hint: "0–2%",
                })}
              </div>
            </div>

            <div className="space-y-2.5 border-t border-line-subtle pt-4">
              <h4 className="text-xs font-semibold text-muted">扫描池门槛</h4>
              <div className="grid gap-x-4 gap-y-2 md:grid-cols-3">
                {numField("s1_min_quote_volume_m", "顺势突破最小成交额", {
                  unit: "M USDT",
                  min: 0,
                  step: 5,
                  hint: "≥ 0",
                })}
                {numField("s2_min_quote_volume_m", "资金异动最小成交额", {
                  unit: "M USDT",
                  min: 0,
                  step: 5,
                  hint: "≥ 0",
                })}
                {numField("poll_interval_sec", "扫描轮询间隔", {
                  unit: "秒",
                  min: 10,
                  max: 300,
                  step: 5,
                  integer: true,
                  stepper: true,
                  hint: "10–300 秒",
                })}
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-1">
                  <label className="text-xs font-medium text-muted">顺势突破候选币池</label>
                  <HelpTip content="使用英文逗号分隔的大写币种代码，例如 BTCUSDT,ETHUSDT,SOLUSDT。" />
                </div>
                <Input
                  className="num uppercase"
                  placeholder="BTCUSDT,ETHUSDT,SOLUSDT"
                  {...form.register("s1_pool_text")}
                />
              </div>
            </div>
          </div>
        )}
      </section>
    </>
  );
}
