import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Rocket } from "lucide-react";
import { toast } from "sonner";
import { applyDirectStrategyProfile } from "@/api/endpoints";
import { getBacktestStrategyName } from "@/components/backtest/strategyMeta";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { formatPct, pnlColorClass } from "@/utils/format";

export interface ApplyPresetPayload {
  strategy: "s1_donchian" | "s2_oi_funding";
  timeframe: string;
  symbol?: string;
  suggestedName: string;
  source: string;
  note: string;
  params: Record<string, number>;
  metrics?: Record<string, unknown>;
  riskSettings?: {
    leverage?: number;
    riskPerTradePct?: number;
    maxNotionalEquityRatio?: number;
    dailyMaxLossPct?: number;
    maxDrawdownPct?: number;
    enableShort?: boolean;
    enable2a?: boolean;
    enable2b?: boolean;
  };
}

export interface ApplyPresetModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payload: ApplyPresetPayload | null;
  runtimeMode: string;
  onSuccess?: (profileId: string) => void;
}

export function ApplyPresetModal({
  open,
  onOpenChange,
  payload,
  runtimeMode,
  onSuccess,
}: ApplyPresetModalProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [syncRisk, setSyncRisk] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const isLive = runtimeMode.toUpperCase() === "LIVE";

  useEffect(() => {
    if (open && payload) {
      setName(payload.suggestedName);
      setSyncRisk(false);
    }
  }, [open, payload]);

  if (!payload) return null;

  const isS2 = payload.strategy === "s2_oi_funding";
  const rs = payload.riskSettings;
  const ret =
    typeof payload.metrics?.totalReturnPct === "number"
      ? payload.metrics.totalReturnPct
      : null;
  const dd =
    typeof payload.metrics?.maxDrawdownPct === "number"
      ? payload.metrics.maxDrawdownPct
      : null;

  const riskPreviewParts: string[] = [];
  if (rs?.leverage !== undefined) riskPreviewParts.push(`杠杆 ${rs.leverage}x`);
  if (rs?.riskPerTradePct !== undefined) {
    riskPreviewParts.push(`单笔风险 ${rs.riskPerTradePct}%`);
  }
  if (!isS2 && rs?.enableShort !== undefined) {
    riskPreviewParts.push(rs.enableShort ? "允许做空" : "仅做多");
  }
  if (isS2) {
    if (rs?.enable2a !== undefined) riskPreviewParts.push(`2A ${rs.enable2a ? "开" : "关"}`);
    if (rs?.enable2b !== undefined) riskPreviewParts.push(`2B ${rs.enable2b ? "开" : "关"}`);
  }

  const handleConfirm = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error("请输入方案名称");
      return;
    }
    setSubmitting(true);
    try {
      const res = await applyDirectStrategyProfile({
        strategy: payload.strategy,
        timeframe: payload.timeframe,
        name: trimmed,
        params: payload.params,
        source: payload.source,
        note: payload.note || trimmed,
        metrics: payload.metrics ?? {},
        recommendedRisk: rs ? { ...rs } : undefined,
        syncRiskToAccount: syncRisk && Boolean(rs),
        riskSettings: syncRisk && rs ? { ...rs } : undefined,
        activateNow: true,
        confirmLive: isLive,
      });
      if (res.engineSynced) {
        toast.success(
          isLive
            ? `已启用方案「${trimmed}」到实盘`
            : `已启用方案「${trimmed}」到模拟盘`
        );
      } else {
        toast.warning(res.syncWarning || "方案已保存，但引擎实时同步异常");
      }
      void queryClient.invalidateQueries({ queryKey: ["optimizer-profiles"] });
      void queryClient.invalidateQueries({ queryKey: ["optimizer-meta"] });
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      void queryClient.invalidateQueries({ queryKey: ["trading-snapshot"] });
      onSuccess?.(res.profile.profileId);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "启用方案失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(92vw,460px)] space-y-4 p-4">
        <DialogHeader>
          <div className="flex items-center gap-2 pr-6">
            <DialogTitle className="text-sm font-semibold text-ink">
              {isLive ? "启用方案到实盘 (LIVE)" : "启用方案到模拟盘"}
            </DialogTitle>
            <Badge variant={isS2 ? "warn" : "accent"} className="text-[10px]">
              {getBacktestStrategyName(payload.strategy)} · {payload.timeframe}
            </Badge>
          </div>
          <DialogDescription className="text-xs text-muted">
            保存为命名方案后可在「方案」标签和盘面左侧随时查看或切换。
          </DialogDescription>
        </DialogHeader>

        {isLive ? (
          <div className="flex items-start gap-2 rounded-md border border-warn/50 bg-warn/10 px-3 py-2 text-xs text-warn">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              当前处于实盘 LIVE 模式，确认后会立即切换运行参数（存在活跃持仓时会被拦截）。
            </span>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted">方案名称</label>
          <Input
            size="sm"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            placeholder="例如：ETH-1h-顺势调优"
          />
        </div>

        {(ret !== null || dd !== null) ? (
          <div className="flex items-center gap-4 rounded-md border border-line/70 bg-canvas/60 px-3 py-2 text-xs">
            <span className="text-muted">回测参考</span>
            {ret !== null ? (
              <span className={`num font-semibold ${pnlColorClass(ret)}`}>
                收益 {formatPct(ret)}
              </span>
            ) : null}
            {dd !== null ? (
              <span className="num font-semibold text-down">
                回撤 -{Math.abs(dd).toFixed(2)}%
              </span>
            ) : null}
          </div>
        ) : null}

        {rs && riskPreviewParts.length > 0 ? (
          <div className="space-y-1.5 rounded-md border border-line/70 bg-canvas/50 px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-ink">
                同时同步风控与方向开关到账户设置
              </span>
              <Switch checked={syncRisk} onCheckedChange={setSyncRisk} />
            </div>
            <p className="num text-[11px] text-muted">
              {riskPreviewParts.join(" · ")}
            </p>
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={submitting}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            variant={isLive ? "warn" : "default"}
            loading={submitting}
            onClick={() => void handleConfirm()}
          >
            <Rocket className="h-3.5 w-3.5" />
            {isLive ? "确认启用到实盘" : "保存并启用到模拟盘"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
