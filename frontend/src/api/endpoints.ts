import Decimal from "decimal.js";
import { apiFetch, parseHttpErrorPayload, resolveApiUrl } from "./http";
import { tickerKey, useMarketStore } from "@/stores/useMarketStore";
import { useSystemStore } from "@/stores/useSystemStore";
import { useTradingStore } from "@/stores/useTradingStore";
import { useWatchlistStore } from "@/stores/useWatchlistStore";
import type {
  AgentChatContext,
  AgentChatMessage,
  AgentChatThread,
  AgentStreamEvent,
  ParamActionProposal,
} from "@/types/agent";
import type {
  BacktestConfig,
  BacktestHistoryItem,
  BacktestResult,
  BacktestStrategyMeta,
  MultiSymbolBacktestRequest,
  MultiSymbolBacktestResponse,
  SyncS2ArchiveResponse,
} from "@/types/backtest";
import type {
  ApplyDirectProfileRequest,
  ApplyDirectProfileResponse,
  DriftStatus,
  OptimizerMetaResponse,
  StrategyProfile,
} from "@/types/optimizer";
import type {
  RecordTab,
  RecordsListResponse,
  RecordsSummary,
  SettingsResponse,
  SettingsUpdateRequest,
  TestConnectionResponse,
  TestLlmResponse,
} from "@/types/ledger";
import type {
  HealthResponse,
  KLineBar,
  KLineInterval,
  MarketSymbolItem,
  MarketType,
  WatchlistGroup,
  WatchlistStateResponse,
} from "@/types/market";
import type {
  ClosePositionRequest,
  Order,
  OrderRequest,
  Position,
  StrategyControlRequest,
  TradingSnapshot,
  UpdateProtectionRequest,
} from "@/types/trading";
import {
  calcMargin,
  calcNotional,
  calcRoePct,
  calcUnrealizedPnl,
  sumDecimals,
  toDec,
} from "@/utils/math";

type MockDataModule = typeof import("./mock/mockData");

let mockModulePromise: Promise<MockDataModule> | null = null;

function loadMockData(): Promise<MockDataModule> {
  if (!mockModulePromise) {
    mockModulePromise = import("./mock/mockData");
  }
  return mockModulePromise;
}

function isMock(): boolean {
  return useSystemStore.getState().mockMode;
}

function pickSnapshotFromStore(overrides: Partial<TradingSnapshot> = {}): TradingSnapshot {
  const tr = useTradingStore.getState();
  const market = useMarketStore.getState();
  return {
    mode: tr.mode,
    balance: tr.balance,
    positions: tr.positions,
    openOrders: tr.openOrders,
    strategies: tr.strategies,
    killSwitchState: tr.killSwitchState,
    watchlist: useWatchlistStore.getState().items,
    activeSymbol: market.activeSymbol,
    activeMarket: market.activeMarket,
    serverTs: Date.now(),
    ...overrides,
  };
}

export async function fetchHealth(): Promise<HealthResponse> {
  if (isMock()) {
    return {
      status: "OK",
      mode: "PAPER",
      serverTs: Date.now(),
      binanceRttMs: 21,
      clockDriftMs: 8,
      wsSpot: "connected",
      wsFutures: "connected",
      wsPrivate: "idle",
      engineAlive: true,
      lastEngineHeartbeatTs: Date.now(),
    };
  }
  return apiFetch<HealthResponse>("/api/v1/system/health");
}

export async function fetchKlines(
  symbol: string,
  interval: KLineInterval,
  limit: number = 300,
  market: MarketType = "futures"
): Promise<KLineBar[]> {
  if (isMock()) {
    const mock = await loadMockData();
    return mock.generateMockKLines(symbol, interval, limit);
  }
  const qs = new URLSearchParams({
    symbol: symbol.replace("/", "").toUpperCase(),
    interval,
    limit: String(limit),
    market,
  });
  return apiFetch<KLineBar[]>(`/api/v1/market/klines?${qs.toString()}`);
}

export async function fetchMarketSymbols(
  market: "all" | MarketType = "all"
): Promise<MarketSymbolItem[]> {
  if (isMock()) {
    const mock = await loadMockData();
    return market === "all"
      ? mock.MOCK_MARKET_SYMBOLS
      : mock.MOCK_MARKET_SYMBOLS.filter((item) => item.market === market);
  }
  const qs = new URLSearchParams({ market });
  return apiFetch<MarketSymbolItem[]>(`/api/v1/market/symbols?${qs.toString()}`);
}

export async function fetchWatchlist(): Promise<WatchlistStateResponse> {
  if (isMock()) {
    const wl = useWatchlistStore.getState();
    return {
      items: wl.items,
      tags: [],
      groups: wl.groups,
      engineSynced: true,
      syncWarning: "",
    };
  }
  return apiFetch<WatchlistStateResponse>("/api/v1/watchlist");
}

