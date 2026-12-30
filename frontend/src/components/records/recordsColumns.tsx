import type { ColumnDef } from "@tanstack/react-table";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Tooltip } from "@/components/ui/tooltip";
import type {
  ClosedPnlRecord,
  FillRecord,
  FundingFeeRecord,
  TransferRecord,
} from "@/types/ledger";
import { cn } from "@/utils/cn";
import {
  formatDuration,
  formatFullTime,
  formatOrderSide,
  formatPct,
  formatPrice,
  formatQty,
  formatSignedUsdt,
  formatStrategyName,
  formatTradeRole,
  formatTransferStatus,
  formatTransferType,
  formatUsdt,
  pnlColorClass,
} from "@/utils/format";

export const closedColumns: ColumnDef<ClosedPnlRecord, unknown>[] = [
  {
    accessorKey: "close_ts_ms",
    header: "平仓时间",
    size: 154,
    cell: ({ row }) => (
      <span className="num text-muted">{formatFullTime(row.original.close_ts_ms)}</span>
    ),
  },
  {
    accessorKey: "symbol",
    header: "交易对",
    cell: ({ row }) => (
      <span className="font-mono font-medium text-ink">{row.original.symbol}</span>
    ),
  },
  {
    accessorKey: "side",
    header: "方向",
    size: 76,
    cell: ({ row }) => {
      const info = formatOrderSide(row.original.side);
      return <Badge variant={info.variant}>{info.label}</Badge>;
    },
  },
  {
    accessorKey: "strategy",
    header: "策略",
    cell: ({ row }) => (
      <span className="text-muted">{formatStrategyName(row.original.strategy)}</span>
    ),
  },
  {
    accessorKey: "entry_price",
    header: "开仓均价",
    meta: { align: "right" },
    cell: ({ row }) => (
      <span className="num">{formatPrice(row.original.entry_price)}</span>
    ),
  },
  {
    accessorKey: "exit_price",
    header: "平仓均价",
    meta: { align: "right" },
    cell: ({ row }) => (
      <span className="num">{formatPrice(row.original.exit_price)}</span>
    ),
  },
  {
    accessorKey: "quantity",
    header: "数量",
    meta: { align: "right" },
    cell: ({ row }) => <span className="num">{formatQty(row.original.quantity)}</span>,
  },
  {
    accessorKey: "hold_sec",
    header: "持仓时长",
    meta: { align: "right" },
    cell: ({ row }) => (
      <span className="num text-muted">{formatDuration(row.original.hold_sec)}</span>
    ),
  },
  {
    accessorKey: "fee_total",
    header: "总手续费",
    meta: { align: "right" },
    cell: ({ row }) => (
      <span className="num text-muted">{formatUsdt(row.original.fee_total, 4)}</span>
    ),
  },
  {
    accessorKey: "net_pnl",
    header: "净盈亏 (USDT)",
    meta: { align: "right" },
    cell: ({ row }) => (
      <span className={cn("num font-semibold", pnlColorClass(row.original.net_pnl))}>
        {formatSignedUsdt(row.original.net_pnl)}
      </span>
    ),
  },
  {
    accessorKey: "return_pct",
    header: "收益率",
    meta: { align: "right" },
    cell: ({ row }) => (
      <span className={cn("num font-semibold", pnlColorClass(row.original.return_pct))}>
        {formatPct(row.original.return_pct)}
      </span>
    ),
  },
  {
    accessorKey: "close_reason",
    header: "平仓原因",
    cell: ({ row }) => (
      <span className="text-muted">{row.original.close_reason || "--"}</span>
    ),
  },
];

