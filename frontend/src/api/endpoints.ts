import Decimal from "decimal.js";
import { apiFetch, parseHttpErrorPayload, resolveApiUrl } from "./http";
import { tickerKey, useMarketStore } from "@/stores/useMarketStore";
import { useSystemStore } from "@/stores/useSystemStore";
import { useTradingStore } from "@/stores/useTradingStore";
import { useWatchlistStore } from "@/stores/useWatchlistStore";
import type {
  AgentChatContext,
  AgentChatMessage,
  AgentChatReply,
  AgentChatThread,
  AgentStreamEvent,
  OptimizerProposal,
} from "@/types/agent";
import type {
  BacktestConfig,
  BacktestHistoryItem,
  BacktestResult,
  BacktestStrategyMeta,
  SyncS2ArchiveResponse,
} from "@/types/backtest";
import type {
  CreateOptimizerSessionRequest,
  DriftStatus,
  OptimizerMetaResponse,
  OptimizerSessionDetail,
  OptimizerSessionSummary,
  StrategyProfile,
  UnsealHoldoutResponse,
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

type MockOptimizerModule = typeof import("./mock/mockOptimizerData");
let mockOptModulePromise: Promise<MockOptimizerModule> | null = null;
function loadMockOptimizer(): Promise<MockOptimizerModule> {
  if (!mockOptModulePromise) {
    mockOptModulePromise = import("./mock/mockOptimizerData");
  }
  return mockOptModulePromise;
}

export async function fetchOptimizerMeta(): Promise<OptimizerMetaResponse> {
  if (isMock()) {
    const mock = await loadMockOptimizer();
    return mock.getMockOptimizerMeta();
  }
  return apiFetch<OptimizerMetaResponse>("/api/v1/optimizer/meta");
}

export async function startOptimizerSession(
  req: CreateOptimizerSessionRequest
): Promise<{ sessionId: string; status: string }> {
  if (isMock()) {
    const mock = await loadMockOptimizer();
    const res = mock.createMockOptimizerSession(req);
    if (req.threadId && mockAgentMessages.has(req.threadId)) {
      const list = mockAgentMessages.get(req.threadId) ?? [];
      list.push({
        id: mockAgentSeq++,
        threadId: req.threadId,
        role: "system_card",
        content: `已启动优化会话 ${res.sessionId}`,
        toolCalls: [],
        metadata: { cardType: "session_launched", sessionId: res.sessionId },
        model: "",
        createdAtTs: Date.now(),
      });
      mockAgentMessages.set(req.threadId, list);
      const t = mockAgentThreads.find((x) => x.threadId === req.threadId);
      if (t) {
        t.context = { ...t.context, activeSessionId: res.sessionId };
        t.updatedAtTs = Date.now();
      }
    }
    return res;
  }
  return apiFetch<{ sessionId: string; status: string }>("/api/v1/optimizer/sessions", {
    method: "POST",
    body: JSON.stringify(req),
  });
}

export async function fetchOptimizerSessions(): Promise<OptimizerSessionSummary[]> {
  if (isMock()) {
    const mock = await loadMockOptimizer();
    return mock.getMockOptimizerSessions();
  }
  return apiFetch<OptimizerSessionSummary[]>("/api/v1/optimizer/sessions");
}

export async function fetchOptimizerSessionDetail(
  sessionId: string
): Promise<OptimizerSessionDetail> {
  if (isMock()) {
    const mock = await loadMockOptimizer();
    return mock.getMockOptimizerDetail(sessionId);
  }
  return apiFetch<OptimizerSessionDetail>(
    `/api/v1/optimizer/sessions/${encodeURIComponent(sessionId)}`
  );
}

export async function cancelOptimizerSession(sessionId: string): Promise<{ canceled: boolean }> {
  if (isMock()) {
    const mock = await loadMockOptimizer();
    return mock.cancelMockOptimizerSession(sessionId);
  }
  return apiFetch<{ canceled: boolean }>(
    `/api/v1/optimizer/sessions/${encodeURIComponent(sessionId)}/cancel`,
    { method: "POST" }
  );
}

export async function deleteOptimizerSession(
  sessionId: string
): Promise<{ deleted: boolean; sessionId: string }> {
  if (isMock()) {
    const mock = await loadMockOptimizer();
    return mock.deleteMockOptimizerSession(sessionId);
  }
  return apiFetch<{ deleted: boolean; sessionId: string }>(
    `/api/v1/optimizer/sessions/${encodeURIComponent(sessionId)}`,
    { method: "DELETE" }
  );
}

export async function unsealOptimizerHoldout(sessionId: string): Promise<UnsealHoldoutResponse> {
  if (isMock()) {
    const mock = await loadMockOptimizer();
    return mock.unsealMockHoldout(sessionId);
  }
  return apiFetch<UnsealHoldoutResponse>(
    `/api/v1/optimizer/sessions/${encodeURIComponent(sessionId)}/unseal-holdout`,
    { method: "POST" },
    120_000
  );
}

export async function fetchStrategyProfiles(): Promise<StrategyProfile[]> {
  if (isMock()) {
    const mock = await loadMockOptimizer();
    return mock.getMockStrategyProfiles();
  }
  return apiFetch<StrategyProfile[]>("/api/v1/optimizer/profiles");
}

export async function activateStrategyProfile(
  profileId: string
): Promise<{ profile: StrategyProfile; engineSynced: boolean; syncWarning: string }> {
  if (isMock()) {
    const mock = await loadMockOptimizer();
    const res = mock.activateMockStrategyProfile(profileId);
    const mockData = await loadMockData();
    mockData.updateMockSettings({ config: { active_s1_profile_id: profileId } });
    return res;
  }
  return apiFetch<{ profile: StrategyProfile; engineSynced: boolean; syncWarning: string }>(
    `/api/v1/optimizer/profiles/${encodeURIComponent(profileId)}/activate`,
    { method: "POST" }
  );
}

export async function fetchDriftStatus(): Promise<DriftStatus> {
  if (isMock()) {
    const mock = await loadMockOptimizer();
    return mock.getMockDriftStatus();
  }
  return apiFetch<DriftStatus>("/api/v1/optimizer/drift");
}

export async function resetDriftStatus(): Promise<DriftStatus> {
  if (isMock()) {
    const mock = await loadMockOptimizer();
    return mock.resetMockDriftStatus();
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
  title: string = "新量化对话",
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

export async function updateAgentThread(
  threadId: string,
  body: { title?: string; context?: Record<string, unknown> }
): Promise<AgentChatThread> {
  if (isMock()) {
    const found = mockAgentThreads.find((t) => t.threadId === threadId);
    if (!found) throw new Error(`未找到对话线程: ${threadId}`);
    if (body.title !== undefined) found.title = body.title.trim().slice(0, 60);
    if (body.context) found.context = { ...found.context, ...body.context };
    found.updatedAtTs = Date.now();
    return { ...found };
  }
  return apiFetch<AgentChatThread>(`/api/v1/agent/threads/${encodeURIComponent(threadId)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export async function linkSessionToThread(
  threadId: string,
  body: { sessionId: string; appendCard?: boolean; cardType?: string; summary?: string }
): Promise<{ thread: AgentChatThread; cardMessage: AgentChatMessage | null }> {
  if (isMock()) {
    const found = mockAgentThreads.find((t) => t.threadId === threadId);
    if (!found) throw new Error(`未找到对话线程: ${threadId}`);
    const prev = Array.isArray(found.context.linkedSessionIds)
      ? (found.context.linkedSessionIds as string[])
      : [];
    const linked = [body.sessionId, ...prev.filter((id) => id !== body.sessionId)].slice(0, 30);
    found.context = {
      ...found.context,
      activeSessionId: body.sessionId,
      linkedSessionIds: linked,
    };
    found.updatedAtTs = Date.now();
    let cardMessage: AgentChatMessage | null = null;
    if (body.appendCard !== false) {
      cardMessage = {
        id: mockAgentSeq++,
        threadId,
        role: "system_card",
        content: body.summary || `已关联优化会话 ${body.sessionId}`,
        toolCalls: [],
        metadata: {
          cardType: body.cardType || "session_linked",
          sessionId: body.sessionId,
        },
        model: "",
        createdAtTs: Date.now(),
      };
      const list = mockAgentMessages.get(threadId) ?? [];
      list.push(cardMessage);
      mockAgentMessages.set(threadId, list);
    }
    return { thread: { ...found }, cardMessage };
  }
  return apiFetch<{ thread: AgentChatThread; cardMessage: AgentChatMessage | null }>(
    `/api/v1/agent/threads/${encodeURIComponent(threadId)}/link-session`,
    {
      method: "POST",
      body: JSON.stringify(body),
    }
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

    const wantsProposal = /优化|提案|方案|新建|收窄|实验/.test(req.message);
    const call1 = `mock_call_${now}_1`;
    onEvent({ event: "tool_start", data: { callId: call1, tool: "get_system_config_and_params", args: {} } });
    await wait(180);
    onEvent({ event: "tool_end", data: { callId: call1, tool: "get_system_config_and_params", args: {}, resultBytes: 842 } });

    const proposals: OptimizerProposal[] = [];
    if (wantsProposal) {
      const call2 = `mock_call_${now}_2`;
      onEvent({
        event: "tool_start",
        data: { callId: call2, tool: "propose_optimizer_run", args: { lookbackMonths: 12, maxRounds: 3 } },
      });
      await wait(240);
      const proposal: OptimizerProposal = {
        proposalId: `prop_mock_${now}`,
        title: "收窄震荡过滤 · S1 防过拟合优化方案",
        rationale: "根据演示账本归因，横盘震荡贡献了 60.4% 的总亏损；建议收窄 ADX 阈值下限至 18 并保持硬风控红线锁定。",
        strategy: "s1_donchian",
        timeframe: "1h",
        symbols: ["ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT", "SUIUSDT"],
        lookbackMonths: 12,
        maxRounds: 3,
        trialsPerRound: 20,
        isDays: 90,
        oosDays: 30,
        embargoDays: 0,
        minOosTrades: 80,
        enableShort: true,
        initialUsdt: 500,
        searchSpaceOverride: {
          adx_threshold: { min: 18, max: 30 },
          dc_entry_period: { min: 16, max: 36 },
        },
        spaceDiffs: [
          { param: "adx_threshold", label: "ADX 过滤阈值", defaultMin: 14, defaultMax: 32, min: 18, max: 30, step: 2, hardMin: 14, hardMax: 32 },
          { param: "dc_entry_period", label: "突破入场周期", defaultMin: 12, defaultMax: 48, min: 16, max: 36, step: 2, hardMin: 12, hardMax: 48 },
        ],
        estimatedFolds: 6,
        devDays: 288,
        holdoutDays: 72,
        estimatedTrials: 61,
        createdAtTs: now,
      };
      proposals.push(proposal);
      onEvent({ event: "tool_end", data: { callId: call2, tool: "propose_optimizer_run", args: {}, resultBytes: 918 } });
      onEvent({ event: "proposal", data: { proposal } });
    }

    const reasoning = "正在核对当前激活 S1 参数、硬风控红线与横盘亏损归因，确保提案区间符合 4 维白名单与至少 2 折 WFA 要求。";
    for (let i = 0; i < reasoning.length; i += 12) {
      await wait(25);
      onEvent({ event: "reasoning_delta", data: { text: reasoning.slice(i, i + 12) } });
    }

    const content = wantsProposal
      ? `已完成只读账本核验并生成 **优化启动提案卡片**（不会自动运行，请点击下方卡片确认）：\n\n| 参数 | 默认区间 | 提案收缩区间 |\n| :--- | :--- | :--- |\n| \`adx_threshold\` | 14 ~ 32 | **18 ~ 30** |\n| \`dc_entry_period\` | 12 ~ 48 | **16 ~ 36** |\n\n- 预估 WFA 折数：**6 折**（Dev 288 天 / Holdout 72 天物理隔离）\n- 硬风控红线保持锁定（3x 逐仓 / 单笔 2% / 日亏 6% / 总回撤 20%）`
      : `当前为 **Mock 离线演示模式**。\n\n| 检查项 | 当前状态 | 门槛 |\n| :--- | :--- | :--- |\n| 样本外最大回撤 | 13.80% | <= 18.0% |\n| 邻域高原正期望率 | 91.7% | >= 80% |\n| 2x 滑点压测收益 | +13.60% | > 0% |\n\n你可以试着输入「帮我设计并提案一个新的 S1 优化实验」体验交互式提案卡片与启动流。`;

    let acc = "";
    for (let i = 0; i < content.length; i += 14) {
      await wait(22);
      const chunk = content.slice(i, i + 14);
      acc += chunk;
      onEvent({ event: "delta", data: { text: chunk } });
    }

    const asstMsg: AgentChatMessage = {
      id: mockAgentSeq++,
      threadId: tid,
      role: "assistant",
      content: acc,
      toolCalls: [{ tool: "get_system_config_and_params", args: {}, resultBytes: 842 }],
      metadata: { proposals, reasoning },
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

export async function sendAgentChatMessage(
  req: {
    threadId?: string | null;
    message: string;
    context?: AgentChatContext;
  },
  options?: { signal?: AbortSignal }
): Promise<AgentChatReply> {
  if (isMock()) {
    if (options?.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const now = Date.now();
    let tid = req.threadId ?? "";
    if (!tid || !mockAgentMessages.has(tid)) {
      const created = await createAgentThread(req.message.slice(0, 20), req.context);
      tid = created.threadId;
    }
    const userMsg: AgentChatMessage = {
      id: mockAgentSeq++,
      threadId: tid,
      role: "user",
      content: req.message,
      toolCalls: [],
      model: "",
      createdAtTs: now,
    };
    const asstMsg: AgentChatMessage = {
      id: mockAgentSeq++,
      threadId: tid,
      role: "assistant",
      content:
        "当前为 **Mock 离线演示模式**。\n- 切回真实后端后，我会通过只读工具直连 SQLite 账本，帮你解释参数（如 `adx_threshold`、`dc_entry_period`、`init_sl_atr_mult`、`trailing_atr_mult`）并审计优化会话、压力测试、AI 校验记录与实盘退化状态。\n- 本面板严格只读，**无权下单或改动风控红线**。",
      toolCalls: [
        { tool: "get_system_config_and_params", args: {}, resultBytes: 842 },
      ],
      model: "mock-deepseek-chat",
      createdAtTs: now + 50,
    };
    const nextList = [...(mockAgentMessages.get(tid) ?? []), userMsg, asstMsg];
    mockAgentMessages.set(tid, nextList);
    return { threadId: tid, userMessage: userMsg, assistantMessage: asstMsg };
  }
  return apiFetch<AgentChatReply>(
    "/api/v1/agent/chat",
    {
      method: "POST",
      body: JSON.stringify(req),
      signal: options?.signal,
    },
    120_000
  );
}