export async function saveWatchlistGroups(
  groups: WatchlistGroup[]
): Promise<WatchlistStateResponse> {
  if (isMock()) {
    const wl = useWatchlistStore.getState();
    return {
      items: wl.items,
      tags: [],
      groups,
      engineSynced: true,
      syncWarning: "",
    };
  }
  return apiFetch<WatchlistStateResponse>("/api/v1/watchlist", {
    method: "PUT",
    body: JSON.stringify({ groups }),
  });
}

export async function fetchTradingSnapshot(): Promise<TradingSnapshot> {
  if (isMock()) {
    const mock = await loadMockData();
    return mock.createMockSnapshot();
  }
  return apiFetch<TradingSnapshot>("/api/v1/trading/snapshot");
}

export async function placeOrder(req: OrderRequest): Promise<Record<string, unknown>> {
  if (isMock()) {
    const tr = useTradingStore.getState();
    const market = useMarketStore.getState();
    const mock = await loadMockData();
    const now = Date.now();
    const normSym = req.symbol.replace("/", "").toUpperCase();
    const mkt: MarketType = req.market ?? market.activeMarket;
    const posSide: "LONG" | "SHORT" =
      req.side === "BUY" || req.side === "LONG" ? "LONG" : "SHORT";
    const fillPrice =
      market.tickers[tickerKey(mkt, normSym)]?.last ??
      mock.MOCK_MARKET_SYMBOLS.find((m) => m.symbol === normSym)?.lastPrice ??
      100;

    if (req.type === "LIMIT") {
      const orderId = `MOCK-ORD-${now}`;
      const newOrder: Order = {
        orderId,
        clientOrderId: req.clientOrderId,
        symbol: normSym,
        side: posSide,
        type: "LIMIT",
        price: req.price ?? fillPrice,
        quantity: req.quantity,
        filledQty: 0,
        status: "OPEN",
        reduceOnly: Boolean(req.reduceOnly),
        strategy: "manual",
        createdAtTs: now,
        updatedAtTs: now,
      };
      tr.applySnapshot(
        pickSnapshotFromStore({
          openOrders: [newOrder, ...tr.openOrders],
        })
      );
      tr.appendLog({
        id: `mock-ord-${now}`,
        ts: now,
        level: "ORDER",
        symbol: normSym,
        message: `[Mock] 限价挂单已创建: ${normSym} ${posSide} ${req.quantity} @ ${newOrder.price}`,
      });
      return { orderId, status: "OPEN" };
    }

    const leverage = Math.max(1, mock.getMockSettings().config.leverage || 3);
    const qtyDec = toDec(req.quantity);
    const pxDec = toDec(fillPrice);
    const existingIdx = tr.positions.findIndex(
      (p) => p.symbol === normSym && p.side === posSide
    );
    const nextPositions: Position[] = [...tr.positions];

    if (existingIdx >= 0) {
      const prev = nextPositions[existingIdx];
      const totalQty = toDec(prev.quantity).plus(qtyDec);
      const avgEntry = toDec(prev.entryPrice)
        .mul(prev.quantity)
        .plus(pxDec.mul(qtyDec))
        .div(totalQty);
      const notional = calcNotional(pxDec, totalQty);
      const margin = calcMargin(notional, prev.leverage);
      const upnl = calcUnrealizedPnl(posSide, avgEntry, pxDec, totalQty);
      nextPositions[existingIdx] = {
        ...prev,
        quantity: Number(totalQty.toFixed(6)),
        entryPrice: Number(avgEntry.toFixed(6)),
        markPrice: fillPrice,
        notional: Number(notional.toFixed(2)),
        margin: Number(margin.toFixed(2)),
        unrealizedPnl: Number(upnl.toFixed(2)),
        roePct: Number(calcRoePct(upnl, margin).toFixed(2)),
        stopLoss: req.slPrice !== undefined ? req.slPrice : prev.stopLoss,
        takeProfit: req.tpPrice !== undefined ? req.tpPrice : prev.takeProfit,
      };
    } else {
      const notional = calcNotional(pxDec, qtyDec);
      const margin = calcMargin(notional, leverage);
      const liqFactor = posSide === "LONG" ? 1 - 0.9 / leverage : 1 + 0.9 / leverage;
      nextPositions.push({
        symbol: normSym,
        side: posSide,
        leverage,
        quantity: Number(qtyDec.toFixed(6)),
        entryPrice: fillPrice,
        markPrice: fillPrice,
        liquidationPrice: Number(Decimal.max(0, pxDec.mul(liqFactor)).toFixed(6)),
        margin: Number(margin.toFixed(2)),
        notional: Number(notional.toFixed(2)),
        unrealizedPnl: 0,
        roePct: 0,
        stopLoss: req.slPrice ?? null,
        takeProfit: req.tpPrice ?? null,
        strategy: "manual",
        openedAtTs: now,
      });
    }

    const usedMargin = sumDecimals(nextPositions.map((p) => p.margin));
    const totalUpnl = sumDecimals(nextPositions.map((p) => p.unrealizedPnl));
    const wallet = toDec(tr.balance.walletBalance);
    const available = Decimal.max(0, wallet.minus(usedMargin));
    const totalEquity = wallet.plus(totalUpnl);

    tr.applySnapshot(
      pickSnapshotFromStore({
        positions: nextPositions,
        balance: {
          ...tr.balance,
          usedMargin: Number(usedMargin.toFixed(2)),
          availableBalance: Number(available.toFixed(2)),
          unrealizedPnl: Number(totalUpnl.toFixed(2)),
          totalEquity: Number(totalEquity.toFixed(2)),
        },
      })
    );
    tr.appendLog({
      id: `mock-ord-${now}`,
      ts: now,
      level: "ORDER",
      symbol: normSym,
      message: `[Mock] 市价单已成交: ${normSym} ${posSide} 数量 ${req.quantity} @ ${fillPrice}`,
    });
    return { orderId: `MOCK-${now}`, status: "FILLED" };
  }
  return apiFetch<Record<string, unknown>>("/api/v1/trading/orders", {
    method: "POST",
    body: JSON.stringify(req),
  });
}

