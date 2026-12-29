import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  Play,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import { startOptimizerSession } from "@/api/endpoints";
import { FuturesPoolPicker } from "@/components/optimizer/FuturesPoolPicker";
import { Badge } from "@/components/ui/badge";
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
import { StrategyName } from "@/constants/strategies";
import { useOptimizerStore } from "@/stores/useOptimizerStore";
import type {
  OptimizerMetaResponse,
  SearchSpaceOverride,
  SearchSpaceParamSpec,
} from "@/types/optimizer";
import { cn } from "@/utils/cn";

function estimateWfaFolds(
  lookbackMonths: number,
  isDays: number,
  oosDays: number,
  timeframe: string,
  embargoDays: number
): {
  devDays: number;
  holdoutDays: number;
  folds: number;
} {
  const totalDays = lookbackMonths * 30;
  const holdoutDays = Math.round(totalDays * 0.2);
  const devDays = totalDays - holdoutDays;
  const tfHours = timeframe === "4h" ? 4 : 1;
  const warmupDays = (210 * tfHours) / 24;
  const usableDays = Math.max(0, devDays - warmupDays);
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
  const [useAi, setUseAi] = useState(true);
  const [enableShort, setEnableShort] = useState(true);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [rangeInputs, setRangeInputs] = useState<
    Record<string, { min: string; max: string }>
  >({});
  const [submitting, setSubmitting] = useState(false);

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
    setMinOosTrades(String(draft?.minOosTrades ?? 80));
    setUseAi(draft?.useAi ?? true);
    setEnableShort(draft?.enableShort ?? true);

    const nextRanges: Record<string, { min: string; max: string }> = {};
    for (const [k, spec] of Object.entries(specs)) {
      const ov = draft?.searchSpaceOverride?.[k];
      nextRanges[k] = {
        min: String(ov?.min ?? spec.hardMin),
        max: String(ov?.max ?? spec.hardMax),
      };
    }
    setRangeInputs(nextRanges);
    setAdvancedOpen(
      Boolean(
        (draft?.embargoDays && draft.embargoDays > 0) ||
          (draft?.searchSpaceOverride &&
            Object.keys(draft.searchSpaceOverride).length > 0)
      )
    );
  }, [open, draft, meta, specs]);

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

    const numLookback = parseRange("lookbackMonths", lookbackMonths, "回溯月数", 6, 24, true);
    const numInitial = parseRange("initialUsdt", initialUsdt, "初始资金", 100, 100_000, false);
    const numRounds = parseRange("maxRounds", maxRounds, "最大轮次", 1, 5, true);
    const numTrials = parseRange("trialsPerRound", trialsPerRound, "每轮试验数", 8, 60, true);
    const numIsDays = parseRange("isDays", isDays, "IS 窗口", 30, 180, true);
    const numOosDays = parseRange("oosDays", oosDays, "OOS 窗口", 14, 60, true);
    const numEmbargo = parseRange("embargoDays", embargoDays, "IS/OOS 隔离期", 0, 14, true);
    const numMinTrades = parseRange("minOosTrades", minOosTrades, "最小 OOS 笔数", 20, 200, true);

    return {
      errors,
      values: {
        lookbackMonths: numLookback,
        initialUsdt: numInitial,
        maxRounds: numRounds,
        trialsPerRound: numTrials,
        isDays: numIsDays,
        oosDays: numOosDays,
        embargoDays: numEmbargo,
        minOosTrades: numMinTrades,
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
        timeframe,
        previewEmbargoDays
      ),
    [previewLookback, previewIsDays, previewOosDays, timeframe, previewEmbargoDays]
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

  const overrideCount = Object.keys(rangeValidation.override).length;
  const hasRangeError = Object.keys(rangeValidation.errors).length > 0;
  const canSubmit =
    symbols.length >= 3 &&
    !hasFieldError &&
    preview.folds >= 2 &&
    !hasRangeError &&
    !submitting;

  const firstFieldErrKey = Object.keys(fieldErrors)[0];
  const firstFieldErr = firstFieldErrKey ? fieldErrors[firstFieldErrKey] : "";
  const errInCollapsedAdvanced =
    !advancedOpen &&
    Boolean(firstFieldErrKey && advancedErrorKeys.includes(firstFieldErrKey));

  const validationSummary =
    symbols.length < 3
      ? "请至少选择 3 个永续合约标的"
      : hasFieldError
        ? errInCollapsedAdvanced
          ? `高级设置：${firstFieldErr}`
          : firstFieldErr
        : preview.folds < 2
          ? "WFA 折数不足 2 折，请调整回溯周期或窗口"
          : hasRangeError
            ? "存在无效的参数搜索区间，请检查红框项"
            : `共 ${estimatedTrials} 组试验 · 预计 ${preview.folds} 折滚动评估`;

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
        useAi,
        enableShort,
        initialUsdt: v.initialUsdt,
        searchSpaceOverride: overrideCount > 0 ? rangeValidation.override : undefined,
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
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-accent/40 bg-accent/15 text-accent-soft">
              <FlaskConical className="h-[18px] w-[18px]" />
            </div>
            <div className="min-w-0 flex-1 space-y-0.5">
              <DialogTitle className="truncate text-[15px]">
                {draft?.title
                  ? `微调并启动：${draft.title}`
                  : `新建「${StrategyName.S1_TREND_BREAKOUT}」优化任务`}
              </DialogTitle>
              <DialogDescription className="text-xs">
                80% Dev / 20% Holdout 物理隔离 · 次根开盘成交 · 硬风控锁定
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <DialogBody className="space-y-3.5">
          {/* 1. 标的池卡片 */}
          <div className="rounded-lg border border-line bg-control/45 p-3.5">
            <FuturesPoolPicker
              value={symbols}
              onChange={setSymbols}
              defaultPool={meta?.defaultPool}
            />
          </div>

          {/* 2. 基础周期与策略开关卡片 */}
          <div className="space-y-3 rounded-lg border border-line bg-control/45 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="text-xs font-medium text-muted">K 线周期</span>
                <SegmentedControl<"1h" | "4h">
                  size="sm"
                  aria-label="选择优化 K 线周期"
                  value={timeframe}
                  onValueChange={setTimeframe}
                  options={supportedTimeframes.map((tf) => ({
                    value: tf,
                    label: tf,
                  }))}
                />
              </div>
              <span className="text-[10.5px] text-muted">
                {timeframe === "4h"
                  ? "预热 35 天 · 信号约降为 1h 的 1/4，建议回溯 ≥18 个月"
                  : "预热约 9 天 · 标准高频趋势扫描"}
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted">
                  历史回溯月数（6~24）
                </label>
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
                <label className="text-xs font-medium text-muted">模拟初始资金</label>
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

            <div className="grid gap-2.5 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-line/80 bg-elevated/35 px-3 py-2.5 transition-colors hover:border-line-strong">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-ink">AI 轮次证据诊断</div>
                  <div className="mt-0.5 text-[10.5px] text-muted">
                    防幻觉校验器守护，自动收缩搜索区间
                  </div>
                </div>
                <Switch checked={useAi} onCheckedChange={setUseAi} />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-line/80 bg-elevated/35 px-3 py-2.5 transition-colors hover:border-line-strong">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-ink">允许做空信号</div>
                  <div className="mt-0.5 text-[10.5px] text-muted">
                    同步评估多空双边，受资金费率拦截约束
                  </div>
                </div>
                <Switch checked={enableShort} onCheckedChange={setEnableShort} />
              </label>
            </div>
          </div>

          {/* 3. 实时 WFA 与算力预估条 */}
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
                <div className="text-[10.5px] text-muted">预估折数 / 试验</div>
                <div className="num mt-0.5 text-sm font-semibold text-ink">
                  <span
                    className={preview.folds < 2 ? "text-down" : "text-accent-soft"}
                  >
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
                WFA 滚动折数不足 2 折，请增加回溯月数或缩短 IS/OOS 窗口。
              </div>
            ) : null}
          </div>

          {/* 4. 高级设置折叠卡片 */}
          <div className="overflow-hidden rounded-lg border border-line bg-control/45">
            <button
              type="button"
              onClick={() => setAdvancedOpen((o) => !o)}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-medium text-ink transition-colors hover:bg-hover/40"
            >
              <div className="flex items-center gap-2">
                <span>高级设置：WFA 窗口与 4 维搜索区间覆写</span>
                {overrideCount > 0 ? (
                  <Badge variant="accent" className="num px-1.5 py-0 text-[10px]">
                    已自定义 {overrideCount} 项
                  </Badge>
                ) : null}
              </div>
              {advancedOpen ? (
                <ChevronDown className="h-4 w-4 text-muted" />
              ) : (
                <ChevronRight className="h-4 w-4 text-muted" />
              )}
            </button>

            {advancedOpen ? (
              <div className="space-y-4 border-t border-line p-3.5">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted">最大轮次（1~5）</label>
                    <NumberInput
                      size="sm"
                      integer
                      min={1}
                      max={5}
                      invalid={Boolean(fieldErrors.maxRounds)}
                      value={maxRounds}
                      onValueChange={setMaxRounds}
                    />
                    {fieldErrors.maxRounds ? (
                      <p className="text-[10.5px] text-down">{fieldErrors.maxRounds}</p>
                    ) : null}
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted">每轮试验数（8~60）</label>
                    <NumberInput
                      size="sm"
                      integer
                      min={8}
                      max={60}
                      invalid={Boolean(fieldErrors.trialsPerRound)}
                      value={trialsPerRound}
                      onValueChange={setTrialsPerRound}
                    />
                    {fieldErrors.trialsPerRound ? (
                      <p className="text-[10.5px] text-down">{fieldErrors.trialsPerRound}</p>
                    ) : null}
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted">最小 OOS 笔数</label>
                    <NumberInput
                      size="sm"
                      integer
                      min={20}
                      max={200}
                      invalid={Boolean(fieldErrors.minOosTrades)}
                      value={minOosTrades}
                      onValueChange={setMinOosTrades}
                    />
                    {fieldErrors.minOosTrades ? (
                      <p className="text-[10.5px] text-down">{fieldErrors.minOosTrades}</p>
                    ) : null}
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted">IS 窗口（天）</label>
                    <NumberInput
                      size="sm"
                      integer
                      min={30}
                      max={180}
                      invalid={Boolean(fieldErrors.isDays)}
                      value={isDays}
                      onValueChange={setIsDays}
                    />
                    {fieldErrors.isDays ? (
                      <p className="text-[10.5px] text-down">{fieldErrors.isDays}</p>
                    ) : null}
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted">OOS 窗口（天）</label>
                    <NumberInput
                      size="sm"
                      integer
                      min={14}
                      max={60}
                      invalid={Boolean(fieldErrors.oosDays)}
                      value={oosDays}
                      onValueChange={setOosDays}
                    />
                    {fieldErrors.oosDays ? (
                      <p className="text-[10.5px] text-down">{fieldErrors.oosDays}</p>
                    ) : null}
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-muted">IS/OOS 隔离期（0~14 天）</label>
                    <NumberInput
                      size="sm"
                      integer
                      min={0}
                      max={14}
                      invalid={Boolean(fieldErrors.embargoDays)}
                      value={embargoDays}
                      onValueChange={setEmbargoDays}
                    />
                    {fieldErrors.embargoDays ? (
                      <p className="text-[10.5px] text-down">{fieldErrors.embargoDays}</p>
                    ) : null}
                  </div>
                </div>

                {Object.keys(specs).length > 0 ? (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-muted">
                        4 维白名单搜索区间（不可突破硬界，留默认即全区间搜索）
                      </span>
                      <button
                        type="button"
                        onClick={handleResetRanges}
                        disabled={overrideCount === 0 && !hasRangeError}
                        className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-muted transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40"
                      >
                        <RotateCcw className="h-3 w-3" /> 恢复默认全区间
                      </button>
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {Object.entries(specs).map(([key, spec]) => {
                        const val = rangeInputs[key] ?? {
                          min: String(spec.hardMin),
                          max: String(spec.hardMax),
                        };
                        const err = rangeValidation.errors[key];
                        const isOverridden = key in rangeValidation.override;
                        const lo = Number(val.min);
                        const hi = Number(val.max);
                        const span = Math.max(1e-6, spec.hardMax - spec.hardMin);
                        const validNum =
                          Number.isFinite(lo) && Number.isFinite(hi) && hi >= lo;
                        const barLeft = validNum
                          ? Math.max(
                              0,
                              Math.min(100, ((lo - spec.hardMin) / span) * 100)
                            )
                          : 0;
                        const barRight = validNum
                          ? Math.max(
                              0,
                              Math.min(100, ((hi - spec.hardMin) / span) * 100)
                            )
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
                              <span className="truncate font-medium text-ink">
                                {spec.label}
                              </span>
                              <span className="num shrink-0 text-[10px] text-muted">
                                [{spec.hardMin}, {spec.hardMax}] · 步 {spec.step}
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
                                  setRangeInputs((prev) => ({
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
                                  setRangeInputs((prev) => ({
                                    ...prev,
                                    [key]: { ...val, max: v },
                                  }))
                                }
                              />
                            </div>
                            {/* 相对硬界的可视化范围条 */}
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
              </div>
            ) : null}
          </div>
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
              onClick={handleSubmit}
            >
              <Play className="h-3.5 w-3.5" /> 启动防过拟合优化
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
