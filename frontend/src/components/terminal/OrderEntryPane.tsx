import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { AlertTriangle, Lock } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { placeOrder } from "@/api/endpoints";
import { makeClientOrderId } from "@/components/terminal/types";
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
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { tickerKey, useMarketStore } from "@/stores/useMarketStore";
import { useTradingStore } from "@/stores/useTradingStore";
import type { MarketType } from "@/types/market";
import { cn } from "@/utils/cn";
import { formatPriceRaw, formatUsdt } from "@/utils/format";
import {
  calcFee,
  calcMargin,
  calcNotional,
  calcOrderQuantityFromPercent,
  calcRiskRewardRatio,
  toDec,
} from "@/utils/math";

const orderSchema = z
  .object({
    side: z.enum(["LONG", "SHORT"]),
    type: z.enum(["MARKET", "LIMIT"]),
    price: z.string().optional(),
    quantity: z.string().refine((v) => toDec(v).gt(0), "数量必须大于 0"),
    tpPrice: z.string().optional(),
    slPrice: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === "LIMIT" && !toDec(data.price).gt(0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["price"],
        message: "限价单必须填写大于 0 的委托价格",
      });
    }
  });

type OrderFormValues = z.infer<typeof orderSchema>;

export function OrderEntryPane({
  activeSymbol,
  activeMarket,
  fallbackPrice,
  leverage,
  feeRate,
  fatFingerUsd,
  maxSingleOrderUsdt,
  isLocked,
  isHalted,
}: {
  activeSymbol: string;
  activeMarket: MarketType;
  fallbackPrice: number;
  leverage: number;
  feeRate: number;
  fatFingerUsd: number;
  maxSingleOrderUsdt: number;
  isLocked: boolean;
  isHalted: boolean;
}) {
  const tickerLast = useMarketStore((s) => s.tickers[tickerKey(activeMarket, activeSymbol)]?.last);
  const availableBalance = useTradingStore((s) => s.balance.availableBalance);
  const isSpot = activeMarket === "spot";
  const lastPrice = tickerLast ?? fallbackPrice;

  const [sizePct, setSizePct] = useState(25);
  const [tpslEnabled, setTpslEnabled] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pendingFatFinger, setPendingFatFinger] = useState<{
    symbol: string;
    market: MarketType;
    values: OrderFormValues;
    notionalText: string;
  } | null>(null);

  const form = useForm<OrderFormValues>({
    resolver: zodResolver(orderSchema),
    defaultValues: {
      side: "LONG",
      type: "MARKET",
      price: "",
      quantity: "",
      tpPrice: "",
      slPrice: "",
    },
  });

  useEffect(() => {
    form.reset({
      side: form.getValues("side"),
      type: form.getValues("type"),
      price: "",
      quantity: "",
      tpPrice: "",
      slPrice: "",
    });
    setSizePct(0);
    setPendingFatFinger(null);
  }, [activeSymbol, activeMarket, form]);

  const watchSide = form.watch("side");
  const watchType = form.watch("type");
  const watchPrice = form.watch("price");
  const watchQty = form.watch("quantity");
  const watchTp = form.watch("tpPrice");
  const watchSl = form.watch("slPrice");

  const refOrderPrice =
    watchType === "LIMIT" && toDec(watchPrice).gt(0) ? toDec(watchPrice) : toDec(lastPrice);
  const hasPositiveQty = toDec(watchQty).gt(0);
  const estNotional = hasPositiveQty ? calcNotional(refOrderPrice, watchQty) : null;
  const estMargin = estNotional ? calcMargin(estNotional, leverage) : null;
  const estFee = estNotional ? calcFee(estNotional, feeRate) : null;
  const exceedsMaxOrder =
    maxSingleOrderUsdt > 0 && estNotional !== null && estNotional.gt(maxSingleOrderUsdt);
  const insufficientMargin =
    estMargin !== null && estMargin.plus(estFee ?? 0).gt(toDec(availableBalance));
  const hasTpSl =
    tpslEnabled && (toDec(watchTp).gt(0) || toDec(watchSl).gt(0));
  const estRR = hasTpSl ? calcRiskRewardRatio(watchSide, refOrderPrice, watchTp, watchSl) : null;

  const applyPctSize = (pct: number) => {
    setSizePct(pct);
    if (refOrderPrice.lte(0)) return;
    const qty = calcOrderQuantityFromPercent(
      availableBalance,
      pct,
      leverage,
      refOrderPrice,
      feeRate
    );
    form.setValue("quantity", qty.toString(), { shouldValidate: true });
  };

  const executeOrder = async (
    values: OrderFormValues,
    targetSymbol: string = activeSymbol,
    targetMarket: MarketType = activeMarket
  ) => {
    setSubmitting(true);
    try {
      await placeOrder({
        clientOrderId: makeClientOrderId(),
        symbol: targetSymbol,
        market: targetMarket,
        side: values.side,
        type: values.type,
        quantity: toDec(values.quantity).toNumber(),
        price:
          values.type === "LIMIT" && toDec(values.price).gt(0)
            ? toDec(values.price).toNumber()
            : undefined,
        tpPrice:
          tpslEnabled && toDec(values.tpPrice).gt(0) ? toDec(values.tpPrice).toNumber() : undefined,
        slPrice:
          tpslEnabled && toDec(values.slPrice).gt(0) ? toDec(values.slPrice).toNumber() : undefined,
      });
      toast.success(`已提交 ${targetSymbol} ${values.side === "LONG" ? "开多" : "开空"} 委托`);
      form.setValue("quantity", "");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "下单失败");
    } finally {
      setSubmitting(false);
    }
  };

  const onSubmitOrder = form.handleSubmit(async (values) => {
    if (isSpot) {
      toast.error("现货标的暂不支持快捷下单，请切换至永续合约");
      return;
    }
    if (isHalted) {
      toast.error("系统已熔断，禁止开仓下单");
      return;
    }
    if (isLocked) {
      toast.error("行情或引擎状态异常，禁止开仓下单");
      return;
    }
    const orderPx =
      values.type === "LIMIT" && toDec(values.price).gt(0)
        ? toDec(values.price)
        : toDec(lastPrice);

    if (tpslEnabled) {
      const rawTp = (values.tpPrice ?? "").trim();
      const rawSl = (values.slPrice ?? "").trim();
      let hasProtectionErr = false;
      if (rawTp) {
        const tpDec = toDec(rawTp, "NaN");
        if (!tpDec.isFinite() || tpDec.lte(0)) {
          form.setError("tpPrice", { message: "止盈价须大于 0" });
          hasProtectionErr = true;
        } else if (values.side === "LONG" && orderPx.gt(0) && tpDec.lte(orderPx)) {
          form.setError("tpPrice", { message: "做多止盈价须高于参考价" });
          hasProtectionErr = true;
        } else if (values.side === "SHORT" && orderPx.gt(0) && tpDec.gte(orderPx)) {
          form.setError("tpPrice", { message: "做空止盈价须低于参考价" });
          hasProtectionErr = true;
        } else {
          form.clearErrors("tpPrice");
        }
      }
      if (rawSl) {
        const slDec = toDec(rawSl, "NaN");
        if (!slDec.isFinite() || slDec.lte(0)) {
          form.setError("slPrice", { message: "止损价须大于 0" });
          hasProtectionErr = true;
        } else if (values.side === "LONG" && orderPx.gt(0) && slDec.gte(orderPx)) {
          form.setError("slPrice", { message: "做多止损价须低于参考价" });
          hasProtectionErr = true;
        } else if (values.side === "SHORT" && orderPx.gt(0) && slDec.lte(orderPx)) {
          form.setError("slPrice", { message: "做空止损价须高于参考价" });
          hasProtectionErr = true;
        } else {
          form.clearErrors("slPrice");
        }
      }
      if (hasProtectionErr) {
        toast.error("止盈 / 止损价格方向不合法，请检查输入");
        return;
      }
    }

    const notional = calcNotional(orderPx, values.quantity);
    if (maxSingleOrderUsdt > 0 && notional.gt(maxSingleOrderUsdt)) {
      toast.error(
        `单笔名义价值 ${formatUsdt(notional.toNumber())} USDT 超过风控上限 ${formatUsdt(maxSingleOrderUsdt)} USDT`
      );
      return;
    }
    const reqMargin = calcMargin(notional, leverage).plus(calcFee(notional, feeRate));
    if (reqMargin.gt(toDec(availableBalance))) {
      toast.error("可用保证金不足，请降低下单数量");
      return;
    }

    if (fatFingerUsd > 0 && notional.gt(fatFingerUsd)) {
      setPendingFatFinger({
        symbol: activeSymbol,
        market: activeMarket,
        values,
        notionalText: formatUsdt(notional.toNumber()),
      });
      return;
    }
    await executeOrder(values, activeSymbol, activeMarket);
  });

  return (
    <>
      <form onSubmit={onSubmitOrder} noValidate className="flex flex-1 flex-col gap-2.5">
        {isSpot ? (
          <div className="rounded border border-warn/40 bg-warn/10 px-2.5 py-2 text-xs text-warn">
            当前为现货行情视图，快捷下单仅支持永续合约标的，可通过 Ctrl+K 切换。
          </div>
        ) : null}

        <SegmentedControl<"LONG" | "SHORT">
          fullWidth
          size="md"
          aria-label="交易方向"
          value={watchSide}
          onValueChange={(v) => form.setValue("side", v)}
          options={[
            { value: "LONG", label: "做多 / 买入", tone: "buy" },
            { value: "SHORT", label: "做空 / 卖出", tone: "sell" },
          ]}
        />

        <SegmentedControl<"MARKET" | "LIMIT">
          fullWidth
          size="sm"
          aria-label="委托类型"
          value={watchType}
          onValueChange={(v) => form.setValue("type", v)}
          options={[
            { value: "MARKET", label: "市价单" },
            { value: "LIMIT", label: "限价单" },
          ]}
        />

        {watchType === "LIMIT" ? (
          <FormField
            label="委托价格"
            extra={
              <button
                type="button"
                className="text-accent-soft hover:underline"
                onClick={() => form.setValue("price", formatPriceRaw(lastPrice), { shouldValidate: true })}
              >
                最新价
              </button>
            }
            error={form.formState.errors.price?.message}
          >
            <NumberInput
              size="sm"
              unit="USDT"
              placeholder="0.00"
              value={watchPrice ?? ""}
              onValueChange={(v) => form.setValue("price", v, { shouldValidate: true })}
              invalid={Boolean(form.formState.errors.price)}
            />
          </FormField>
        ) : null}

        <div className="space-y-1.5">
          <FormField
            label="下单数量"
            extra={<span className="num text-muted">{sizePct}%</span>}
            error={form.formState.errors.quantity?.message}
          >
            <NumberInput
              size="sm"
              placeholder="0.00"
              value={watchQty}
              onValueChange={(v) => form.setValue("quantity", v, { shouldValidate: true })}
              invalid={Boolean(form.formState.errors.quantity)}
            />
          </FormField>
          <Slider
            value={[sizePct]}
            min={0}
            max={100}
            step={5}
            onValueChange={([v]) => applyPctSize(v)}
          />
          <div className="num flex justify-between px-0.5 text-[10px] text-muted">
            <span>0%</span>
            <span>25%</span>
            <span>50%</span>
            <span>75%</span>
            <span>100%</span>
          </div>
        </div>

        <div className="flex items-center justify-between py-0.5">
          <span className="text-xs text-muted">设置止盈 / 止损 (TP/SL)</span>
          <Switch
            checked={tpslEnabled}
            aria-label="设置止盈止损"
            onCheckedChange={(checked) => {
              setTpslEnabled(checked);
              if (!checked) form.clearErrors(["tpPrice", "slPrice"]);
            }}
          />
        </div>

        {tpslEnabled ? (
          <div className="grid grid-cols-2 gap-2">
            <FormField label="止盈 TP" error={form.formState.errors.tpPrice?.message}>
              <NumberInput
                size="sm"
                unit="USDT"
                placeholder="可选"
                value={watchTp ?? ""}
                invalid={Boolean(form.formState.errors.tpPrice)}
                onValueChange={(v) => {
                  form.setValue("tpPrice", v);
                  if (form.formState.errors.tpPrice) form.clearErrors("tpPrice");
                }}
              />
            </FormField>
            <FormField label="止损 SL" error={form.formState.errors.slPrice?.message}>
              <NumberInput
                size="sm"
                unit="USDT"
                placeholder="可选"
                value={watchSl ?? ""}
                invalid={Boolean(form.formState.errors.slPrice)}
                onValueChange={(v) => {
                  form.setValue("slPrice", v);
                  if (form.formState.errors.slPrice) form.clearErrors("slPrice");
                }}
              />
            </FormField>
          </div>
        ) : null}

        <div className="space-y-1 border-t border-line pt-2 text-xs">
          <div className="flex justify-between">
            <span className="text-muted">预估保证金 ({leverage}x)</span>
            <span className={cn("num", insufficientMargin && "font-medium text-down")}>
              {estMargin ? `${formatUsdt(estMargin.toNumber())} USDT` : "--"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted">预估手续费 ({(feeRate * 100).toFixed(3)}%)</span>
            <span className="num">{estFee ? `${formatUsdt(estFee.toNumber(), 4)} USDT` : "--"}</span>
          </div>
          {hasTpSl ? (
            <div className="flex justify-between">
              <span className="text-muted">预估盈亏比</span>
              <span className="num">{estRR ? `${estRR.toFixed(2)} : 1` : "--"}</span>
            </div>
          ) : null}
          {exceedsMaxOrder ? (
            <p className="text-[11px] text-down">
              名义价值超过单笔上限（{formatUsdt(maxSingleOrderUsdt)} USDT）
            </p>
          ) : null}
          {insufficientMargin ? (
            <p className="text-[11px] text-down">可用保证金不足</p>
          ) : null}
        </div>

        <Button
          type="submit"
          variant={isSpot || isLocked ? "secondary" : watchSide === "LONG" ? "buy" : "sell"}
          className={cn(
            "w-full",
            isHalted && "border-down/55 bg-down/15 text-down opacity-100",
            !isHalted && isLocked && "border-warn/45 bg-warn/15 text-warn opacity-100",
            isSpot && !isLocked && "border-line-strong bg-elevated text-ink/75 opacity-100"
          )}
          disabled={isSpot || isLocked}
          loading={submitting}
        >
          {isSpot ? (
            "现货暂不支持下单"
          ) : isHalted ? (
            <>
              <Lock className="h-3.5 w-3.5" />
              系统已熔断，禁止开仓
            </>
          ) : isLocked ? (
            <>
              <Lock className="h-3.5 w-3.5" />
              行情已断开，禁止下单
            </>
          ) : submitting ? (
            "提交中…"
          ) : watchSide === "LONG" ? (
            `开多 ${activeSymbol}`
          ) : (
            `开空 ${activeSymbol}`
          )}
        </Button>
      </form>

      <Dialog
        open={pendingFatFinger !== null}
        onOpenChange={(o) => {
          if (!submitting && !o) setPendingFatFinger(null);
        }}
      >
        <DialogContent preventClose={submitting} className="border-warn/50">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-warn">
              <AlertTriangle className="h-4 w-4" />
              胖手指大额下单确认
            </DialogTitle>
            <DialogDescription>
              当前委托名义价值超过确认阈值（{formatUsdt(fatFingerUsd)} USDT），请核对后再提交。
            </DialogDescription>
          </DialogHeader>
          {pendingFatFinger ? (
            <div className="mb-3 space-y-1 rounded border border-line bg-canvas p-3 text-sm">
              <div className="num">
                标的：<strong className="text-ink">{pendingFatFinger.symbol}</strong> · 方向：
                <strong className={pendingFatFinger.values.side === "LONG" ? "text-up" : "text-down"}>
                  {pendingFatFinger.values.side === "LONG" ? "开多" : "开空"}
                </strong>
              </div>
              <div className="num text-muted">
                名义额：<strong className="text-warn">{pendingFatFinger.notionalText} USDT</strong> · 数量：
                <strong className="text-ink">{pendingFatFinger.values.quantity}</strong>
              </div>
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={submitting} onClick={() => setPendingFatFinger(null)}>
              取消
            </Button>
            <Button
              variant={pendingFatFinger?.values.side === "LONG" ? "buy" : "sell"}
              disabled={submitting}
              onClick={() => {
                const pending = pendingFatFinger;
                setPendingFatFinger(null);
                if (pending) void executeOrder(pending.values, pending.symbol, pending.market);
              }}
            >
              确认提交委托
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