export async function cancelOrder(orderId: string, symbol: string): Promise<Record<string, unknown>> {
  if (isMock()) {
    const tr = useTradingStore.getState();
    tr.applySnapshot(
      pickSnapshotFromStore({
        openOrders: tr.openOrders.filter((o) => o.orderId !== orderId),
      })
    );
    return { ok: true };
  }
  const qs = new URLSearchParams({ symbol });
  return apiFetch<Record<string, unknown>>(
    `/api/v1/trading/orders/${encodeURIComponent(orderId)}?${qs.toString()}`,
    { method: "DELETE" }
  );
}

export async function cancelAllOrders(symbol?: string): Promise<Record<string, unknown>> {
  if (isMock()) {
    const tr = useTradingStore.getState();
    const normSym = symbol ? symbol.replace("/", "").toUpperCase() : undefined;
    const nextOrders = normSym
      ? tr.openOrders.filter((o) => o.symbol !== normSym)
      : [];
    const canceled = tr.openOrders.length - nextOrders.length;
    tr.applySnapshot(
      pickSnapshotFromStore({
        openOrders: nextOrders,
      })
    );
    return { canceled };
  }
  const qs = symbol ? `?symbol=${encodeURIComponent(symbol)}` : "";
  return apiFetch<Record<string, unknown>>(`/api/v1/trading/orders${qs}`, { method: "DELETE" });
}

export async function closePosition(req: ClosePositionRequest): Promise<Record<string, unknown>> {
  if (isMock()) {
    const tr = useTradingStore.getState();
    const normSym = req.symbol ? req.symbol.replace("/", "").toUpperCase() : undefined;
    const nextPositions = req.closeAll
      ? []
      : tr.positions.filter((p) => {
          if (normSym && p.symbol !== normSym) return true;
          if (req.side && p.side !== req.side) return true;
          return false;
        });
    const usedMargin = sumDecimals(nextPositions.map((p) => p.margin));
    const totalUpnl = sumDecimals(nextPositions.map((p) => p.unrealizedPnl));
    const wallet = toDec(tr.balance.walletBalance);
    const available = Decimal.max(0, wallet.minus(usedMargin));
    const totalEquity = wallet.plus(totalUpnl);

    tr.applySnapshot(
      pickSnapshotFromStore({
        positions: nextPositions,
        balance: {
          ...tr.balance,
          usedMargin: Number(usedMargin.toFixed(2)),
          availableBalance: Number(available.toFixed(2)),
          unrealizedPnl: Number(totalUpnl.toFixed(2)),
          totalEquity: Number(totalEquity.toFixed(2)),
        },
      })
    );
    return { ok: true };
  }
  return apiFetch<Record<string, unknown>>("/api/v1/trading/positions/close", {
    method: "POST",
    body: JSON.stringify(req),
  });
}

export async function updatePositionProtection(
  req: UpdateProtectionRequest
): Promise<Record<string, unknown>> {
  if (isMock()) {
    const tr = useTradingStore.getState();
    const normSym = req.symbol.replace("/", "").toUpperCase();
    const nextPositions = tr.positions.map((p) => {
      if (p.symbol !== normSym || p.side !== req.side) return p;
      return {
        ...p,
        stopLoss:
          req.stopLoss !== undefined
            ? req.stopLoss && req.stopLoss > 0
              ? req.stopLoss
              : null
            : p.stopLoss,
        takeProfit:
          req.takeProfit !== undefined
            ? req.takeProfit && req.takeProfit > 0
              ? req.takeProfit
              : null
            : p.takeProfit,
      };
    });
    tr.applySnapshot(
      pickSnapshotFromStore({
        positions: nextPositions,
      })
    );
    tr.appendLog({
      id: `mock-tpsl-${Date.now()}`,
      ts: Date.now(),
      level: "ORDER",
      symbol: normSym,
      message: `[Mock] 已更新 ${normSym} ${req.side} 止损/止盈: SL=${req.stopLoss ?? "--"} TP=${req.takeProfit ?? "--"}`,
    });
    return { ok: true };
  }
  return apiFetch<Record<string, unknown>>("/api/v1/trading/positions/protection", {
    method: "POST",
    body: JSON.stringify(req),
  });
}

