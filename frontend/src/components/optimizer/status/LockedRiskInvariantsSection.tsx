import { Lock, ShieldCheck } from "lucide-react";
import { RISK_LABEL_MAP, formatRiskValue } from "@/components/optimizer/status/shared";
import { HelpTip } from "@/components/ui/tooltip";

const RISK_GROUPS: Array<{ title: string; keys: string[] }> = [
  {
    title: "仓位与杠杆约束",
    keys: [
      "leverage",
      "marginType",
      "maxRiskPerTradePct",
      "maxNotionalEquityRatio",
      "maxConcurrentPositions",
    ],
  },
  {
    title: "账户熔断红线",
    keys: ["dailyMaxLossPct", "maxDrawdownPct"],
  },
  {
    title: "撮合与保守成本模型",
    keys: [
      "executionModel",
      "minFeeRate",
      "minSlippageRate",
      "shortFundingBlockRate",
      "warmupBars",
    ],
  },
];

export function LockedRiskInvariantsSection({
  invariants,
}: {
  invariants: Record<string, string | number>;
}) {
  const entries = Object.entries(invariants);
  const groupedKeySet = new Set(RISK_GROUPS.flatMap((g) => g.keys));
  const extraEntries = entries.filter(([k]) => !groupedKeySet.has(k));

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
        <Lock className="h-3.5 w-3.5 text-up" />
        <span>硬风控红线</span>
        <HelpTip content="后端引擎强制锁死，优化器与 AI 对话均无权修改；所有回测、盲测与实盘均严格在此约束内运行。" />
      </div>

      {entries.length === 0 ? (
        <div className="flex h-[160px] items-center justify-center rounded-lg border border-dashed border-line bg-control/40 text-xs text-muted">
          正在读取硬风控红线配置…
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {RISK_GROUPS.map((group) => {
            const groupItems = group.keys
              .filter((k) => k in invariants)
              .map((k) => [k, invariants[k]] as const);
            if (groupItems.length === 0) return null;
            return (
              <div
                key={group.title}
                className="rounded-lg border border-line bg-control/60 p-3.5"
              >
                <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <ShieldCheck className="h-3.5 w-3.5 text-up" />
                  <span>{group.title}</span>
                </div>
                <div className="divide-y divide-line-subtle">
                  {groupItems.map(([k, v]) => (
                    <div
                      key={k}
                      className="flex items-center justify-between gap-3 py-1.5 text-xs first:pt-0 last:pb-0"
                    >
                      <span className="text-muted">{RISK_LABEL_MAP[k] ?? k}</span>
                      <span className="num font-medium text-ink">
                        {formatRiskValue(k, v)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}

          {extraEntries.length > 0 ? (
            <div className="rounded-lg border border-line bg-control/60 p-3.5">
              <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-ink">
                <Lock className="h-3.5 w-3.5 text-muted" />
                <span>其他不变量</span>
              </div>
              <div className="divide-y divide-line-subtle">
                {extraEntries.map(([k, v]) => (
                  <div
                    key={k}
                    className="flex items-center justify-between gap-3 py-1.5 text-xs first:pt-0 last:pb-0"
                  >
                    <span className="text-muted">{RISK_LABEL_MAP[k] ?? k}</span>
                    <span className="num font-medium text-ink">
                      {formatRiskValue(k, v)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
