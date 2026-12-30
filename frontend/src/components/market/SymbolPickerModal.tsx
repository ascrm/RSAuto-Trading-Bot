import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  GripVertical,
  Pencil,
  Plus,
  Search,
  Settings2,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { fetchMarketSymbols } from "@/api/endpoints";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Tooltip } from "@/components/ui/tooltip";
import { tickerKey, useMarketStore } from "@/stores/useMarketStore";
import { useSystemStore } from "@/stores/useSystemStore";
import { DEFAULT_WATCHLIST_GROUP_ID, DEFAULT_WATCHLIST_GROUP_NAME, useWatchlistStore } from "@/stores/useWatchlistStore";
import type { MarketSymbolItem, MarketType, TickerData, WatchlistGroup } from "@/types/market";
import { isImeComposing } from "@/utils/keyboard";
import { cn } from "@/utils/cn";
import { formatPct, formatPrice, formatVolume, normalizeBinanceSymbol, pnlColorClass } from "@/utils/format";

type BrowseTab = "watchlist" | "futures" | "spot";
type PickerView = "browse" | "manage";
type SortField = "name" | "volume" | "price" | "change";
type SortDirection = "asc" | "desc";

interface SortState {
  field: SortField;
  dir: SortDirection;
}

interface CandidateSymbol {
  symbol: string;
  market: MarketType;
  keyPrefix: string;
  catalog?: MarketSymbolItem;
}

type VirtualRow =
  | { kind: "section"; key: string; label: string }
  | {
      kind: "symbol";
      key: string;
      symbol: string;
      market: MarketType;
      inCurrentGroup: boolean;
      inAnyGroup: boolean;
      catalog?: MarketSymbolItem;
      selectableIndex: number;
    };

const BROWSE_GRID_COLS = "grid-cols-[minmax(0,1.5fr)_116px_112px_96px]";

function pairKey(market: MarketType, symbol: string): string {
  return `${market}:${normalizeBinanceSymbol(symbol)}`;
}

function getNumericMetric(
  item: CandidateSymbol,
  field: "volume" | "price" | "change",
  tickers: Record<string, TickerData>
): number | null {
  const tk = tickers[tickerKey(item.market, item.symbol)];
  if (field === "volume") {
    const val = tk?.volume ?? item.catalog?.quoteVolume24h ?? null;
    return val !== null && Number.isFinite(val) && val > 0 ? val : null;
  }
  if (field === "price") {
    const val = tk?.last ?? item.catalog?.lastPrice ?? null;
    return val !== null && Number.isFinite(val) && val > 0 ? val : null;
  }
  const val = tk?.changePct ?? item.catalog?.changePct24h ?? null;
  return val !== null && Number.isFinite(val) ? val : null;
}

function sortCandidates(
  list: CandidateSymbol[],
  sortState: SortState | null,
  tickers: Record<string, TickerData>
): CandidateSymbol[] {
  if (!sortState) return list;
  const { field, dir } = sortState;
  const sign = dir === "asc" ? 1 : -1;
  return [...list].sort((a, b) => {
    if (field === "name") {
      const cmp = a.symbol.localeCompare(b.symbol);
      if (cmp !== 0) return cmp * sign;
      return a.market.localeCompare(b.market) * sign;
    }
    const va = getNumericMetric(a, field, tickers);
    const vb = getNumericMetric(b, field, tickers);
    // 缺失数值无论升序或降序均排在末尾
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    return (va - vb) * sign;
  });
}

function SortHeaderButton({
  label,
  field,
  sortState,
  align = "right",
  onToggle,
}: {
  label: string;
  field: SortField;
  sortState: SortState | null;
  align?: "left" | "right";
  onToggle: (field: SortField) => void;
}) {
  const active = sortState?.field === field;
  const ascActive = active && sortState?.dir === "asc";
  const descActive = active && sortState?.dir === "desc";

  return (
    <button
      type="button"
      onClick={() => onToggle(field)}
      className={cn(
        "inline-flex items-center gap-1 text-[11px] font-medium transition-colors hover:text-ink",
        align === "right" ? "justify-self-end" : "justify-self-start",
        active ? "text-ink" : "text-muted"
      )}
    >
      <span>{label}</span>
      <span className="flex flex-col leading-none">
        <ChevronUp
          className={cn("-mb-1 h-2.5 w-2.5", ascActive ? "text-accent" : "text-muted/40")}
        />
        <ChevronDown
          className={cn("-mt-0.5 h-2.5 w-2.5", descActive ? "text-accent" : "text-muted/40")}
        />
      </span>
    </button>
  );
}

interface BrowseRowProps {
  symbol: string;
  market: MarketType;
  highlighted: boolean;
  starFilled: boolean;
  starTitle: string;
  fallbackPrice?: number | null;
  fallbackChange?: number | null;
  fallbackVolume?: number | null;
  onSelect: (symbol: string, market: MarketType) => void;
  onToggleStar: (symbol: string, market: MarketType) => void;
}