export async function controlStrategy(req: StrategyControlRequest): Promise<TradingSnapshot> {
  if (isMock()) {
    const tr = useTradingStore.getState();
    const nextStrats = tr.strategies.map((s) => {
      if (req.strategyId && s.id !== req.strategyId) return s;
      if (req.action === "START") return { ...s, enabled: true, running: true };
      if (req.action === "PAUSE" || req.action === "KILL_ALL") {
        return { ...s, enabled: false, running: false };
      }
      return s;
    });
    const nextSnap = pickSnapshotFromStore({
      positions: req.action === "KILL_ALL" ? [] : tr.positions,
      openOrders: req.action === "KILL_ALL" ? [] : tr.openOrders,
      strategies: nextStrats,
      killSwitchState:
        req.action === "KILL_ALL"
          ? { ...tr.killSwitchState, systemHalted: true, haltReason: "人工触发 Mock Kill Switch" }
          : req.action === "RESUME_HALT"
            ? {
                ...tr.killSwitchState,
                systemHalted: false,
                dailyBreakerActive: false,
                haltReason: "",
              }
            : tr.killSwitchState,
    });
    tr.applySnapshot(nextSnap);
    return nextSnap;
  }
  return apiFetch<TradingSnapshot>("/api/v1/strategy/control", {
    method: "POST",
    body: JSON.stringify(req),
  });
}

export async function fetchBacktestStrategies(): Promise<BacktestStrategyMeta[]> {
  if (isMock()) {
    const mock = await loadMockData();
    return mock.MOCK_STRATEGIES;
  }
  return apiFetch<BacktestStrategyMeta[]>("/api/v1/backtest/strategies");
}

export async function runBacktest(req: Partial<BacktestConfig>): Promise<BacktestResult> {
  if (isMock()) {
    const effectiveMarket: MarketType =
      req.strategy === "s2_oi_funding" ? "futures" : (req.market ?? "futures");
    const normSym = String(req.symbol ?? "").replace("/", "").toUpperCase();
    const wlItems = useWatchlistStore.getState().items;
    const allowed = wlItems.some(
      (item) =>
        item.symbol.replace("/", "").toUpperCase() === normSym &&
        item.market === effectiveMarket
    );
    if (!allowed) {
      const mktLabel = effectiveMarket === "futures" ? "永续" : "现货";
      throw new Error(`${normSym} (${mktLabel}) 不在自选列表中，请先将其加入自选`);
    }
    const mock = await loadMockData();
    await new Promise((r) => window.setTimeout(r, 350));
    const res = mock.generateMockBacktestResult(req);
    mock.saveMockBacktestResult(res);
    return res;
  }
  return apiFetch<BacktestResult>(
    "/api/v1/backtest/run",
    { method: "POST", body: JSON.stringify(req) },
    120_000
  );
}

export async function runMultiSymbolBacktest(
  req: MultiSymbolBacktestRequest
): Promise<MultiSymbolBacktestResponse> {
  if (isMock()) {
    await new Promise((r) => window.setTimeout(r, 400));
    const items = req.symbols.map((sym, idx) => {
      const ret = Number((((idx % 3 === 0 ? 12.4 : idx % 2 === 0 ? -4.2 : 6.8) - idx * 0.7)).toFixed(2));
      return {
        symbol: sym.replace("/", "").toUpperCase(),
        ok: true,
        totalReturnPct: ret,
        buyAndHoldPct: Number((ret * 0.65 - 2).toFixed(2)),
        maxDrawdownPct: Number((8.5 + (idx % 4) * 3.1).toFixed(2)),
        winRatePct: Number((42 + (idx % 5) * 4.5).toFixed(1)),
        profitFactor: Number((ret > 0 ? 1.25 + idx * 0.08 : 0.85).toFixed(2)),
        tradeCount: 18 + idx * 3,
      };
    });
    items.sort((a, b) => (b.totalReturnPct ?? 0) - (a.totalReturnPct ?? 0));
    const cnt = items.length || 1;
    return {
      strategy: req.strategy,
      market: req.market,
      timeframe: req.timeframe,
      days: req.days,
      initialUsdt: req.initialUsdt,
      items,
      summary: {
        symbolCount: items.length,
        profitableCount: items.filter((i) => (i.totalReturnPct ?? 0) > 0).length,
        avgReturnPct: Number((items.reduce((s, i) => s + (i.totalReturnPct ?? 0), 0) / cnt).toFixed(2)),
        avgMaxDrawdownPct: Number((items.reduce((s, i) => s + (i.maxDrawdownPct ?? 0), 0) / cnt).toFixed(2)),
        avgWinRatePct: Number((items.reduce((s, i) => s + (i.winRatePct ?? 0), 0) / cnt).toFixed(1)),
        totalTrades: items.reduce((s, i) => s + (i.tradeCount ?? 0), 0),
      },
    };
  }
  return apiFetch<MultiSymbolBacktestResponse>(
    "/api/v1/backtest/multi-eval",
    { method: "POST", body: JSON.stringify(req) },
    180_000
  );
}

