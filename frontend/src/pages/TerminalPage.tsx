import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";
import { toast } from "sonner";
import {
  cancelAllOrders,
  cancelOrder,
  closePosition,
  fetchKlines,
  fetchMarketSymbols,
  fetchSettings,
  fetchTradingSnapshot,
  placeOrder,
  updatePositionProtection,
} from "@/api/endpoints";
import type { KLineIndicatorsState } from "@/components/charts/KLineChart";
import { SymbolPickerModal } from "@/components/market/SymbolPickerModal";
import { AccountLedgerPanel } from "@/components/terminal/AccountLedgerPanel";
import { AccountSummaryCard } from "@/components/terminal/AccountSummaryCard";
import { OrderEntryPane } from "@/components/terminal/OrderEntryPane";
import { StrategyControlPane } from "@/components/terminal/StrategyControlPane";
import { TerminalChartSection } from "@/components/terminal/TerminalChartSection";
import { TerminalTopBar } from "@/components/terminal/TerminalTopBar";
import { makeClientOrderId, type PendingConfirm } from "@/components/terminal/types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { NumberInput } from "@/components/ui/number-input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { isUpstreamDegraded, tickerKey, useMarketStore } from "@/stores/useMarketStore";
import { useSystemStore } from "@/stores/useSystemStore";
import { useTradingStore } from "@/stores/useTradingStore";
import type { Position } from "@/types/trading";
import { formatOrderSide, formatPrice, formatUsdt } from "@/utils/format";
import { calcNotional, toDec } from "@/utils/math";

const DEFAULT_INDICATORS: KLineIndicatorsState = {
  ma: false,
  ema200: true,
  boll: false,
  dc20: true,
  volume: true,
  macd: false,
  showMarkers: false,
  showPriceLines: true,
};