const BrowseRow = memo(function BrowseRow({
  symbol,
  market,
  highlighted,
  starFilled,
  starTitle,
  fallbackPrice,
  fallbackChange,
  fallbackVolume,
  onSelect,
  onToggleStar,
}: BrowseRowProps) {
  const ticker = useMarketStore((s) => s.tickers[tickerKey(market, symbol)]);
  const price = ticker?.last ?? fallbackPrice ?? null;
  const changePct = ticker?.changePct ?? fallbackChange ?? null;
  const volume = ticker?.volume ?? fallbackVolume ?? null;

  return (
    <div
      role="option"
      aria-selected={highlighted}
      onClick={() => onSelect(symbol, market)}
      className={cn(
        "grid h-10 cursor-pointer items-center gap-2 border-b border-line-subtle/60 px-3 text-[13px]",
        BROWSE_GRID_COLS,
        highlighted ? "bg-hover ring-1 ring-inset ring-accent/35" : "hover:bg-hover/65"
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Tooltip content={starTitle}>
          <button
            type="button"
            aria-label={starTitle}
            onClick={(e) => {
              e.stopPropagation();
              onToggleStar(symbol, market);
            }}
            className={cn(
              "flex h-6 w-6 shrink-0 items-center justify-center rounded transition-colors hover:bg-elevated",
              starFilled ? "text-warn" : "text-muted hover:text-warn"
            )}
          >
            <Star className={cn("h-3.5 w-3.5", starFilled && "fill-current")} />
          </button>
        </Tooltip>
        <span className="truncate font-mono font-medium text-ink">{symbol}</span>
        <span
          className={cn(
            "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium leading-none",
            market === "futures" ? "bg-accent/15 text-accent-soft" : "bg-elevated text-muted"
          )}
        >
          {market === "futures" ? "永续" : "现货"}
        </span>
      </div>

      <div className="num text-right text-xs text-muted">{formatVolume(volume)}</div>
      <div className="num text-right text-ink">{formatPrice(price)}</div>
      <div className={cn("num text-right font-medium", pnlColorClass(changePct))}>
        {formatPct(changePct)}
      </div>
    </div>
  );
});

export interface SymbolPickerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialView?: PickerView;
}

export function SymbolPickerModal({
  open,
  onOpenChange,
  initialView = "browse",
}: SymbolPickerModalProps) {
  const pendingManageGroupRef = useRef<string | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? (
        <SymbolPickerContent
          initialView={initialView}
          onOpenChange={onOpenChange}
          pendingManageGroupRef={pendingManageGroupRef}
        />
      ) : null}
    </Dialog>
  );
}

interface SymbolPickerContentProps {
  initialView: PickerView;
  onOpenChange: (open: boolean) => void;
  pendingManageGroupRef: React.MutableRefObject<string | null>;
}

