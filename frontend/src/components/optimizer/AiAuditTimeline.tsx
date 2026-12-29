import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Database, ShieldCheck, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { OptimizerAiDecisionRecord, OptimizerRound } from "@/types/optimizer";
import { cn } from "@/utils/cn";
import { formatFullTime } from "@/utils/format";

const ACTION_META: Record<string, { label: string; variant: "default" | "up" | "down" | "warn" }> = {
  REFINE_SEARCH_SPACE: { label: "收缩搜索空间", variant: "default" },
  STOP_AND_PROMOTE: { label: "建议停止并送审", variant: "up" },
  STOP_NO_EDGE: { label: "判定无稳健优势", variant: "warn" },
};

export function AiAuditTimeline({
  decisions,
  rounds,
}: {
  decisions: OptimizerAiDecisionRecord[];
  rounds: OptimizerRound[];
}) {
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());

  const toggle = (id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (!decisions.length) {
    return (
      <div className="flex h-[220px] flex-col items-center justify-center rounded-md border border-dashed border-line bg-panel text-xs text-muted">
        暂无 AI 诊断记录（可能尚未运行多轮诊断，或未配置 OPT_LLM_API_KEY / 关闭了 AI 诊断开关）。
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {decisions.map((rec) => {
        const d = rec.parsedDecision;
        const ok = rec.status === "PASSED";
        const expanded = expandedIds.has(rec.id);
        const spaceNow = rounds.find((r) => r.roundIndex === rec.roundIndex)?.searchSpace ?? {};
        const actionMeta = ACTION_META[String(d.action ?? "")] ?? {
          label: String(d.action || rec.status),
          variant: ok ? "up" : "down",
        };
        const riskScore = Number(d.overfitting_risk_score ?? 0);

        return (
          <div
            key={rec.id}
            className={cn(
              "rounded-lg border bg-panel p-3.5",
              ok ? "border-line" : "border-down/50 bg-down/5"
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {ok ? (
                  <CheckCircle2 className="h-4 w-4 text-up" />
                ) : (
                  <XCircle className="h-4 w-4 text-down" />
                )}
                <span className="num text-xs font-semibold text-ink">
                  第 {rec.roundIndex + 1} 轮 · 第 {rec.attempt} 次尝试
                </span>
                <Badge variant={ok ? "up" : "down"}>
                  {ok ? "防幻觉校验通过" : rec.status === "LLM_ERROR" ? "调用异常" : "已拒单拦截"}
                </Badge>
                {d.action ? <Badge variant={actionMeta.variant}>{actionMeta.label}</Badge> : null}
              </div>
              <div className="flex items-center gap-3 text-[11px] text-muted">
                {d.overfitting_risk_score !== undefined ? (
                  <span className="num">
                    过拟合风险：
                    <strong className={cn(riskScore >= 0.6 ? "text-down" : riskScore >= 0.35 ? "text-warn" : "text-up")}>
                      {(riskScore * 100).toFixed(0)}%
                    </strong>
                  </span>
                ) : null}
                <span className="num">{formatFullTime(rec.createdAtTs)}</span>
              </div>
            </div>

            {rec.validationErrors?.length ? (
              <div className="mt-3 rounded border border-down/40 bg-down/10 p-2.5 text-xs text-down">
                <div className="mb-1 flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5" /> 防幻觉校验器拒单原因：
                </div>
                <ul className="list-inside list-disc space-y-0.5">
                  {rec.validationErrors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {d.diagnosis_summary ? (
              <p className="mt-3 text-[13px] leading-relaxed text-ink">{d.diagnosis_summary}</p>
            ) : null}

            {d.stop_reason ? (
              <div className="mt-2.5 rounded border border-warn/45 bg-warn/10 px-2.5 py-2 text-xs text-warn">
                <strong>停止依据：</strong>
                {d.stop_reason}
              </div>
            ) : null}

            {d.overfitting_signals?.length ? (
              <div className="mt-2.5 rounded border border-line/70 bg-control/60 px-2.5 py-2 text-xs">
                <div className="mb-1 text-[11px] font-semibold text-muted">
                  过拟合风险信号（{d.overfitting_signals.length}）
                </div>
                <ul className="list-inside list-disc space-y-0.5 text-ink">
                  {d.overfitting_signals.map((sig, i) => (
                    <li key={i}>{sig}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            {d.evidence_refs?.length ? (
              <div className="mt-3 space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-muted">
                  <ShieldCheck className="h-3.5 w-3.5 text-up" /> 账本已核验证据引用
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {d.evidence_refs.map((ev) => (
                    <span
                      key={ev.ref_id}
                      className="num inline-flex items-center gap-1 rounded border border-line bg-elevated px-2 py-0.5 text-[11px] text-ink"
                    >
                      <strong className="text-accent-soft">{ev.ref_id}</strong>
                      <span className="text-muted">{ev.ref_type}</span>
                      <span>
                        {ev.trade_id ? `${ev.trade_id}:` : ""}
                        {ev.metric_or_field}={String(ev.observed_value)}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {d.loss_attribution?.length ? (
              <div className="inspector-grid-2 mt-3">
                {d.loss_attribution.map((la, idx) => (
                  <div key={idx} className="rounded-md border border-line/70 bg-control/70 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-warn">{la.affected_regime_or_symbol}</span>
                      <span className="num text-muted">亏损占比 {la.loss_share_pct.toFixed(1)}%</span>
                    </div>
                    <p className="mt-1 text-ink">{la.root_cause}</p>
                    <div className="mt-1 num text-[10px] text-muted">
                      引用：{la.supporting_evidence_ids.join(", ")}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            {d.search_space_adjustment?.length ? (
              <div className="mt-3 space-y-2">
                <div className="text-[11px] font-semibold text-muted">搜索空间收缩建议（数值仍交由 Optuna 搜索）</div>
                <div className="inspector-grid-2">
                  {d.search_space_adjustment.map((adj, idx) => {
                    const spec = spaceNow[adj.param_name];
                    const hMin = spec?.hardMin ?? Math.min(adj.new_min, 0);
                    const hMax = spec?.hardMax ?? Math.max(adj.new_max, hMin + 1);
                    const span = Math.max(1e-6, hMax - hMin);
                    const oldLeft = spec ? ((spec.min - hMin) / span) * 100 : 0;
                    const oldWidth = spec ? ((spec.max - spec.min) / span) * 100 : 100;
                    const newLeft = Math.max(0, ((adj.new_min - hMin) / span) * 100);
                    const newWidth = Math.max(4, ((adj.new_max - adj.new_min) / span) * 100);
                    return (
                      <div key={idx} className="rounded-md border border-line/70 bg-control/70 p-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-ink">{adj.param_name}</span>
                          <span className="num text-[11px] text-accent-soft">
                            [{adj.new_min}, {adj.new_max}]
                          </span>
                        </div>
                        <div className="relative mt-2 h-2 w-full rounded bg-canvas">
                          <div
                            className="absolute top-0 h-2 rounded bg-muted/35"
                            style={{ left: `${oldLeft}%`, width: `${oldWidth}%` }}
                          />
                          <div
                            className="absolute top-0 h-2 rounded bg-accent"
                            style={{ left: `${newLeft}%`, width: `${newWidth}%` }}
                          />
                        </div>
                        <p className="mt-1.5 text-[11px] text-muted">{adj.hypothesis}</p>
                        <div className="mt-1 num text-[10px] text-muted">
                          依据：{adj.supporting_evidence_ids.join(", ")}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {rec.toolCalls?.length ? (
              <div className="mt-3 border-t border-line-subtle pt-2">
                <button
                  type="button"
                  onClick={() => toggle(rec.id)}
                  className="flex items-center gap-1.5 text-[11px] text-muted hover:text-ink"
                >
                  {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  <Database className="h-3.5 w-3.5" />
                  只读工具调用轨迹（{rec.toolCalls.length} 次）
                </button>
                {expanded ? (
                  <div className="mt-2 space-y-1">
                    {rec.toolCalls.map((tc, i) => (
                      <div key={i} className="num rounded bg-canvas px-2 py-1 text-[11px] text-muted">
                        <strong className="text-ink">{tc.tool}</strong>({JSON.stringify(tc.args)}) · {tc.resultBytes}B
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