export const fillColumns: ColumnDef<FillRecord, unknown>[] = [
  {
    accessorKey: "ts_ms",
    header: "成交时间",
    size: 154,
    cell: ({ row }) => (
      <span className="num text-muted">{formatFullTime(row.original.ts_ms)}</span>
    ),
  },
  {
    accessorKey: "symbol",
    header: "交易对",
    cell: ({ row }) => (
      <span className="font-mono font-medium text-ink">{row.original.symbol}</span>
    ),
  },
  {
    accessorKey: "side",
    header: "方向",
    size: 82,
    cell: ({ row }) => {
      const info = formatOrderSide(row.original.side);
      return <Badge variant={info.variant}>{info.label}</Badge>;
    },
  },
  {
    accessorKey: "price",
    header: "成交价",
    meta: { align: "right" },
    cell: ({ row }) => <span className="num">{formatPrice(row.original.price)}</span>,
  },
  {
    accessorKey: "quantity",
    header: "数量",
    meta: { align: "right" },
    cell: ({ row }) => <span className="num">{formatQty(row.original.quantity)}</span>,
  },
  {
    accessorKey: "quote_amount",
    header: "成交额",
    meta: { align: "right" },
    cell: ({ row }) => (
      <span className="num">{formatUsdt(row.original.quote_amount)}</span>
    ),
  },
  {
    accessorKey: "role",
    header: "角色",
    size: 76,
    cell: ({ row }) => (
      <span className="text-muted">{formatTradeRole(row.original.role)}</span>
    ),
  },
  {
    accessorKey: "fee",
    header: "手续费",
    meta: { align: "right" },
    cell: ({ row }) => (
      <span className="num text-muted">
        {formatUsdt(row.original.fee, 4)} {row.original.fee_asset}
      </span>
    ),
  },
  {
    accessorKey: "strategy",
    header: "来源策略",
    cell: ({ row }) => (
      <span className="text-muted">{formatStrategyName(row.original.strategy)}</span>
    ),
  },
  {
    accessorKey: "client_order_id",
    header: "客户单号",
    cell: ({ row }) => {
      const cid = row.original.client_order_id;
      return (
        <Tooltip content={`${cid}（点击复制）`}>
          <button
            type="button"
            onClick={() => {
              if (!navigator.clipboard) {
                toast.error("当前环境不支持剪贴板复制");
                return;
              }
              void navigator.clipboard
                .writeText(cid)
                .then(() => toast.success("已复制客户单号"))
                .catch(() => toast.error("复制失败"));
            }}
            className="num block max-w-[140px] truncate text-left text-xs text-muted hover:text-ink"
          >
            {cid}
          </button>
        </Tooltip>
      );
    },
  },
];

export const fundingColumns: ColumnDef<FundingFeeRecord, unknown>[] = [
  {
    accessorKey: "ts_ms",
    header: "结算时间",
    size: 154,
    cell: ({ row }) => (
      <span className="num text-muted">{formatFullTime(row.original.ts_ms)}</span>
    ),
  },
  {
    accessorKey: "symbol",
    header: "交易对",
    cell: ({ row }) => (
      <span className="font-mono font-medium text-ink">{row.original.symbol}</span>
    ),
  },
  {
    accessorKey: "side",
    header: "持仓方向",
    cell: ({ row }) => {
      const info = formatOrderSide(row.original.side);
      return <Badge variant={info.variant}>{info.label}</Badge>;
    },
  },
  {
    accessorKey: "notional",
    header: "名义仓位 (USDT)",
    meta: { align: "right" },
    cell: ({ row }) => (
      <span className="num">{formatUsdt(row.original.notional)}</span>
    ),
  },
  {
    accessorKey: "funding_rate",
    header: "资金费率",
    meta: { align: "right" },
    cell: ({ row }) => (
      <span className="num">{formatPct(row.original.funding_rate * 100, 4)}</span>
    ),
  },
  {
    accessorKey: "amount",
    header: "结算金额 (USDT)",
    meta: { align: "right" },
    cell: ({ row }) => (
      <span className={cn("num font-medium", pnlColorClass(row.original.amount))}>
        {formatSignedUsdt(row.original.amount, 4)}
      </span>
    ),
  },
];

export const transferColumns: ColumnDef<TransferRecord, unknown>[] = [
  {
    accessorKey: "ts_ms",
    header: "时间",
    size: 154,
    cell: ({ row }) => (
      <span className="num text-muted">{formatFullTime(row.original.ts_ms)}</span>
    ),
  },
  {
    accessorKey: "transfer_type",
    header: "类型",
    cell: ({ row }) => <Badge>{formatTransferType(row.original.transfer_type)}</Badge>,
  },
  {
    accessorKey: "asset",
    header: "资产",
    cell: ({ row }) => (
      <span className="font-medium text-ink">{row.original.asset}</span>
    ),
  },
  {
    accessorKey: "amount",
    header: "变动金额",
    meta: { align: "right" },
    cell: ({ row }) => (
      <span className={cn("num font-medium", pnlColorClass(row.original.amount))}>
        {formatSignedUsdt(row.original.amount)}
      </span>
    ),
  },
  {
    accessorKey: "balance_after",
    header: "变动后余额",
    meta: { align: "right" },
    cell: ({ row }) => (
      <span className="num">{formatUsdt(row.original.balance_after)}</span>
    ),
  },
  {
    accessorKey: "status",
    header: "状态",
    cell: ({ row }) => {
      const st = formatTransferStatus(row.original.status);
      return <Badge variant={st.variant}>{st.label}</Badge>;
    },
  },
  {
    accessorKey: "note",
    header: "备注",
    cell: ({ row }) => <span className="text-muted">{row.original.note || "--"}</span>,
  },
];
