import { useMemo, useState } from "react";
import { Command } from "cmdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useLocation } from "react-router-dom";
import {
  Activity,
  BarChart3,
  BookOpen,
  Bot,
  FlaskConical,
  PauseCircle,
  Search,
  Settings,
  ShieldAlert,
  Star,
  ToggleLeft,
} from "lucide-react";
import { toast } from "sonner";
import { controlStrategy, fetchMarketSymbols } from "@/api/endpoints";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { switchMockMode } from "@/services/switchMockMode";
import { useAgentChatStore } from "@/stores/useAgentChatStore";
import { useMarketStore } from "@/stores/useMarketStore";
import { useOptimizerStore } from "@/stores/useOptimizerStore";
import { useSystemStore } from "@/stores/useSystemStore";
import { useWatchlistStore } from "@/stores/useWatchlistStore";
import { normalizeBinanceSymbol } from "@/utils/format";

function pairKey(market: string, symbol: string): string {
  return `${market}:${normalizeBinanceSymbol(symbol)}`;
}

export function CommandMenu() {
  const queryClient = useQueryClient();
  const open = useSystemStore((s) => s.commandMenuOpen);
  const setOpen = useSystemStore((s) => s.setCommandMenuOpen);
  const mockMode = useSystemStore((s) => s.mockMode);
  const setKillOpen = useSystemStore((s) => s.setKillSwitchModalOpen);
  const setSymbolPickerOpen = useSystemStore((s) => s.setSymbolPickerOpen);
  const setAgentOpen = useAgentChatStore((s) => s.setOpen);
  const groups = useWatchlistStore((s) => s.groups);
  const watchlist = useWatchlistStore((s) => s.items);
  const setActiveInstrument = useMarketStore((s) => s.setActiveInstrument);
  const navigate = useNavigate();
  const location = useLocation();
  const [search, setSearch] = useState("");

  const symbolsQuery = useQuery({
    queryKey: ["market-symbols", mockMode],
    queryFn: () => fetchMarketSymbols("all"),
    staleTime: 5 * 60_000,
    enabled: open,
  });

  const groupNamesByKey = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const g of groups) {
      for (const ref of g.items) {
        const key = pairKey(ref.market, ref.symbol);
        const list = map.get(key) ?? [];
        list.push(g.name);
        map.set(key, list);
      }
    }
    return map;
  }, [groups]);

  const favoriteKeys = useMemo(
    () => new Set(watchlist.map((i) => pairKey(i.market, i.symbol))),
    [watchlist]
  );

  const marketCatalog = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return (symbolsQuery.data ?? [])
      .filter((m) => {
        if (favoriteKeys.has(pairKey(m.market, m.symbol))) return false;
        if (!kw) return true;
        const mktText = m.market === "futures" ? "永续 futures" : "现货 spot";
        return (
          m.symbol.toLowerCase().includes(kw) ||
          m.baseAsset.toLowerCase().includes(kw) ||
          mktText.includes(kw)
        );
      })
      .slice(0, 80);
  }, [symbolsQuery.data, favoriteKeys, search]);

  const handleOpenChange = (next: boolean) => {
    if (!next) setSearch("");
    setOpen(next);
  };

  const run = (fn: () => void) => {
    fn();
    handleOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="p-0 overflow-hidden w-[min(92vw,560px)]">
        <DialogTitle className="sr-only">全局命令面板</DialogTitle>
        <DialogDescription className="sr-only">
          搜索交易对、分组、跳转页面或执行快捷指令
        </DialogDescription>
        <Command className="bg-panel text-ink">
          <div className="flex items-center gap-2 border-b border-line px-3 pr-10">
            <Search className="h-3.5 w-3.5 text-muted" />
            <Command.Input
              value={search}
              onValueChange={setSearch}
              placeholder="搜索交易对、分组、跳转页面或执行指令…"
              className="flex h-11 w-full bg-transparent text-sm text-ink outline-none placeholder:text-muted"
            />
          </div>
          <Command.List className="max-h-[440px] overflow-y-auto p-1.5 text-sm">
            <Command.Empty className="py-6 text-center text-muted">未找到匹配指令</Command.Empty>

            <Command.Group heading="自选交易对" className="text-xs text-muted px-2 py-1">
              {watchlist.map((item) => {
                const pk = pairKey(item.market, item.symbol);
                const gNames = groupNamesByKey.get(pk) ?? [];
                return (
                  <Command.Item
                    key={pk}
                    value={`自选 ${item.symbol} ${gNames.join(" ")}`}
                    onSelect={() =>
                      run(() => {
                        setActiveInstrument(item.symbol, item.market);
                        navigate("/terminal");
                      })
                    }
                    className="flex cursor-pointer items-center justify-between gap-2 rounded px-2.5 py-2 text-sm text-ink aria-selected:bg-hover"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <Star className="h-3.5 w-3.5 shrink-0 fill-warn text-warn" />
                      <span className="font-mono font-medium">{item.symbol}</span>
                      <span className="text-xs text-muted">
                        {item.market === "futures" ? "永续" : "现货"}
                      </span>
                    </span>
                    <span className="flex items-center gap-1 shrink-0">
                      {gNames.slice(0, 2).map((name) => (
                        <span
                          key={name}
                          className="rounded border border-line bg-elevated px-1.5 py-0 text-[10px] text-muted"
                        >
                          {name}
                        </span>
                      ))}
                      {gNames.length > 2 ? (
                        <span className="num text-[10px] text-muted">+{gNames.length - 2}</span>
                      ) : null}
                    </span>
                  </Command.Item>
                );
              })}
            </Command.Group>

            {marketCatalog.length > 0 ? (
              <Command.Group heading="全市场交易对" className="text-xs text-muted px-2 py-1">
                {marketCatalog.map((m) => (
                  <Command.Item
                    key={`mkt:${pairKey(m.market, m.symbol)}`}
                    value={`全市场 ${m.symbol} ${m.baseAsset} ${m.market === "futures" ? "永续 futures" : "现货 spot"}`}
                    onSelect={() =>
                      run(() => {
                        setActiveInstrument(m.symbol, m.market);
                        navigate("/terminal");
                      })
                    }
                    className="flex cursor-pointer items-center justify-between rounded px-2.5 py-1.5 text-sm text-ink aria-selected:bg-hover"
                  >
                    <span className="font-mono">{m.symbol}</span>
                    <span className="text-xs text-muted">
                      {m.market === "futures" ? "永续" : "现货"}
                    </span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            <Command.Group heading="页面导航" className="text-xs text-muted px-2 py-1">
              <Command.Item
                value="盘面 交易 终端 terminal"
                onSelect={() => run(() => navigate("/terminal"))}
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 aria-selected:bg-hover"
              >
                <Activity className="h-3.5 w-3.5 text-accent" /> 盘面终端
              </Command.Item>
              <Command.Item
                value="回测 复盘 backtest"
                onSelect={() => run(() => navigate("/backtest"))}
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 aria-selected:bg-hover"
              >
                <BarChart3 className="h-3.5 w-3.5 text-accent" /> 策略回测与复盘
              </Command.Item>
              <Command.Item
                value="优化 AI 防过拟合 盲测 optimizer"
                onSelect={() => run(() => navigate("/optimizer"))}
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 aria-selected:bg-hover"
              >
                <FlaskConical className="h-3.5 w-3.5 text-accent" /> AI 防过拟合优化中心
              </Command.Item>
              <Command.Item
                value="账本 成交 records ledger"
                onSelect={() => run(() => navigate("/records"))}
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 aria-selected:bg-hover"
              >
                <BookOpen className="h-3.5 w-3.5 text-accent" /> 账本与成交审计
              </Command.Item>
              <Command.Item
                value="设置 风控 api settings"
                onSelect={() => run(() => navigate("/settings"))}
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 aria-selected:bg-hover"
              >
                <Settings className="h-3.5 w-3.5 text-accent" /> 系统与风控设置
              </Command.Item>
            </Command.Group>

            <Command.Group heading="快捷指令" className="text-xs text-muted px-2 py-1">
              <Command.Item
                value="ai agent 对话 审计 答疑 参数 chat"
                onSelect={() =>
                  run(() => {
                    if (location.pathname.startsWith("/optimizer")) {
                      useOptimizerStore.getState().requestChatFocus();
                    } else {
                      setAgentOpen(true);
                    }
                  })
                }
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 aria-selected:bg-hover"
              >
                <Bot className="h-3.5 w-3.5 text-accent-soft" /> 打开 AI 量化审计助手 (Ctrl+J)
              </Command.Item>
              <Command.Item
                value="选币 自选 分组 管理 symbol picker"
                onSelect={() =>
                  run(() => {
                    navigate("/terminal");
                    setSymbolPickerOpen(true);
                  })
                }
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 aria-selected:bg-hover"
              >
                <Star className="h-3.5 w-3.5 text-warn" /> 打开选币与自选分组管理
              </Command.Item>
              <Command.Item
                value="mock 演示 切换 数据源"
                onSelect={() =>
                  run(() => {
                    const next = !mockMode;
                    switchMockMode(next, queryClient);
                    toast.info(next ? "已切换至本地 Mock 演示模式" : "已切换至真实后端模式");
                  })
                }
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 aria-selected:bg-hover"
              >
                <ToggleLeft className="h-3.5 w-3.5 text-warn" />
                {mockMode ? "关闭本地 Mock 模式（连接真实后端）" : "开启本地 Mock 演示模式"}
              </Command.Item>
              <Command.Item
                value="暂停 pause 停止策略"
                onSelect={() =>
                  run(() => {
                    void controlStrategy({ action: "PAUSE" })
                      .then(() => toast.info("已发送暂停全部策略指令"))
                      .catch((err: unknown) =>
                        toast.error(err instanceof Error ? err.message : "暂停策略失败")
                      );
                  })
                }
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 aria-selected:bg-hover"
              >
                <PauseCircle className="h-3.5 w-3.5 text-warn" /> 暂停全部自动策略
              </Command.Item>
              <Command.Item
                value="kill switch 熔断 一键全平"
                onSelect={() => run(() => setKillOpen(true))}
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 text-down aria-selected:bg-down/15"
              >
                <ShieldAlert className="h-3.5 w-3.5" /> 打开全局熔断（一键全平）
              </Command.Item>
            </Command.Group>
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