export async function cancelBacktest(jobId: string): Promise<{ canceled: boolean }> {
  if (isMock()) return { canceled: true };
  return apiFetch<{ canceled: boolean }>(`/api/v1/backtest/cancel/${encodeURIComponent(jobId)}`, {
    method: "POST",
  });
}

export async function fetchBacktestHistory(): Promise<BacktestHistoryItem[]> {
  if (isMock()) {
    const mock = await loadMockData();
    return mock.getMockBacktestHistory();
  }
  return apiFetch<BacktestHistoryItem[]>("/api/v1/backtest/history");
}

export async function fetchBacktestDetail(runId: string): Promise<BacktestResult> {
  if (isMock()) {
    const mock = await loadMockData();
    return mock.getMockBacktestDetail(runId);
  }
  return apiFetch<BacktestResult>(`/api/v1/backtest/history/${encodeURIComponent(runId)}`);
}

export async function deleteBacktestHistory(
  runId: string
): Promise<{ deleted: boolean; runId: string }> {
  if (isMock()) {
    const mock = await loadMockData();
    mock.deleteMockBacktestRun(runId);
    return { deleted: true, runId };
  }
  return apiFetch<{ deleted: boolean; runId: string }>(
    `/api/v1/backtest/history/${encodeURIComponent(runId)}`,
    { method: "DELETE" }
  );
}

export async function syncS2Archive(
  symbol: string,
  days: number
): Promise<SyncS2ArchiveResponse> {
  if (isMock()) {
    await new Promise((r) => window.setTimeout(r, 350));
    return {
      symbol: symbol.replace("/", "").toUpperCase(),
      days,
      oiRowsAdded: days * 288,
      ratioRowsAdded: days * 288,
    };
  }
  return apiFetch<SyncS2ArchiveResponse>(
    "/api/v1/market/sync-s2-archive",
    {
      method: "POST",
      body: JSON.stringify({ symbol, days }),
    },
    180_000
  );
}

export async function fetchRecordsSummary(): Promise<RecordsSummary> {
  if (isMock()) {
    const mock = await loadMockData();
    return mock.getMockRecordsSummary();
  }
  return apiFetch<RecordsSummary>("/api/v1/records/summary");
}

export async function fetchRecordsList(params: {
  tab: RecordTab;
  symbol?: string;
  side?: string;
  strategy?: string;
  startTs?: number;
  endTs?: number;
  q?: string;
  page?: number;
  pageSize?: number;
}): Promise<RecordsListResponse> {
  if (isMock()) {
    const mock = await loadMockData();
    return mock.getMockRecordsList(params);
  }
  const qs = new URLSearchParams({ tab: params.tab });
  if (params.symbol) qs.set("symbol", params.symbol);
  if (params.side) qs.set("side", params.side);
  if (params.strategy) qs.set("strategy", params.strategy);
  if (params.startTs) qs.set("startTs", String(params.startTs));
  if (params.endTs) qs.set("endTs", String(params.endTs));
  if (params.q) qs.set("q", params.q);
  qs.set("page", String(params.page ?? 1));
  qs.set("pageSize", String(params.pageSize ?? 200));
  return apiFetch<RecordsListResponse>(`/api/v1/records/list?${qs.toString()}`);
}

export async function fetchSettings(): Promise<SettingsResponse> {
  if (isMock()) {
    const mock = await loadMockData();
    return mock.getMockSettings();
  }
  return apiFetch<SettingsResponse>("/api/v1/settings");
}

export async function updateSettings(req: SettingsUpdateRequest): Promise<SettingsResponse> {
  if (isMock()) {
    const mock = await loadMockData();
    return mock.updateMockSettings(req);
  }
  return apiFetch<SettingsResponse>("/api/v1/settings", {
    method: "PUT",
    body: JSON.stringify(req),
  });
}

export async function testConnection(): Promise<TestConnectionResponse> {
  if (isMock()) {
    const mock = await loadMockData();
    const proxy = mock.getMockSettings().proxy;
    return {
      ok: true,
      proxy,
      binanceRttMs: 24,
      clockDriftMs: 6,
      apiAuthOk: true,
      webhookOk: true,
      messages: ["Mock 模式：所有连通性检查模拟通过"],
    };
  }
  return apiFetch<TestConnectionResponse>("/api/v1/settings/test-connection", { method: "POST" });
}

export async function testLlmConnection(): Promise<TestLlmResponse> {
  if (isMock()) {
    return {
      ok: true,
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
      rttMs: 185,
      message: "Mock 模式：DeepSeek 模型响应模拟通过",
    };
  }
  return apiFetch<TestLlmResponse>("/api/v1/settings/test-llm", { method: "POST" }, 25_000);
}

let mockProfiles: StrategyProfile[] = [];

