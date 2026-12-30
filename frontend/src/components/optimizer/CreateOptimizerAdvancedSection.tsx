import { ChevronDown, ChevronRight, RotateCcw } from "lucide-react";
import { SESSION_OVERRIDE_FIELD_META } from "@/components/optimizer/s1ParamMeta";
import { Badge } from "@/components/ui/badge";
import { NumberInput } from "@/components/ui/number-input";
import { HelpTip } from "@/components/ui/tooltip";
import type {
  OptimizerMetaResponse,
  S1FixedParamsOverride,
  SearchSpaceOverride,
  SearchSpaceParamSpec,
  SessionRiskOverride,
} from "@/types/optimizer";
import { cn } from "@/utils/cn";

export interface CreateOptimizerAdvancedSectionProps {
  open: boolean;
  onToggle: () => void;
  totalOverrideCount: number;
  fieldErrors: Record<string, string>;
  maxRounds: string;
  trialsPerRound: string;
  minOosTrades: string;
  isDays: string;
  oosDays: string;
  embargoDays: string;
  onChangeMaxRounds: (v: string) => void;
  onChangeTrialsPerRound: (v: string) => void;
  onChangeMinOosTrades: (v: string) => void;
  onChangeIsDays: (v: string) => void;
  onChangeOosDays: (v: string) => void;
  onChangeEmbargoDays: (v: string) => void;
  specs: Record<string, SearchSpaceParamSpec>;
  rangeInputs: Record<string, { min: string; max: string }>;
  onChangeRangeInputs: React.Dispatch<
    React.SetStateAction<Record<string, { min: string; max: string }>>
  >;
  rangeErrors: Record<string, string>;
  rangeOverride: SearchSpaceOverride;
  overrideCount: number;
  hasRangeError: boolean;
  onResetRanges: () => void;
  riskPerTradePct: string;
  maxConcurrentPositions: string;
  dcExitPeriod: string;
  maxStretchAtr: string;
  breakevenR: string;
  volMultiplier: string;
  onChangeRiskPerTradePct: (v: string) => void;
  onChangeMaxConcurrentPositions: (v: string) => void;
  onChangeDcExitPeriod: (v: string) => void;
  onChangeMaxStretchAtr: (v: string) => void;
  onChangeBreakevenR: (v: string) => void;
  onChangeVolMultiplier: (v: string) => void;
  sessionOverrideErrors: Record<string, string>;
  riskOverride: SessionRiskOverride;
  fixedParamsOverride: S1FixedParamsOverride;
  sessionOverrideCount: number;
  hasSessionOverrideError: boolean;
  onResetSessionOverrides: () => void;
  meta: OptimizerMetaResponse | undefined;
}

