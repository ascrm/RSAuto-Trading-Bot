import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, ChevronDown, Search, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useWatchlistStore } from "@/stores/useWatchlistStore";
import type { MarketType, WatchlistSymbolRef } from "@/types/market";
import { normalizeBinanceSymbol } from "@/utils/format";
import { cn } from "@/utils/cn";

interface WatchlistSymbolSelectProps {
  value: string;
  market: MarketType;
  futuresOnly?: boolean;
  disabled?: boolean;
  error?: string;
  onChange: (symbol: string, market: MarketType) => void;
  onGoAddWatchlist: () => void;
}

export function WatchlistSymbolSelect({
  value,
  market,
  futuresOnly = false,
  disabled = false,
  error,
  onChange,
  onGoAddWatchlist,
}: WatchlistSymbolSelectProps) {
  const groups = useWatchlistStore((s) => s.groups);
  const allItems = useWatchlistStore((s) => s.items);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedGroupId, setSelectedGroupId] = useState<string>("ALL");
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const rafId = window.requestAnimationFrame(() => searchRef.current?.focus());
    return () => window.cancelAnimationFrame(rafId);
  }, [open]);

  useEffect(() => {
    if (selectedGroupId === "ALL") return;
    if (!groups.some((g) => g.id === selectedGroupId)) {
      setSelectedGroupId("ALL");
    }
  }, [groups, selectedGroupId]);

  const eligibleCount = useMemo(
    () => (futuresOnly ? allItems.filter((i) => i.market === "futures").length : allItems.length),
    [allItems, futuresOnly]
  );

  const normValue = normalizeBinanceSymbol(value);
  const selectedExists = useMemo(
    () => allItems.some((i) => i.symbol === normValue && i.market === market),
    [allItems, normValue, market]
  );

  const groupSymbols = useMemo<WatchlistSymbolRef[]>(() => {
    if (selectedGroupId === "ALL") {
      return allItems.map((i) => ({ symbol: i.symbol, market: i.market }));
    }
    return groups.find((g) => g.id === selectedGroupId)?.items ?? [];
  }, [selectedGroupId, groups, allItems]);

  const filteredItems = useMemo(() => {
    const kw = query.trim().toLowerCase();
    if (!kw) return groupSymbols;
    return groupSymbols.filter((ref) => ref.symbol.toLowerCase().includes(kw));
  }, [groupSymbols, query]);

  if (eligibleCount === 0) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md border border-dashed border-warn/50 bg-warn/10 px-2.5 py-2 text-xs">
        <span className="text-warn truncate">
          {futuresOnly ? "暂无可用永续自选" : "暂无可用自选币"}
        </span>
        <Button type="button" size="xs" variant="warn" onClick={onGoAddWatchlist} className="shrink-0">
          去盘面添加
          <ArrowRight className="h-3 w-3" />
        </Button>
      </div>
    );
  }

  return (
    <Popover open={disabled ? false : open} onOpenChange={(next) => !disabled && setOpen(next)}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-expanded={open}
          className={cn(
            "group flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-control px-2.5 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/25 data-[state=open]:border-accent disabled:cursor-not-allowed disabled:opacity-50",
            error
              ? "border-down focus-visible:border-down focus-visible:ring-down/25"
              : "border-line hover:border-line-strong"
          )}
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <Star className="h-3.5 w-3.5 shrink-0 fill-warn text-warn" />
            <span className="font-mono font-medium text-ink truncate">
              {selectedExists ? normValue : "请选择自选币种"}
            </span>
            {selectedExists ? (
              <span
                className={cn(
                  "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium",
                  market === "futures"
                    ? "bg-accent/15 text-accent-soft"
                    : "bg-elevated text-muted"
                )}
              >
                {market === "futures" ? "永续" : "现货"}
              </span>
            ) : null}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted transition-transform duration-150 group-data-[state=open]:rotate-180" />
        </button>
      </PopoverTrigger>

      <PopoverContent className="w-[312px] p-0" align="start">
        <div className="flex flex-col">
          <div className="border-b border-line p-2">
            <Input
              ref={searchRef}
              size="sm"
              prefix={<Search className="h-3.5 w-3.5" />}
              clearable
              onClear={() => setQuery("")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="在自选币种中筛选…"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto border-b border-line px-2 py-1.5">
            <button
              type="button"
              onClick={() => setSelectedGroupId("ALL")}
              className={cn(
                "shrink-0 rounded-full border px-2 py-0.5 text-[11px]",
                selectedGroupId === "ALL"
                  ? "border-accent/60 bg-accent/15 text-ink"
                  : "border-line bg-control text-muted hover:text-ink"
              )}
            >
              全部
            </button>
            {groups.map((g) => {
              const active = selectedGroupId === g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setSelectedGroupId(g.id)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]",
                    active
                      ? "border-accent/60 bg-accent/15 text-ink"
                      : "border-line bg-control text-muted hover:text-ink"
                  )}
                >
                  {g.name}
                </button>
              );
            })}
          </div>

          <div className="max-h-64 overflow-y-auto p-1 space-y-0.5">
            {filteredItems.length === 0 ? (
              <div className="py-6 text-center text-xs text-muted">无匹配自选币种</div>
            ) : (
              filteredItems.map((ref) => {
                const isSpotDisabled = futuresOnly && ref.market === "spot";
                const isSelected = ref.symbol === normValue && ref.market === market;
                return (
                  <button
                    key={`${ref.market}:${ref.symbol}`}
                    type="button"
                    disabled={isSpotDisabled}
                    onClick={() => {
                      onChange(ref.symbol, ref.market);
                      setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-left text-xs transition-colors",
                      isSpotDisabled
                        ? "cursor-not-allowed opacity-45"
                        : isSelected
                          ? "bg-accent/15 text-ink"
                          : "text-ink hover:bg-hover"
                    )}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                        {isSelected ? <Check className="h-3.5 w-3.5 text-accent" /> : null}
                      </span>
                      <span className="font-mono font-medium truncate">{ref.symbol}</span>
                      <span
                        className={cn(
                          "shrink-0 rounded px-1 py-0 text-[10px]",
                          ref.market === "futures"
                            ? "bg-accent/15 text-accent-soft"
                            : "bg-elevated text-muted"
                        )}
                      >
                        {ref.market === "futures" ? "永续" : "现货"}
                      </span>
                    </div>
                    {isSpotDisabled ? (
                      <span className="shrink-0 text-[10px] text-muted">仅支持永续</span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