export async function fetchOptimizerMeta(): Promise<OptimizerMetaResponse> {
  if (isMock()) {
    const activeS1 = mockProfiles.find(
      (p) => p.strategy === "s1_donchian" && p.status === "ACTIVE"
    );
    const activeS2 = mockProfiles.find(
      (p) => p.strategy === "s2_oi_funding" && p.status === "ACTIVE"
    );
    return {
      mode: "PAPER",
      strategiesEnabled: {
        s1_donchian: true,
        s2a_squeeze_long: true,
        s2b_exhaustion_short: true,
      },
      runtimeRiskConfig: {
        leverage: 3,
        riskPerTradePct: 2,
        maxNotionalEquityRatio: 0.8,
        maxConcurrentPositions: 3,
        dailyMaxLossPct: 6,
        maxDrawdownPct: 20,
        feeRate: 0.0005,
        slippageRate: 0.0005,
      },
      activeS1ProfileId: activeS1?.profileId ?? "",
      activeS1ProfileStatus: activeS1 ? "ACTIVE" : "DEFAULT",
      activeS1Params: activeS1?.params ?? {},
      activeS2ProfileId: activeS2?.profileId ?? "",
      activeS2ProfileStatus: activeS2 ? "ACTIVE" : "DEFAULT",
      activeS2Params: activeS2?.params ?? {},
      defaultPool: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT"],
    };
  }
  return apiFetch<OptimizerMetaResponse>("/api/v1/optimizer/meta");
}

export async function fetchStrategyProfiles(): Promise<StrategyProfile[]> {
  if (isMock()) {
    return [...mockProfiles].sort((a, b) => b.createdAtTs - a.createdAtTs);
  }
  return apiFetch<StrategyProfile[]>("/api/v1/optimizer/profiles");
}

export async function activateStrategyProfile(
  profileId: string
): Promise<{ profile: StrategyProfile; engineSynced: boolean; syncWarning: string }> {
  if (isMock()) {
    const target = mockProfiles.find((p) => p.profileId === profileId);
    if (!target) throw new Error("方案不存在");
    mockProfiles = mockProfiles.map((p) =>
      p.strategy === target.strategy
        ? {
            ...p,
            status: p.profileId === profileId ? "ACTIVE" : "CANDIDATE",
            activatedAtTs: p.profileId === profileId ? Date.now() : p.activatedAtTs,
          }
        : p
    );
    const updated = mockProfiles.find((p) => p.profileId === profileId) as StrategyProfile;
    const mockData = await loadMockData();
    mockData.updateMockSettings({
      config:
        updated.strategy === "s2_oi_funding"
          ? { active_s2_profile_id: profileId }
          : { active_s1_profile_id: profileId },
    });
    return { profile: updated, engineSynced: true, syncWarning: "" };
  }
  return apiFetch<{ profile: StrategyProfile; engineSynced: boolean; syncWarning: string }>(
    `/api/v1/optimizer/profiles/${encodeURIComponent(profileId)}/activate`,
    { method: "POST" }
  );
}

export async function applyDirectStrategyProfile(
  req: ApplyDirectProfileRequest
): Promise<ApplyDirectProfileResponse> {
  if (isMock()) {
    const mockId = `mock_${req.strategy}_${Date.now()}`;
    const shouldActivate = req.activateNow !== false;
    const created: StrategyProfile = {
      profileId: mockId,
      strategy: req.strategy,
      version: 1,
      status: shouldActivate ? "ACTIVE" : "CANDIDATE",
      integrityOk: true,
      sessionId: req.sessionId ?? "",
      trialId: req.trialId ?? "",
      datasetFingerprint: `direct_${req.source}`,
      params: req.params,
      oosBaseline: {
        timeframe: req.timeframe,
        expectancyR: 0.15,
        stdR: 1.2,
        profitFactor: Number(req.metrics?.profitFactor ?? 1.2),
        winRatePct: Number(req.metrics?.winRatePct ?? 42),
        maxConsecutiveLosses: Number(req.metrics?.maxConsecutiveLosses ?? 5),
        oosMaxDrawdownPct: Number(req.metrics?.maxDrawdownPct ?? 0),
        assumedSlippageRate: 0.0005,
      },
      holdoutSummary: {
        name: req.name || req.note,
        source: req.source,
        note: req.note,
        metrics: (req.metrics ?? {}) as StrategyProfile["holdoutSummary"] extends {
          metrics: infer M;
        }
          ? M
          : never,
        stress: {},
      },
      sha256: "mock-hmac",
      createdAtTs: Date.now(),
      activatedAtTs: shouldActivate ? Date.now() : null,
    };
    mockProfiles = [
      created,
      ...mockProfiles.map((p) =>
        shouldActivate && p.strategy === req.strategy ? { ...p, status: "CANDIDATE" } : p
      ),
    ];
    return {
      profile: created,
      engineSynced: true,
      syncWarning: "",
      mode: "PAPER",
      activated: shouldActivate,
    };
  }
  return apiFetch<ApplyDirectProfileResponse>("/api/v1/optimizer/profiles/apply-direct", {
    method: "POST",
    body: JSON.stringify(req),
  });
}

