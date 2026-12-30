import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, FlaskConical, Play } from "lucide-react";
import { toast } from "sonner";
import { startOptimizerSession } from "@/api/endpoints";
import { CreateOptimizerAdvancedSection } from "@/components/optimizer/CreateOptimizerAdvancedSection";
import { FuturesPoolPicker } from "@/components/optimizer/FuturesPoolPicker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { NumberInput } from "@/components/ui/number-input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Switch } from "@/components/ui/switch";
import { HelpTip } from "@/components/ui/tooltip";
import { StrategyName } from "@/constants/strategies";
import { useOptimizerStore } from "@/stores/useOptimizerStore";
import type {
  OptimizerMetaResponse,
  S1FixedParamsOverride,
  SearchSpaceOverride,
  SearchSpaceParamSpec,
  SessionRiskOverride,
} from "@/types/optimizer";
import { cn } from "@/utils/cn";

function estimateWfaFolds(
  lookbackMonths: number,
  isDays: number,
  oosDays: number,
  embargoDays: number
): {
  devDays: number;
  holdoutDays: number;
  folds: number;
} {
  const totalDays = lookbackMonths * 30;
  const holdoutDays = Math.round(totalDays * 0.2);
  const devDays = totalDays - holdoutDays;
  const usableDays = devDays;
  const effEmbargo = Math.max(0, Math.min(14, Math.floor(embargoDays)));

  let effIs = isDays;
  let effOos = oosDays;
  if (usableDays < effIs + effEmbargo + effOos * 3) {
    const availDays = Math.max(0, usableDays - effEmbargo);
    effOos = Math.max(14, Math.floor(availDays * 0.16));
    effIs = Math.max(30, Math.floor(availDays * 0.42));
  }
  const effStep = effOos;
  let folds = 0;
  let cursor = 0;
  while (cursor + effIs + effEmbargo + effOos <= usableDays) {
    folds += 1;
    cursor += effStep;
  }
  if (folds === 0 && usableDays > 30 + effEmbargo) folds = 1;
  return { devDays, holdoutDays, folds };
}

