import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check, Plus, Search, Trash2, X } from "lucide-react";
import { fetchMarketSymbols } from "@/api/endpoints";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { HelpTip, Tooltip } from "@/components/ui/tooltip";
import { useWatchlistStore } from "@/stores/useWatchlistStore";
import { cn } from "@/utils/cn";
import { formatVolume, normalizeBinanceSymbol } from "@/utils/format";

export function FuturesPoolPicker({
  value,
  onChange,
  minCount = 3,
  hideHint = false,
}: {
  value: string[];
  onChange: (symbols: string[]) => void;
  minCount?: number;
  hideHint?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const watchlistGroups = useWatchlistStore((s) => s.groups);

  const symbolsQuery = useQuery({
    queryKey: ["market-symbols", "futures"],
    queryFn: () => fetchMarketSymbols("futures"),
    staleTime: 60_000,
  });

  const allFutures = useMemo(() => {
    const list = (symbolsQuery.data ?? []).filter(
      (item) => item.market === "futures" && item.symbol.endsWith("USDT")
    );
    return [...list].sort((a, b) => (b.quoteVolume24h ?? 0) - (a.quoteVolume24h ?? 0));
  }, [symbolsQuery.data]);

  const filtered = useMemo(() => {
    const kw = search.trim().toUpperCase();
    if (!kw) return allFutures.slice(0, 80);
    return allFutures.filter((item) => item.symbol.includes(kw)).slice(0, 80);
  }, [allFutures, search]);

  const selectedSet = useMemo(() => new Set(value), [value]);

  const groupPresets = useMemo(
    () =>
      watchlistGroups.map((g) => {
        const syms = Array.from(
          new Set(
            g.items
              .filter((r) => r.market === "futures")
              .map((r) => normalizeBinanceSymbol(r.symbol))
              .filter((s) => s.endsWith("USDT"))
          )
        );
        return { id: g.id, name: g.name, syms };
      }),
    [watchlistGroups]
  );

  const toggleSymbol = (sym: string) => {
    const clean = normalizeBinanceSymbol(sym);
    if (selectedSet.has(clean)) {
      onChange(value.filter((s) => s !== clean));
    } else {
      onChange([...value, clean]);
    }
  };

  const toggleGroup = (syms: string[]) => {
    if (syms.length === 0) return;
    const allSelected = syms.every((s) => selectedSet.has(s));
    if (allSelected) {
      const removeSet = new Set(syms);
      onChange(value.filter((s) => !removeSet.has(s)));
    } else {
      onChange(Array.from(new Set([...value, ...syms])));
    }
  };

  const tooFew = value.length < minCount;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-semibold text-ink">永续标的池</span>
          {!hideHint ? (
            <HelpTip content="USDT 本位永续合约跨币验证（至少 3 币），80% 开发集与 20% 盲测锁箱物理隔离。" />
          ) : null}
          <Badge
            variant={tooFew ? "down" : "accent"}
            className="num px-1.5 py-0 text-[10.5px]"
          >
            {value.length} 币
          </Badge>
        </div>

        <div className="flex items-center gap-1.5">
          {value.length > 0 ? (
            <button
              type="button"
              onClick={() => onChange([])}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted transition-colors hover:bg-down/10 hover:text-down"
            >
              <Trash2 className="h-3 w-3" /> 清空
            </button>
          ) : null}

          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button type="button" size="xs" variant="secondary">
                <Plus className="h-3.5 w-3.5" /> 添加币种
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-[332px] overflow-hidden p-0">
              {groupPresets.length > 0 ? (
                <div className="border-b border-line bg-elevated/35 px-2.5 py-2">
                  <div className="mb-1.5 flex items-center gap-1 text-[10.5px] font-medium text-muted">
                    <span>自选分组</span>
                    <HelpTip content="点击分组一键加入该分组内全部 USDT 永续合约，再次点击移除。" />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {groupPresets.map((g) => {
                      const total = g.syms.length;
                      const picked = g.syms.filter((s) => selectedSet.has(s)).length;
                      const allSelected = total > 0 && picked === total;
                      const btn = (
                        <button
                          key={g.id}
                          type="button"
                          disabled={total === 0}
                          onClick={() => toggleGroup(g.syms)}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition-colors disabled:cursor-not-allowed disabled:opacity-45",
                            allSelected
                              ? "border-accent/55 bg-accent/15 text-accent-soft"
                              : picked > 0
                                ? "border-accent/35 bg-control text-ink hover:bg-hover"
                                : "border-line bg-control text-muted hover:border-line-strong hover:text-ink"
                          )}
                        >
                          {allSelected ? <Check className="h-2.5 w-2.5 shrink-0" /> : null}
                          <span className="max-w-[110px] truncate">{g.name}</span>
                          <span className="num text-[10px] opacity-80">
                            {picked > 0 && !allSelected ? `${picked}/${total}` : total}
                          </span>
                        </button>
                      );
                      return total === 0 ? (
                        <Tooltip key={g.id} content="该分组暂无 USDT 永续合约">
                          <span className="inline-flex">{btn}</span>
                        </Tooltip>
                      ) : (
                        btn
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className="border-b border-line bg-elevated/25 p-2.5">
                <Input
                  size="sm"
                  prefix={<Search className="h-3.5 w-3.5" />}
                  clearable
                  onClear={() => setSearch("")}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索 USDT 永续合约，如 BTC、SOL…"
                />
              </div>

              <div className="max-h-[248px] space-y-0.5 overflow-y-auto p-1.5">
                {symbolsQuery.isLoading ? (
                  <div className="py-8 text-center text-xs text-muted">加载合约列表…</div>
                ) : filtered.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted">
                    无匹配 USDT 永续合约
                  </div>
                ) : (
                  filtered.map((item) => {
                    const checked = selectedSet.has(item.symbol);
                    return (
                      <button
                        key={item.symbol}
                        type="button"
                        onClick={() => toggleSymbol(item.symbol)}
                        className={cn(
                          "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs transition-colors hover:bg-hover",
                          checked && "bg-accent/15 text-ink"
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={cn(
                              "flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
                              checked
                                ? "border-accent bg-accent text-white"
                                : "border-line-strong bg-control"
                            )}
                          >
                            {checked ? <Check className="h-2.5 w-2.5" /> : null}
                          </span>
                          <span className="truncate font-mono font-medium">
                            {item.symbol}
                          </span>
                        </div>
                        <span className="num shrink-0 text-right text-[10.5px] text-muted">
                          {formatVolume(item.quoteVolume24h)}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      <div
        className={cn(
          "flex min-h-[46px] flex-wrap items-center gap-1.5 rounded-md border bg-control/75 p-2 transition-colors",
          tooFew ? "border-down/60" : "border-line"
        )}
      >
        {value.length === 0 ? (
          <span className="px-1 text-xs text-muted">
            请至少选择 {minCount} 个 USDT 永续合约
          </span>
        ) : (
          value.map((sym) => (
            <span
              key={sym}
              className="inline-flex items-center gap-1 rounded-md border border-line-strong/80 bg-elevated px-2 py-0.5 font-mono text-[11px] text-ink"
            >
              {sym.replace("USDT", "")}
              <button
                type="button"
                aria-label={`移除 ${sym}`}
                onClick={() => toggleSymbol(sym)}
                className="rounded text-muted transition-colors hover:text-down"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))
        )}
      </div>

      {tooFew ? (
        <div className="inline-flex items-center gap-1 text-[11px] text-down">
          <AlertTriangle className="h-3 w-3 shrink-0" />
          至少选择 {minCount} 个永续合约
        </div>
      ) : null}
    </div>
  );
}
