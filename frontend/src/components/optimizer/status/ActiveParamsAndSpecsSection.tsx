import { Cpu, Lock, SlidersHorizontal } from "lucide-react";
import {
  PROMOTION_GATE_META,
  RUNTIME_RISK_META,
  S1_ALL_PARAM_META,
  STRATEGY_SWITCH_LABELS,
  formatS1ParamValue,
} from "@/components/optimizer/s1ParamMeta";
import { Badge } from "@/components/ui/badge";
import { HelpTip } from "@/components/ui/tooltip";
import type { OptimizerMetaResponse } from "@/types/optimizer";
import { formatTradingMode } from "@/utils/format";

export function ActiveParamsAndSpecsSection({
  meta,
}: {
  meta?: OptimizerMetaResponse;
}) {
  if (!meta) {
    return (
      <div className="flex h-[180px] items-center justify-center rounded-lg border border-dashed border-line bg-control/40 text-xs text-muted">
        正在读取 S1 全量参数与优化器规格…
      </div>
    );
  }

  const activeParams = meta.activeS1Params ?? {};
  const specs = meta.tunableParamSpecs ?? {};
  const tunableItems = S1_ALL_PARAM_META.filter((p) => p.tunable);
  const overridableItems = S1_ALL_PARAM_META.filter((p) => !p.tunable && p.sessionOverridable);
  const lockedItems = S1_ALL_PARAM_META.filter((p) => !p.tunable && !p.sessionOverridable);
  const knownKeys = new Set(S1_ALL_PARAM_META.map((p) => p.key));
  const extraParamEntries = Object.entries(activeParams).filter(([k]) => !knownKeys.has(k));
  const gateRules = meta.promotionGateRules ?? {};
  const caps = meta.optimizerCapabilities;
  const switches = meta.strategiesEnabled ?? {};
  const runtimeRisk = meta.runtimeRiskConfig ?? {};

  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-lg border border-line bg-control/60 p-3.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="default">{formatTradingMode(meta.mode || "PAPER").badge}</Badge>
          <span className="text-muted">
            激活参数包：
            <strong className="ml-1 font-mono text-ink">
              {meta.activeS1ProfileId || "内置默认"}
            </strong>
          </span>
          <Badge
            variant={
              meta.activeS1ProfileStatus.startsWith("TAMPERED")
                ? "down"
                : meta.activeS1ProfileStatus.startsWith("MISSING")
                  ? "warn"
                  : "up"
            }
            className="text-[10px]"
          >
            {meta.activeS1ProfileStatus}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-[11px] text-muted">默认合约池 ({meta.defaultPool.length})：</span>
          {meta.defaultPool.map((sym) => (
            <span
              key={sym}
              className="rounded border border-line/70 bg-elevated/70 px-1.5 py-0.5 font-mono text-[10px] text-ink"
            >
              {sym.replace("USDT", "")}
            </span>
          ))}
        </div>
      </div>

      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
          <SlidersHorizontal className="h-3.5 w-3.5 text-accent-soft" />
          <span>可优化 4 维白名单</span>
          <HelpTip content="优化器仅允许在这 4 维参数硬边界内进行自动搜索。" />
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {tunableItems.map((item) => {
            const spec = specs[item.key];
            return (
              <div
                key={item.key}
                className="rounded-lg border border-accent/35 bg-accent/5 p-3 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-ink">{item.label}</div>
                    <div className="font-mono text-[10.5px] text-muted">{item.key}</div>
                  </div>
                  <div className="num shrink-0 text-sm font-semibold text-accent-soft">
                    {formatS1ParamValue(activeParams[item.key], item.unit)}
                  </div>
                </div>
                {spec ? (
                  <div className="num mt-2 flex flex-wrap gap-x-3 gap-y-0.5 border-t border-line/60 pt-1.5 text-[10.5px] text-muted">
                    <span>默认 {spec.default}</span>
                    <span>
                      硬界 [{spec.hardMin}, {spec.hardMax}]
                    </span>
                    <span>步长 {spec.step}</span>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
          <SlidersHorizontal className="h-3.5 w-3.5 text-accent-soft" />
          <span>会话可覆写 4 维参数</span>
          <HelpTip content="作为单次实验的固定前提，不进入 4 维自动搜索。" />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {overridableItems.map((item) => (
            <div
              key={item.key}
              className="rounded-md border border-accent/25 bg-accent/5 px-3 py-2 text-xs"
            >
              <div className="truncate text-muted">{item.label}</div>
              <div className="truncate font-mono text-[10px] text-muted/80">{item.key}</div>
              <div className="num mt-1 text-sm font-semibold text-ink">
                {formatS1ParamValue(activeParams[item.key], item.unit)}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
          <Lock className="h-3.5 w-3.5 text-muted" />
          <span>底层锁定 7 维参数</span>
          <HelpTip content="固定底座参数，优化器不可修改。" />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {lockedItems.map((item) => (
            <div
              key={item.key}
              className="rounded-md border border-line bg-control/60 px-3 py-2 text-xs"
            >
              <div className="truncate text-muted">{item.label}</div>
              <div className="truncate font-mono text-[10px] text-muted/80">{item.key}</div>
              <div className="num mt-1 text-sm font-semibold text-ink">
                {formatS1ParamValue(activeParams[item.key], item.unit)}
              </div>
            </div>
          ))}
          {extraParamEntries.map(([k, v]) => (
            <div
              key={k}
              className="rounded-md border border-line bg-control/60 px-3 py-2 text-xs"
            >
              <div className="truncate font-mono text-[10.5px] text-muted">{k}</div>
              <div className="num mt-1 text-sm font-semibold text-ink">{String(v)}</div>
            </div>
          ))}
        </div>
      </section>

      <div className="grid gap-3 md:grid-cols-2">
        <section className="rounded-lg border border-line bg-control/60 p-3.5">
          <div className="mb-2.5 text-xs font-semibold text-ink">运行时策略开关</div>
          <div className="divide-y divide-line-subtle text-xs">
            {Object.entries(switches).map(([k, enabled]) => {
              const info = STRATEGY_SWITCH_LABELS[k];
              return (
                <div key={k} className="flex items-center justify-between gap-2 py-1.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <div className="truncate text-ink">{info?.label ?? k}</div>
                    <div className="font-mono text-[10px] text-muted">
                      {k}
                      {info?.note ? ` · ${info.note}` : ""}
                    </div>
                  </div>
                  <Badge variant={enabled ? "up" : "muted"} className="shrink-0 text-[10px]">
                    {enabled ? "开启" : "关闭"}
                  </Badge>
                </div>
              );
            })}
          </div>
        </section>

        <section className="rounded-lg border border-line bg-control/60 p-3.5">
          <div className="mb-2.5 text-xs font-semibold text-ink">系统风控配置</div>
          <div className="divide-y divide-line-subtle text-xs">
            {RUNTIME_RISK_META.filter((item) => item.key in runtimeRisk).map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-2 py-1.5 first:pt-0 last:pb-0"
              >
                <span className="text-muted">{item.label}</span>
                <span className="num font-medium text-ink">
                  {item.format(runtimeRisk[item.key])}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {Object.keys(gateRules).length > 0 ? (
        <section className="rounded-lg border border-line bg-control/60 p-3.5 text-xs">
          <div className="mb-2.5 flex items-center gap-1.5 font-semibold text-ink">
            <Lock className="h-3.5 w-3.5 text-up" />
            <span>准入门禁与压测口径</span>
            <HelpTip content="以下阈值由后端强制锁定，仅只读展示。" />
          </div>
          <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {PROMOTION_GATE_META.filter((item) => item.key in gateRules).map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-2 border-b border-line-subtle py-1 last:border-b-0"
              >
                <span className="truncate text-muted">{item.label}</span>
                <span className="num shrink-0 font-medium text-ink">
                  {item.format(gateRules[item.key])}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {caps ? (
        <section className="rounded-lg border border-line bg-control/60 p-3.5 text-xs">
          <div className="mb-2.5 flex items-center gap-1.5 font-semibold text-ink">
            <Cpu className="h-3.5 w-3.5 text-accent-soft" />
            <span>优化器引擎规格</span>
          </div>
          <div className="divide-y divide-line-subtle">
            <div className="flex flex-wrap justify-between gap-2 py-1.5 first:pt-0">
              <span className="text-muted">支持策略 / 周期</span>
              <span className="num text-ink">
                {(caps.strategies ?? []).join(", ") || "--"} ·{" "}
                {(caps.timeframes ?? []).join(" / ") || "--"}
              </span>
            </div>
            <div className="flex flex-wrap justify-between gap-2 py-1.5">
              <span className="text-muted">采样器</span>
              <span className="num font-mono text-ink">{caps.sampler || "--"}</span>
            </div>
            <div className="flex flex-wrap justify-between gap-2 py-1.5">
              <span className="text-muted">双口径熔断模式</span>
              <span className="num font-mono text-ink">
                {(caps.dualHaltModes ?? []).join(" / ") || "--"}
              </span>
            </div>
            <div className="flex flex-wrap justify-between gap-2 py-1.5">
              <span className="text-muted">t 检验门槛 / 高原邻域点</span>
              <span className="num text-ink">
                t ≥ {caps.minOosTStat?.toFixed(2) ?? "--"} · {caps.plateauNeighbors ?? "--"} 点
              </span>
            </div>
            <div className="flex flex-wrap justify-between gap-2 py-1.5">
              <span className="text-muted">Holdout 比例 / 最大重叠率</span>
              <span className="num text-ink">
                {caps.holdoutRatio !== undefined ? `${(caps.holdoutRatio * 100).toFixed(0)}%` : "--"} ·{" "}
                {caps.maxHoldoutOverlap !== undefined
                  ? `≤ ${(caps.maxHoldoutOverlap * 100).toFixed(0)}%`
                  : "--"}
              </span>
            </div>
            <div className="flex flex-wrap justify-between gap-2 py-1.5 last:pb-0">
              <span className="text-muted">门禁项数（硬门禁 / 总准入）</span>
              <span className="num text-ink">
                {caps.hardGateCount ?? "--"} / {caps.promotionGateCount ?? "--"}
              </span>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
