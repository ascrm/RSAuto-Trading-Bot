import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, SlidersHorizontal, Trash2, X } from "lucide-react";
import type { PendingConfirm } from "@/components/terminal/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip } from "@/components/ui/tooltip";
import { useTradingStore } from "@/stores/useTradingStore";
import type { Position, StrategyLogItem, StrategyLogLevel } from "@/types/trading";
import {
  formatOrderSide,
  formatOrderType,
  formatPct,
  formatPrice,
  formatQty,
  formatSignedUsdt,
  formatTime,
  formatUsdt,
  pnlColorClass,
} from "@/utils/format";

const LOG_LEVELS: Array<"ALL" | StrategyLogLevel> = [
  "ALL",
  "INFO",
  "SIGNAL",
  "ORDER",
  "RISK",
  "ERROR",
];

function PositionRow({
  pos,
  isLocked,
  isHalted,
  onClose,
  onReverse,
  onEditProtection,
}: {
  pos: Position;
  isLocked: boolean;
  isHalted: boolean;
  onClose: (pos: Position) => void;
  onReverse: (pos: Position) => void;
  onEditProtection: (pos: Position) => void;
}) {
  const prevMarkRef = useRef<number>(pos.markPrice);
  const prevPnlRef = useRef<number>(pos.unrealizedPnl);
  const [markFlash, setMarkFlash] = useState("");
  const [pnlFlash, setPnlFlash] = useState("");

  useEffect(() => {
    if (prevMarkRef.current !== pos.markPrice) {
      setMarkFlash(pos.markPrice > prevMarkRef.current ? "flash-up" : "flash-down");
      const timer = window.setTimeout(() => setMarkFlash(""), 260);
      prevMarkRef.current = pos.markPrice;
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [pos.markPrice]);

  useEffect(() => {
    if (prevPnlRef.current !== pos.unrealizedPnl) {
      setPnlFlash(pos.unrealizedPnl > prevPnlRef.current ? "flash-up" : "flash-down");
      const timer = window.setTimeout(() => setPnlFlash(""), 260);
      prevPnlRef.current = pos.unrealizedPnl;
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [pos.unrealizedPnl]);

  return (
    <tr className="group border-b border-line/60 hover:bg-hover/60">
      <td className="whitespace-nowrap px-2 py-1.5">
        <div className="flex items-center gap-1">
          <span className="font-mono font-medium">{pos.symbol}</span>
          <Badge variant={pos.side === "LONG" ? "up" : "down"} className="px-1.5 py-0 text-[10px]">
            {pos.side === "LONG" ? "多" : "空"} {pos.leverage}x
          </Badge>
        </div>
      </td>
      <td className="num whitespace-nowrap px-2 py-1.5 text-right">{formatQty(pos.quantity, 4)}</td>
      <td className="num whitespace-nowrap px-2 py-1.5 text-right leading-tight">
        <div className="text-[11px] text-muted">{formatPrice(pos.entryPrice)}</div>
        <div className={`rounded-sm text-ink ${markFlash}`}>{formatPrice(pos.markPrice)}</div>
      </td>
      <td className="num whitespace-nowrap px-2 py-1.5 text-right text-warn">
        {formatPrice(pos.liquidationPrice)}
      </td>
      <td className="num whitespace-nowrap px-2 py-1.5 text-right">{formatUsdt(pos.margin)}</td>
      <td
        className={`num whitespace-nowrap rounded-sm px-2 py-1.5 text-right font-medium leading-tight ${pnlColorClass(pos.unrealizedPnl)} ${pnlFlash}`}
      >
        <div>{formatSignedUsdt(pos.unrealizedPnl)}</div>
        <div className="text-[10.5px]">({formatPct(pos.roePct)})</div>
      </td>
      <td className="num whitespace-nowrap px-2 py-1.5 text-right text-[11px] leading-tight text-muted">
        <div>{pos.stopLoss ? formatPrice(pos.stopLoss) : "--"}</div>
        <div>{pos.takeProfit ? formatPrice(pos.takeProfit) : "--"}</div>
      </td>
      <td className="sticky right-0 whitespace-nowrap bg-panel px-2 py-1.5 text-right shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.45)] group-hover:bg-hover">
        <div className="inline-flex items-center gap-1">
          <Tooltip content="修改止盈止损">
            <Button
              variant="ghost"
              size="xs"
              className="h-6 px-1.5 text-[11px]"
              onClick={() => onEditProtection(pos)}
            >
              <SlidersHorizontal className="h-3 w-3" /> SL/TP
            </Button>
          </Tooltip>
          <Tooltip
            content={
              isHalted
                ? "系统已熔断，禁止反手开新仓"
                : isLocked
                  ? "行情或引擎异常，暂不可反手开新仓"
                  : "平仓并同量反向开仓"
            }
          >
            <span className="inline-flex">
              <Button
                variant="outline"
                size="xs"
                className="h-6 px-1.5 text-[11px]"
                disabled={isLocked}
                onClick={() => onReverse(pos)}
              >
                反手
              </Button>
            </span>
          </Tooltip>
          <Tooltip content="市价平仓">
            <Button
              variant="danger"
              size="xs"
              className="h-6 px-1.5 text-[11px]"
              onClick={() => onClose(pos)}
            >
              平仓
            </Button>
          </Tooltip>
        </div>
      </td>
    </tr>
  );
}

export function AccountLedgerPanel({
  isLocked,
  isHalted,
  onConfirmAction,
  onEditProtection,
}: {
  isLocked: boolean;
  isHalted: boolean;
  onConfirmAction: (action: PendingConfirm) => void;
  onEditProtection: (pos: Position) => void;
}) {
  const positions = useTradingStore((s) => s.positions);
  const openOrders = useTradingStore((s) => s.openOrders);
  const logs = useTradingStore((s) => s.logs);

  const [logFilter, setLogFilter] = useState<"ALL" | StrategyLogLevel>("ALL");
  const [logPaused, setLogPaused] = useState(false);
  const [frozenLogs, setFrozenLogs] = useState<StrategyLogItem[]>([]);

  const sourceLogs = logPaused ? frozenLogs : logs;
  const filteredLogs = useMemo(
    () => (logFilter === "ALL" ? sourceLogs : sourceLogs.filter((l) => l.level === logFilter)),
    [sourceLogs, logFilter]
  );
  const hasNewLogsWhilePaused =
    logPaused && logs.length > 0 && logs[0]?.id !== frozenLogs[0]?.id;

  const toggleLogPause = () => {
    setLogPaused((prev) => {
      const next = !prev;
      if (next) setFrozenLogs(logs);
      return next;
    });
  };

  return (
    <Tabs defaultValue="positions" className="flex h-full min-h-0 flex-col bg-panel">
      <div className="flex shrink-0 items-center justify-between border-b border-line px-3">
        <TabsList className="border-b-0">
          <TabsTrigger value="positions">
            当前持仓 (<span className="num">{positions.length}</span>)
          </TabsTrigger>
          <TabsTrigger value="orders">
            当前委托 (<span className="num">{openOrders.length}</span>)
          </TabsTrigger>
          <TabsTrigger value="logs">
            策略日志 (<span className="num">{logs.length}</span>)
          </TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="positions" className="min-h-0 flex-1 overflow-auto">
        <table className="w-full min-w-max text-left text-xs">
          <thead className="sticky top-0 z-10 border-b border-line bg-elevated text-[11px] text-muted">
            <tr>
              <th className="whitespace-nowrap px-2 py-2 font-medium">合约 / 方向</th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">数量</th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">均价 / 标记价</th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">强平价</th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">保证金</th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">未实现盈亏 (ROE)</th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">止损 / 止盈</th>
              <th className="sticky right-0 z-20 whitespace-nowrap bg-elevated px-2 py-2 text-right font-medium shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.45)]">操作</th>
            </tr>
          </thead>
          <tbody>
            {positions.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-10 text-center text-muted">
                  当前空仓，等待策略信号或右侧手动下单
                </td>
              </tr>
            ) : (
              positions.map((pos) => (
                <PositionRow
                  key={`${pos.symbol}:${pos.side}`}
                  pos={pos}
                  isLocked={isLocked}
                  isHalted={isHalted}
                  onClose={(p) => onConfirmAction({ kind: "CLOSE", pos: p })}
                  onReverse={(p) => onConfirmAction({ kind: "REVERSE", pos: p })}
                  onEditProtection={onEditProtection}
                />
              ))
            )}
          </tbody>
        </table>
      </TabsContent>

      <TabsContent
        value="orders"
        className="min-h-0 flex-1 flex-col overflow-hidden data-[state=active]:flex"
      >
        <div className="flex shrink-0 items-center justify-end border-b border-line px-3 py-1.5">
          <Button
            variant="ghost"
            size="xs"
            disabled={openOrders.length === 0}
            onClick={() => onConfirmAction({ kind: "CANCEL_ALL" })}
          >
            <Trash2 className="h-3 w-3" /> 一键撤全单
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full min-w-max text-left text-[13px]">
            <thead className="sticky top-0 z-10 border-b border-line bg-elevated text-xs text-muted">
              <tr>
                <th className="whitespace-nowrap px-3 py-2 font-medium">时间</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">交易对</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">类型</th>
                <th className="whitespace-nowrap px-3 py-2 font-medium">方向</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">委托价</th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-medium">数量 / 已成</th>
                <th className="sticky right-0 z-20 whitespace-nowrap bg-elevated px-3 py-2 text-right font-medium shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.45)]">操作</th>
              </tr>
            </thead>
            <tbody>
              {openOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-muted">暂无未成交委托</td>
                </tr>
              ) : (
                openOrders.map((od) => {
                  const sideInfo = formatOrderSide(od.side);
                  return (
                    <tr key={od.orderId} className="group border-b border-line/60 hover:bg-hover/60">
                      <td className="num whitespace-nowrap px-3 py-2 text-muted">{formatTime(od.createdAtTs, true)}</td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono">{od.symbol}</td>
                      <td className="whitespace-nowrap px-3 py-2">{formatOrderType(od.type)}</td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <Badge variant={sideInfo.variant}>{sideInfo.label}</Badge>
                      </td>
                      <td className="num whitespace-nowrap px-3 py-2 text-right">{formatPrice(od.price)}</td>
                      <td className="num whitespace-nowrap px-3 py-2 text-right">
                        {formatQty(od.quantity, 4)} / {formatQty(od.filledQty, 4)}
                      </td>
                      <td className="sticky right-0 whitespace-nowrap bg-panel px-3 py-2 text-right shadow-[-6px_0_12px_-6px_rgba(0,0,0,0.45)] group-hover:bg-hover">
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => onConfirmAction({ kind: "CANCEL", order: od })}
                        >
                          <X className="h-3 w-3" /> 撤单
                        </Button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </TabsContent>

      <TabsContent
        value="logs"
        className="min-h-0 flex-1 flex-col overflow-hidden data-[state=active]:flex"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-3 py-1.5">
          <div className="flex items-center gap-1 overflow-x-auto">
            {LOG_LEVELS.map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setLogFilter(lvl)}
                className={`rounded px-2 py-0.5 font-mono text-xs ${
                  logFilter === lvl ? "bg-accent/20 text-accent-soft" : "text-muted hover:text-ink"
                }`}
              >
                {lvl}
              </button>
            ))}
            {hasNewLogsWhilePaused ? (
              <Badge variant="warn" className="ml-1">已暂停 · 有新日志</Badge>
            ) : null}
          </div>
          <Button variant="ghost" size="xs" onClick={toggleLogPause}>
            {logPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
            {logPaused ? "继续滚屏" : "暂停滚屏"}
          </Button>
        </div>
        <div className="flex-1 space-y-1.5 overflow-y-auto px-3 py-2 font-mono text-xs">
          {filteredLogs.length === 0 ? (
            <div className="py-6 text-center text-muted">暂无策略日志</div>
          ) : (
            filteredLogs.map((log) => (
              <div key={log.id} className="flex gap-2 border-b border-line/40 pb-1">
                <span className="shrink-0 tabular-nums text-muted">{formatTime(log.ts, true)}</span>
                <span
                  className={`w-12 shrink-0 font-semibold ${
                    log.level === "ERROR" || log.level === "RISK"
                      ? "text-down"
                      : log.level === "ORDER"
                        ? "text-up"
                        : log.level === "SIGNAL"
                          ? "text-warn"
                          : "text-accent-soft"
                  }`}
                >
                  {log.level}
                </span>
                <span className="break-all text-ink">{log.message}</span>
              </div>
            ))
          )}
        </div>
      </TabsContent>
    </Tabs>
  );
}
