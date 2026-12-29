import { useState } from "react";
import { AlertTriangle, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { controlStrategy } from "@/api/endpoints";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useMarketStore } from "@/stores/useMarketStore";
import { useSystemStore } from "@/stores/useSystemStore";
import { useTradingStore } from "@/stores/useTradingStore";
import { formatTradingMode } from "@/utils/format";

export function KillSwitchModal() {
  const open = useSystemStore((s) => s.killSwitchModalOpen);
  const setOpen = useSystemStore((s) => s.setKillSwitchModalOpen);
  const mockMode = useSystemStore((s) => s.mockMode);
  const wsStatus = useMarketStore((s) => s.wsStatus);
  const health = useMarketStore((s) => s.health);
  const mode = useTradingStore((s) => s.mode);
  const positions = useTradingStore((s) => s.positions);
  const openOrders = useTradingStore((s) => s.openOrders);
  const [confirmText, setConfirmText] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const engineOffline = !mockMode && health !== null && !health.engineAlive;
  const isDegraded = engineOffline || wsStatus === "DISCONNECTED" || wsStatus === "STALE";
  const degradedNotice = engineOffline
    ? "注意：交易引擎心跳离线，指令可能无法及时执行，请确认引擎进程状态。"
    : wsStatus === "STALE"
      ? "注意：当前行情推送已超时（STALE），指令将通过 REST 应急提交，可能存在成交滑点与状态回报延迟。"
      : "注意：当前 WebSocket 已断开，指令将通过 REST 应急提交，可能存在成交滑点与状态回报延迟。";

  const modeInfo = formatTradingMode(mode, mockMode);
  const isLive = mode === "LIVE";
  const canConfirm = !isLive || confirmText.trim().toUpperCase() === "KILL";

  const handleKillAll = async () => {
    if (!canConfirm) return;
    setSubmitting(true);
    try {
      await controlStrategy({ action: "KILL_ALL" });
      toast.error("已触发全局 Kill Switch：暂停策略、撤全单并市价全平");
      setConfirmText("");
      setOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "紧急熔断执行失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (submitting) return;
        setOpen(next);
        if (!next) setConfirmText("");
      }}
    >
      <DialogContent preventClose={submitting} className="border-down/50">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-down">
            <ShieldAlert className="h-4 w-4" />
            确认触发全局熔断（Kill Switch）
          </DialogTitle>
          <DialogDescription>
            此操作将立即暂停所有自动策略、撤销全部挂单与条件单，并市价平掉当前全部持仓。
          </DialogDescription>
        </DialogHeader>

        <div className="mb-3 rounded border border-down/30 bg-down/10 p-3 text-sm text-ink space-y-1">
          <div className="flex items-center gap-1.5 text-down font-medium">
            <AlertTriangle className="h-3.5 w-3.5" />
            即将影响的账户对象
          </div>
          <div className="num text-muted">
            当前环境：<span className="text-ink font-medium">{modeInfo.label}</span>
            {"  ·  "}持仓：<span className="text-ink font-medium">{positions.length} 个</span>
            {"  ·  "}挂单：<span className="text-ink font-medium">{openOrders.length} 笔</span>
          </div>
        </div>

        {isDegraded ? (
          <div className="mb-3 rounded border border-warn/40 bg-warn/10 p-2.5 text-xs text-warn">
            {degradedNotice}
          </div>
        ) : null}

        {isLive ? (
          <div className="mb-3 space-y-1.5">
            <label className="text-sm text-muted">实盘模式请输入确认词 <span className="font-mono text-down font-semibold">KILL</span></label>
            <Input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="输入 KILL 确认"
              className="font-mono"
            />
          </div>
        ) : null}

        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={submitting} onClick={() => setOpen(false)}>取消</Button>
          <Button variant="sell" disabled={!canConfirm} loading={submitting} onClick={handleKillAll}>
            {submitting ? "执行中…" : "立即全平并停机"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