export function TerminalPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeSymbol = useMarketStore((s) => s.activeSymbol);
  const activeMarket = useMarketStore((s) => s.activeMarket);
  const interval = useMarketStore((s) => s.interval);
  const wsStatus = useMarketStore((s) => s.wsStatus);
  const health = useMarketStore((s) => s.health);
  const mockMode = useSystemStore((s) => s.mockMode);
  const localFatFinger = useSystemStore((s) => s.fatFingerUsd);
  const symbolPickerOpen = useSystemStore((s) => s.symbolPickerOpen);
  const setSymbolPickerOpen = useSystemStore((s) => s.setSymbolPickerOpen);
  const openOrdersCount = useTradingStore((s) => s.openOrders.length);
  const systemHalted = useTradingStore((s) => s.killSwitchState.systemHalted);
  const dailyBreakerActive = useTradingStore((s) => s.killSwitchState.dailyBreakerActive);
  const applySnapshot = useTradingStore((s) => s.applySnapshot);

  const [pickerInitialView, setPickerInitialView] = useState<"browse" | "manage">("browse");
  const [rightTab, setRightTab] = useState<"strategy" | "trade">("strategy");
  const [indicators, setIndicators] = useState<KLineIndicatorsState>(DEFAULT_INDICATORS);

  const [confirmAction, setConfirmAction] = useState<PendingConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const [editingPos, setEditingPos] = useState<Position | null>(null);
  const [editSl, setEditSl] = useState("");
  const [editTp, setEditTp] = useState("");
  const [editError, setEditError] = useState("");
  const [editBusy, setEditBusy] = useState(false);

  const liveEditingPosMark = useTradingStore((s) => {
    if (!editingPos) return undefined;
    return s.positions.find(
      (p) => p.symbol === editingPos.symbol && p.side === editingPos.side
    )?.markPrice;
  });
  const liveEditingTickerLast = useMarketStore((s) => {
    if (!editingPos) return undefined;
    return s.tickers[tickerKey("futures", editingPos.symbol)]?.last;
  });
  const editingMarkPrice = editingPos
    ? liveEditingPosMark && liveEditingPosMark > 0
      ? liveEditingPosMark
      : liveEditingTickerLast && liveEditingTickerLast > 0
        ? liveEditingTickerLast
        : editingPos.markPrice
    : 0;

  useEffect(() => {
    const pickerParam = searchParams.get("picker");
    const wlParam = searchParams.get("watchlist");
    if (pickerParam !== "open" && wlParam !== "open") return;
    setPickerInitialView("browse");
    setSymbolPickerOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete("picker");
    next.delete("watchlist");
    next.delete("focus");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, setSymbolPickerOpen]);

  const handleOpenPicker = useCallback(
    (view: "browse" | "manage" = "browse") => {
      setPickerInitialView(view);
      setSymbolPickerOpen(true);
    },
    [setSymbolPickerOpen]
  );

  const handlePickerOpenChange = useCallback(
    (open: boolean) => {
      setSymbolPickerOpen(open);
      if (!open) setPickerInitialView("browse");
    },
    [setSymbolPickerOpen]
  );

  const handleToggleIndicator = useCallback((key: keyof KLineIndicatorsState) => {
    setIndicators((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handleResetIndicators = useCallback(() => {
    setIndicators({ ...DEFAULT_INDICATORS });
  }, []);

  const isConnectionLocked = isUpstreamDegraded(wsStatus, health, mockMode);
  const isHalted = systemHalted || dailyBreakerActive;
  const isOrderLocked = isConnectionLocked || isHalted;

  const settingsQuery = useQuery({
    queryKey: ["settings"],
    queryFn: fetchSettings,
    staleTime: 60_000,
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void queryClient.prefetchQuery({
        queryKey: ["market-symbols", mockMode],
        queryFn: () => fetchMarketSymbols("all"),
        staleTime: 5 * 60_000,
      });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [mockMode, queryClient]);

  const leverage = settingsQuery.data?.config.leverage ?? 3;
  const feeRate = settingsQuery.data?.config.fee_rate ?? 0.0005;
  const maxDrawdownPct = settingsQuery.data?.config.max_drawdown_pct ?? 20;
  const fatFingerUsd = settingsQuery.data?.config.fat_finger_confirm_usdt ?? localFatFinger;
  const maxSingleOrderUsdt = settingsQuery.data?.config.max_single_order_usdt ?? 0;

  const { data: bars = [] } = useQuery({
    queryKey: ["klines", activeSymbol, interval, activeMarket, mockMode],
    queryFn: () => fetchKlines(activeSymbol, interval, 320, activeMarket),
    staleTime: 10_000,
  });

  const fallbackPrice = bars[bars.length - 1]?.close ?? 0;

  const handleOpenEditProtection = (pos: Position) => {
    setEditingPos(pos);
    setEditSl(pos.stopLoss ? String(pos.stopLoss) : "");
    setEditTp(pos.takeProfit ? String(pos.takeProfit) : "");
    setEditError("");
  };

  const handleSaveProtection = async () => {
    if (!editingPos) return;
    const rawSl = editSl.trim();
    const rawTp = editTp.trim();
    const slDec = rawSl === "" ? toDec(0) : toDec(rawSl, "NaN");
    const tpDec = rawTp === "" ? toDec(0) : toDec(rawTp, "NaN");
    if (!slDec.isFinite() || slDec.lt(0)) {
      const msg = "止损价须为大于等于 0 的数字（留空或填 0 表示清除）";
      setEditError(msg);
      toast.error(msg);
      return;
    }
    if (!tpDec.isFinite() || tpDec.lt(0)) {
      const msg = "止盈价须为大于等于 0 的数字（留空或填 0 表示清除）";
      setEditError(msg);
      toast.error(msg);
      return;
    }
    const livePosMark = useTradingStore
      .getState()
      .positions.find(
        (p) => p.symbol === editingPos.symbol && p.side === editingPos.side
      )?.markPrice;
    const liveTickerLast = useMarketStore.getState().tickers[
      tickerKey("futures", editingPos.symbol)
    ]?.last;
    const freshestMark =
      livePosMark && livePosMark > 0
        ? livePosMark
        : liveTickerLast && liveTickerLast > 0
          ? liveTickerLast
          : editingPos.markPrice;
    const refPx = toDec(freshestMark > 0 ? freshestMark : editingPos.entryPrice);
    if (refPx.gt(0)) {
      if (editingPos.side === "LONG") {
        if (slDec.gt(0) && slDec.gte(refPx)) {
          const msg = "多单止损价须低于当前标记价";
          setEditError(msg);
          toast.error(msg);
          return;
        }
        if (tpDec.gt(0) && tpDec.lte(refPx)) {
          const msg = "多单止盈价须高于当前标记价";
          setEditError(msg);
          toast.error(msg);
          return;
        }
      } else {
        if (slDec.gt(0) && slDec.lte(refPx)) {
          const msg = "空单止损价须高于当前标记价";
          setEditError(msg);
          toast.error(msg);
          return;
        }
        if (tpDec.gt(0) && tpDec.gte(refPx)) {
          const msg = "空单止盈价须低于当前标记价";
          setEditError(msg);
          toast.error(msg);
          return;
        }
      }
    }
    setEditError("");
    setEditBusy(true);
    try {
      await updatePositionProtection({
        symbol: editingPos.symbol,
        side: editingPos.side,
        stopLoss: slDec.toNumber(),
        takeProfit: tpDec.toNumber(),
      });
      toast.success(`已更新 ${editingPos.symbol} 止损/止盈设置`);
      setEditingPos(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "修改止盈止损失败");
    } finally {
      setEditBusy(false);
    }
  };

  const reverseNotional =
    confirmAction?.kind === "REVERSE"
      ? calcNotional(
          confirmAction.pos.markPrice > 0
            ? confirmAction.pos.markPrice
            : confirmAction.pos.entryPrice,
          confirmAction.pos.quantity
        )
      : null;
  const reverseExceedsMax =
    maxSingleOrderUsdt > 0 &&
    reverseNotional !== null &&
    reverseNotional.gt(maxSingleOrderUsdt);
  const reverseFatFinger =
    fatFingerUsd > 0 && reverseNotional !== null && reverseNotional.gt(fatFingerUsd);

  const handleConfirmAction = async () => {
    if (!confirmAction) return;
    if (confirmAction.kind === "REVERSE") {
      if (isHalted) {
        toast.error("系统已熔断，禁止反手开新仓");
        setConfirmAction(null);
        return;
      }
      if (isConnectionLocked) {
        toast.error("行情或引擎状态异常，禁止反手开新仓");
        setConfirmAction(null);
        return;
      }
      if (reverseExceedsMax) {
        toast.error(`反手开仓名义价值超过单笔上限（${formatUsdt(maxSingleOrderUsdt)} USDT）`);
        return;
      }
    }
    setConfirmBusy(true);
    try {
      if (confirmAction.kind === "CLOSE") {
        await closePosition({ symbol: confirmAction.pos.symbol, side: confirmAction.pos.side });
        toast.success(`已市价平仓 ${confirmAction.pos.symbol}`);
      } else if (confirmAction.kind === "REVERSE") {
        const pos = confirmAction.pos;
        await closePosition({ symbol: pos.symbol, side: pos.side });
        try {
          await placeOrder({
            clientOrderId: makeClientOrderId(),
            symbol: pos.symbol,
            market: "futures",
            side: pos.side === "LONG" ? "SHORT" : "LONG",
            type: "MARKET",
            quantity: pos.quantity,
          });
          toast.success(`已反手 ${pos.symbol}（${pos.side === "LONG" ? "转空" : "转多"}）`);
        } catch (openErr) {
          const msg = openErr instanceof Error ? openErr.message : "反向开仓失败";
          toast.error(`原仓位已平，反向开仓未成功（${msg}），请立即核对当前持仓！`, {
            duration: 10_000,
          });
          void fetchTradingSnapshot()
            .then((snap) => applySnapshot(snap))
            .catch(() => undefined);
          setConfirmAction(null);
          return;
        }
      } else if (confirmAction.kind === "CANCEL") {
        await cancelOrder(confirmAction.order.orderId, confirmAction.order.symbol);
        toast.info(`已撤单 ${confirmAction.order.symbol}`);
      } else {
        await cancelAllOrders();
        toast.info("已撤销全部挂单");
      }
      setConfirmAction(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "操作失败");
    } finally {
      setConfirmBusy(false);
    }
  };

  return (
    <div className="flex h-full overflow-hidden bg-canvas">
      <PanelGroup direction="horizontal" autoSaveId="quant-terminal-2col" className="min-h-0 min-w-0 flex-1">
        <Panel id="main-left" order={1} defaultSize={72} minSize={50} className="flex min-w-0 flex-col">
          <TerminalTopBar
            fallbackPrice={fallbackPrice}
            indicators={indicators}
            onToggleIndicator={handleToggleIndicator}
            onResetIndicators={handleResetIndicators}
            onOpenPicker={handleOpenPicker}
          />

          <PanelGroup direction="vertical" autoSaveId="quant-terminal-v" className="min-h-0 flex-1">
            <Panel defaultSize={68} minSize={40} className="min-h-0">
              <TerminalChartSection
                activeSymbol={activeSymbol}
                activeMarket={activeMarket}
                bars={bars}
                indicators={indicators}
              />
            </Panel>

            <PanelResizeHandle className="h-1 cursor-row-resize bg-line transition-colors hover:bg-accent" />

            <Panel defaultSize={32} minSize={18} className="min-h-0">
              <AccountLedgerPanel
                isLocked={isOrderLocked}
                isHalted={isHalted}
                onConfirmAction={setConfirmAction}
                onEditProtection={handleOpenEditProtection}
              />
            </Panel>
          </PanelGroup>
        </Panel>

        <PanelResizeHandle className="w-1 cursor-col-resize bg-line transition-colors hover:bg-accent" />

        <Panel
          id="main-right"
          order={2}
          defaultSize={28}
          minSize={22}
          maxSize={36}
          className="flex min-w-0 flex-col bg-panel"
        >
          <AccountSummaryCard maxDrawdownPct={maxDrawdownPct} />

          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
            <SegmentedControl<"strategy" | "trade">
              fullWidth
              size="sm"
              aria-label="右侧功能切换"
              value={rightTab}
              onValueChange={setRightTab}
              options={[
                { value: "strategy", label: "自动策略" },
                { value: "trade", label: "手动下单" },
              ]}
            />

            {rightTab === "strategy" ? (
              <StrategyControlPane isLocked={isOrderLocked} />
            ) : (
              <OrderEntryPane
                activeSymbol={activeSymbol}
                activeMarket={activeMarket}
                fallbackPrice={fallbackPrice}
                leverage={leverage}
                feeRate={feeRate}
                fatFingerUsd={fatFingerUsd}
                maxSingleOrderUsdt={maxSingleOrderUsdt}
                isLocked={isOrderLocked}
                isHalted={isHalted}
              />
            )}
          </div>
        </Panel>
      </PanelGroup>

      <SymbolPickerModal
        open={symbolPickerOpen}
        onOpenChange={handlePickerOpenChange}
        initialView={pickerInitialView}
      />

      <Dialog
        open={editingPos !== null}
        onOpenChange={(o) => {
          if (editBusy) return;
          if (!o) {
            setEditingPos(null);
            setEditError("");
          }
        }}
      >
        <DialogContent preventClose={editBusy}>
          <DialogHeader>
            <DialogTitle>
              修改止盈 / 止损 {editingPos ? `${editingPos.symbol} (${editingPos.side === "LONG" ? "多" : "空"})` : ""}
            </DialogTitle>
            <DialogDescription>
              输入新的触发价格（USDT）；留空或填 0 表示清除该保护价。
            </DialogDescription>
          </DialogHeader>
          <div className="mb-3 space-y-3">
            {editingPos ? (
              <div className="num rounded border border-line bg-canvas px-3 py-2 text-xs text-muted">
                开仓均价：<strong className="text-ink">{formatPrice(editingPos.entryPrice)}</strong> · 当前标记价：
                <strong className="text-ink">{formatPrice(editingMarkPrice)}</strong>
              </div>
            ) : null}
            <FormField label="止损价 SL">
              <NumberInput
                unit="USDT"
                value={editSl}
                onValueChange={(v) => {
                  setEditSl(v);
                  if (editError) setEditError("");
                }}
                placeholder="留空或填 0 清除"
              />
            </FormField>
            <FormField label="止盈价 TP">
              <NumberInput
                unit="USDT"
                value={editTp}
                onValueChange={(v) => {
                  setEditTp(v);
                  if (editError) setEditError("");
                }}
                placeholder="留空或填 0 清除"
              />
            </FormField>
            {editError ? (
              <div className="rounded border border-down/40 bg-down/10 px-2.5 py-2 text-xs text-down">
                {editError}
              </div>
            ) : null}
          </div>
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              disabled={editBusy}
              onClick={() => {
                setEditingPos(null);
                setEditError("");
              }}
            >
              取消
            </Button>
            <Button loading={editBusy} onClick={() => void handleSaveProtection()}>
              {editBusy ? "保存中…" : "保存保护价"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmAction !== null}
        onOpenChange={(o) => {
          if (confirmBusy) return;
          if (!o) setConfirmAction(null);
        }}
      >
        <DialogContent
          preventClose={confirmBusy}
          className={isOrderLocked || reverseFatFinger || reverseExceedsMax ? "border-warn/50" : undefined}
        >
          <DialogHeader>
            <DialogTitle>
              {confirmAction?.kind === "CLOSE"
                ? `确认市价平仓 ${confirmAction.pos.symbol}`
                : confirmAction?.kind === "REVERSE"
                  ? `确认一键反手 ${confirmAction.pos.symbol}`
                  : confirmAction?.kind === "CANCEL"
                    ? `确认撤单 ${confirmAction.order.symbol}`
                    : "确认撤销全部挂单"}
            </DialogTitle>
            <DialogDescription>
              {confirmAction?.kind === "CLOSE"
                ? `将以市价平掉 ${confirmAction.pos.side === "LONG" ? "多单" : "空单"} 数量 ${confirmAction.pos.quantity}。`
                : confirmAction?.kind === "REVERSE"
                  ? `将先平掉当前 ${confirmAction.pos.side === "LONG" ? "多单" : "空单"}，再以同数量市价开出反向仓位（非原子双请求）。`
                  : confirmAction?.kind === "CANCEL"
                    ? `撤回 ${formatOrderSide(confirmAction.order.side).label} ${confirmAction.order.quantity} @ ${formatPrice(confirmAction.order.price)} 挂单。`
                    : `将撤销当前全部 ${openOrdersCount} 笔未成交挂单。`}
            </DialogDescription>
          </DialogHeader>
          {confirmAction?.kind === "REVERSE" && reverseNotional ? (
            <div className="mb-3 space-y-2">
              <div className="num rounded border border-line bg-canvas px-3 py-2 text-xs text-muted">
                预估反手名义额：
                <strong className="text-ink">{formatUsdt(reverseNotional.toNumber())} USDT</strong>
              </div>
              {reverseExceedsMax ? (
                <div className="rounded border border-down/40 bg-down/10 p-2.5 text-xs text-down">
                  反手名义额超过风控单笔上限（{formatUsdt(maxSingleOrderUsdt)} USDT），已禁止执行。
                </div>
              ) : reverseFatFinger ? (
                <div className="rounded border border-warn/40 bg-warn/10 p-2.5 text-xs text-warn">
                  胖手指告警：反手名义额超过确认阈值（{formatUsdt(fatFingerUsd)} USDT），请再次核对。
                </div>
              ) : null}
            </div>
          ) : null}
          {isHalted && confirmAction?.kind === "REVERSE" ? (
            <div className="mb-3 rounded border border-down/40 bg-down/10 p-2.5 text-xs text-down">
              系统当前处于熔断状态，禁止执行反手开新仓。
            </div>
          ) : null}
          {isConnectionLocked ? (
            <div className="mb-3 rounded border border-warn/40 bg-warn/10 p-2.5 text-xs text-warn">
              注意：当前行情流或引擎状态异常，指令将通过 REST 应急提交，可能存在成交滑点与状态回报延迟。
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={confirmBusy} onClick={() => setConfirmAction(null)}>
              取消
            </Button>
            <Button
              variant={confirmAction?.kind === "CANCEL" || confirmAction?.kind === "CANCEL_ALL" ? "warn" : "sell"}
              disabled={confirmAction?.kind === "REVERSE" && (reverseExceedsMax || isOrderLocked)}
              loading={confirmBusy}
              onClick={handleConfirmAction}
            >
              {confirmBusy ? "执行中…" : "确认执行"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