export function CreateOptimizerModal({
  meta,
  threadId,
  onLaunched,
}: {
  meta: OptimizerMetaResponse | undefined;
  threadId: string | null;
  onLaunched?: (sessionId: string) => void;
}) {
  const queryClient = useQueryClient();
  const open = useOptimizerStore((s) => s.createModalOpen);
  const draft = useOptimizerStore((s) => s.createModalDraft);
  const closeCreateModal = useOptimizerStore((s) => s.closeCreateModal);
  const setActiveSessionId = useOptimizerStore((s) => s.setActiveSessionId);

  const specs = useMemo<Record<string, SearchSpaceParamSpec>>(
    () => meta?.tunableParamSpecs ?? {},
    [meta]
  );

  const supportedTimeframes = useMemo<Array<"1h" | "4h">>(() => {
    const raw = meta?.supportedTimeframes;
    if (Array.isArray(raw) && raw.length > 0) {
      const valid = raw.filter((tf): tf is "1h" | "4h" => tf === "1h" || tf === "4h");
      if (valid.length > 0) return valid;
    }
    return ["1h", "4h"];
  }, [meta]);

  const [symbols, setSymbols] = useState<string[]>([]);
  const [timeframe, setTimeframe] = useState<"1h" | "4h">("1h");
  const [lookbackMonths, setLookbackMonths] = useState("12");
  const [initialUsdt, setInitialUsdt] = useState("500");
  const [maxRounds, setMaxRounds] = useState("3");
  const [trialsPerRound, setTrialsPerRound] = useState("20");
  const [isDays, setIsDays] = useState("90");
  const [oosDays, setOosDays] = useState("30");
  const [embargoDays, setEmbargoDays] = useState("0");
  const [minOosTrades, setMinOosTrades] = useState("80");
  const [enableShort, setEnableShort] = useState(true);
  const [riskPerTradePct, setRiskPerTradePct] = useState("2");
  const [maxConcurrentPositions, setMaxConcurrentPositions] = useState("3");
  const [dcExitPeriod, setDcExitPeriod] = useState("0");
  const [maxStretchAtr, setMaxStretchAtr] = useState("8");
  const [breakevenR, setBreakevenR] = useState("1.5");
  const [volMultiplier, setVolMultiplier] = useState("1.2");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [rangeInputs, setRangeInputs] = useState<
    Record<string, { min: string; max: string }>
  >({});
  const [submitting, setSubmitting] = useState(false);

  const defaultOverrides = useMemo(() => {
    const rawRisk = Number(meta?.runtimeRiskConfig?.riskPerTradePct ?? 2.0);
    const rawConc = Math.round(Number(meta?.runtimeRiskConfig?.maxConcurrentPositions ?? 3));
    const s1 = meta?.defaultS1Params ?? {};
    return {
      riskPerTradePct: Number.isFinite(rawRisk) ? Math.min(2.0, Math.max(0.25, rawRisk)) : 2.0,
      maxConcurrentPositions: Number.isFinite(rawConc) ? Math.min(3, Math.max(1, rawConc)) : 3,
      dc_exit_period: Number.isFinite(s1.dc_exit_period) ? s1.dc_exit_period : 0,
      max_stretch_atr: Number.isFinite(s1.max_stretch_atr) ? s1.max_stretch_atr : 8.0,
      breakeven_r: Number.isFinite(s1.breakeven_r) ? s1.breakeven_r : 1.5,
      vol_multiplier: Number.isFinite(s1.vol_multiplier) ? s1.vol_multiplier : 1.2,
    };
  }, [meta]);

  useEffect(() => {
    if (!open) return;
    const basePool =
      draft?.symbols && draft.symbols.length > 0
        ? draft.symbols
        : meta?.defaultPool && meta.defaultPool.length > 0
          ? meta.defaultPool
          : ["ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT", "SUIUSDT"];
    setSymbols(Array.from(new Set(basePool.map((s) => s.toUpperCase()))));
    setTimeframe(draft?.timeframe === "4h" ? "4h" : "1h");
    setLookbackMonths(String(draft?.lookbackMonths ?? 12));
    setInitialUsdt(String(draft?.initialUsdt ?? 500));
    setMaxRounds(String(draft?.maxRounds ?? 3));
    setTrialsPerRound(String(draft?.trialsPerRound ?? 20));
    setIsDays(String(draft?.isDays ?? 90));
    setOosDays(String(draft?.oosDays ?? 30));
    setEmbargoDays(String(draft?.embargoDays ?? 0));
    setMinOosTrades(
      String(draft?.minOosTrades ?? (draft?.timeframe === "4h" ? 40 : 80))
    );
    setEnableShort(draft?.enableShort ?? true);

    setRiskPerTradePct(String(draft?.riskOverride?.riskPerTradePct ?? defaultOverrides.riskPerTradePct));
    setMaxConcurrentPositions(
      String(draft?.riskOverride?.maxConcurrentPositions ?? defaultOverrides.maxConcurrentPositions)
    );
    setDcExitPeriod(String(draft?.fixedParamsOverride?.dc_exit_period ?? defaultOverrides.dc_exit_period));
    setMaxStretchAtr(String(draft?.fixedParamsOverride?.max_stretch_atr ?? defaultOverrides.max_stretch_atr));
    setBreakevenR(String(draft?.fixedParamsOverride?.breakeven_r ?? defaultOverrides.breakeven_r));
    setVolMultiplier(String(draft?.fixedParamsOverride?.vol_multiplier ?? defaultOverrides.vol_multiplier));

    const nextRanges: Record<string, { min: string; max: string }> = {};
    for (const [k, spec] of Object.entries(specs)) {
      const ov = draft?.searchSpaceOverride?.[k];
      nextRanges[k] = {
        min: String(ov?.min ?? spec.hardMin),
        max: String(ov?.max ?? spec.hardMax),
      };
    }
    setRangeInputs(nextRanges);
    const hasRiskDraft = Boolean(
      draft?.riskOverride &&
        (draft.riskOverride.riskPerTradePct !== undefined ||
          draft.riskOverride.maxConcurrentPositions !== undefined)
    );
    const hasFixedDraft = Boolean(
      draft?.fixedParamsOverride &&
        (draft.fixedParamsOverride.dc_exit_period !== undefined ||
          draft.fixedParamsOverride.max_stretch_atr !== undefined ||
          draft.fixedParamsOverride.breakeven_r !== undefined ||
          draft.fixedParamsOverride.vol_multiplier !== undefined)
    );
    setAdvancedOpen(
      Boolean(
        (draft?.embargoDays && draft.embargoDays > 0) ||
          (draft?.searchSpaceOverride &&
            Object.keys(draft.searchSpaceOverride).length > 0) ||
          hasRiskDraft ||
          hasFixedDraft
      )
    );
  }, [open, draft, meta, specs, defaultOverrides]);

  const baseValidation = useMemo(() => {
    const errors: Record<string, string> = {};
    const parseRange = (
      key: string,
      raw: string,
      label: string,
      min: number,
      max: number,
      integer: boolean
    ): number | null => {
      const trimmed = raw.trim();
      if (!trimmed) {
        errors[key] = `请输入${label}`;
        return null;
      }
      const val = Number(trimmed);
      if (!Number.isFinite(val)) {
        errors[key] = `${label}须为有效数字`;
        return null;
      }
      if (integer && !Number.isInteger(val)) {
        errors[key] = `${label}须为整数`;
        return null;
      }
      if (val < min || val > max) {
        errors[key] = `${label}须在 ${min}~${max} 之间`;
        return null;
      }
      return val;
    };

    return {
      errors,
      values: {
        lookbackMonths: parseRange("lookbackMonths", lookbackMonths, "回溯月数", 6, 24, true),
        initialUsdt: parseRange("initialUsdt", initialUsdt, "初始资金", 100, 100_000, false),
        maxRounds: parseRange("maxRounds", maxRounds, "最大轮次", 1, 5, true),
        trialsPerRound: parseRange("trialsPerRound", trialsPerRound, "每轮试验数", 8, 60, true),
        isDays: parseRange("isDays", isDays, "IS 窗口", 30, 180, true),
        oosDays: parseRange("oosDays", oosDays, "OOS 窗口", 14, 60, true),
        embargoDays: parseRange("embargoDays", embargoDays, "IS/OOS 隔离期", 0, 14, true),
        minOosTrades: parseRange("minOosTrades", minOosTrades, "最小 OOS 笔数", 20, 200, true),
      },
    };
  }, [lookbackMonths, initialUsdt, maxRounds, trialsPerRound, isDays, oosDays, embargoDays, minOosTrades]);

  const fieldErrors = baseValidation.errors;
  const advancedErrorKeys = ["maxRounds", "trialsPerRound", "isDays", "oosDays", "embargoDays", "minOosTrades"];
  const hasFieldError = Object.keys(fieldErrors).length > 0;
  const previewLookback = baseValidation.values.lookbackMonths ?? 12;
  const previewIsDays = baseValidation.values.isDays ?? 90;
  const previewOosDays = baseValidation.values.oosDays ?? 30;
  const previewEmbargoDays = baseValidation.values.embargoDays ?? 0;
  const estimatedTrials =
    (baseValidation.values.maxRounds ?? 3) * (baseValidation.values.trialsPerRound ?? 20) + 1;

  const preview = useMemo(
    () =>
      estimateWfaFolds(
        previewLookback,
        previewIsDays,
        previewOosDays,
        previewEmbargoDays
      ),
    [previewLookback, previewIsDays, previewOosDays, previewEmbargoDays]
  );

  const rangeValidation = useMemo(() => {
    const errors: Record<string, string> = {};
    const override: SearchSpaceOverride = {};
    for (const [key, spec] of Object.entries(specs)) {
      const raw = rangeInputs[key];
      if (!raw) continue;
      const lo = Number(raw.min);
      const hi = Number(raw.max);
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
        errors[key] = "请输入有效数值";
        continue;
      }
      if (lo < spec.hardMin || hi > spec.hardMax) {
        errors[key] = `须在硬界 [${spec.hardMin}, ${spec.hardMax}] 内`;
        continue;
      }
      if (hi - lo < 2 * spec.step - 1e-9) {
        errors[key] = `区间宽度至少 2 个步长 (${2 * spec.step})`;
        continue;
      }
      if (lo !== spec.hardMin || hi !== spec.hardMax) {
        override[key] = { min: lo, max: hi };
      }
    }
    return { errors, override };
  }, [specs, rangeInputs]);

  const sessionOverrideValidation = useMemo(() => {
    const errors: Record<string, string> = {};
    const riskOverride: SessionRiskOverride = {};
    const fixedParamsOverride: S1FixedParamsOverride = {};

    const parseOverride = (
      key: string,
      raw: string,
      label: string,
      min: number,
      max: number,
      isInt: boolean,
      allowedZero?: boolean,
      nonzeroMin?: number
    ): number | null => {
      const trimmed = raw.trim();
      if (!trimmed) {
        errors[key] = `请输入${label}`;
        return null;
      }
      const val = Number(trimmed);
      if (!Number.isFinite(val)) {
        errors[key] = `${label}须为有效数字`;
        return null;
      }
      if (isInt && !Number.isInteger(val)) {
        errors[key] = `${label}须为整数`;
        return null;
      }
      if (allowedZero && nonzeroMin !== undefined) {
        if (val !== 0 && (val < nonzeroMin || val > max)) {
          errors[key] = `须为 0（关闭）或在 ${nonzeroMin}~${max} 之间`;
          return null;
        }
        return val;
      }
      if (val < min || val > max) {
        errors[key] = `须在 ${min}~${max} 之间`;
        return null;
      }
      return val;
    };

    const rPct = parseOverride("riskPerTradePct", riskPerTradePct, "单笔风险比例", 0.25, 2.0, false);
    const mConc = parseOverride("maxConcurrentPositions", maxConcurrentPositions, "最大同时持仓数", 1, 3, true);
    const dcExit = parseOverride("dc_exit_period", dcExitPeriod, "反向通道平仓周期", 0, 30, true, true, 6);
    const stretch = parseOverride("max_stretch_atr", maxStretchAtr, "防追高乖离上限", 2.0, 8.0, false);
    const beR = parseOverride("breakeven_r", breakevenR, "保本止损触发倍数", 0.0, 3.0, false, true, 0.5);
    const volM = parseOverride("vol_multiplier", volMultiplier, "突破放量门槛", 0.0, 2.5, false);

    if (
      rPct !== null &&
      (Math.abs(rPct - defaultOverrides.riskPerTradePct) > 1e-9 ||
        draft?.riskOverride?.riskPerTradePct !== undefined)
    ) {
      riskOverride.riskPerTradePct = rPct;
    }
    if (
      mConc !== null &&
      (mConc !== defaultOverrides.maxConcurrentPositions ||
        draft?.riskOverride?.maxConcurrentPositions !== undefined)
    ) {
      riskOverride.maxConcurrentPositions = mConc;
    }
    if (
      dcExit !== null &&
      (dcExit !== defaultOverrides.dc_exit_period ||
        draft?.fixedParamsOverride?.dc_exit_period !== undefined)
    ) {
      fixedParamsOverride.dc_exit_period = dcExit;
    }
    if (
      stretch !== null &&
      (Math.abs(stretch - defaultOverrides.max_stretch_atr) > 1e-9 ||
        draft?.fixedParamsOverride?.max_stretch_atr !== undefined)
    ) {
      fixedParamsOverride.max_stretch_atr = stretch;
    }
    if (
      beR !== null &&
      (Math.abs(beR - defaultOverrides.breakeven_r) > 1e-9 ||
        draft?.fixedParamsOverride?.breakeven_r !== undefined)
    ) {
      fixedParamsOverride.breakeven_r = beR;
    }
    if (
      volM !== null &&
      (Math.abs(volM - defaultOverrides.vol_multiplier) > 1e-9 ||
        draft?.fixedParamsOverride?.vol_multiplier !== undefined)
    ) {
      fixedParamsOverride.vol_multiplier = volM;
    }

    const riskCount = Object.keys(riskOverride).length;
    const fixedCount = Object.keys(fixedParamsOverride).length;
    return {
      errors,
      riskOverride,
      fixedParamsOverride,
      riskCount,
      fixedCount,
      totalCount: riskCount + fixedCount,
    };
  }, [
    riskPerTradePct,
    maxConcurrentPositions,
    dcExitPeriod,
    maxStretchAtr,
    breakevenR,
    volMultiplier,
    defaultOverrides,
    draft,
  ]);

  const overrideCount = Object.keys(rangeValidation.override).length;
  const totalOverrideCount = overrideCount + sessionOverrideValidation.totalCount;
  const hasRangeError = Object.keys(rangeValidation.errors).length > 0;
  const hasSessionOverrideError = Object.keys(sessionOverrideValidation.errors).length > 0;
  const canSubmit =
    symbols.length >= 3 &&
    !hasFieldError &&
    preview.folds >= 2 &&
    !hasRangeError &&
    !hasSessionOverrideError &&
    !submitting;

  const firstFieldErrKey = Object.keys(fieldErrors)[0];
  const firstFieldErr = firstFieldErrKey ? fieldErrors[firstFieldErrKey] : "";
  const errInCollapsedAdvanced =
    !advancedOpen &&
    Boolean(
      (firstFieldErrKey && advancedErrorKeys.includes(firstFieldErrKey)) ||
        hasRangeError ||
        hasSessionOverrideError
    );

  const validationSummary =
    symbols.length < 3
      ? "请至少选择 3 个永续合约标的"
      : hasFieldError
        ? errInCollapsedAdvanced
          ? `高级设置：${firstFieldErr}`
          : firstFieldErr
        : preview.folds < 2
          ? "WFA 折数不足 2 折"
          : hasRangeError || hasSessionOverrideError
            ? "高级设置中存在无效参数"
            : `共 ${estimatedTrials} 组试验 · ${preview.folds} 折`;

  const handleResetSessionOverrides = () => {
    setRiskPerTradePct(String(defaultOverrides.riskPerTradePct));
    setMaxConcurrentPositions(String(defaultOverrides.maxConcurrentPositions));
    setDcExitPeriod(String(defaultOverrides.dc_exit_period));
    setMaxStretchAtr(String(defaultOverrides.max_stretch_atr));
    setBreakevenR(String(defaultOverrides.breakeven_r));
    setVolMultiplier(String(defaultOverrides.vol_multiplier));
  };

  const handleResetRanges = () => {
    const defaults: Record<string, { min: string; max: string }> = {};
    for (const [k, spec] of Object.entries(specs)) {
      defaults[k] = { min: String(spec.hardMin), max: String(spec.hardMax) };
    }
    setRangeInputs(defaults);
  };

  const handleSubmit = async () => {
    if (!canSubmit) return;
    const v = baseValidation.values;
    if (
      v.lookbackMonths === null ||
      v.maxRounds === null ||
      v.trialsPerRound === null ||
      v.isDays === null ||
      v.oosDays === null ||
      v.embargoDays === null ||
      v.minOosTrades === null ||
      v.initialUsdt === null
    ) {
      return;
    }
    setSubmitting(true);
    try {
      const res = await startOptimizerSession({
        strategy: "s1_donchian",
        timeframe,
        symbols,
        lookbackMonths: v.lookbackMonths,
        maxRounds: v.maxRounds,
        trialsPerRound: v.trialsPerRound,
        isDays: v.isDays,
        oosDays: v.oosDays,
        embargoDays: v.embargoDays,
        minOosTrades: v.minOosTrades,
        enableShort,
        initialUsdt: v.initialUsdt,
        searchSpaceOverride: overrideCount > 0 ? rangeValidation.override : undefined,
        riskOverride:
          sessionOverrideValidation.riskCount > 0
            ? sessionOverrideValidation.riskOverride
            : undefined,
        fixedParamsOverride:
          sessionOverrideValidation.fixedCount > 0
            ? sessionOverrideValidation.fixedParamsOverride
            : undefined,
        threadId,
      });
      setActiveSessionId(res.sessionId);
      void queryClient.invalidateQueries({ queryKey: ["optimizer-sessions"] });
      void queryClient.invalidateQueries({ queryKey: ["agent-threads"] });
      if (threadId) {
        void queryClient.invalidateQueries({ queryKey: ["agent-messages", threadId] });
      }
      toast.success(`已启动优化会话 ${res.sessionId}`);
      closeCreateModal();
      onLaunched?.(res.sessionId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "启动优化会话失败");
    } finally {
      setSubmitting(false);
    }
  };

  const tfHelp =
    timeframe === "4h"
      ? "4h 周期预热 35 天（向前拉取），建议最小 OOS 笔数 40、回溯 ≥18 个月。"
      : "1h 周期预热约 9 天（向前拉取），建议最小 OOS 笔数 80。";

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o && !submitting) closeCreateModal();
      }}
    >
      <DialogContent
        preventClose={submitting}
        className="flex max-h-[88vh] w-[min(94vw,680px)] flex-col overflow-hidden p-0"
      >
        <DialogHeader className="mb-0 shrink-0 border-b border-line bg-elevated/40 px-5 py-4 pr-11">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-accent/40 bg-accent/15 text-accent-soft">
              <FlaskConical className="h-[18px] w-[18px]" />
            </div>
            <div className="flex min-w-0 items-center gap-1.5">
              <DialogTitle className="truncate text-[15px]">
                {draft?.title
                  ? `微调并启动：${draft.title}`
                  : `新建「${StrategyName.S1_TREND_BREAKOUT}」优化任务`}
              </DialogTitle>
              <HelpTip content="80% Dev / 20% Holdout 物理隔离，次根开盘成交，硬风控红线锁定。" />
            </div>
            <DialogDescription className="sr-only">
              配置标的池、回溯周期与 WFA 参数后启动防过拟合优化任务
            </DialogDescription>
          </div>
        </DialogHeader>

        <DialogBody className="space-y-3.5">
          <div className="rounded-lg border border-line bg-control/45 p-3.5">
            <FuturesPoolPicker value={symbols} onChange={setSymbols} />
          </div>

          <div className="space-y-3 rounded-lg border border-line bg-control/45 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 pb-3">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-medium text-muted">K 线周期</span>
                <HelpTip content={tfHelp} />
              </div>
              <SegmentedControl<"1h" | "4h">
                size="sm"
                aria-label="选择优化 K 线周期"
                value={timeframe}
                onValueChange={(nextTf) => {
                  setTimeframe(nextTf);
                  setMinOosTrades((prev) => {
                    if (nextTf === "4h" && prev === "80") return "40";
                    if (nextTf === "1h" && prev === "40") return "80";
                    return prev;
                  });
                }}
                options={supportedTimeframes.map((tf) => ({
                  value: tf,
                  label: tf,
                }))}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <div className="flex items-center gap-1">
                  <label className="text-xs font-medium text-muted">历史回溯月数</label>
                  <HelpTip content="拉取历史行情的总跨度（6~24 个月），其中前 80% 为开发集，后 20% 密封为盲测锁箱。" />
                </div>
                <NumberInput
                  size="sm"
                  integer
                  min={6}
                  max={24}
                  step={1}
                  stepper
                  unit="月"
                  invalid={Boolean(fieldErrors.lookbackMonths)}
                  value={lookbackMonths}
                  onValueChange={setLookbackMonths}
                />
                {fieldErrors.lookbackMonths ? (
                  <p className="text-[10.5px] text-down">{fieldErrors.lookbackMonths}</p>
                ) : null}
              </div>

              <div className="space-y-1">
                <div className="flex items-center gap-1">
                  <label className="text-xs font-medium text-muted">模拟初始资金</label>
                  <HelpTip content="优化评估账户起始本金（100~100,000 USDT）。" />
                </div>
                <NumberInput
                  size="sm"
                  min={100}
                  max={100000}
                  step={100}
                  unit="USDT"
                  invalid={Boolean(fieldErrors.initialUsdt)}
                  value={initialUsdt}
                  onValueChange={setInitialUsdt}
                />
                {fieldErrors.initialUsdt ? (
                  <p className="text-[10.5px] text-down">{fieldErrors.initialUsdt}</p>
                ) : null}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-md border border-line/80 bg-elevated/35 px-3 py-2.5">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-medium text-ink">允许做空信号</span>
                <HelpTip content="同步评估多空双边，受资金费率拦截约束。" />
              </div>
              <Switch checked={enableShort} onCheckedChange={setEnableShort} />
            </div>
          </div>

          <div
            className={cn(
              "rounded-lg border p-3",
              preview.folds < 2
                ? "border-down/50 bg-down/10"
                : "border-line bg-canvas/80"
            )}
          >
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-md border border-line/70 bg-panel/70 px-2.5 py-2">
                <div className="text-[10.5px] text-muted">Dev 开发集</div>
                <div className="num mt-0.5 text-sm font-semibold text-ink">
                  {preview.devDays} 天
                </div>
              </div>
              <div className="rounded-md border border-line/70 bg-panel/70 px-2.5 py-2">
                <div className="text-[10.5px] text-muted">Holdout 盲测</div>
                <div className="num mt-0.5 text-sm font-semibold text-ink">
                  {preview.holdoutDays} 天
                </div>
              </div>
              <div className="rounded-md border border-line/70 bg-panel/70 px-2.5 py-2">
                <div className="text-[10.5px] text-muted">折数 / 试验</div>
                <div className="num mt-0.5 text-sm font-semibold text-ink">
                  <span className={preview.folds < 2 ? "text-down" : "text-accent-soft"}>
                    {preview.folds} 折
                  </span>
                  <span className="mx-1 text-muted/60">·</span>
                  <span>{estimatedTrials}</span>
                </div>
              </div>
            </div>
            {preview.folds < 2 ? (
              <div className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-down">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                WFA 滚动折数不足 2 折，请增加回溯月数或缩短窗口。
              </div>
            ) : null}
          </div>

          <CreateOptimizerAdvancedSection
            open={advancedOpen}
            onToggle={() => setAdvancedOpen((o) => !o)}
            totalOverrideCount={totalOverrideCount}
            fieldErrors={fieldErrors}
            maxRounds={maxRounds}
            trialsPerRound={trialsPerRound}
            minOosTrades={minOosTrades}
            isDays={isDays}
            oosDays={oosDays}
            embargoDays={embargoDays}
            onChangeMaxRounds={setMaxRounds}
            onChangeTrialsPerRound={setTrialsPerRound}
            onChangeMinOosTrades={setMinOosTrades}
            onChangeIsDays={setIsDays}
            onChangeOosDays={setOosDays}
            onChangeEmbargoDays={setEmbargoDays}
            specs={specs}
            rangeInputs={rangeInputs}
            onChangeRangeInputs={setRangeInputs}
            rangeErrors={rangeValidation.errors}
            rangeOverride={rangeValidation.override}
            overrideCount={overrideCount}
            hasRangeError={hasRangeError}
            onResetRanges={handleResetRanges}
            riskPerTradePct={riskPerTradePct}
            maxConcurrentPositions={maxConcurrentPositions}
            dcExitPeriod={dcExitPeriod}
            maxStretchAtr={maxStretchAtr}
            breakevenR={breakevenR}
            volMultiplier={volMultiplier}
            onChangeRiskPerTradePct={setRiskPerTradePct}
            onChangeMaxConcurrentPositions={setMaxConcurrentPositions}
            onChangeDcExitPeriod={setDcExitPeriod}
            onChangeMaxStretchAtr={setMaxStretchAtr}
            onChangeBreakevenR={setBreakevenR}
            onChangeVolMultiplier={setVolMultiplier}
            sessionOverrideErrors={sessionOverrideValidation.errors}
            riskOverride={sessionOverrideValidation.riskOverride}
            fixedParamsOverride={sessionOverrideValidation.fixedParamsOverride}
            sessionOverrideCount={sessionOverrideValidation.totalCount}
            hasSessionOverrideError={hasSessionOverrideError}
            onResetSessionOverrides={handleResetSessionOverrides}
            meta={meta}
          />
        </DialogBody>

        <DialogFooter className="justify-between gap-3">
          <span
            className={cn(
              "num min-w-0 truncate text-[11px]",
              !canSubmit && !submitting ? "text-down" : "text-muted"
            )}
          >
            {validationSummary}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={closeCreateModal}
              disabled={submitting}
            >
              取消
            </Button>
            <Button
              size="sm"
              loading={submitting}
              disabled={!canSubmit}
              onClick={() => void handleSubmit()}
            >
              <Play className="h-3.5 w-3.5" /> 启动优化
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
