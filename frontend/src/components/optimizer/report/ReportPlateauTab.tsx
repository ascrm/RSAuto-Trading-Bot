import { PlateauHeatmapCharts } from "@/components/optimizer/OptimizerCharts";
import type { OptimizerSessionDetail } from "@/types/optimizer";

export function ReportPlateauTab({ detail }: { detail: OptimizerSessionDetail }) {
  const best = detail.bestTrial ?? null;

  return (
    <div className="mt-4 space-y-3">
      {best?.neighborhood ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            {
              label: "单点效用 (含 2x)",
              val:
                best.singleScore !== null && best.singleScore !== undefined
                  ? best.singleScore.toFixed(4)
                  : "--",
            },
            {
              label: "中心效用 (1x)",
              val: best.neighborhood.centerScore?.toFixed(4) ?? "--",
            },
            {
              label: "邻域均值效用",
              val: best.neighborhood.neighborMeanScore?.toFixed(4) ?? "--",
            },
            {
              label: "邻域 20 分位下界",
              val: best.neighborhood.neighborQ20Score?.toFixed(4) ?? "--",
            },
            {
              label: "邻域最差效用",
              val: best.neighborhood.neighborMinScore?.toFixed(4) ?? "--",
            },
            {
              label: "邻域正期望占比",
              val:
                best.neighborhood.neighborPositiveRatio !== undefined
                  ? `${(best.neighborhood.neighborPositiveRatio * 100).toFixed(1)}%`
                  : "--",
              sub:
                best.neighborhood.neighborProfitableRatio !== undefined &&
                best.neighborhood.neighborDdPassRatio !== undefined
                  ? `纯盈利 ${(best.neighborhood.neighborProfitableRatio * 100).toFixed(1)}% · 回撤≤20% ${(best.neighborhood.neighborDdPassRatio * 100).toFixed(1)}%`
                  : undefined,
            },
            {
              label: "孤岛尖峰惩罚",
              val: best.neighborhood.spikePenalty?.toFixed(4) ?? "--",
            },
            {
              label: "最终高原综合分",
              val: best.neighborhood.compositeScore?.toFixed(4) ?? "--",
            },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-md border border-line/70 bg-panel px-2.5 py-2 text-xs"
            >
              <div className="text-[10.5px] text-muted">{item.label}</div>
              <div className="num mt-0.5 font-semibold text-ink">{item.val}</div>
              {"sub" in item && item.sub ? (
                <div className="num mt-0.5 text-[10px] text-muted">{item.sub}</div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      <PlateauHeatmapCharts
        neighborhood={best?.neighborhood}
        trials={detail.trials ?? []}
      />
    </div>
  );
}