export async function deleteStrategyProfile(
  profileId: string
): Promise<{ deleted: boolean; profileId: string }> {
  if (isMock()) {
    mockProfiles = mockProfiles.filter(
      (p) => !(p.profileId === profileId && p.status !== "ACTIVE")
    );
    return { deleted: true, profileId };
  }
  return apiFetch<{ deleted: boolean; profileId: string }>(
    `/api/v1/optimizer/profiles/${encodeURIComponent(profileId)}`,
    { method: "DELETE" }
  );
}

export async function fetchDriftStatus(): Promise<DriftStatus> {
  if (isMock()) {
    return {
      level: "NORMAL",
      riskScale: 1,
      strategy: "s1_donchian",
      mode: "PAPER",
      triggers: [],
      metrics: { tradeCount: 0, consecLosses: 0, stratDdPct: 0 },
      baseline: { expectancyR: 0.15, stdR: 1.2, profitFactor: 1.2 },
      updatedAtTs: Date.now(),
    };
  }
  return apiFetch<DriftStatus>("/api/v1/optimizer/drift");
}

export async function resetDriftStatus(): Promise<DriftStatus> {
  if (isMock()) {
    return fetchDriftStatus();
  }
  return apiFetch<DriftStatus>("/api/v1/optimizer/drift/reset", { method: "POST" });
}

let mockAgentSeq = 1;
const mockAgentThreads: AgentChatThread[] = [];
const mockAgentMessages = new Map<string, AgentChatMessage[]>();

export async function fetchAgentThreads(): Promise<AgentChatThread[]> {
  if (isMock()) {
    return [...mockAgentThreads].sort((a, b) => b.updatedAtTs - a.updatedAtTs);
  }
  return apiFetch<AgentChatThread[]>("/api/v1/agent/threads");
}

export async function createAgentThread(
  title: string = "新调参对话",
  context: AgentChatContext = {}
): Promise<AgentChatThread> {
  if (isMock()) {
    const now = Date.now();
    const t: AgentChatThread = {
      threadId: `mock_chat_${now}`,
      title,
      context: context as Record<string, unknown>,
      createdAtTs: now,
      updatedAtTs: now,
    };
    mockAgentThreads.unshift(t);
    mockAgentMessages.set(t.threadId, []);
    return t;
  }
  return apiFetch<AgentChatThread>("/api/v1/agent/threads", {
    method: "POST",
    body: JSON.stringify({ title, context }),
  });
}

export async function fetchAgentMessages(threadId: string): Promise<AgentChatMessage[]> {
  if (isMock()) {
    return [...(mockAgentMessages.get(threadId) ?? [])];
  }
  return apiFetch<AgentChatMessage[]>(
    `/api/v1/agent/threads/${encodeURIComponent(threadId)}/messages`
  );
}

export async function deleteAgentThread(threadId: string): Promise<{ deleted: boolean }> {
  if (isMock()) {
    const idx = mockAgentThreads.findIndex((t) => t.threadId === threadId);
    if (idx >= 0) mockAgentThreads.splice(idx, 1);
    mockAgentMessages.delete(threadId);
    return { deleted: idx >= 0 };
  }
  return apiFetch<{ deleted: boolean }>(
    `/api/v1/agent/threads/${encodeURIComponent(threadId)}`,
    { method: "DELETE" }
  );
}