export function CreateOptimizerAdvancedSection({
  open,
  onToggle,
  totalOverrideCount,
  fieldErrors,
  maxRounds,
  trialsPerRound,
  minOosTrades,
  isDays,
  oosDays,
  embargoDays,
  onChangeMaxRounds,
  onChangeTrialsPerRound,
  onChangeMinOosTrades,
  onChangeIsDays,
  onChangeOosDays,
  onChangeEmbargoDays,
  specs,
  rangeInputs,
  onChangeRangeInputs,
  rangeErrors,
  rangeOverride,
  overrideCount,
  hasRangeError,
  onResetRanges,
  riskPerTradePct,
  maxConcurrentPositions,
  dcExitPeriod,
  maxStretchAtr,
  breakevenR,
  volMultiplier,
  onChangeRiskPerTradePct,
  onChangeMaxConcurrentPositions,
  onChangeDcExitPeriod,
  onChangeMaxStretchAtr,
  onChangeBreakevenR,
  onChangeVolMultiplier,
  sessionOverrideErrors,
  riskOverride,
  fixedParamsOverride,
  sessionOverrideCount,
  hasSessionOverrideError,
  onResetSessionOverrides,
  meta,
}: CreateOptimizerAdvancedSectionProps) {
  const lockedTooltip = `当前手续费 ${(Number(meta?.runtimeRiskConfig?.feeRate ?? 0.0005) * 100).toFixed(3)}% · 滑点 ${(Number(meta?.runtimeRiskConfig?.slippageRate ?? 0.0005) * 100).toFixed(3)}% · 硬锁 ≤${String(meta?.lockedRiskInvariants?.leverage ?? 3)}x 逐仓 · 回撤红线 ≤${String(meta?.lockedRiskInvariants?.maxDrawdownPct ?? 20)}% · 盲测锁箱 20%`;

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-control/45">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-medium text-ink transition-colors hover:bg-hover/40"
      >
        <div className="flex items-center gap-1.5">
          <span>高级设置</span>
          <HelpTip content="可自定义 WFA 滚动窗口、4 维搜索区间、会话级风控与 S1 策略固定行为。" />
          {totalOverrideCount > 0 ? (
            <Badge variant="accent" className="num px-1.5 py-0 text-[10px]">
              已自定义 {totalOverrideCount} 项
            </Badge>
          ) : null}
        </div>
        {open ? (
          <ChevronDown className="h-4 w-4 text-muted" />
        ) : (
          <ChevronRight className="h-4 w-4 text-muted" />
        )}
      </button>

      {open ? (
        <div className="space-y-4 border-t border-line p-3.5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <label className="text-[11px] text-muted">最大轮次</label>
                <HelpTip content="范围 1~5 轮；每轮基于上一轮高原邻域自适应收窄搜索范围。" />
              </div>
              <NumberInput
                size="sm"
                integer
                min={1}
                max={5}
                invalid={Boolean(fieldErrors.maxRounds)}
                value={maxRounds}
                onValueChange={onChangeMaxRounds}
              />
              {fieldErrors.maxRounds ? (
                <p className="text-[10.5px] text-down">{fieldErrors.maxRounds}</p>
              ) : null}
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <label className="text-[11px] text-muted">每轮试验数</label>
                <HelpTip content="范围 8~60 组；数值越大覆盖越充分，但计算耗时也相应增加。" />
              </div>
              <NumberInput
                size="sm"
                integer
                min={8}
                max={60}
                invalid={Boolean(fieldErrors.trialsPerRound)}
                value={trialsPerRound}
                onValueChange={onChangeTrialsPerRound}
              />
              {fieldErrors.trialsPerRound ? (
                <p className="text-[10.5px] text-down">{fieldErrors.trialsPerRound}</p>
              ) : null}
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <label className="text-[11px] text-muted">最小 OOS 笔数</label>
                <HelpTip content="范围 20~200 笔；样本量不足的候选无法通过统计显著性门禁。" />
              </div>
              <NumberInput
                size="sm"
                integer
                min={20}
                max={200}
                invalid={Boolean(fieldErrors.minOosTrades)}
                value={minOosTrades}
                onValueChange={onChangeMinOosTrades}
              />
              {fieldErrors.minOosTrades ? (
                <p className="text-[10.5px] text-down">{fieldErrors.minOosTrades}</p>
              ) : null}
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <label className="text-[11px] text-muted">IS 窗口</label>
                <HelpTip content="样本内训练窗口长度，范围 30~180 天。" />
              </div>
              <NumberInput
                size="sm"
                integer
                min={30}
                max={180}
                unit="天"
                invalid={Boolean(fieldErrors.isDays)}
                value={isDays}
                onValueChange={onChangeIsDays}
              />
              {fieldErrors.isDays ? (
                <p className="text-[10.5px] text-down">{fieldErrors.isDays}</p>
              ) : null}
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <label className="text-[11px] text-muted">OOS 窗口</label>
                <HelpTip content="样本外验证窗口长度及滚动步长，范围 14~60 天。" />
              </div>
              <NumberInput
                size="sm"
                integer
                min={14}
                max={60}
                unit="天"
                invalid={Boolean(fieldErrors.oosDays)}
                value={oosDays}
                onValueChange={onChangeOosDays}
              />
              {fieldErrors.oosDays ? (
                <p className="text-[10.5px] text-down">{fieldErrors.oosDays}</p>
              ) : null}
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <label className="text-[11px] text-muted">IS/OOS 隔离期</label>
                <HelpTip content="样本内与样本外之间的隔离开窗天数（0~14 天），减少边界持仓泄漏。" />
              </div>
              <NumberInput
                size="sm"
                integer
                min={0}
                max={14}
                unit="天"
                invalid={Boolean(fieldErrors.embargoDays)}
                value={embargoDays}
                onValueChange={onChangeEmbargoDays}
              />
              {fieldErrors.embargoDays ? (
                <p className="text-[10.5px] text-down">{fieldErrors.embargoDays}</p>
              ) : null}
            </div>
          </div>

          {Object.keys(specs).length > 0 ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 text-[11px] font-medium text-muted">
                  <span>搜索区间</span>
                  <HelpTip content="4 维白名单搜索上下限，不可突破后端硬界；保持默认即全区间搜索。" />
                </div>
                <button
                  type="button"
                  onClick={onResetRanges}
                  disabled={overrideCount === 0 && !hasRangeError}
                  className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-muted transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40"
                >
                  <RotateCcw className="h-3 w-3" /> 恢复默认
                </button>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                {Object.entries(specs).map(([key, spec]) => {
                  const val = rangeInputs[key] ?? {
                    min: String(spec.hardMin),
                    max: String(spec.hardMax),
                  };
                  const err = rangeErrors[key];
                  const isOverridden = key in rangeOverride;
                  const lo = Number(val.min);
                  const hi = Number(val.max);
                  const span = Math.max(1e-6, spec.hardMax - spec.hardMin);
                  const validNum =
                    Number.isFinite(lo) && Number.isFinite(hi) && hi >= lo;
                  const barLeft = validNum
                    ? Math.max(0, Math.min(100, ((lo - spec.hardMin) / span) * 100))
                    : 0;
                  const barRight = validNum
                    ? Math.max(0, Math.min(100, ((hi - spec.hardMin) / span) * 100))
                    : 100;
                  const barWidth = Math.max(4, barRight - barLeft);

                  return (
                    <div
                      key={key}
                      className={cn(
                        "min-w-0 rounded-md border p-2.5 text-xs transition-colors",
                        err
                          ? "border-down/60 bg-down/5"
                          : isOverridden
                            ? "border-accent/45 bg-accent/10"
                            : "border-line bg-elevated/30"
                      )}
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1">
                          <span className="truncate font-medium text-ink">{spec.label}</span>
                          <HelpTip
                            content={`硬边界 [${spec.hardMin}, ${spec.hardMax}] · 步长 ${spec.step}，区间宽度至少 2 个步长。`}
                          />
                        </div>
                        <span className="num shrink-0 text-[10px] text-muted">
                          [{spec.hardMin}, {spec.hardMax}]
                        </span>
                      </div>
                      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
                        <NumberInput
                          size="sm"
                          integer={spec.isInt}
                          min={spec.hardMin}
                          max={spec.hardMax}
                          step={spec.step}
                          invalid={Boolean(err)}
                          value={val.min}
                          onValueChange={(v) =>
                            onChangeRangeInputs((prev) => ({
                              ...prev,
                              [key]: { ...val, min: v },
                            }))
                          }
                        />
                        <span className="text-muted">~</span>
                        <NumberInput
                          size="sm"
                          integer={spec.isInt}
                          min={spec.hardMin}
                          max={spec.hardMax}
                          step={spec.step}
                          invalid={Boolean(err)}
                          value={val.max}
                          onValueChange={(v) =>
                            onChangeRangeInputs((prev) => ({
                              ...prev,
                              [key]: { ...val, max: v },
                            }))
                          }
                        />
                      </div>
                      <div className="relative mt-2 h-1.5 w-full overflow-hidden rounded-full bg-canvas">
                        <div
                          className={cn(
                            "absolute top-0 h-1.5 rounded-full transition-all",
                            err
                              ? "bg-down/70"
                              : isOverridden
                                ? "bg-accent"
                                : "bg-muted/45"
                          )}
                          style={{
                            left: `${barLeft}%`,
                            width: `${Math.min(100 - barLeft, barWidth)}%`,
                          }}
                        />
                      </div>
                      {err ? (
                        <div className="mt-1 text-[10.5px] text-down">{err}</div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="space-y-3 border-t border-line/70 pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 text-[11px] font-medium text-muted">
                <span>会话级风控</span>
                <HelpTip
                  maxWidth={320}
                  content={`仅对本次实验生效，不修改全局实盘设置。\n${lockedTooltip}`}
                />
              </div>
              <button
                type="button"
                onClick={onResetSessionOverrides}
                disabled={sessionOverrideCount === 0 && !hasSessionOverrideError}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-muted transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40"
              >
                <RotateCcw className="h-3 w-3" /> 恢复默认
              </button>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              {SESSION_OVERRIDE_FIELD_META.filter((f) => f.group === "risk").map((field) => {
                const val =
                  field.key === "riskPerTradePct"
                    ? riskPerTradePct
                    : maxConcurrentPositions;
                const onChange =
                  field.key === "riskPerTradePct"
                    ? onChangeRiskPerTradePct
                    : onChangeMaxConcurrentPositions;
                const err = sessionOverrideErrors[field.key];
                const isOverridden = field.key in riskOverride;
                return (
                  <div
                    key={field.key}
                    className={cn(
                      "rounded-md border p-2.5 text-xs transition-colors",
                      err
                        ? "border-down/60 bg-down/5"
                        : isOverridden
                          ? "border-accent/45 bg-accent/10"
                          : "border-line bg-elevated/30"
                    )}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1">
                        <span className="truncate font-medium text-ink">{field.label}</span>
                        <HelpTip content={`${field.hint}（范围 ${field.min}~${field.max}，步长 ${field.step}）`} />
                      </div>
                      <span className="num shrink-0 text-[10px] text-muted">
                        {field.min}~{field.max}
                      </span>
                    </div>
                    <NumberInput
                      size="sm"
                      integer={field.isInt}
                      min={field.min}
                      max={field.max}
                      step={field.step}
                      unit={field.unit}
                      invalid={Boolean(err)}
                      value={val}
                      onValueChange={onChange}
                    />
                    {err ? (
                      <div className="mt-1 text-[10.5px] text-down">{err}</div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-1 pt-1 text-[11px] font-medium text-muted">
              <span>S1 行为微调</span>
              <HelpTip content="作为本次实验的固定前提，不进入 4 维自动搜索。" />
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              {SESSION_OVERRIDE_FIELD_META.filter((f) => f.group === "strategy").map((field) => {
                const val =
                  field.key === "dc_exit_period"
                    ? dcExitPeriod
                    : field.key === "max_stretch_atr"
                      ? maxStretchAtr
                      : field.key === "breakeven_r"
                        ? breakevenR
                        : volMultiplier;
                const onChange =
                  field.key === "dc_exit_period"
                    ? onChangeDcExitPeriod
                    : field.key === "max_stretch_atr"
                      ? onChangeMaxStretchAtr
                      : field.key === "breakeven_r"
                        ? onChangeBreakevenR
                        : onChangeVolMultiplier;
                const err = sessionOverrideErrors[field.key];
                const isOverridden = field.key in fixedParamsOverride;
                const rangeText =
                  field.allowedZero && field.nonzeroMin !== undefined
                    ? `0 或 ${field.nonzeroMin}~${field.max}`
                    : `${field.min}~${field.max}`;
                return (
                  <div
                    key={field.key}
                    className={cn(
                      "rounded-md border p-2.5 text-xs transition-colors",
                      err
                        ? "border-down/60 bg-down/5"
                        : isOverridden
                          ? "border-accent/45 bg-accent/10"
                          : "border-line bg-elevated/30"
                    )}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1">
                        <span className="truncate font-medium text-ink">{field.label}</span>
                        <HelpTip content={`${field.hint}（范围 ${rangeText}，步长 ${field.step}）`} />
                      </div>
                      <span className="num shrink-0 text-[10px] text-muted">{rangeText}</span>
                    </div>
                    <NumberInput
                      size="sm"
                      integer={field.isInt}
                      min={field.min}
                      max={field.max}
                      step={field.step}
                      unit={field.unit}
                      invalid={Boolean(err)}
                      value={val}
                      onValueChange={onChange}
                    />
                    {err ? (
                      <div className="mt-1 text-[10.5px] text-down">{err}</div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
