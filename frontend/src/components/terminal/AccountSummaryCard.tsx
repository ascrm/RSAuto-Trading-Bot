import { useTradingStore } from "@/stores/useTradingStore";
import { cn } from "@/utils/cn";
import { formatSignedUsdt, formatUsdt, pnlColorClass } from "@/utils/format";

export function AccountSummaryCard({ maxDrawdownPct }: { maxDrawdownPct: number }) {
  const balance = useTradingStore((s) => s.balance);
  const killSwitch = useTradingStore((s) => s.killSwitchState);
  const limit = Math.max(1, maxDrawdownPct);
  const warnRatio = limit * 0.7;

  return (
    <div className="shrink-0 space-y-1.5 border-b border-line px-3 py-3">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted">总权益 (USDT)</span>
        <span className={cn("num font-medium", pnlColorClass(balance.todayPnl))}>
          今日 {formatSignedUsdt(balance.todayPnl)}
        </span>
      </div>
      <div className="num text-[22px] font-bold leading-tight text-ink">
        {formatUsdt(balance.totalEquity)}
      </div>
      <div className="flex items-center justify-between text-xs text-muted">
        <span>
          可用保证金 <span className="num text-ink">{formatUsdt(balance.availableBalance)}</span>
        </span>
        <span>
          未实现盈亏{" "}
          <span className={cn("num font-medium", pnlColorClass(balance.unrealizedPnl))}>
            {formatSignedUsdt(balance.unrealizedPnl)}
          </span>
        </span>
      </div>
      <div className="space-y-1 pt-0.5">
        <div className="num flex justify-between text-[11px] text-muted">
          <span>峰值回撤</span>
          <span>
            {killSwitch.drawdownPct.toFixed(2)}% / {limit}%
          </span>
        </div>
        <div className="h-1 w-full overflow-hidden rounded-full bg-hover">
          <div
            className={cn(
              "h-full transition-all",
              killSwitch.drawdownPct >= warnRatio ? "bg-down" : "bg-accent"
            )}
            style={{ width: `${Math.min(100, (killSwitch.drawdownPct / limit) * 100)}%` }}
          />
        </div>
      </div>
    </div>
  );
}