export async function streamAgentChatMessage(
  req: {
    threadId?: string | null;
    message: string;
    context?: AgentChatContext;
  },
  options: {
    onEvent: (evt: AgentStreamEvent) => void;
    signal?: AbortSignal;
  }
): Promise<{ receivedDone: boolean }> {
  const { onEvent, signal } = options;

  if (isMock()) {
    const wait = (ms: number) =>
      new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          reject(new DOMException("Aborted", "AbortError"));
          return;
        }
        const timer = window.setTimeout(resolve, ms);
        signal?.addEventListener(
          "abort",
          () => {
            window.clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
          },
          { once: true }
        );
      });

    let tid = req.threadId ?? "";
    if (!tid || !mockAgentMessages.has(tid)) {
      const created = await createAgentThread(req.message.slice(0, 20), req.context);
      tid = created.threadId;
    }
    const now = Date.now();
    const userMsg: AgentChatMessage = {
      id: mockAgentSeq++,
      threadId: tid,
      role: "user",
      content: req.message,
      toolCalls: [],
      model: "",
      createdAtTs: now,
    };
    const list = [...(mockAgentMessages.get(tid) ?? []), userMsg];
    mockAgentMessages.set(tid, list);
    const thread = mockAgentThreads.find((t) => t.threadId === tid);
    if (thread) thread.updatedAtTs = now;

    onEvent({ event: "meta", data: { threadId: tid, userMessage: userMsg, model: "mock-deepseek-chat" } });

    const wb = (req.context?.workbench ?? {}) as Record<string, unknown>;
    const strategy = String(wb.strategy ?? "s1_donchian");
    const symbol = String(wb.symbol ?? "ETHUSDT");
    const timeframe = String(wb.timeframe ?? (strategy === "s2_oi_funding" ? "15m" : "1h"));
    const days = Number(wb.days ?? 30);

    const call1 = `mock_call_${now}_1`;
    onEvent({ event: "tool_start", data: { callId: call1, tool: "run_backtest_batch", args: {} } });
    await wait(240);
    onEvent({ event: "tool_end", data: { callId: call1, tool: "run_backtest_batch", args: {}, resultBytes: 912 } });

    const paramAction: ParamActionProposal = {
      actionId: `act_mock_${now}`,
      title: "演示 · 放宽追踪止盈提升盈利",
      rationale: "当前处于离线演示模式，此卡片用于预览「主图预览」和「启用到模拟盘」流程。",
      strategy,
      symbol,
      market: "futures",
      timeframe,
      days,
      params:
        strategy === "s2_oi_funding"
          ? { s2a_trailing_callback_pct: 2.2, s2a_sl_atr_mult: 1.8 }
          : { dc_entry_period: 24, adx_threshold: 22, trailing_atr_mult: 3.0 },
      paramDiffs:
        strategy === "s2_oi_funding"
          ? [
              { param: "s2a_trailing_callback_pct", label: "2A 追踪回撤%", currentVal: 1.8, newVal: 2.2 },
              { param: "s2a_sl_atr_mult", label: "2A 止损倍数", currentVal: 1.5, newVal: 1.8 },
            ]
          : [
              { param: "dc_entry_period", label: "突破入场周期", currentVal: 20, newVal: 24 },
              { param: "adx_threshold", label: "趋势强弱门槛", currentVal: 20, newVal: 22 },
              { param: "trailing_atr_mult", label: "追踪止盈倍数", currentVal: 2.5, newVal: 3.0 },
            ],
      metrics: {
        totalReturnPct: 14.6,
        maxDrawdownPct: 9.8,
        profitFactor: 1.48,
        winRatePct: 46.2,
        tradeCount: 28,
      },
      splitValidation:
        days >= 10
          ? {
              enabled: true,
              trainDays: Math.max(6, Math.floor((days * 60) / 100)),
              examDays: days - Math.max(6, Math.floor((days * 60) / 100)),
              trainMetrics: {
                totalReturnPct: 14.6,
                maxDrawdownPct: 9.8,
                profitFactor: 1.48,
                winRatePct: 46.2,
                tradeCount: 19,
              },
              examMetrics: {
                totalReturnPct: 5.8,
                maxDrawdownPct: 4.3,
                profitFactor: 1.32,
                winRatePct: 44.4,
                tradeCount: 9,
              },
            }
          : null,
      createdAtTs: now,
    };
    onEvent({ event: "param_action", data: { paramAction } });

    const content = `### 结论\n当前为离线演示模式，练习期收益 **+14.6%**，近 40% 未见行情考卷收益 **+5.8%**（回撤 **4.3%**），整体表现平稳。\n\n### 改动方案\n- 按下方卡片微调已解锁的趋势与止盈参数。\n\n### 为什么这样改\n稍微放宽追踪止盈回撤空间、抬高入场强弱门槛，可以少吃震荡里的来回止损，让大行情多跑一段。`;
    let acc = "";
    for (let i = 0; i < content.length; i += 14) {
      await wait(20);
      const chunk = content.slice(i, i + 14);
      acc += chunk;
      onEvent({ event: "delta", data: { text: chunk } });
    }

    const asstMsg: AgentChatMessage = {
      id: mockAgentSeq++,
      threadId: tid,
      role: "assistant",
      content: acc,
      toolCalls: [{ tool: "run_backtest_batch", args: {}, resultBytes: 912 }],
      metadata: { paramActions: [paramAction] },
      model: "mock-deepseek-chat",
      createdAtTs: Date.now(),
    };
    mockAgentMessages.set(tid, [...(mockAgentMessages.get(tid) ?? []), asstMsg]);
    if (thread) thread.updatedAtTs = asstMsg.createdAtTs;
    onEvent({ event: "done", data: { threadId: tid, assistantMessage: asstMsg } });
    return { receivedDone: true };
  }

  const resp = await fetch(resolveApiUrl("/api/v1/agent/chat/stream"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify(req),
    signal,
  });

  if (!resp.ok || !resp.body) {
    const errText = await resp.text().catch(() => "");
    const { message } = parseHttpErrorPayload(resp.status, resp.statusText, errText);
    throw new Error(message || `SSE 连接失败 (HTTP ${resp.status})`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let receivedDone = false;

  const dispatchBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    let evtName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) evtName = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) return;
    try {
      const data = JSON.parse(dataLines.join("\n"));
      if (evtName === "done") receivedDone = true;
      onEvent({ event: evtName, data } as AgentStreamEvent);
    } catch {
      // 忽略损坏的单个 SSE 帧
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() ?? "";
      for (const part of parts) {
        if (part.trim()) dispatchBlock(part);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) dispatchBlock(buffer);
    return { receivedDone };
  } finally {
    reader.releaseLock();
  }
}