function SymbolPickerContent({
  initialView,
  onOpenChange,
  pendingManageGroupRef,
}: SymbolPickerContentProps) {
  const mockMode = useSystemStore((s) => s.mockMode);
  const setActiveInstrument = useMarketStore((s) => s.setActiveInstrument);

  const groups = useWatchlistStore((s) => s.groups);
  const allWatchlistItems = useWatchlistStore((s) => s.items);
  const activeGroupId = useWatchlistStore((s) => s.activeGroupId);
  const setActiveGroupId = useWatchlistStore((s) => s.setActiveGroupId);
  const addSymbolToGroup = useWatchlistStore((s) => s.addSymbolToGroup);
  const removeSymbolFromGroup = useWatchlistStore((s) => s.removeSymbolFromGroup);
  const restoreSymbolToGroup = useWatchlistStore((s) => s.restoreSymbolToGroup);
  const toggleDefaultFavorite = useWatchlistStore((s) => s.toggleDefaultFavorite);
  const restoreMultiGroupFavorite = useWatchlistStore((s) => s.restoreMultiGroupFavorite);
  const reorderSymbolInGroup = useWatchlistStore((s) => s.reorderSymbolInGroup);
  const createGroup = useWatchlistStore((s) => s.createGroup);
  const renameGroup = useWatchlistStore((s) => s.renameGroup);
  const moveGroup = useWatchlistStore((s) => s.moveGroup);
  const reorderGroups = useWatchlistStore((s) => s.reorderGroups);
  const deleteGroup = useWatchlistStore((s) => s.deleteGroup);

  const [initialResolved] = useState<{ view: PickerView; manageGroupId: string }>(() => {
    const pending = pendingManageGroupRef.current;
    pendingManageGroupRef.current = null;
    const resolvedView: PickerView = pending ? "manage" : initialView;
    const targetGroupId = pending ?? activeGroupId;
    const resolvedGroupId = groups.some((g) => g.id === targetGroupId)
      ? targetGroupId
      : DEFAULT_WATCHLIST_GROUP_ID;
    return { view: resolvedView, manageGroupId: resolvedGroupId };
  });

  const [view, setView] = useState<PickerView>(initialResolved.view);
  const [tab, setTab] = useState<BrowseTab>("watchlist");
  const [query, setQuery] = useState("");
  const [sortState, setSortState] = useState<SortState | null>(null);
  const [keyboardCursor, setKeyboardCursor] = useState<number | null>(null);

  // 视图 B 分组管理状态
  const [manageGroupId, setManageGroupId] = useState(initialResolved.manageGroupId);
  const [manageCreating, setManageCreating] = useState(false);
  const [manageNewName, setManageNewName] = useState("");
  const [manageCreateErr, setManageCreateErr] = useState("");
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [renameErr, setRenameErr] = useState("");
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState<WatchlistGroup | null>(null);
  const [addPanelOpen, setAddPanelOpen] = useState(false);
  const [addMarketFilter, setAddMarketFilter] = useState<"all" | MarketType>("all");
  const [addQuery, setAddQuery] = useState("");

  const dragGroupIdxRef = useRef<number | null>(null);
  const dragSymbolIdxRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const symbolsQuery = useQuery({
    queryKey: ["market-symbols", mockMode],
    queryFn: () => fetchMarketSymbols("all"),
    staleTime: 5 * 60_000,
  });

  useEffect(() => {
    if (!groups.some((g) => g.id === manageGroupId)) {
      setManageGroupId(DEFAULT_WATCHLIST_GROUP_ID);
    }
  }, [groups, manageGroupId]);

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === activeGroupId) ?? groups[0],
    [groups, activeGroupId]
  );

  const managedGroup = useMemo(
    () => groups.find((g) => g.id === manageGroupId) ?? groups[0],
    [groups, manageGroupId]
  );

  const catalogMap = useMemo(() => {
    const map = new Map<string, MarketSymbolItem>();
    for (const item of symbolsQuery.data ?? []) {
      map.set(pairKey(item.market, item.symbol), item);
    }
    return map;
  }, [symbolsQuery.data]);

  const allWatchlistKeySet = useMemo(
    () => new Set(allWatchlistItems.map((item) => pairKey(item.market, item.symbol))),
    [allWatchlistItems]
  );

  const activeGroupKeySet = useMemo(
    () => new Set((activeGroup?.items ?? []).map((ref) => pairKey(ref.market, ref.symbol))),
    [activeGroup]
  );

  const managedGroupKeySet = useMemo(
    () => new Set((managedGroup?.items ?? []).map((ref) => pairKey(ref.market, ref.symbol))),
    [managedGroup]
  );

  const handleToggleSort = useCallback((field: SortField) => {
    const initialDir: SortDirection = field === "name" ? "asc" : "desc";
    setSortState((prev) => {
      if (!prev || prev.field !== field) return { field, dir: initialDir };
      if (prev.dir === initialDir) {
        return { field, dir: initialDir === "asc" ? "desc" : "asc" };
      }
      return null;
    });
  }, []);

  const { rows, selectableItems } = useMemo(() => {
    const kw = query.trim().toLowerCase();
    const out: VirtualRow[] = [];
    const pickable: Array<{ symbol: string; market: MarketType }> = [];
    const tickersSnapshot = sortState ? useMarketStore.getState().tickers : {};

    const pushCandidate = (cand: CandidateSymbol) => {
      const pk = pairKey(cand.market, cand.symbol);
      const selectableIndex = pickable.length;
      pickable.push({ symbol: cand.symbol, market: cand.market });
      out.push({
        kind: "symbol",
        key: `${cand.keyPrefix}:${pk}`,
        symbol: cand.symbol,
        market: cand.market,
        inCurrentGroup: activeGroupKeySet.has(pk),
        inAnyGroup: allWatchlistKeySet.has(pk),
        catalog: cand.catalog ?? catalogMap.get(pk),
        selectableIndex,
      });
    };

    if (tab === "watchlist") {
      const currentItems = activeGroup?.items ?? [];
      if (!kw) {
        const list: CandidateSymbol[] = currentItems.map((ref) => ({
          symbol: ref.symbol,
          market: ref.market,
          keyPrefix: "cur",
          catalog: catalogMap.get(pairKey(ref.market, ref.symbol)),
        }));
        for (const cand of sortCandidates(list, sortState, tickersSnapshot)) {
          pushCandidate(cand);
        }
      } else {
        const seen = new Set<string>();
        const wlMatches: CandidateSymbol[] = [];
        for (const ref of currentItems) {
          if (ref.symbol.toLowerCase().includes(kw)) {
            const pk = pairKey(ref.market, ref.symbol);
            seen.add(pk);
            wlMatches.push({
              symbol: ref.symbol,
              market: ref.market,
              keyPrefix: "cur",
              catalog: catalogMap.get(pk),
            });
          }
        }
        for (const item of allWatchlistItems) {
          const pk = pairKey(item.market, item.symbol);
          if (seen.has(pk)) continue;
          if (item.symbol.toLowerCase().includes(kw)) {
            seen.add(pk);
            wlMatches.push({
              symbol: item.symbol,
              market: item.market,
              keyPrefix: "other",
              catalog: catalogMap.get(pk),
            });
          }
        }
        for (const cand of sortCandidates(wlMatches, sortState, tickersSnapshot)) {
          pushCandidate(cand);
        }

        const marketMatches: CandidateSymbol[] = (symbolsQuery.data ?? [])
          .filter((m) => {
            const pk = pairKey(m.market, m.symbol);
            if (seen.has(pk)) return false;
            return (
              m.symbol.toLowerCase().includes(kw) || m.baseAsset.toLowerCase().includes(kw)
            );
          })
          .slice(0, 120)
          .map((m) => ({
            symbol: m.symbol,
            market: m.market,
            keyPrefix: "mkt",
            catalog: m,
          }));
        if (marketMatches.length > 0) {
          out.push({ kind: "section", key: "sec:market", label: "全市场匹配" });
          for (const cand of sortCandidates(marketMatches, sortState, tickersSnapshot)) {
            pushCandidate(cand);
          }
        }
      }
    } else {
      const list: CandidateSymbol[] = [];
      for (const m of symbolsQuery.data ?? []) {
        if (m.market !== tab) continue;
        if (
          kw &&
          !m.symbol.toLowerCase().includes(kw) &&
          !m.baseAsset.toLowerCase().includes(kw)
        ) {
          continue;
        }
        list.push({ symbol: m.symbol, market: m.market, keyPrefix: tab, catalog: m });
      }
      for (const cand of sortCandidates(list, sortState, tickersSnapshot)) {
        pushCandidate(cand);
      }
    }

    return { rows: out, selectableItems: pickable };
  }, [
    tab,
    query,
    sortState,
    activeGroup,
    activeGroupKeySet,
    allWatchlistItems,
    allWatchlistKeySet,
    catalogMap,
    symbolsQuery.data,
  ]);

  useEffect(() => {
    setKeyboardCursor(null);
  }, [tab, query, activeGroupId, view, sortState]);

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => listScrollRef.current,
    estimateSize: (idx) => (rows[idx]?.kind === "section" ? 28 : 40),
    overscan: 10,
  });

  const handleSelectInstrument = useCallback(
    (symbol: string, market: MarketType) => {
      setActiveInstrument(symbol, market);
      onOpenChange(false);
    },
    [setActiveInstrument, onOpenChange]
  );

  const openManageForGroup = useCallback(
    (groupId: string) => {
      if (mountedRef.current) {
        setManageGroupId(groupId);
        setView("manage");
      } else {
        pendingManageGroupRef.current = groupId;
        onOpenChange(true);
      }
    },
    [onOpenChange, pendingManageGroupRef]
  );

  const handleToggleStar = useCallback(
    (symbol: string, market: MarketType) => {
      const pk = pairKey(market, symbol);
      if (tab === "watchlist" && activeGroup) {
        if (activeGroupKeySet.has(pk)) {
          const { removed, index } = removeSymbolFromGroup(activeGroup.id, symbol, market);
          if (removed) {
            toast(`已从「${activeGroup.name}」移出：${symbol}`, {
              duration: 4000,
              action: {
                label: "撤销",
                onClick: () => restoreSymbolToGroup(activeGroup.id, symbol, market, index),
              },
            });
          }
        } else {
          const added = addSymbolToGroup(activeGroup.id, symbol, market);
          if (added) {
            toast.success(`已加入「${activeGroup.name}」分组：${symbol}`);
          }
        }
        return;
      }

      if (allWatchlistKeySet.has(pk)) {
        const res = toggleDefaultFavorite(symbol, market);
        if (!res.added && res.removedFrom.length > 0) {
          toast(`已移出自选：${symbol}`, {
            duration: 4000,
            action: {
              label: "撤销",
              onClick: () => restoreMultiGroupFavorite(symbol, market, res.removedFrom),
            },
          });
        }
      } else {
        const added = addSymbolToGroup(DEFAULT_WATCHLIST_GROUP_ID, symbol, market);
        if (added) {
          if (groups.length > 1) {
            toast.success(`已加入「${DEFAULT_WATCHLIST_GROUP_NAME}」分组：${symbol}`, {
              action: {
                label: "调整分组",
                onClick: () => openManageForGroup(DEFAULT_WATCHLIST_GROUP_ID),
              },
            });
          } else {
            toast.success(`已加入「${DEFAULT_WATCHLIST_GROUP_NAME}」分组：${symbol}`);
          }
        }
      }
    },
    [
      tab,
      activeGroup,
      activeGroupKeySet,
      allWatchlistKeySet,
      groups.length,
      removeSymbolFromGroup,
      restoreSymbolToGroup,
      addSymbolToGroup,
      toggleDefaultFavorite,
      restoreMultiGroupFavorite,
      openManageForGroup,
    ]
  );

  const handleBrowseKeyDown = (e: React.KeyboardEvent) => {
    if (view !== "browse") return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (selectableItems.length === 0) return;
      const next =
        keyboardCursor === null
          ? 0
          : Math.min(selectableItems.length - 1, keyboardCursor + 1);
      setKeyboardCursor(next);
      const rowIdx = rows.findIndex((r) => r.kind === "symbol" && r.selectableIndex === next);
      if (rowIdx >= 0) rowVirtualizer.scrollToIndex(rowIdx, { align: "auto" });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (selectableItems.length === 0) return;
      const prev =
        keyboardCursor === null
          ? selectableItems.length - 1
          : Math.max(0, keyboardCursor - 1);
      setKeyboardCursor(prev);
      const rowIdx = rows.findIndex((r) => r.kind === "symbol" && r.selectableIndex === prev);
      if (rowIdx >= 0) rowVirtualizer.scrollToIndex(rowIdx, { align: "auto" });
    } else if (e.key === "Enter" && !isImeComposing(e)) {
      const target = selectableItems[keyboardCursor ?? 0];
      if (!target) return;
      e.preventDefault();
      handleSelectInstrument(target.symbol, target.market);
    }
  };

  const handleManageCreateSubmit = () => {
    const res = createGroup(manageNewName);
    if (!res.ok) {
      setManageCreateErr(res.error ?? "创建分组失败");
      return;
    }
    setManageNewName("");
    setManageCreateErr("");
    setManageCreating(false);
    if (res.group) setManageGroupId(res.group.id);
  };

  const handleRenameSubmit = (groupId: string) => {
    const res = renameGroup(groupId, renameText);
    if (!res.ok) {
      setRenameErr(res.error ?? "重命名失败");
      return;
    }
    setRenamingGroupId(null);
    setRenameErr("");
  };

  const addCatalogMatches = useMemo(() => {
    if (!addPanelOpen) return [];
    const kw = addQuery.trim().toLowerCase();
    return (symbolsQuery.data ?? [])
      .filter((m) => {
        if (addMarketFilter !== "all" && m.market !== addMarketFilter) return false;
        if (!kw) return true;
        return m.symbol.toLowerCase().includes(kw) || m.baseAsset.toLowerCase().includes(kw);
      })
      .slice(0, 60);
  }, [addPanelOpen, addQuery, addMarketFilter, symbolsQuery.data]);

  return (
    <DialogContent
      className="flex h-[min(86vh,560px)] w-[min(94vw,680px)] flex-col gap-0 overflow-hidden p-0"
      onOpenAutoFocus={(e) => {
        if (view === "browse") {
          e.preventDefault();
          searchInputRef.current?.focus();
        }
      }}
    >
      <DialogTitle className="sr-only">
        {view === "browse" ? "选币与自选切换" : "自选分组管理"}
      </DialogTitle>
      <DialogDescription className="sr-only">
        搜索交易对、切换盘面标的并管理自选分组顺序
      </DialogDescription>

      {view === "browse" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex h-12 shrink-0 items-center border-b border-line px-3 pr-11">
            <Input
              ref={searchInputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleBrowseKeyDown}
              prefix={<Search className="h-4 w-4" />}
              clearable
              onClear={() => setQuery("")}
              suffix={
                <kbd className="shrink-0 rounded border border-line bg-control px-1.5 py-0.5 font-mono text-[10px] text-muted">
                  Esc
                </kbd>
              }
              placeholder="搜索币种，如 ETH、SOL、PEPE…"
              className="h-full border-0 bg-transparent px-0 text-sm focus-within:ring-0"
            />
          </div>

          <div className="flex h-10 shrink-0 items-center justify-between border-b border-line bg-panel px-3">
            <div className="flex items-center gap-1">
              {([
                ["watchlist", "自选"],
                ["futures", "合约"],
                ["spot", "现货"],
              ] as Array<[BrowseTab, string]>).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    tab === key
                      ? "bg-accent/15 text-ink"
                      : "text-muted hover:bg-hover hover:text-ink"
                  )}
                >
                  {key === "watchlist" ? (
                    <Star className="h-3.5 w-3.5 fill-warn text-warn" />
                  ) : null}
                  <span>{label}</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                setManageGroupId(activeGroup?.id ?? DEFAULT_WATCHLIST_GROUP_ID);
                setView("manage");
              }}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-control px-2 py-1 text-xs text-muted transition-colors hover:border-line-strong hover:text-ink"
            >
              <Settings2 className="h-3.5 w-3.5" />
              管理分组
            </button>
          </div>

          {tab === "watchlist" ? (
            <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line bg-canvas/50 px-3 py-2">
              {groups.map((g) => {
                const selected = g.id === activeGroup?.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setActiveGroupId(g.id)}
                    className={cn(
                      "shrink-0 rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                      selected
                        ? "border-accent/60 bg-accent/15 text-ink"
                        : "border-line bg-control text-muted hover:border-line-strong hover:text-ink"
                    )}
                  >
                    {g.name}
                  </button>
                );
              })}
            </div>
          ) : null}

          <div
            className={cn(
              "grid h-8 shrink-0 items-center gap-2 border-b border-line bg-elevated px-3",
              BROWSE_GRID_COLS
            )}
          >
            <SortHeaderButton
              label="名称"
              field="name"
              sortState={sortState}
              align="left"
              onToggle={handleToggleSort}
            />
            <SortHeaderButton
              label="成交额"
              field="volume"
              sortState={sortState}
              onToggle={handleToggleSort}
            />
            <SortHeaderButton
              label="最新价"
              field="price"
              sortState={sortState}
              onToggle={handleToggleSort}
            />
            <SortHeaderButton
              label="24h涨跌"
              field="change"
              sortState={sortState}
              onToggle={handleToggleSort}
            />
          </div>

          <div
            ref={listScrollRef}
            role="listbox"
            onMouseMove={() => {
              if (keyboardCursor !== null) setKeyboardCursor(null);
            }}
            className="min-h-0 flex-1 overflow-y-auto bg-canvas/30"
          >
            {symbolsQuery.isLoading && tab !== "watchlist" ? (
              <div className="py-16 text-center text-xs text-muted">正在加载全市场币种…</div>
            ) : rows.length === 0 ? (
              <div className="py-16 text-center text-xs text-muted">
                {tab === "watchlist" && !query.trim()
                  ? "当前分组暂无币种，可搜索添加或点右上「管理分组」"
                  : "未找到匹配币种"}
              </div>
            ) : (
              <div
                style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
                className="relative w-full"
              >
                {rowVirtualizer.getVirtualItems().map((vRow) => {
                  const row = rows[vRow.index];
                  if (!row) return null;
                  return (
                    <div
                      key={row.key}
                      style={{
                        position: "absolute",
                        top: 0,
                        left: 0,
                        width: "100%",
                        height: `${vRow.size}px`,
                        transform: `translateY(${vRow.start}px)`,
                      }}
                    >
                      {row.kind === "section" ? (
                        <div className="flex h-full items-center border-b border-line bg-elevated/90 px-3 text-[11px] font-medium text-muted">
                          {row.label}
                        </div>
                      ) : (
                        <BrowseRow
                          symbol={row.symbol}
                          market={row.market}
                          highlighted={keyboardCursor === row.selectableIndex}
                          starFilled={
                            tab === "watchlist" ? row.inCurrentGroup : row.inAnyGroup
                          }
                          starTitle={
                            tab === "watchlist"
                              ? row.inCurrentGroup
                                ? `从「${activeGroup?.name ?? "当前分组"}」移出`
                                : `加入「${activeGroup?.name ?? "当前分组"}」`
                              : row.inAnyGroup
                                ? "从全部自选移出"
                                : `加入「${DEFAULT_WATCHLIST_GROUP_NAME}」分组`
                          }
                          fallbackPrice={row.catalog?.lastPrice}
                          fallbackChange={row.catalog?.changePct24h}
                          fallbackVolume={row.catalog?.quoteVolume24h}
                          onSelect={handleSelectInstrument}
                          onToggleStar={handleToggleStar}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex h-8 shrink-0 items-center justify-between border-t border-line bg-panel px-3 text-[11px] text-muted">
            <span>↑↓ 移动 · Enter 切换盘面 · 点 ★ 快捷增删自选 · Esc 关闭</span>
            <span className="num">共 {selectableItems.length} 项</span>
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-line bg-panel px-3 pr-11">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setView("browse")}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted transition-colors hover:bg-hover hover:text-ink"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                返回选币
              </button>
              <span className="text-sm font-semibold text-ink">自选分组管理</span>
            </div>
            <Button size="xs" variant="secondary" onClick={() => onOpenChange(false)}>
              完成
            </Button>
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-[248px_1fr] overflow-hidden">
            <div className="flex min-h-0 flex-col border-r border-line bg-panel/60">
              <div className="flex h-10 shrink-0 items-center justify-between border-b border-line px-3">
                <span className="text-xs font-medium text-muted">分组列表</span>
                <button
                  type="button"
                  onClick={() => {
                    setManageCreating(true);
                    setManageCreateErr("");
                  }}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-accent hover:bg-accent/10"
                >
                  <Plus className="h-3 w-3" /> 新建
                </button>
              </div>

              {manageCreating ? (
                <div className="shrink-0 space-y-1.5 border-b border-line bg-canvas/50 p-2.5">
                  <div className="flex items-center gap-1">
                    <Input
                      size="sm"
                      maxLength={12}
                      autoFocus
                      value={manageNewName}
                      onChange={(e) => {
                        setManageNewName(e.target.value);
                        setManageCreateErr("");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !isImeComposing(e)) {
                          e.preventDefault();
                          handleManageCreateSubmit();
                        } else if (e.key === "Escape") {
                          e.stopPropagation();
                          setManageCreating(false);
                          setManageNewName("");
                          setManageCreateErr("");
                        }
                      }}
                      placeholder="输入分组名 (1–12 字)"
                    />
                    <Button size="xs" onClick={handleManageCreateSubmit}>
                      确定
                    </Button>
                  </div>
                  {manageCreateErr ? (
                    <div className="text-[11px] text-down">{manageCreateErr}</div>
                  ) : null}
                </div>
              ) : null}

              {confirmDeleteGroup ? (
                <div className="shrink-0 space-y-2 border-b border-down/40 bg-down/10 p-2.5 text-xs">
                  <div className="leading-relaxed text-down">
                    确认删除「{confirmDeleteGroup.name}」？删除该分组将移除组内关联，其他分组的币种不受影响。
                  </div>
                  <div className="flex justify-end gap-1.5">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => setConfirmDeleteGroup(null)}
                    >
                      取消
                    </Button>
                    <Button
                      size="xs"
                      variant="danger"
                      onClick={() => {
                        const res = deleteGroup(confirmDeleteGroup.id);
                        if (!res.ok) {
                          toast.error(res.error ?? "删除失败");
                        } else {
                          toast.info(`已删除分组「${confirmDeleteGroup.name}」`);
                        }
                        setConfirmDeleteGroup(null);
                      }}
                    >
                      确认删除
                    </Button>
                  </div>
                </div>
              ) : null}

              <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-1.5">
                {groups.map((g, idx) => {
                  const selected = g.id === managedGroup?.id;
                  const isRenaming = renamingGroupId === g.id;
                  const isDefault = Boolean(g.isDefault || g.id === DEFAULT_WATCHLIST_GROUP_ID);
                  return (
                    <div
                      key={g.id}
                      draggable={!isRenaming}
                      onDragStart={() => {
                        dragGroupIdxRef.current = idx;
                      }}
                      onDragOver={(e) => e.preventDefault()}
                      onDragEnd={() => {
                        dragGroupIdxRef.current = null;
                      }}
                      onDrop={() => {
                        if (dragGroupIdxRef.current !== null && dragGroupIdxRef.current !== idx) {
                          reorderGroups(dragGroupIdxRef.current, idx);
                        }
                        dragGroupIdxRef.current = null;
                      }}
                      onClick={() => setManageGroupId(g.id)}
                      className={cn(
                        "group cursor-pointer rounded-md px-2 py-2 transition-colors",
                        selected ? "bg-accent/15 text-ink" : "text-muted hover:bg-hover hover:text-ink"
                      )}
                    >
                      {isRenaming ? (
                        <div className="space-y-1" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center gap-1">
                            <Input
                              size="sm"
                              maxLength={12}
                              autoFocus
                              value={renameText}
                              onChange={(e) => {
                                setRenameText(e.target.value);
                                setRenameErr("");
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && !isImeComposing(e)) {
                                  e.preventDefault();
                                  handleRenameSubmit(g.id);
                                } else if (e.key === "Escape") {
                                  e.stopPropagation();
                                  setRenamingGroupId(null);
                                  setRenameErr("");
                                }
                              }}
                            />
                            <button
                              type="button"
                              aria-label="保存分组名"
                              onClick={() => handleRenameSubmit(g.id)}
                              className="rounded p-1 text-up hover:bg-elevated"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label="取消重命名"
                              onClick={() => {
                                setRenamingGroupId(null);
                                setRenameErr("");
                              }}
                              className="rounded p-1 text-muted hover:bg-elevated"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          {renameErr ? (
                            <div className="text-[11px] text-down">{renameErr}</div>
                          ) : null}
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-muted/60" />
                            <span className="truncate text-xs font-medium text-ink">
                              {g.name}
                            </span>
                            {isDefault ? (
                              <span className="shrink-0 rounded bg-elevated px-1 py-0 text-[10px] text-muted">
                                默认
                              </span>
                            ) : null}
                            <span className="num shrink-0 text-[11px] text-muted">
                              {g.items.length}
                            </span>
                          </div>

                          <div
                            className="flex shrink-0 items-center gap-0.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Tooltip content="上移">
                              <span className="inline-flex">
                                <button
                                  type="button"
                                  aria-label="上移分组"
                                  disabled={idx === 0}
                                  onClick={() => moveGroup(g.id, "up")}
                                  className="rounded p-0.5 text-muted hover:bg-elevated hover:text-ink disabled:opacity-30"
                                >
                                  <ArrowUp className="h-3 w-3" />
                                </button>
                              </span>
                            </Tooltip>
                            <Tooltip content="下移">
                              <span className="inline-flex">
                                <button
                                  type="button"
                                  aria-label="下移分组"
                                  disabled={idx === groups.length - 1}
                                  onClick={() => moveGroup(g.id, "down")}
                                  className="rounded p-0.5 text-muted hover:bg-elevated hover:text-ink disabled:opacity-30"
                                >
                                  <ArrowDown className="h-3 w-3" />
                                </button>
                              </span>
                            </Tooltip>
                            {!isDefault ? (
                              <>
                                <Tooltip content="重命名">
                                  <button
                                    type="button"
                                    aria-label="重命名分组"
                                    onClick={() => {
                                      setRenamingGroupId(g.id);
                                      setRenameText(g.name);
                                      setRenameErr("");
                                    }}
                                    className="rounded p-0.5 text-muted hover:bg-elevated hover:text-ink"
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </button>
                                </Tooltip>
                                <Tooltip content="删除分组">
                                  <button
                                    type="button"
                                    aria-label="删除分组"
                                    onClick={() => setConfirmDeleteGroup(g)}
                                    className="rounded p-0.5 text-muted hover:bg-down/15 hover:text-down"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </Tooltip>
                              </>
                            ) : null}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex min-h-0 flex-col bg-canvas/35">
              <div className="flex h-10 shrink-0 items-center justify-between border-b border-line px-3">
                <span className="truncate text-xs font-medium text-ink">
                  「{managedGroup?.name}」组内币种 (
                  <span className="num">{managedGroup?.items.length ?? 0}</span>)
                </span>
                <Button
                  size="xs"
                  variant={addPanelOpen ? "secondary" : "outline"}
                  onClick={() => setAddPanelOpen((v) => !v)}
                >
                  {addPanelOpen ? (
                    <>
                      <X className="h-3 w-3" /> 收起添加
                    </>
                  ) : (
                    <>
                      <Plus className="h-3 w-3" /> 添加币种
                    </>
                  )}
                </Button>
              </div>

              {addPanelOpen && managedGroup ? (
                <div className="flex max-h-48 shrink-0 flex-col gap-2 border-b border-line bg-panel/80 p-2.5">
                  <div className="flex items-center gap-2">
                    <SegmentedControl<"all" | MarketType>
                      size="xs"
                      aria-label="添加市场筛选"
                      value={addMarketFilter}
                      onValueChange={setAddMarketFilter}
                      options={[
                        { value: "all", label: "全部" },
                        { value: "futures", label: "合约" },
                        { value: "spot", label: "现货" },
                      ]}
                    />
                    <Input
                      size="sm"
                      autoFocus
                      prefix={<Search className="h-3.5 w-3.5" />}
                      clearable
                      onClear={() => setAddQuery("")}
                      value={addQuery}
                      onChange={(e) => setAddQuery(e.target.value)}
                      placeholder="搜索并连续添加…"
                      className="flex-1"
                    />
                  </div>
                  <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto rounded border border-line bg-canvas/60 p-1">
                    {addCatalogMatches.length === 0 ? (
                      <div className="py-4 text-center text-xs text-muted">无匹配币种</div>
                    ) : (
                      addCatalogMatches.map((m) => {
                        const exists = managedGroupKeySet.has(pairKey(m.market, m.symbol));
                        return (
                          <div
                            key={pairKey(m.market, m.symbol)}
                            className="flex items-center justify-between rounded px-2 py-1 text-xs hover:bg-hover"
                          >
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="font-mono font-medium text-ink">{m.symbol}</span>
                              <span
                                className={cn(
                                  "rounded px-1 py-0 text-[10px]",
                                  m.market === "futures"
                                    ? "bg-accent/15 text-accent-soft"
                                    : "bg-elevated text-muted"
                                )}
                              >
                                {m.market === "futures" ? "永续" : "现货"}
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled={exists}
                              onClick={() => addSymbolToGroup(managedGroup.id, m.symbol, m.market)}
                              className={cn(
                                "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] transition-colors",
                                exists
                                  ? "cursor-default text-up"
                                  : "border border-line bg-control text-ink hover:border-accent hover:bg-accent/15"
                              )}
                            >
                              {exists ? (
                                <>
                                  <Check className="h-3 w-3" /> 已加入
                                </>
                              ) : (
                                <>
                                  <Plus className="h-3 w-3" /> 添加
                                </>
                              )}
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : null}

              <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
                {!managedGroup || managedGroup.items.length === 0 ? (
                  <div className="py-12 text-center text-xs text-muted">
                    该分组暂无币种，点击右上「+ 添加币种」开始添加
                  </div>
                ) : (
                  managedGroup.items.map((ref, idx) => (
                    <div
                      key={pairKey(ref.market, ref.symbol)}
                      draggable
                      onDragStart={() => {
                        dragSymbolIdxRef.current = idx;
                      }}
                      onDragOver={(e) => e.preventDefault()}
                      onDragEnd={() => {
                        dragSymbolIdxRef.current = null;
                      }}
                      onDrop={() => {
                        if (
                          dragSymbolIdxRef.current !== null &&
                          dragSymbolIdxRef.current !== idx
                        ) {
                          reorderSymbolInGroup(
                            managedGroup.id,
                            dragSymbolIdxRef.current,
                            idx
                          );
                        }
                        dragSymbolIdxRef.current = null;
                      }}
                      className="flex h-9 items-center justify-between gap-2 rounded-md border border-line-subtle bg-panel/80 px-2.5 text-xs hover:border-line hover:bg-hover/60"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-muted/70" />
                        <span className="font-mono font-medium text-ink">{ref.symbol}</span>
                        <span
                          className={cn(
                            "shrink-0 rounded px-1.5 py-0.5 text-[10px]",
                            ref.market === "futures"
                              ? "bg-accent/15 text-accent-soft"
                              : "bg-elevated text-muted"
                          )}
                        >
                          {ref.market === "futures" ? "永续" : "现货"}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Tooltip content="上移">
                          <span className="inline-flex">
                            <button
                              type="button"
                              aria-label="上移币种"
                              disabled={idx === 0}
                              onClick={() => reorderSymbolInGroup(managedGroup.id, idx, idx - 1)}
                              className="rounded p-1 text-muted hover:bg-elevated hover:text-ink disabled:opacity-30"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                          </span>
                        </Tooltip>
                        <Tooltip content="下移">
                          <span className="inline-flex">
                            <button
                              type="button"
                              aria-label="下移币种"
                              disabled={idx === managedGroup.items.length - 1}
                              onClick={() => reorderSymbolInGroup(managedGroup.id, idx, idx + 1)}
                              className="rounded p-1 text-muted hover:bg-elevated hover:text-ink disabled:opacity-30"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                          </span>
                        </Tooltip>
                        <button
                          type="button"
                          onClick={() => {
                            const { removed, index } = removeSymbolFromGroup(
                              managedGroup.id,
                              ref.symbol,
                              ref.market
                            );
                            if (removed) {
                              toast(`已从「${managedGroup.name}」移除：${ref.symbol}`, {
                                duration: 4000,
                                action: {
                                  label: "撤销",
                                  onClick: () =>
                                    restoreSymbolToGroup(
                                      managedGroup.id,
                                      ref.symbol,
                                      ref.market,
                                      index
                                    ),
                                },
                              });
                            }
                          }}
                          className="ml-1 rounded px-1.5 py-0.5 text-muted hover:bg-down/15 hover:text-down"
                        >
                          移除
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </DialogContent>
  );
}
