import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { AlertTriangle, Download, RefreshCw, Search, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import {
  fetchMarketSymbols,
  fetchRecordsList,
  fetchRecordsSummary,
} from "@/api/endpoints";
import { VirtualDataTable } from "@/components/tables/VirtualDataTable";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DateRangePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { StrategyId, StrategyName } from "@/constants/strategies";
import { useSystemStore } from "@/stores/useSystemStore";
import { useWatchlistStore } from "@/stores/useWatchlistStore";
import type {
  ClosedPnlRecord,
  FillRecord,
  FundingFeeRecord,
  RecordTab,
  TransferRecord,
} from "@/types/ledger";
import { cn } from "@/utils/cn";
import {
  exportToCsv,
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
  normalizeBinanceSymbol,
  pnlColorClass,
} from "@/utils/format";
import { toDec } from "@/utils/math";

type PrimaryTab = "closed_pnl" | "fills" | "fees_transfers";
type FeeSubTab = "funding" | "transfers";
type RangePreset = "today" | "7d" | "30d" | "all" | "custom";

function calcDateRange(
  preset: RangePreset,
  customStart: string,
  customEnd: string
): { startTs?: number; endTs?: number } {
  const now = new Date();
  if (preset === "today") {
    return {
      startTs: Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    };
  }
  if (preset === "7d") return { startTs: Date.now() - 7 * 86_400_000 };
  if (preset === "30d") return { startTs: Date.now() - 30 * 86_400_000 };
  if (preset === "custom") {
    const startTs = customStart ? new Date(`${customStart}T00:00:00`).getTime() : undefined;
    const endTs = customEnd ? new Date(`${customEnd}T23:59:59.999`).getTime() : undefined;
    return {
      startTs: startTs && Number.isFinite(startTs) ? startTs : undefined,
      endTs: endTs && Number.isFinite(endTs) ? endTs : undefined,
    };
  }
  return {};
}

const VALID_API_TABS: RecordTab[] = ["closed_pnl", "fills", "funding", "transfers"];
const VALID_RANGES: RangePreset[] = ["today", "7d", "30d", "all", "custom"];
const PAGE_SIZE = 500;
const MAX_EXPORT_PAGES = 20;

export function RecordsPage() {
  const mockMode = useSystemStore((s) => s.mockMode);
  const watchlist = useWatchlistStore((s) => s.items);
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get("tab") as RecordTab | null;
  const apiTab: RecordTab =
    rawTab && VALID_API_TABS.includes(rawTab) ? rawTab : "closed_pnl";
  const primaryTab: PrimaryTab =
    apiTab === "funding" || apiTab === "transfers" ? "fees_transfers" : apiTab;
  const feeSubTab: FeeSubTab = apiTab === "transfers" ? "transfers" : "funding";

  const rawRange = searchParams.get("range") as RangePreset | null;
  const range: RangePreset = rawRange && VALID_RANGES.includes(rawRange) ? rawRange : "all";

  const symbol = searchParams.get("symbol") || "ALL";
  const side = searchParams.get("side") || "ALL";
  const strategy = searchParams.get("strategy") || "ALL";
  const keyword = searchParams.get("q") || "";
  const customStart = searchParams.get("start") || "";
  const customEnd = searchParams.get("end") || "";
  const [keywordInput, setKeywordInput] = useState(keyword);
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    setKeywordInput(keyword);
  }, [keyword]);

  useEffect(() => {
    const trimmed = keywordInput.trim();
    if (trimmed === keyword.trim()) return;
    const timer = window.setTimeout(() => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (!trimmed) {
            next.delete("q");
          } else {
            next.set("q", trimmed);
          }
          return next;
        },
        { replace: true }
      );
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [keywordInput, keyword, setSearchParams]);

  const patchParams = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(updates)) {
      if (
        !v ||
        v === "ALL" ||
        (k === "tab" && v === "closed_pnl") ||
        (k === "range" && v === "all")
      ) {
        next.delete(k);
      } else {
        next.set(k, v);
      }
    }
    setSearchParams(next, { replace: true });
    setPage(1);
  };

  const handlePrimaryTabChange = (nextTab: string) => {
    if (nextTab === "closed_pnl") {
      patchParams({ tab: "closed_pnl", side: null, strategy: null });
    } else if (nextTab === "fills") {
      patchParams({ tab: "fills", side: null, strategy: null });
    } else {
      patchParams({ tab: "funding", side: null, strategy: null, q: null });
    }
  };

  const handleFeeSubTabChange = (nextSub: FeeSubTab) => {
    if (nextSub === "funding") {
      patchParams({ tab: "funding", side: null, strategy: null, q: null });
    } else {
      patchParams({ tab: "transfers", side: null, strategy: null, symbol: null });
    }
  };

  const handleResetFilters = () => {
    patchParams({
      range: null,
      start: null,
      end: null,
      symbol: null,
      side: null,
      strategy: null,
      q: null,
    });
  };

  const showSymbolFilter = apiTab !== "transfers";
  const showSearchFilter = apiTab !== "funding";
  const showMoreFilters = apiTab === "closed_pnl" || apiTab === "fills";
  const activeMoreCount =
    (showMoreFilters && side !== "ALL" ? 1 : 0) +
    (showMoreFilters && strategy !== "ALL" ? 1 : 0);

  const hasActiveFilters =
    range !== "all" ||
    (showSymbolFilter && symbol !== "ALL") ||
    activeMoreCount > 0 ||
    (showSearchFilter && keyword.trim() !== "");

  const marketSymbolsQuery = useQuery({
    queryKey: ["market-symbols", mockMode],
    queryFn: () => fetchMarketSymbols("all"),
    staleTime: 5 * 60_000,
  });

  const dedupedSymbols = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const w of watchlist) {
      const sym = normalizeBinanceSymbol(w.symbol);
      if (!sym || seen.has(sym)) continue;
      seen.add(sym);
      out.push(sym);
    }
    const extra: string[] = [];
    for (const m of marketSymbolsQuery.data ?? []) {
      const sym = normalizeBinanceSymbol(m.symbol);
      if (!sym || seen.has(sym)) continue;
      seen.add(sym);
      extra.push(sym);
    }
    extra.sort((a, b) => a.localeCompare(b));
    return [...out, ...extra];
  }, [watchlist, marketSymbolsQuery.data]);

  const { startTs, endTs } = useMemo(
    () => calcDateRange(range, customStart, customEnd),
    [range, customStart, customEnd]
  );

  const effectiveSymbol = showSymbolFilter && symbol !== "ALL" ? symbol : undefined;
  const effectiveSide = showMoreFilters && side !== "ALL" ? side : undefined;
  const effectiveStrategy = showMoreFilters && strategy !== "ALL" ? strategy : undefined;
  const effectiveQuery = showSearchFilter && keyword.trim() ? keyword.trim() : undefined;

  const summaryQuery = useQuery({
    queryKey: ["records-summary"],
    queryFn: fetchRecordsSummary,
    refetchInterval: mockMode ? false : 15_000,
    refetchIntervalInBackground: false,
  });

  const listQuery = useQuery({
    queryKey: [
      "records-list",
      apiTab,
      effectiveSymbol,
      effectiveSide,
      effectiveStrategy,
      startTs,
      endTs,
      effectiveQuery,
      page,
    ],
    queryFn: () =>
      fetchRecordsList({
        tab: apiTab,
        symbol: effectiveSymbol,
        side: effectiveSide,
        strategy: effectiveStrategy,
        startTs,
        endTs,
        q: effectiveQuery,
        page,
        pageSize: PAGE_SIZE,
      }),
  });

  const summary = summaryQuery.data;
  const total = listQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const todayEquityPct =
    summary && toDec(summary.totalEquity).gt(0)
      ? toDec(summary.todayPnl).div(toDec(summary.totalEquity)).mul(100).toNumber()
      : null;
  const totalCost = summary
    ? toDec(summary.totalFees).minus(toDec(summary.totalFundingFees)).toNumber()
    : 0;
  const scrollResetKey = `${apiTab}-${effectiveSymbol ?? ""}-${effectiveSide ?? ""}-${effectiveStrategy ?? ""}-${startTs ?? ""}-${endTs ?? ""}-${effectiveQuery ?? ""}-${page}`;

  const closedColumns = useMemo<ColumnDef<ClosedPnlRecord, unknown>[]>(
    () => [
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
    ],
    []
  );

  const fillColumns = useMemo<ColumnDef<FillRecord, unknown>[]>(
    () => [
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
        cell: ({ row }) => <span className="text-muted">{formatTradeRole(row.original.role)}</span>,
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
            <button
              type="button"
              title={`${cid}（点击复制）`}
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
          );
        },
      },
    ],
    []
  );

  const fundingColumns = useMemo<ColumnDef<FundingFeeRecord, unknown>[]>(
    () => [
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
    ],
    []
  );

  const transferColumns = useMemo<ColumnDef<TransferRecord, unknown>[]>(
    () => [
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
        cell: ({ row }) => <span className="font-medium text-ink">{row.original.asset}</span>,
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
    ],
    []
  );

  const handleExportCsv = async () => {
    const currentItems = listQuery.data?.items ?? [];
    if (!currentItems.length) {
      toast.info("当前无可导出记录");
      return;
    }

    setExporting(true);
    try {
      let exportItems = currentItems;
      let truncated = false;
      if (total > currentItems.length) {
        const pageCount = Math.min(MAX_EXPORT_PAGES, Math.ceil(total / PAGE_SIZE));
        truncated = total > pageCount * PAGE_SIZE;
        const collected: typeof currentItems = [];
        for (let p = 1; p <= pageCount; p++) {
          const res = await fetchRecordsList({
            tab: apiTab,
            symbol: effectiveSymbol,
            side: effectiveSide,
            strategy: effectiveStrategy,
            startTs,
            endTs,
            q: effectiveQuery,
            page: p,
            pageSize: PAGE_SIZE,
          });
          collected.push(...res.items);
          if (res.items.length < PAGE_SIZE) break;
        }
        exportItems = collected;
      }

      const nowDate = new Date();
      const stamp = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, "0")}-${String(nowDate.getDate()).padStart(2, "0")}`;
      if (apiTab === "fills") {
        const rows = (exportItems as FillRecord[]).map((r) => [
          formatFullTime(r.ts_ms),
          r.symbol,
          formatOrderSide(r.side).label,
          r.price,
          r.quantity,
          r.quote_amount,
          formatTradeRole(r.role),
          r.fee,
          r.fee_asset,
          formatStrategyName(r.strategy),
          r.client_order_id,
        ]);
        exportToCsv(
          `fills_${stamp}.csv`,
          ["时间", "交易对", "方向", "成交价", "数量", "成交额(USDT)", "角色", "手续费", "手续费币种", "策略", "客户单号"],
          rows
        );
      } else if (apiTab === "closed_pnl") {
        const rows = (exportItems as ClosedPnlRecord[]).map((r) => [
          formatFullTime(r.close_ts_ms),
          r.symbol,
          formatOrderSide(r.side).label,
          formatStrategyName(r.strategy),
          r.entry_price,
          r.exit_price,
          r.quantity,
          r.hold_sec,
          r.gross_pnl,
          r.fee_total,
          r.net_pnl,
          r.return_pct,
          r.close_reason,
        ]);
        exportToCsv(
          `closed_pnl_${stamp}.csv`,
          ["平仓时间", "交易对", "方向", "策略", "开仓价", "平仓价", "数量", "持仓秒", "毛盈亏", "手续费", "净盈亏", "收益率%", "原因"],
          rows
        );
      } else if (apiTab === "funding") {
        const rows = (exportItems as FundingFeeRecord[]).map((r) => [
          formatFullTime(r.ts_ms),
          r.symbol,
          formatOrderSide(r.side).label,
          r.notional,
          r.funding_rate,
          r.amount,
        ]);
        exportToCsv(
          `funding_${stamp}.csv`,
          ["结算时间", "交易对", "方向", "名义仓位(USDT)", "资金费率", "金额(USDT)"],
          rows
        );
      } else {
        const rows = (exportItems as TransferRecord[]).map((r) => [
          formatFullTime(r.ts_ms),
          formatTransferType(r.transfer_type),
          r.asset,
          r.amount,
          r.balance_after,
          formatTransferStatus(r.status).label,
          r.note,
        ]);
        exportToCsv(
          `transfers_${stamp}.csv`,
          ["时间", "类型", "资产", "变动金额", "变动后余额", "状态", "备注"],
          rows
        );
      }

      if (truncated) {
        toast.warning(`已导出前 ${exportItems.length} 条记录（共 ${total} 条，建议缩小时间范围分批导出）`);
      } else {
        toast.success(`已导出 ${exportItems.length} 条记录（UTF-8 BOM CSV）`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "导出 CSV 失败");
    } finally {
      setExporting(false);
    }
  };

  const items = listQuery.data?.items ?? [];

  return (
    <main className="flex h-full min-h-0 flex-col gap-2.5 overflow-hidden bg-canvas p-3">
      {/* 顶部单行 4 格资产 KPI */}
      <div className="grid shrink-0 grid-cols-2 gap-2 lg:grid-cols-4">
        <div className="flex flex-col justify-start rounded-md border border-line/70 bg-panel px-3 py-2.5">
          <span className="text-[11px] text-muted">账户总净值</span>
          <span className="num mt-1 text-[18px] font-semibold leading-tight text-ink">
            {summary ? `${formatUsdt(summary.totalEquity)} USDT` : "--"}
          </span>
          <span className="num mt-1 text-[11px] text-muted">
            可用余额 {summary ? `${formatUsdt(summary.availableBalance)} USDT` : "--"}
          </span>
        </div>

        <div className="flex flex-col justify-start rounded-md border border-line/70 bg-panel px-3 py-2.5">
          <span className="text-[11px] text-muted">今日已实现盈亏</span>
          <span
            className={cn(
              "num mt-1 text-[18px] font-semibold leading-tight",
              pnlColorClass(summary?.todayPnl)
            )}
          >
            {summary ? `${formatSignedUsdt(summary.todayPnl)} USDT` : "--"}
          </span>
          <span className="num mt-1 text-[11px] text-muted">
            {todayEquityPct !== null ? (
              <>
                UTC 当日已平仓 · 占净值{" "}
                <span className={pnlColorClass(summary?.todayPnl)}>
                  {formatPct(todayEquityPct)}
                </span>
              </>
            ) : (
              "UTC 当日已平仓净盈亏"
            )}
          </span>
        </div>

        <div className="flex flex-col justify-start rounded-md border border-line/70 bg-panel px-3 py-2.5">
          <span className="text-[11px] text-muted">近 30 日盈亏</span>
          <span
            className={cn(
              "num mt-1 text-[18px] font-semibold leading-tight",
              pnlColorClass(summary?.pnl30d)
            )}
          >
            {summary ? `${formatSignedUsdt(summary.pnl30d)} USDT` : "--"}
          </span>
          <span className="num mt-1 text-[11px] text-muted">
            近 7 日{" "}
            <span className={pnlColorClass(summary?.pnl7d)}>
              {summary ? `${formatSignedUsdt(summary.pnl7d)} USDT` : "--"}
            </span>
          </span>
        </div>

        <div className="flex flex-col justify-start rounded-md border border-line/70 bg-panel px-3 py-2.5">
          <span className="text-[11px] text-muted">累计交易成本</span>
          <span className="num mt-1 text-[18px] font-semibold leading-tight text-ink">
            {summary ? `${formatUsdt(totalCost)} USDT` : "--"}
          </span>
          <span className="num mt-1 text-[11px] text-muted">
            手续费 {summary ? `${formatUsdt(summary.totalFees, 2)} USDT` : "--"} · 资金费{" "}
            <span className={pnlColorClass(summary?.totalFundingFees)}>
              {summary ? `${formatSignedUsdt(summary.totalFundingFees, 2)} USDT` : "--"}
            </span>
          </span>
        </div>
      </div>

      {summaryQuery.isError ? (
        <div className="flex shrink-0 items-center justify-between rounded-md border border-down/40 bg-down/10 px-3 py-1.5 text-xs text-down">
          <span className="flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5" />
            汇总 KPI 加载失败
          </span>
          <Button size="xs" variant="outline" onClick={() => void summaryQuery.refetch()}>
            重试
          </Button>
        </div>
      ) : null}

      {/* 统一账本大卡片：Tab + 上下文筛选 + 虚拟滚动表格 + 贴底分页 */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-line bg-panel">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-3">
          <Tabs value={primaryTab} onValueChange={handlePrimaryTabChange}>
            <TabsList className="border-b-0">
              <TabsTrigger value="closed_pnl" className="py-2.5 text-xs">
                已实现盈亏
              </TabsTrigger>
              <TabsTrigger value="fills" className="py-2.5 text-xs">
                成交明细
              </TabsTrigger>
              <TabsTrigger value="fees_transfers" className="py-2.5 text-xs">
                费用与划转
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <span className="num shrink-0 text-xs text-muted">
            共 <strong className="text-ink">{total}</strong> 条
          </span>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line/70 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            {primaryTab === "fees_transfers" ? (
              <SegmentedControl<FeeSubTab>
                size="sm"
                aria-label="费用与划转子类型"
                value={feeSubTab}
                onValueChange={handleFeeSubTabChange}
                options={[
                  { value: "funding", label: "资金费率" },
                  { value: "transfers", label: "资金划转" },
                ]}
              />
            ) : null}

            <SegmentedControl<RangePreset>
              size="sm"
              aria-label="时间范围"
              value={range}
              onValueChange={(v) => patchParams({ range: v })}
              options={[
                { value: "today", label: "今日(UTC)" },
                { value: "7d", label: "7D" },
                { value: "30d", label: "30D" },
                { value: "all", label: "全部" },
                { value: "custom", label: "自定义" },
              ]}
            />

            {range === "custom" ? (
              <DateRangePicker
                size="sm"
                value={{ start: customStart, end: customEnd }}
                onChange={(next) =>
                  patchParams({
                    start: next.start || null,
                    end: next.end || null,
                  })
                }
                className="w-[228px]"
              />
            ) : null}

            {showSymbolFilter ? (
              <Select value={symbol} onValueChange={(v) => patchParams({ symbol: v })}>
                <SelectTrigger size="sm" className="w-[132px]">
                  <SelectValue placeholder="交易对" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">全部币种</SelectItem>
                  {dedupedSymbols.map((sym) => (
                    <SelectItem key={sym} value={sym} className="font-mono">
                      {sym}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}

            {showSearchFilter ? (
              <Input
                size="sm"
                prefix={<Search className="h-3.5 w-3.5" />}
                clearable
                onClear={() => {
                  setKeywordInput("");
                  patchParams({ q: null });
                }}
                value={keywordInput}
                onChange={(e) => setKeywordInput(e.target.value)}
                placeholder={
                  apiTab === "transfers"
                    ? "搜索类型 / 备注"
                    : apiTab === "closed_pnl"
                      ? "搜索币种 / 平仓原因 / 策略"
                      : "搜索币种 / 客户单号 / 策略"
                }
                className="w-[240px]"
              />
            ) : null}

            {showMoreFilters ? (
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors",
                      activeMoreCount > 0
                        ? "border-accent/60 bg-accent/15 text-ink"
                        : "border-line bg-control text-muted hover:border-line-strong hover:text-ink"
                    )}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    <span>
                      更多筛选
                      {activeMoreCount > 0 ? (
                        <span className="num ml-1">({activeMoreCount})</span>
                      ) : null}
                    </span>
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-[248px] space-y-3 p-3">
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-medium text-muted">方向</label>
                    <Select value={side} onValueChange={(v) => patchParams({ side: v })}>
                      <SelectTrigger size="sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">全部方向</SelectItem>
                        {apiTab === "closed_pnl" ? (
                          <>
                            <SelectItem value="LONG">多单</SelectItem>
                            <SelectItem value="SHORT">空单</SelectItem>
                          </>
                        ) : (
                          <>
                            <SelectItem value="OPEN_LONG">开多</SelectItem>
                            <SelectItem value="OPEN_SHORT">开空</SelectItem>
                            <SelectItem value="CLOSE_LONG">平多</SelectItem>
                            <SelectItem value="CLOSE_SHORT">平空</SelectItem>
                            <SelectItem value="PARTIAL_LONG">分批平多</SelectItem>
                            <SelectItem value="PARTIAL_SHORT">分批平空</SelectItem>
                            <SelectItem value="BUY">买入</SelectItem>
                            <SelectItem value="SELL">卖出</SelectItem>
                          </>
                        )}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[11px] font-medium text-muted">策略来源</label>
                    <Select value={strategy} onValueChange={(v) => patchParams({ strategy: v })}>
                      <SelectTrigger size="sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">全部策略</SelectItem>
                        <SelectItem value={StrategyId.S1_TREND_BREAKOUT}>
                          {StrategyName.S1_TREND_BREAKOUT}
                        </SelectItem>
                        <SelectItem value={StrategyId.S2A_SQUEEZE_LONG}>
                          {StrategyName.S2A_SQUEEZE_LONG}
                        </SelectItem>
                        <SelectItem value={StrategyId.S2B_EXHAUSTION_SHORT}>
                          {StrategyName.S2B_EXHAUSTION_SHORT}
                        </SelectItem>
                        <SelectItem value="manual">{StrategyName.MANUAL}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex justify-end border-t border-line-subtle pt-2">
                    <button
                      type="button"
                      onClick={() => patchParams({ side: null, strategy: null })}
                      className="rounded px-2 py-1 text-xs text-muted hover:bg-hover hover:text-ink"
                    >
                      清空筛选
                    </button>
                  </div>
                </PopoverContent>
              </Popover>
            ) : null}
          </div>

          <Button
            variant="secondary"
            size="sm"
            loading={exporting}
            onClick={() => void handleExportCsv()}
            className="shrink-0"
          >
            {!exporting ? <Download className="h-3.5 w-3.5" /> : null}
            导出 CSV
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-hidden">
          {listQuery.isError ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <AlertTriangle className="h-6 w-6 text-down" />
              <p className="text-sm text-down">
                账本数据加载失败：
                {listQuery.error instanceof Error ? listQuery.error.message : "请稍后重试"}
              </p>
              <Button variant="outline" size="sm" onClick={() => void listQuery.refetch()}>
                <RefreshCw className="h-3.5 w-3.5" />
                重试
              </Button>
            </div>
          ) : !listQuery.isLoading && items.length === 0 && hasActiveFilters ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <p className="text-sm text-muted">当前筛选条件下暂无匹配记录</p>
              <Button variant="outline" size="sm" onClick={handleResetFilters}>
                清空筛选条件
              </Button>
            </div>
          ) : (
            <>
              {apiTab === "closed_pnl" ? (
                <VirtualDataTable
                  data={items as ClosedPnlRecord[]}
                  columns={closedColumns}
                  className="h-full rounded-none border-0"
                  heightClassName=""
                  resetScrollKey={scrollResetKey}
                  getRowKey={(r) => r.id}
                  emptyText={listQuery.isLoading ? "加载已实现盈亏中…" : "暂无平仓盈亏记录"}
                />
              ) : null}
              {apiTab === "fills" ? (
                <VirtualDataTable
                  data={items as FillRecord[]}
                  columns={fillColumns}
                  className="h-full rounded-none border-0"
                  heightClassName=""
                  resetScrollKey={scrollResetKey}
                  getRowKey={(r) => r.id}
                  emptyText={listQuery.isLoading ? "加载成交明细中…" : "暂无成交记录"}
                />
              ) : null}
              {apiTab === "funding" ? (
                <VirtualDataTable
                  data={items as FundingFeeRecord[]}
                  columns={fundingColumns}
                  className="h-full rounded-none border-0"
                  heightClassName=""
                  resetScrollKey={scrollResetKey}
                  getRowKey={(r) => r.id}
                  emptyText={listQuery.isLoading ? "加载资金费率流水中…" : "暂无资金费率结算记录"}
                />
              ) : null}
              {apiTab === "transfers" ? (
                <VirtualDataTable
                  data={items as TransferRecord[]}
                  columns={transferColumns}
                  className="h-full rounded-none border-0"
                  heightClassName=""
                  resetScrollKey={scrollResetKey}
                  getRowKey={(r) => r.id}
                  emptyText={listQuery.isLoading ? "加载划转记录中…" : "暂无资金划转记录"}
                />
              ) : null}
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line bg-panel px-3 py-2 text-xs text-muted">
          <span>
            当前展示 <strong className="num text-ink">{items.length}</strong> 条
          </span>
          <div className="flex items-center gap-2">
            <Button
              size="xs"
              variant="outline"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              上一页
            </Button>
            <span className="num">
              第 {page} / {totalPages} 页
            </span>
            <Button
              size="xs"
              variant="outline"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              下一页
            </Button>
          </div>
        </div>
      </div>
    </main>
  );
}
