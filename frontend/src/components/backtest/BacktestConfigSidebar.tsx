import { Controller, type Control, type FieldErrors, type UseFormSetValue } from "react-hook-form";
import {
  AlertTriangle,
  PanelLeftClose,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
} from "lucide-react";
import {
  BacktestParamsSections,
  type BacktestFormValues,
} from "@/components/backtest/BacktestParamsSections";
import {
  BACKTEST_STRATEGY_META,
  type BacktestStrategyId,
  type S1RangeMode,
  type S2RangeMode,
} from "@/components/backtest/strategyMeta";
import { WatchlistSymbolSelect } from "@/components/market/WatchlistSymbolSelect";
import { Button } from "@/components/ui/button";
import { DateRangePicker } from "@/components/ui/date-picker";
import { NumberInput } from "@/components/ui/number-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { HelpTip, Tooltip } from "@/components/ui/tooltip";
import type { BacktestProgress } from "@/types/backtest";
import { cn } from "@/utils/cn";

export type S1Timeframe = "15m" | "1h" | "4h" | "1d";
export type S2Timeframe = "5m" | "15m" | "1h" | "4h";

export interface BacktestConfigSidebarProps {
  width: number;
  control: Control<BacktestFormValues>;
  errors: FieldErrors<BacktestFormValues>;
  setValue: UseFormSetValue<BacktestFormValues>;
  allValues: BacktestFormValues;
  isS2: boolean;
  isSpot: boolean;
  isRunning: boolean;
  hasEligibleSymbol: boolean;
  activeJobId: string | null;
  progress: BacktestProgress | null;
  syncingArchive: boolean;
  syncArchiveDays: number | null;
  s1TimeframeOptions: S1Timeframe[];
  s2TimeframeOptions: S2Timeframe[];
  s1RangeMode: S1RangeMode;
  s2RangeMode: S2RangeMode;
  strategiesError: boolean;
  advancedOpen: boolean;
  strategyParamsOpen: boolean;
  unlockedParams: string[];
  onToggleParamLock: (key: string) => void;
  onApplyLockPreset: (preset: "core" | "all" | "none") => void;
  onRetryStrategies: () => void;
  onCollapse: () => void;
  onSubmit: (e?: React.BaseSyntheticEvent) => Promise<void>;
  onCancel: () => void;
  onResetAll: () => void;
  onResetRisk: () => void;
  onResetStrategy: () => void;
  onToggleRisk: () => void;
  onToggleStrategy: () => void;
  onSyncS2Archive: (days: number) => void;
  onSetRangeDraft: (patch: {
    s1RangeMode?: S1RangeMode;
    s2RangeMode?: S2RangeMode;
    startDate?: string;
    endDate?: string;
  }) => void;
  onGoAddWatchlist: () => void;
}

