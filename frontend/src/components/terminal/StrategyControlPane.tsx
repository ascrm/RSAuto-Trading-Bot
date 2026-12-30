import { useNavigate } from "react-router-dom";
import { ShieldAlert, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { controlStrategy } from "@/api/endpoints";
import { getBacktestStrategyName } from "@/components/backtest/strategyMeta";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Tooltip } from "@/components/ui/tooltip";
import { useTradingStore } from "@/stores/useTradingStore";

export function StrategyControlPane({ isLocked }: { isLocked: boolean }) {
  const navigate = useNavigate();
  const strategies = useTradingStore((s) => s.strategies);
  const killSwitch = useTradingStore((s) => s.killSwitchState);
  const anyRunning = strategies.some((s) => s.running);
  const isHalted = killSwitch.systemHalted || killSwitch.dailyBreakerActive;

  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex items-center justify-between gap-2 rounded-md border border-line bg-canvas/70 px-2.5 py-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="text-muted">状态</span>
          <Badge variant={isHalted ? "down" : anyRunning ? "up" : "muted"}>
            {isHalted ? "风控熔断" : anyRunning ? "运行中" : "已暂停"}
          </Badge>
        </div>
        <Button
          variant={anyRunning ? "danger" : "buy"}
          size="xs"
          disabled={!anyRunning && isLocked}
          onClick={() => {
            void controlStrategy({ action: anyRunning ? "PAUSE" : "START" })
              .then(() => toast.info(anyRunning ? "已暂停全部策略" : "已启动自动策略"))
              .catch((e: unknown) => toast.error(e instanceof Error ? e.message : "操作失败"));
          }}
        >
          {anyRunning ? "暂停引擎" : "启动引擎"}
        </Button>
      </div>

      {isHalted ? (
        <div className="space-y-2 rounded-md border border-down/40 bg-down/10 p-2.5 text-xs text-down">
          <div className="flex items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            <span>
              {killSwitch.haltReason ||
                (killSwitch.dailyBreakerActive ? "单日亏损熔断已触发" : "系统已触发熔断锁死")}
            </span>
          </div>
          <Button
            variant="sell"
            size="xs"
            className="w-full"
            onClick={() => {
              void controlStrategy({ action: "RESUME_HALT" })
                .then(() => toast.success("已解除熔断锁死"))
                .catch((e: unknown) => toast.error(e instanceof Error ? e.message : "操作失败"));
            }}
          >
            解除熔断
          </Button>
        </div>
      ) : null}

      <div className="divide-y divide-line-subtle rounded-md border border-line bg-canvas/40">
        {strategies.map((st) => {
          const disableEnable = !st.enabled && isLocked;
          const displayName = getBacktestStrategyName(st.id, st.name);
          return (
            <div key={st.id} className="flex items-center justify-between gap-2 px-2.5 py-2.5">
              <div className="flex min-w-0 flex-col gap-0.5">
                <Tooltip content={displayName}>
                  <span className="truncate text-xs font-medium text-ink">{displayName}</span>
                </Tooltip>
                {st.detail ? (
                  <Tooltip content={st.detail}>
                    <span className="truncate text-[11px] text-accent-soft/90">
                      {st.detail}
                    </span>
                  </Tooltip>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="h-6 px-1.5 text-[10.5px] text-muted hover:text-ink"
                  onClick={() => navigate("/backtest")}
                >
                  <SlidersHorizontal className="h-3 w-3" /> 调优
                </Button>
                <Switch
                  checked={st.enabled}
                  disabled={disableEnable}
                  aria-label={`切换 ${displayName}`}
                  onCheckedChange={(checked) => {
                    void controlStrategy({
                      action: checked ? "START" : "PAUSE",
                      strategyId: st.id,
                    })
                      .then(() => toast.info(`${displayName} 已${checked ? "开启" : "暂停"}`))
                      .catch((e: unknown) =>
                        toast.error(e instanceof Error ? e.message : "切换失败")
                      );
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <Button
        variant="secondary"
        size="sm"
        className="w-full"
        disabled={isLocked}
        onClick={() => {
          void controlStrategy({ action: "SCAN_ONCE" })
            .then(() => toast.success("已完成一轮全池扫描"))
            .catch((e: unknown) => toast.error(e instanceof Error ? e.message : "扫描失败"));
        }}
      >
        手动扫一轮
      </Button>
    </div>
  );
}