export function BacktestConfigSidebar({
  width,
  control,
  errors,
  setValue,
  allValues,
  isS2,
  isSpot,
  isRunning,
  hasEligibleSymbol,
  activeJobId,
  progress,
  syncingArchive,
  syncArchiveDays,
  s1TimeframeOptions,
  s2TimeframeOptions,
  s1RangeMode,
  s2RangeMode,
  strategiesError,
  advancedOpen,
  strategyParamsOpen,
  unlockedParams,
  onToggleParamLock,
  onApplyLockPreset,
  onRetryStrategies,
  onCollapse,
  onSubmit,
  onCancel,
  onResetAll,
  onResetRisk,
  onResetStrategy,
  onToggleRisk,
  onToggleStrategy,
  onSyncS2Archive,
  onSetRangeDraft,
  onGoAddWatchlist,
}: BacktestConfigSidebarProps) {
  const watchSymbol = allValues.symbol;
  const watchMarket = allValues.market;
  const watchStartDate = allValues.startDate ?? "";
  const watchEndDate = allValues.endDate ?? "";

  return (
    <aside
      style={{ width }}
      className="flex h-full shrink-0 flex-col bg-panel"
    >
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-3.5">
        <span className="text-sm font-semibold text-ink">回测配置</span>
        <div className="flex items-center gap-0.5">
          <Tooltip content="恢复当前策略全部默认参数">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              disabled={isRunning}
              onClick={onResetAll}
              aria-label="恢复当前策略全部默认参数"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
          </Tooltip>
          <Tooltip content="收起参数栏">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={onCollapse}
              aria-label="收起参数栏"
            >
              <PanelLeftClose className="h-4 w-4" />
            </Button>
          </Tooltip>
        </div>
      </div>

      <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
        <div className="flex-1 space-y-4 overflow-y-auto px-3.5 py-3.5">
          {strategiesError ? (
            <div className="flex items-center justify-between gap-2 rounded-md border border-down/40 bg-down/10 px-2.5 py-2 text-xs text-down">
              <span className="flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                策略元数据加载失败
              </span>
              <Button type="button" size="xs" variant="outline" onClick={onRetryStrategies}>
                重试
              </Button>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted">交易策略</label>
            <Controller
              control={control}
              name="strategy"
              render={({ field }) => (
                <Select
                  disabled={isRunning}
                  value={field.value}
                  onValueChange={(v) => {
                    const nextStrat = v as BacktestStrategyId;
                    if (nextStrat !== field.value) {
                      field.onChange(nextStrat);
                      setValue(
                        "timeframe",
                        nextStrat === "s2_oi_funding" ? "15m" : "1h",
                        { shouldValidate: true }
                      );
                      if (nextStrat === "s2_oi_funding") {
                        setValue(
                          "days",
                          s2RangeMode === "custom" ? 14 : Number(s2RangeMode) || 7,
                          { shouldValidate: true }
                        );
                      }
                    }
                  }}
                >
                  <SelectTrigger>
                    <SelectValue>{BACKTEST_STRATEGY_META[field.value].name}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {(["s1_donchian", "s2_oi_funding"] as BacktestStrategyId[]).map(
                      (id) => (
                        <SelectItem key={id} value={id} className="py-2">
                          <div className="flex flex-col gap-0.5">
                            <span className="text-[13px] font-medium text-ink">
                              {BACKTEST_STRATEGY_META[id].name}
                            </span>
                            <span className="text-[11px] text-muted">
                              {BACKTEST_STRATEGY_META[id].subtitle}
                            </span>
                          </div>
                        </SelectItem>
                      )
                    )}
                  </SelectContent>
                </Select>
              )}
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted">自选币种</label>
            <WatchlistSymbolSelect
              value={watchSymbol}
              market={watchMarket}
              futuresOnly={isS2}
              disabled={isRunning}
              error={errors.symbol?.message}
              onChange={(sym, mkt) => {
                setValue("symbol", sym, { shouldValidate: true });
                setValue("market", mkt, { shouldValidate: true });
              }}
              onGoAddWatchlist={onGoAddWatchlist}
            />
            {errors.symbol?.message ? (
              <p className="text-[11px] text-down">{errors.symbol.message}</p>
            ) : null}
          </div>

          {isS2 ? (
            <div className="space-y-2">
              <label className="text-xs font-medium text-muted">周期与范围</label>
              <div className="grid grid-cols-[2fr_3fr] gap-2">
                <Controller
                  control={control}
                  name="timeframe"
                  render={({ field }) => (
                    <Select
                      disabled={isRunning}
                      value={field.value}
                      onValueChange={(v) => field.onChange(v)}
                    >
                      <SelectTrigger size="sm" className="font-mono">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {s2TimeframeOptions.map((tf) => (
                          <SelectItem key={tf} value={tf} className="font-mono">
                            {tf}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
                <Select
                  disabled={isRunning}
                  value={s2RangeMode}
                  onValueChange={(v) => {
                    const nextMode = v as S2RangeMode;
                    onSetRangeDraft({ s2RangeMode: nextMode });
                    if (nextMode !== "custom") {
                      setValue("days", Number(nextMode));
                    }
                  }}
                >
                  <SelectTrigger size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="3">近 3 天</SelectItem>
                    <SelectItem value="7">近 7 天</SelectItem>
                    <SelectItem value="14">近 14 天</SelectItem>
                    <SelectItem value="28">近 28 天</SelectItem>
                    <SelectItem value="60">近 60 天</SelectItem>
                    <SelectItem value="90">近 90 天</SelectItem>
                    <SelectItem value="180">近 180 天</SelectItem>
                    <SelectItem value="custom">自定义日期</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {s2RangeMode === "custom" ? (
                <DateRangePicker
                  size="sm"
                  disabled={isRunning}
                  placeholder="选择起止日期"
                  value={{ start: watchStartDate, end: watchEndDate }}
                  onChange={(next) => {
                    setValue("startDate", next.start);
                    setValue("endDate", next.end);
                    onSetRangeDraft({ startDate: next.start, endDate: next.end });
                  }}
                />
              ) : null}
              {syncArchiveDays !== null ? (
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    className="flex-1"
                    loading={syncingArchive}
                    disabled={!watchSymbol || isRunning}
                    onClick={() => onSyncS2Archive(syncArchiveDays)}
                  >
                    {!syncingArchive ? <RefreshCw className="h-3 w-3" /> : null}
                    同步近 {syncArchiveDays} 天历史归档
                  </Button>
                  <HelpTip content="超过 30 天的 5m OI/买卖比需从 Binance Vision 同步历史归档。" />
                </div>
              ) : null}
              {errors.timeframe?.message ? (
                <p className="text-[11px] text-down">{errors.timeframe.message}</p>
              ) : null}
              {errors.days?.message ? (
                <p className="text-[11px] text-down">{errors.days.message}</p>
              ) : null}
            </div>
          ) : (
            <div className="space-y-2">
              <label className="text-xs font-medium text-muted">周期与范围</label>
              <div className="grid grid-cols-[2fr_3fr] gap-2">
                <Controller
                  control={control}
                  name="timeframe"
                  render={({ field }) => (
                    <Select
                      disabled={isRunning}
                      value={field.value}
                      onValueChange={(v) => field.onChange(v)}
                    >
                      <SelectTrigger size="sm" className="font-mono">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {s1TimeframeOptions.map((tf) => (
                          <SelectItem key={tf} value={tf} className="font-mono">
                            {tf}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
                <Select
                  disabled={isRunning}
                  value={s1RangeMode}
                  onValueChange={(v) =>
                    onSetRangeDraft({ s1RangeMode: v as S1RangeMode })
                  }
                >
                  <SelectTrigger size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="7d">近 7 天</SelectItem>
                    <SelectItem value="30d">近 30 天</SelectItem>
                    <SelectItem value="90d">近 90 天</SelectItem>
                    <SelectItem value="custom">自定义日期</SelectItem>
                    <SelectItem value="limit">按 K 线根数</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {s1RangeMode === "custom" ? (
                <DateRangePicker
                  size="sm"
                  disabled={isRunning}
                  placeholder="选择起止日期"
                  value={{ start: watchStartDate, end: watchEndDate }}
                  onChange={(next) => {
                    setValue("startDate", next.start);
                    setValue("endDate", next.end);
                    onSetRangeDraft({ startDate: next.start, endDate: next.end });
                  }}
                />
              ) : null}

              {s1RangeMode === "limit" ? (
                <div className="space-y-1">
                  <Controller
                    control={control}
                    name="limit"
                    render={({ field }) => (
                      <NumberInput
                        size="sm"
                        integer
                        stepper
                        unit="根"
                        min={220}
                        max={5000}
                        step={10}
                        disabled={isRunning}
                        value={field.value}
                        onValueChange={field.onChange}
                        onBlur={field.onBlur}
                        name={field.name}
                        invalid={Boolean(errors.limit)}
                      />
                    )}
                  />
                  {errors.limit?.message ? (
                    <p className="text-[11px] text-down">{errors.limit.message}</p>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}

          <BacktestParamsSections
            control={control}
            errors={errors}
            values={allValues}
            isS2={isS2}
            isSpot={isSpot}
            isRunning={isRunning}
            riskOpen={advancedOpen}
            strategyOpen={strategyParamsOpen}
            unlockedParams={unlockedParams}
            onToggleParamLock={onToggleParamLock}
            onApplyLockPreset={onApplyLockPreset}
            onToggleRisk={onToggleRisk}
            onToggleStrategy={onToggleStrategy}
            onResetRisk={onResetRisk}
            onResetStrategy={onResetStrategy}
          />
        </div>

        <div className="mt-auto shrink-0 space-y-2 border-t border-line/70 p-3">
          {progress && (isRunning || progress.status === "FAILED") ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span
                  className={cn(
                    "truncate",
                    progress.status === "FAILED" ? "text-down" : "text-muted"
                  )}
                >
                  {progress.stage}
                </span>
                <span className="num shrink-0 text-ink">
                  {Math.round(progress.progress)}%
                </span>
              </div>
              <div className="h-1 w-full overflow-hidden rounded-full bg-elevated">
                <div
                  className={cn(
                    "h-full transition-all duration-150",
                    progress.status === "FAILED" ? "bg-down" : "bg-accent"
                  )}
                  style={{ width: `${Math.min(100, Math.max(0, progress.progress))}%` }}
                />
              </div>
            </div>
          ) : null}

          <div className="flex gap-2">
            <Button
              type="submit"
              className="flex-1"
              disabled={!hasEligibleSymbol}
              loading={isRunning}
            >
              {!isRunning ? <Play className="h-3.5 w-3.5" /> : null}
              {isRunning ? "回测计算中…" : "开始回测"}
            </Button>
            {isRunning && activeJobId && activeJobId !== "pending" ? (
              <Tooltip content="取消回测">
                <Button
                  type="button"
                  variant="danger"
                  size="icon"
                  onClick={onCancel}
                  aria-label="取消回测"
                >
                  <Square className="h-3.5 w-3.5" />
                </Button>
              </Tooltip>
            ) : null}
          </div>
        </div>
      </form>
    </aside>
  );
}
