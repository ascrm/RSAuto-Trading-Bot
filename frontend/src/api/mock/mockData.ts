import type {
  BacktestConfig,
  BacktestHistoryItem,
  BacktestResult,
  BacktestStrategyMeta,
} from "@/types/backtest";
import type {
  KLineBar,
  KLineInterval,
  MarketSymbolItem,
  MarketType,
  SignalMarker,
  TickerData,
  WatchlistGroup,
  WatchlistItem,
  WatchlistTag,
} from "@/types/market";
import type {
  ClosedPnlRecord,
  FillRecord,
  FundingFeeRecord,
  RecordTab,
  RecordsListResponse,
  RecordsSummary,
  SettingsResponse,
  SettingsUpdateRequest,
  TransferRecord,
} from "@/types/ledger";
import type { TradingSnapshot } from "@/types/trading";
import { StrategyId, StrategyName } from "@/constants/strategies";
import {
  DEFAULT_WATCHLIST_GROUP_ID,
  DEFAULT_WATCHLIST_GROUP_NAME,
  INTERVAL_MS_MAP,
} from "@/utils/constants";
import { toDec } from "@/utils/math";

const BASE_PRICES: Record<string, number> = {
  BTCUSDT: 94200,
  ETHUSDT: 3320,
  SOLUSDT: 215,
  ANTUSDT: 68.5,
  DOGEUSDT: 0.365,
  SUIUSDT: 4.12,
  BNBUSDT: 692,
};

export const MOCK_WATCHLIST_GROUPS: WatchlistGroup[] = [
  {
    id: DEFAULT_WATCHLIST_GROUP_ID,
    name: DEFAULT_WATCHLIST_GROUP_NAME,
    isDefault: true,
    items: [
      { symbol: "ETHUSDT", market: "futures" },
      { symbol: "SOLUSDT", market: "futures" },
      { symbol: "BTCUSDT", market: "futures" },
      { symbol: "ANTUSDT", market: "futures" },
    ],
  },
  {
    id: "grp_trend",
    name: "趋势突破",
    items: [
      { symbol: "ETHUSDT", market: "futures" },
      { symbol: "SOLUSDT", market: "futures" },
      { symbol: "SUIUSDT", market: "futures" },
    ],
  },
  {
    id: "grp_alert",
    name: "异动观察",
    items: [
      { symbol: "ANTUSDT", market: "futures" },
      { symbol: "DOGEUSDT", market: "futures" },
    ],
  },
];

export const MOCK_WATCHLIST_TAGS: WatchlistTag[] = [
  { id: "tag_core", name: "主流核心", color: "blue", order: 0 },
  { id: "tag_trend", name: "趋势突破", color: "green", order: 1 },
  { id: "tag_alert", name: "异动观察", color: "yellow", order: 2 },
];

export const MOCK_WATCHLIST_ITEMS: WatchlistItem[] = [
  { symbol: "ETHUSDT", market: "futures", label: "ETH 永续", tagIds: ["tag_core", "tag_trend"], addedAtTs: 1735000100000 },
  { symbol: "SOLUSDT", market: "futures", label: "SOL 永续", tagIds: ["tag_trend"], addedAtTs: 1735000200000 },
  { symbol: "BTCUSDT", market: "futures", label: "BTC 永续", tagIds: ["tag_core"], addedAtTs: 1735000300000 },
  { symbol: "BTCUSDT", market: "spot", label: "BTC 现货", tagIds: [], addedAtTs: 1735000400000 },
  { symbol: "ANTUSDT", market: "futures", label: "Anthropic", tagIds: ["tag_alert"], addedAtTs: 1735000500000 },
  { symbol: "BNBUSDT", market: "futures", label: "BNB 永续", tagIds: ["tag_core"], addedAtTs: 1735000600000 },
  { symbol: "SUIUSDT", market: "futures", label: "SUI 永续", tagIds: ["tag_trend", "tag_alert"], addedAtTs: 1735000700000 },
  { symbol: "DOGEUSDT", market: "futures", label: "DOGE 永续", tagIds: ["tag_trend"], addedAtTs: 1735000800000 },
];

const RAW_MARKET_SEEDS: Array<[string, number, number, number, boolean]> = [
  // [base, price, changePct, futuresVolM, hasSpot]
  ["BTC", 94200, 1.38, 14820, true],
  ["ETH", 3320, 2.46, 9640, true],
  ["SOL", 215, -1.14, 4820, true],
  ["DOGE", 0.365, 5.21, 3150, true],
  ["XRP", 2.28, -0.86, 2940, true],
  ["BNB", 692, 0.92, 1880, true],
  ["SUI", 4.12, 6.45, 1620, true],
  ["1000PEPE", 0.0198, 8.74, 1540, false],
  ["PEPE", 0.0000198, 8.42, 0, true],
  ["ANT", 68.5, 4.82, 1280, false],
  ["WIF", 2.34, -3.28, 1140, true],
  ["AVAX", 41.2, 1.85, 980, true],
  ["LINK", 24.6, 3.12, 920, true],
  ["ADA", 0.942, -1.72, 860, true],
  ["ENA", 1.08, 9.15, 810, true],
  ["AAVE", 328.4, 2.94, 760, true],
  ["UNI", 14.3, 0.56, 710, true],
  ["APT", 10.65, -2.14, 680, true],
  ["NEAR", 5.84, 1.44, 640, true],
  ["ARB", 0.892, -0.95, 610, true],
  ["OP", 2.18, 1.26, 580, true],
  ["LTC", 108.5, 0.72, 540, true],
  ["BCH", 482.0, -0.42, 510, true],
  ["DOT", 7.64, -1.58, 490, true],
  ["SHIB", 0.0000248, 3.41, 0, true],
  ["1000SHIB", 0.0248, 3.55, 470, false],
  ["TRX", 0.258, 0.45, 460, true],
  ["TON", 5.92, -1.12, 440, true],
  ["FIL", 5.68, 2.18, 420, true],
  ["RENDER", 7.95, 4.32, 390, true],
  ["TAO", 512.0, 3.85, 380, true],
  ["FET", 1.62, 5.14, 360, true],
  ["INJ", 26.4, -2.35, 350, true],
  ["SEI", 0.512, 1.92, 340, true],
  ["BONK", 0.0000342, 7.12, 0, true],
  ["1000BONK", 0.0342, 7.25, 330, false],
  ["FLOKI", 0.000212, 4.65, 0, true],
  ["1000FLOKI", 0.212, 4.8, 310, false],
  ["WLD", 2.68, -1.84, 300, true],
  ["PENGU", 0.0345, 11.4, 290, true],
  ["JUP", 0.96, 2.48, 275, true],
  ["TIA", 5.42, -3.1, 260, true],
  ["ONDO", 1.48, 3.68, 250, true],
  ["PENDLE", 5.18, 1.72, 240, true],
  ["RUNE", 5.34, -0.88, 225, true],
  ["ATOM", 7.12, -1.24, 215, true],
  ["GALA", 0.0398, 2.86, 205, true],
  ["CRV", 0.915, 6.22, 195, true],
  ["LDO", 1.88, -1.65, 185, true],
  ["STX", 1.94, 0.94, 175, true],
  ["IMX", 1.68, -2.42, 165, true],
  ["DYDX", 1.74, 1.58, 155, true],
  ["ORDI", 31.2, -3.45, 148, true],
  ["SATS", 0.00000024, 4.12, 0, true],
  ["1000SATS", 0.00024, 4.25, 142, false],
];

export const MOCK_MARKET_SYMBOLS: MarketSymbolItem[] = RAW_MARKET_SEEDS.flatMap(
  ([base, price, changePct, volM, hasSpot]) => {
    const out: MarketSymbolItem[] = [];
    const symbol = `${base}USDT`;
    if (volM > 0) {
      out.push({
        symbol,
        baseAsset: base,
        quoteAsset: "USDT",
        market: "futures",
        lastPrice: price,
        changePct24h: changePct,
        quoteVolume24h: volM * 1_000_000,
      });
    }
    if (hasSpot) {
      out.push({
        symbol,
        baseAsset: base,
        quoteAsset: "USDT",
        market: "spot",
        lastPrice: price,
        changePct24h: Number((changePct * 0.98).toFixed(2)),
        quoteVolume24h: Math.round((volM > 0 ? volM * 0.36 : 280) * 1_000_000),
      });
    }
    return out;
  }
).sort((a, b) => (b.quoteVolume24h ?? 0) - (a.quoteVolume24h ?? 0));

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function hashSymbol(sym: string): number {
  let h = 17;
  for (let i = 0; i < sym.length; i++) h = (h * 31 + sym.charCodeAt(i)) % 100000;
  return h;
}

export function generateMockKLines(
  symbol: string,
  interval: KLineInterval,
  limit: number = 300
): KLineBar[] {
  const sym = symbol.replace("/", "").toUpperCase();
  const base = BASE_PRICES[sym] ?? 100;
  const stepMs = INTERVAL_MS_MAP[interval];
  const now = Math.floor(Date.now() / stepMs) * stepMs;
  const rng = seededRandom(hashSymbol(sym) + stepMs);

  const rawBars: Array<{ ts: number; open: number; high: number; low: number; close: number; volume: number }> = [];
  let price = base * 0.96;
  const volFactor =
    interval === "1m"
      ? 0.0018
      : interval === "5m"
        ? 0.003
        : interval === "15m"
          ? 0.005
          : interval === "1h"
            ? 0.0085
            : interval === "4h"
              ? 0.014
              : interval === "1d"
                ? 0.022
                : interval === "1w"
                  ? 0.045
                  : 0.08;

  for (let i = limit - 1; i >= 0; i--) {
    const ts = now - i * stepMs;
    const volScale = base * volFactor;
    const drift = (rng() - 0.49) * volScale;
    const open = price;
    const close = Math.max(base * 0.35, open + drift);
    const wickUp = rng() * volScale * 0.65;
    const wickDown = rng() * volScale * 0.65;
    const high = Math.max(open, close) + wickUp;
    const low = Math.max(base * 0.3, Math.min(open, close) - wickDown);
    const volume = (base > 1000 ? 120 : 8500) * (0.4 + rng() * 1.8);
    rawBars.push({ ts, open, high, low, close, volume });
    price = close;
  }

  // 将所有周期末尾收盘价锚定至统一基准价，避免切换周期出现价位断层
  const lastRawClose = rawBars[rawBars.length - 1]?.close || base;
  const scale = lastRawClose > 0 ? base / lastRawClose : 1;
  const digits = base >= 1000 ? 2 : 4;

  return rawBars.map((b) => ({
    ts: b.ts,
    open: Number(toDec(b.open * scale).toFixed(digits)),
    high: Number(toDec(b.high * scale).toFixed(digits)),
    low: Number(toDec(b.low * scale).toFixed(digits)),
    close: Number(toDec(b.close * scale).toFixed(digits)),
    volume: Number(toDec(b.volume).toFixed(2)),
  }));
}

export function generateMockTerminalMarkers(bars: KLineBar[]): SignalMarker[] {
  if (bars.length < 40) return [];
  const offsets = [
    { idx: Math.max(10, bars.length - 95), side: "OPEN_LONG", reason: "突破 DC20 上沿" },
    { idx: Math.max(18, bars.length - 74), side: "CLOSE_LONG", reason: "跌破 DC10 止盈" },
    { idx: Math.max(26, bars.length - 52), side: "OPEN_SHORT", reason: "2B 滞涨撤退确认" },
    { idx: Math.max(32, bars.length - 36), side: "CLOSE_SHORT", reason: "2R 分批止盈" },
    { idx: Math.max(36, bars.length - 18), side: "OPEN_LONG", reason: "2A 轧空加速入场" },
  ];
  const seen = new Set<number>();
  const out: SignalMarker[] = [];
  for (const item of offsets) {
    const b = bars[item.idx];
    if (!b || seen.has(b.ts)) continue;
    seen.add(b.ts);
    out.push({
      ts: b.ts,
      side: item.side,
      price: b.close,
      quantity: 0.1,
      pnl: item.side.startsWith("CLOSE_") ? 12.4 : null,
      reason: item.reason,
    });
  }
  return out;
}

export function createMockTicker(
  symbol: string,
  lastPrice?: number,
  market: MarketType = "futures"
): TickerData {
  const sym = symbol.replace("/", "").toUpperCase();
  const seed =
    MOCK_MARKET_SYMBOLS.find((m) => m.symbol === sym && m.market === market) ??
    MOCK_MARKET_SYMBOLS.find((m) => m.symbol === sym);
  const base = lastPrice ?? BASE_PRICES[sym] ?? seed?.lastPrice ?? 100;
  const changePct =
    seed?.changePct24h ?? (sym === "ETHUSDT" ? 2.46 : sym === "ANTUSDT" ? 4.82 : -1.14);
  const volume = seed?.quoteVolume24h ?? (sym === "BTCUSDT" ? 1_820_000_000 : 642_000_000);
  const digits = base >= 1000 ? 2 : base >= 1 ? 4 : 6;
  return {
    symbol: sym,
    market,
    last: base,
    bid: Number(toDec(base).mul("0.9999").toFixed(digits)),
    ask: Number(toDec(base).mul("1.0001").toFixed(digits)),
    changePct,
    high: Number(toDec(base).mul("1.032").toFixed(digits)),
    low: Number(toDec(base).mul("0.974").toFixed(digits)),
    volume,
    markPrice: market === "futures" ? base : null,
    fundingRate: market === "futures" ? (sym === "ANTUSDT" ? -0.00018 : 0.00009) : null,
    nextFundingTs:
      market === "futures" ? Math.ceil(Date.now() / (8 * 3600_000)) * 8 * 3600_000 : null,
    ts: Date.now(),
  };
}

export function createMockSnapshot(): TradingSnapshot {
  const now = Date.now();
  return {
    mode: "PAPER",
    balance: {
      walletBalance: 518.42,
      availableBalance: 374.12,
      usedMargin: 144.3,
      unrealizedPnl: 12.64,
      totalEquity: 531.06,
      todayPnl: 18.42,
    },
    positions: [
      {
        symbol: "ETHUSDT",
        side: "LONG",
        leverage: 3,
        quantity: 0.13,
        entryPrice: 3285.4,
        markPrice: 3320.0,
        liquidationPrice: 2212.5,
        margin: 142.37,
        notional: 431.6,
        unrealizedPnl: 4.5,
        roePct: 3.16,
        stopLoss: 3218.0,
        takeProfit: 3480.0,
        strategy: "s1_donchian",
        openedAtTs: now - 3 * 3600_000,
      },
      {
        symbol: "ANTUSDT",
        side: "LONG",
        leverage: 3,
        quantity: 2.2,
        entryPrice: 64.8,
        markPrice: 68.5,
        liquidationPrice: 43.6,
        margin: 47.52,
        notional: 150.7,
        unrealizedPnl: 8.14,
        roePct: 17.13,
        stopLoss: 65.1,
        takeProfit: null,
        strategy: "s2a_squeeze_long",
        openedAtTs: now - 95 * 60_000,
      },
    ],
    openOrders: [
      {
        orderId: "MOCK-ORD-1001",
        clientOrderId: "b_manual_lim_001",
        symbol: "SOLUSDT",
        side: "LONG",
        type: "LIMIT",
        price: 205.5,
        quantity: 1.0,
        filledQty: 0,
        status: "OPEN",
        reduceOnly: false,
        strategy: "manual",
        createdAtTs: now - 18 * 60_000,
        updatedAtTs: now - 18 * 60_000,
      },
    ],
    strategies: [
      {
        id: StrategyId.S1_TREND_BREAKOUT,
        name: StrategyName.S1_TREND_BREAKOUT,
        enabled: true,
        running: true,
        detail: "1h · 候选池 15 币",
        lastScanTs: now - 420_000,
      },
      {
        id: StrategyId.S2A_SQUEEZE_LONG,
        name: StrategyName.S2A_SQUEEZE_LONG,
        enabled: true,
        running: true,
        detail: "15m · 异动池 30 币",
        lastScanTs: now - 180_000,
      },
      {
        id: StrategyId.S2B_EXHAUSTION_SHORT,
        name: StrategyName.S2B_EXHAUSTION_SHORT,
        enabled: true,
        running: true,
        detail: "15m · 异动池 30 币",
        lastScanTs: now - 180_000,
      },
    ],
    killSwitchState: {
      peakEquity: 536.2,
      dailyStartEquity: 512.64,
      dailyLossPct: 0,
      drawdownPct: 0.96,
      dailyBreakerActive: false,
      systemHalted: false,
      haltReason: "",
    },
    watchlist: MOCK_WATCHLIST_ITEMS,
    watchlistTags: MOCK_WATCHLIST_TAGS,
    activeSymbol: "ETHUSDT",
    activeMarket: "futures",
    serverTs: now,
  };
}

export const MOCK_STRATEGIES: BacktestStrategyMeta[] = [
  {
    id: StrategyId.S1_TREND_BREAKOUT,
    name: StrategyName.S1_TREND_BREAKOUT,
    timeframe: "1h",
    markets: ["futures", "spot"],
    summary: "顺大势、做突破：在 EMA200 同侧放量突破前 20 根高低点（DC20）且 ADX14>20 时入场，用 DC10+ATR 动态追踪止盈。",
    paramsSchema: [
      { key: "market", label: "市场", type: "select", options: ["futures", "spot"], default: "futures" },
      { key: "timeframe", label: "周期", type: "select", options: ["15m", "1h", "4h", "1d"], default: "1h" },
      { key: "limit", label: "K线根数", type: "number", min: 220, max: 5000, default: 720 },
      { key: "enableShort", label: "允许做空", type: "boolean", default: true },
      { key: "initialUsdt", label: "初始资金", type: "number", min: 10, default: 500 },
      { key: "leverage", label: "杠杆倍数", type: "number", min: 1, max: 10, default: 3 },
      { key: "riskPerTradePct", label: "单笔风险(%)", type: "number", min: 0.2, max: 10.0, default: 2.0 },
      { key: "maxNotionalEquityRatio", label: "单仓上限(×净值)", type: "number", min: 0.1, max: 3.0, default: 0.8 },
      { key: "feeRate", label: "手续费率", type: "number", min: 0.0, max: 0.02, default: 0.0005 },
      { key: "slippageRate", label: "滑点率", type: "number", min: 0.0, max: 0.02, default: 0.0008 },
      { key: "enableDrawdownGuard", label: "启用回撤熔断", type: "boolean", default: true },
      { key: "dailyMaxLossPct", label: "单日熔断(%)", type: "number", min: 1.0, max: 30.0, default: 6.0 },
      { key: "maxDrawdownPct", label: "峰值熔断(%)", type: "number", min: 5.0, max: 60.0, default: 20.0 },
      { key: "shortFundingBlockPct", label: "做空费率拦截(%)", type: "number", min: -5.0, max: 0.0, default: -0.2 },
      { key: "s1Params.emaPeriod", label: "EMA 周期", type: "number", min: 20, max: 500, default: 200 },
      { key: "s1Params.dcEntryPeriod", label: "DC 入场周期", type: "number", min: 5, max: 200, default: 20 },
      { key: "s1Params.dcExitPeriod", label: "DC 追踪周期", type: "number", min: 2, max: 100, default: 10 },
      { key: "s1Params.atrPeriod", label: "ATR 周期", type: "number", min: 5, max: 100, default: 14 },
      { key: "s1Params.adxPeriod", label: "ADX 周期", type: "number", min: 5, max: 100, default: 14 },
      { key: "s1Params.adxThreshold", label: "ADX 阈值", type: "number", min: 0, max: 60, default: 20 },
      { key: "s1Params.volMaPeriod", label: "量能均线周期", type: "number", min: 5, max: 200, default: 20 },
      { key: "s1Params.volMultiplier", label: "放量倍数", type: "number", min: 0, max: 10, default: 1.2 },
      { key: "s1Params.maxStretchAtr", label: "最大偏离(ATR)", type: "number", min: 0, max: 30, default: 8.0 },
      { key: "s1Params.initSlAtrMult", label: "初始止损(ATR)", type: "number", min: 0.5, max: 10, default: 2.0 },
      { key: "s1Params.minSlPct", label: "最小止损(%)", type: "number", min: 0.1, max: 10, default: 1.5 },
      { key: "s1Params.maxSlPct", label: "最大止损(%)", type: "number", min: 0.5, max: 20, default: 5.0 },
      { key: "s1Params.breakevenR", label: "保本触发(R)", type: "number", min: 0, max: 10, default: 1.5 },
      { key: "s1Params.trailingAtrMult", label: "追踪回撤(ATR)", type: "number", min: 0.5, max: 10, default: 2.5 },
      { key: "s1Params.cooldownHours", label: "止损冷却(h)", type: "number", min: 0, max: 72, default: 4.0 },
    ],
    terms: [
      { term: "EMA200", desc: "最近 200 根 K 线的加权均价，代表长期牛熊趋势分界线" },
      { term: "DC20 / DC10", desc: "不含当前 K 线的前 20 或 10 根最高/最低价组成的突破通道" },
      { term: "VOL_MA20", desc: "前 20 根平均成交量，用来确认突破是否真放量" },
      { term: "ADX14", desc: "趋势强度打分（0~100），高于 20 才认为走势干脆" },
      { term: "ATR14", desc: "近 14 根 K 线平均上下波幅，用于动态止损和防追高" },
    ],
  },
  {
    id: StrategyId.S2_CAPITAL_FLOW,
    name: StrategyName.S2_CAPITAL_FLOW,
    timeframe: "15m",
    markets: ["futures"],
    summary: "盯合约主力资金异动：2A 抓 OI 激增+买盘占优的轧空做多，2B 抓暴涨 ≥25% 后滞涨撤退确认做空。",
    paramsSchema: [
      { key: "timeframe", label: "周期", type: "select", options: ["5m", "15m", "1h", "4h"], default: "15m" },
      { key: "days", label: "回测天数", type: "select", options: [3, 7, 14, 28, 60, 90, 180], default: 7 },
      { key: "enable2a", label: StrategyName.S2A_SQUEEZE_LONG, type: "boolean", default: true },
      { key: "enable2b", label: StrategyName.S2B_EXHAUSTION_SHORT, type: "boolean", default: true },
      { key: "initialUsdt", label: "初始资金", type: "number", min: 10, default: 500 },
      { key: "leverage", label: "杠杆倍数", type: "number", min: 1, max: 10, default: 3 },
      { key: "riskPerTradePct", label: "单笔风险(%)", type: "number", min: 0.2, max: 10.0, default: 2.0 },
      { key: "maxNotionalEquityRatio", label: "单仓上限(×净值)", type: "number", min: 0.1, max: 3.0, default: 0.8 },
      { key: "feeRate", label: "手续费率", type: "number", min: 0.0, max: 0.02, default: 0.0005 },
      { key: "slippageRate", label: "滑点率", type: "number", min: 0.0, max: 0.02, default: 0.0008 },
      { key: "enableDrawdownGuard", label: "启用回撤熔断", type: "boolean", default: true },
      { key: "dailyMaxLossPct", label: "单日熔断(%)", type: "number", min: 1.0, max: 30.0, default: 6.0 },
      { key: "maxDrawdownPct", label: "峰值熔断(%)", type: "number", min: 5.0, max: 60.0, default: 20.0 },
      { key: "shortFundingBlockPct", label: "做空费率拦截(%)", type: "number", min: -5.0, max: 0.0, default: -0.2 },
      { key: "s2Params.atrPeriod", label: "ATR 周期", type: "number", min: 5, max: 100, default: 14 },
      { key: "s2Params.minQuoteVolume24h", label: "24h 最小成交额", type: "number", min: 0, default: 30000000 },
      { key: "s2Params.s2aOi15mMinPct", label: "2A 15m OI 增幅(%)", type: "number", min: 0, max: 100, default: 5.0 },
      { key: "s2Params.s2aOi1hMinPct", label: "2A 1h OI 增幅(%)", type: "number", min: 0, max: 200, default: 10.0 },
      { key: "s2Params.s2aGainMinPct", label: "2A 15m 最小涨幅(%)", type: "number", min: 0, max: 50, default: 1.5 },
      { key: "s2Params.s2aGainMaxPct", label: "2A 15m 最大涨幅(%)", type: "number", min: 0.5, max: 100, default: 5.0 },
      { key: "s2Params.s2aBreakoutLookback", label: "2A 突破前 N 根", type: "number", min: 2, max: 96, default: 12 },
      { key: "s2Params.s2aTakerRatioMin", label: "2A 买卖比下限", type: "number", min: 0.1, max: 10, default: 1.3 },
      { key: "s2Params.s2aFundingMaxPct", label: "2A 费率上限(%)", type: "number", min: -1, max: 2, default: 0.01 },
      { key: "s2Params.s2aSlAtrMult", label: "2A 止损(ATR)", type: "number", min: 0.5, max: 10, default: 1.5 },
      { key: "s2Params.s2aMinSlPct", label: "2A 最小止损(%)", type: "number", min: 0.1, max: 10, default: 1.2 },
      { key: "s2Params.s2aMaxSlPct", label: "2A 最大止损(%)", type: "number", min: 0.5, max: 20, default: 3.5 },
      { key: "s2Params.s2aTrailingActPct", label: "2A 追踪激活(%)", type: "number", min: 0, max: 50, default: 3.0 },
      { key: "s2Params.s2aTrailingCallbackPct", label: "2A 追踪回撤(%)", type: "number", min: 0.1, max: 20, default: 1.8 },
      { key: "s2Params.s2aOiExitDropPct", label: "2A OI 回落止盈(%)", type: "number", min: 0, max: 50, default: 4.0 },
      { key: "s2Params.s2aOiExitMinProfitPct", label: "2A OI 止盈最低浮盈(%)", type: "number", min: 0, max: 50, default: 1.0 },
      { key: "s2Params.s2aMaxHoldHours", label: "2A 最长持仓(h)", type: "number", min: 0, max: 168, default: 4.0 },
      { key: "s2Params.s2aTimeStopMinProfitPct", label: "2A 超时最低浮盈(%)", type: "number", min: -10, max: 20, default: 0.5 },
      { key: "s2Params.s2bChange24hMinPct", label: "2B 24h 最小涨幅(%)", type: "number", min: 0, max: 300, default: 25.0 },
      { key: "s2Params.s2bStallBars", label: "2B 滞涨根数", type: "number", min: 1, max: 24, default: 2 },
      { key: "s2Params.s2bBreakLowLookback", label: "2B 破低前 N 根", type: "number", min: 1, max: 48, default: 4 },
      { key: "s2Params.s2bDropMinPct", label: "2B 最小回落(%)", type: "number", min: 0, max: 50, default: 3.0 },
      { key: "s2Params.s2bDropMaxPct", label: "2B 最大回落(%)", type: "number", min: 0.5, max: 80, default: 8.0 },
      { key: "s2Params.s2bOiDropMinPct", label: "2B OI 回落(%)", type: "number", min: 0, max: 50, default: 3.0 },
      { key: "s2Params.s2bTakerRatioMax", label: "2B 买卖比上限", type: "number", min: 0.05, max: 5, default: 0.8 },
      { key: "s2Params.s2bFundingMinPct", label: "2B 费率下限(%)", type: "number", min: -5, max: 1, default: -0.1 },
      { key: "s2Params.s2bSlAtrMult", label: "2B 止损(ATR)", type: "number", min: 0.5, max: 10, default: 2.0 },
      { key: "s2Params.s2bMaxSlPct", label: "2B 最大止损(%)", type: "number", min: 0.5, max: 20, default: 4.0 },
      { key: "s2Params.s2bPartialR", label: "2B 分批止盈(R)", type: "number", min: 0.5, max: 10, default: 2.0 },
      { key: "s2Params.s2bPartialRatioPct", label: "2B 分批比例(%)", type: "number", min: 10, max: 90, default: 50.0 },
      { key: "s2Params.s2bTrailingActPct", label: "2B 追踪激活(%)", type: "number", min: 0, max: 50, default: 6.0 },
      { key: "s2Params.s2bTrailingCallbackPct", label: "2B 追踪回撤(%)", type: "number", min: 0.1, max: 20, default: 2.5 },
      { key: "s2Params.s2bMaxHoldHours", label: "2B 最长持仓(h)", type: "number", min: 0, max: 168, default: 12.0 },
      { key: "s2Params.s2bTimeStopMinProfitPct", label: "2B 超时最低浮盈(%)", type: "number", min: -10, max: 20, default: 1.0 },
      { key: "s2Params.s2bCooldownHours", label: "2B 止损冷却(h)", type: "number", min: 0, max: 168, default: 12.0 },
    ],
    terms: [
      { term: "OI（未平仓合约量）", desc: "市场上压在合约里没平仓的总资金，飙升说明新资金涌入" },
      { term: "5m 主动买卖比", desc: "主动买入成交额 ÷ 主动卖出成交额，>1.3 买盘强劲，<0.8 卖压涌现" },
      { term: "资金费率与轧空", desc: "多空定期互付利息；费率为负说明空头拥挤，容易引发逼空暴拉" },
      { term: "2R 分批止盈", desc: "盈利达到初始风险距离的 2 倍时先平一半锁定利润，剩余移保本" },
    ],
  },
];

export function generateMockBacktestResult(cfg: Partial<BacktestConfig>): BacktestResult {
  const symbol = (cfg.symbol || "ETHUSDT").replace("/", "").toUpperCase();
  const interval: KLineInterval =
    cfg.timeframe || (cfg.strategy === "s2_oi_funding" ? "15m" : "1h");
  const initialUsdt = Number(cfg.initialUsdt || 500);
  const barCount = Math.min(5000, Math.max(220, Number(cfg.limit || 720)));
  const klines = generateMockKLines(symbol, interval, barCount);
  const rng = seededRandom(hashSymbol(symbol) + barCount);

  const eqCurve = [];
  const ddCurve = [];
  const trades = [];
  const markers = [];
  let equity = initialUsdt;
  let peak = initialUsdt;
  let maxDd = 0;
  let wins = 0;
  let losses = 0;
  const baseClose = klines[0].close;

  const fmt = (ms: number) => {
    const d = new Date(ms);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };

  let inPos: { side: "OPEN_LONG" | "OPEN_SHORT"; entry: number; qty: number; openTs: number } | null = null;
  for (let i = 0; i < klines.length; i++) {
    const b = klines[i];
    if (i >= 40 && i % 24 === 0 && !inPos) {
      const side = rng() > 0.35 ? "OPEN_LONG" : "OPEN_SHORT";
      const notional = equity * 0.72;
      const qty = notional / b.close;
      const fee = notional * 0.0005;
      equity -= fee;
      inPos = { side, entry: b.close, qty, openTs: b.ts };
      trades.push({ ts: b.ts, time: fmt(b.ts), side, price: b.close, amount: qty, cost: notional, fee, pnl: null, reason: side === "OPEN_LONG" ? "突破DC20高点放量" : "跌破DC20低点放量" });
      markers.push({ ts: b.ts, side, price: b.close, quantity: qty, pnl: null, reason: "策略开仓" });
    } else if (inPos && i - Math.floor((inPos.openTs - klines[0].ts) / INTERVAL_MS_MAP[interval]) >= 12) {
      const rawPnl = inPos.side === "OPEN_LONG" ? (b.close - inPos.entry) * inPos.qty : (inPos.entry - b.close) * inPos.qty;
      const bias = (rng() - 0.38) * equity * 0.035;
      const netPnl = rawPnl * 0.35 + bias;
      equity += netPnl;
      if (netPnl >= 0) wins += 1;
      else losses += 1;
      const closeSide = inPos.side === "OPEN_LONG" ? "CLOSE_LONG" : "CLOSE_SHORT";
      trades.push({ ts: b.ts, time: fmt(b.ts), side: closeSide, price: b.close, amount: inPos.qty, cost: inPos.qty * b.close, fee: inPos.qty * b.close * 0.0005, pnl: netPnl, reason: netPnl >= 0 ? "追踪止盈触发" : "触发硬止损" });
      markers.push({ ts: b.ts, side: closeSide, price: b.close, quantity: inPos.qty, pnl: netPnl, reason: netPnl >= 0 ? "止盈" : "止损" });
      inPos = null;
    }

    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
    eqCurve.push({ ts: b.ts, time: fmt(b.ts), equity: Number(equity.toFixed(2)), benchmark: Number((initialUsdt * (b.close / baseClose)).toFixed(2)) });
    ddCurve.push({ ts: b.ts, time: fmt(b.ts), drawdownPct: Number((-dd).toFixed(2)) });
  }

  const totalRet = ((equity - initialUsdt) / initialUsdt) * 100;
  const closed = wins + losses;
  const runId = `mock_bt_${Date.now()}`;

  return {
    runId,
    jobId: runId,
    status: "DONE",
    config: { ...cfg, symbol, timeframe: interval, initialUsdt },
    metrics: {
      initialUsdt,
      finalEquity: Number(equity.toFixed(2)),
      totalReturnPct: Number(totalRet.toFixed(2)),
      annualizedReturnPct: Number((totalRet * 8.4).toFixed(2)),
      buyAndHoldPct: Number((((klines[klines.length - 1].close - baseClose) / baseClose) * 100).toFixed(2)),
      maxDrawdownPct: Number(maxDd.toFixed(2)),
      sharpeRatio: 1.82,
      sortinoRatio: 2.64,
      winRatePct: closed > 0 ? Number(((wins / closed) * 100).toFixed(2)) : 0,
      profitFactor: 1.94,
      maxConsecutiveLosses: 2,
      tradeCount: trades.length,
      closedTrades: closed,
      winTrades: wins,
      lossTrades: losses,
      totalFees: Number((trades.length * 0.18).toFixed(4)),
      slippageLoss: Number((trades.length * 0.28).toFixed(4)),
      fundingPnl: -0.42,
      barCount: klines.length,
      startTime: fmt(klines[0].ts),
      endTime: fmt(klines[klines.length - 1].ts),
    },
    klines,
    markers,
    equityCurve: eqCurve,
    drawdownCurve: ddCurve,
    monthlyReturns: [
      { month: "2026-09", returnPct: 4.2 },
      { month: "2026-10", returnPct: -1.8 },
      { month: "2026-11", returnPct: 6.7 },
      { month: "2026-12", returnPct: Number(totalRet.toFixed(2)) },
    ],
    pnlDistribution: [
      { range: "-18~-10", count: 1 },
      { range: "-10~-2", count: 3 },
      { range: "-2~6", count: 2 },
      { range: "6~14", count: 4 },
      { range: "14~22", count: 2 },
    ],
    holdingScatter: trades
      .filter((t) => t.pnl !== null)
      .map((t) => ({ hours: Number((4 + rng() * 20).toFixed(1)), pnl: Number((t.pnl ?? 0).toFixed(2)), side: t.side })),
    trades: [...trades].reverse(),
    note: `本地 Mock 演示回测完成：${symbol} · 评估 ${klines.length} 根 ${interval} K线 · 共 ${trades.length} 笔成交`,
    createdAtTs: Date.now(),
  };
}

let mockBacktestHistoryCache: BacktestHistoryItem[] | null = null;
const mockBacktestDetailCache = new Map<string, BacktestResult>();

function ensureMockBacktestHistory(): BacktestHistoryItem[] {
  if (mockBacktestHistoryCache) return mockBacktestHistoryCache;
  const s1 = generateMockBacktestResult({
    strategy: "s1_donchian",
    symbol: "ETHUSDT",
    market: "futures",
    timeframe: "1h",
    initialUsdt: 500,
  });
  const s1Run: BacktestResult = { ...s1, runId: "mock_hist_1", jobId: "mock_hist_1" };

  const s2 = generateMockBacktestResult({
    strategy: "s2_oi_funding",
    symbol: "ANTUSDT",
    market: "futures",
    timeframe: "15m",
    days: 7,
    initialUsdt: 500,
    enable2a: true,
    enable2b: true,
  });
  const s2Run: BacktestResult = {
    ...s2,
    runId: "mock_hist_2",
    jobId: "mock_hist_2",
    metrics: { ...s2.metrics, totalReturnPct: 11.42, maxDrawdownPct: 4.85, tradeCount: 16 },
  };

  mockBacktestDetailCache.set(s1Run.runId, s1Run);
  mockBacktestDetailCache.set(s2Run.runId, s2Run);
  mockBacktestHistoryCache = [
    {
      runId: s1Run.runId,
      strategy: "s1_donchian",
      symbol: "ETHUSDT",
      market: "futures",
      timeframe: "1h",
      config: s1Run.config,
      metrics: s1Run.metrics,
      createdAtTs: Date.now() - 3600_000,
    },
    {
      runId: s2Run.runId,
      strategy: "s2_oi_funding",
      symbol: "ANTUSDT",
      market: "futures",
      timeframe: "15m",
      config: s2Run.config,
      metrics: s2Run.metrics,
      createdAtTs: Date.now() - 7200_000,
    },
  ];
  return mockBacktestHistoryCache;
}

export function getMockBacktestHistory(): BacktestHistoryItem[] {
  return [...ensureMockBacktestHistory()];
}

export function saveMockBacktestResult(res: BacktestResult): void {
  const history = ensureMockBacktestHistory();
  mockBacktestDetailCache.set(res.runId, res);
  const item: BacktestHistoryItem = {
    runId: res.runId,
    strategy: String(res.config.strategy ?? "s1_donchian"),
    symbol: String(res.config.symbol ?? "ETHUSDT"),
    market: res.config.market === "spot" ? "spot" : "futures",
    timeframe: (res.config.timeframe ?? "1h") as KLineInterval,
    config: res.config,
    metrics: res.metrics,
    createdAtTs: res.createdAtTs,
  };
  mockBacktestHistoryCache = [item, ...history.filter((h) => h.runId !== res.runId)];
}

export function getMockBacktestDetail(runId: string): BacktestResult {
  ensureMockBacktestHistory();
  const cached = mockBacktestDetailCache.get(runId);
  if (cached) return cached;
  return generateMockBacktestResult({ symbol: runId.includes("2") ? "ANTUSDT" : "ETHUSDT" });
}

export function deleteMockBacktestRun(runId: string): boolean {
  const history = ensureMockBacktestHistory();
  const next = history.filter((h) => h.runId !== runId);
  mockBacktestHistoryCache = next;
  mockBacktestDetailCache.delete(runId);
  return next.length !== history.length;
}

// 5,000+ 行缓存账本数据，供虚拟滚动大表格压测
let cachedFills: FillRecord[] | null = null;
let cachedClosed: ClosedPnlRecord[] | null = null;
let cachedFunding: FundingFeeRecord[] | null = null;
let cachedTransfers: TransferRecord[] | null = null;

function ensureMockLedger(): void {
  if (cachedFills) return;
  const symbols = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "ANTUSDT", "DOGEUSDT"];
  const strats = ["s1_donchian", "s2a_squeeze_long", "s2b_exhaustion_short", "manual"];
  const rng = seededRandom(20261224);
  const now = Date.now();

  cachedFills = Array.from({ length: 5200 }, (_, i) => {
    const sym = symbols[i % symbols.length];
    const strat = strats[i % strats.length];
    const base = BASE_PRICES[sym] ?? 100;
    const px = Number((base * (0.9 + rng() * 0.2)).toFixed(base >= 1000 ? 2 : 4));
    const qty = Number((0.1 + rng() * 2).toFixed(4));
    const quote = Number((px * qty).toFixed(2));
    const side =
      strat === "s2a_squeeze_long"
        ? rng() > 0.45 ? "OPEN_LONG" : "CLOSE_LONG"
        : strat === "s2b_exhaustion_short"
          ? rng() > 0.45 ? "OPEN_SHORT" : "CLOSE_SHORT"
          : rng() > 0.5
            ? rng() > 0.45 ? "OPEN_LONG" : "CLOSE_LONG"
            : rng() > 0.45 ? "OPEN_SHORT" : "CLOSE_SHORT";
    return {
      id: 5200 - i,
      order_id: 10000 - i,
      client_order_id: `b_mock_${5200 - i}`,
      symbol: sym,
      side,
      price: px,
      quantity: qty,
      quote_amount: quote,
      role: rng() > 0.35 ? "TAKER" : "MAKER",
      fee: Number((quote * 0.0005).toFixed(4)),
      fee_asset: "USDT",
      strategy: strat,
      ts_ms: now - i * 180_000,
    };
  });

  cachedClosed = Array.from({ length: 800 }, (_, i) => {
    const sym = symbols[i % symbols.length];
    const strat = strats[i % strats.length];
    const base = BASE_PRICES[sym] ?? 100;
    const entry = Number((base * (0.92 + rng() * 0.16)).toFixed(base >= 1000 ? 2 : 4));
    const gross = Number(((rng() - 0.42) * 45).toFixed(2));
    const fee = Number((0.2 + rng() * 0.8).toFixed(2));
    const net = Number((gross - fee).toFixed(2));
    const closeTs = now - i * 3600_000;
    const holdSec = Math.floor(1800 + rng() * 48_000);
    const side =
      strat === "s2a_squeeze_long"
        ? "LONG"
        : strat === "s2b_exhaustion_short"
          ? "SHORT"
          : rng() > 0.5
            ? "LONG"
            : "SHORT";
    return {
      id: 800 - i,
      symbol: sym,
      side,
      strategy: strat,
      open_ts_ms: closeTs - holdSec * 1000,
      close_ts_ms: closeTs,
      hold_sec: holdSec,
      entry_price: entry,
      exit_price: Number((entry * (1 + net / 500)).toFixed(base >= 1000 ? 2 : 4)),
      quantity: Number((0.2 + rng() * 1.5).toFixed(4)),
      gross_pnl: gross,
      fee_total: fee,
      net_pnl: net,
      return_pct: Number(((net / 120) * 100).toFixed(2)),
      close_reason: net >= 0 ? "追踪止盈" : "硬止损",
    };
  });

  cachedFunding = Array.from({ length: 300 }, (_, i) => {
    const sym = symbols[i % symbols.length];
    const rate = Number(((rng() - 0.45) * 0.0006).toFixed(6));
    const notional = Number((120 + rng() * 280).toFixed(2));
    return {
      id: 300 - i,
      symbol: sym,
      side: rng() > 0.5 ? "LONG" : "SHORT",
      notional,
      funding_rate: rate,
      amount: Number((-notional * rate).toFixed(4)),
      ts_ms: now - i * 8 * 3600_000,
    };
  });

  cachedTransfers = [
    {
      id: 1,
      transfer_type: "INITIAL",
      asset: "USDT",
      amount: 500,
      balance_after: 500,
      status: "COMPLETED",
      note: "Mock 初始模拟本金",
      ts_ms: now - 30 * 86_400_000,
    },
  ];
}

export function getMockRecordsSummary(): RecordsSummary {
  return {
    totalEquity: 531.06,
    availableBalance: 374.12,
    todayPnl: 18.42,
    pnl7d: 46.18,
    pnl30d: 92.65,
    totalFees: 14.38,
    totalFundingFees: -2.14,
  };
}

export function getMockRecordsList(params: {
  tab: RecordTab;
  symbol?: string;
  side?: string;
  strategy?: string;
  startTs?: number;
  endTs?: number;
  q?: string;
  page?: number;
  pageSize?: number;
}): RecordsListResponse {
  ensureMockLedger();
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.max(1, Math.min(500, params.pageSize ?? 200));
  const sym = params.symbol?.trim().toUpperCase();
  const side = params.side?.trim().toUpperCase();
  const strat = params.strategy?.trim();
  const q = params.q?.trim().toLowerCase();

  let list: Array<FillRecord | ClosedPnlRecord | FundingFeeRecord | TransferRecord> = [];
  if (params.tab === "fills") list = cachedFills ?? [];
  else if (params.tab === "closed_pnl") list = cachedClosed ?? [];
  else if (params.tab === "funding") list = cachedFunding ?? [];
  else list = cachedTransfers ?? [];

  const filtered = list.filter((row) => {
    const rowTs = "close_ts_ms" in row ? row.close_ts_ms : row.ts_ms;
    if (params.startTs !== undefined && rowTs < params.startTs) return false;
    if (params.endTs !== undefined && rowTs > params.endTs) return false;
    if ("symbol" in row && sym && row.symbol !== sym) return false;
    if (side && "side" in row) {
      const rowSide = row.side.toUpperCase();
      if (params.tab === "fills") {
        if (side === "LONG") {
          if (!["LONG", "OPEN_LONG", "BUY"].includes(rowSide)) return false;
        } else if (side === "SHORT") {
          if (!["SHORT", "OPEN_SHORT", "SELL"].includes(rowSide)) return false;
        } else if (side === "BUY") {
          if (!["BUY", "OPEN_LONG"].includes(rowSide)) return false;
        } else if (side === "SELL") {
          if (!["SELL", "OPEN_SHORT"].includes(rowSide)) return false;
        } else if (rowSide !== side) {
          return false;
        }
      } else if (rowSide !== side) {
        return false;
      }
    }
    if ("strategy" in row && strat && row.strategy !== strat) return false;
    if (q) {
      if (params.tab === "fills") {
        const r = row as FillRecord;
        if (
          !r.symbol.toLowerCase().includes(q) &&
          !r.client_order_id.toLowerCase().includes(q) &&
          !r.strategy.toLowerCase().includes(q)
        ) {
          return false;
        }
      } else if (params.tab === "closed_pnl") {
        const r = row as ClosedPnlRecord;
        if (
          !r.symbol.toLowerCase().includes(q) &&
          !r.close_reason.toLowerCase().includes(q) &&
          !r.strategy.toLowerCase().includes(q)
        ) {
          return false;
        }
      } else if (params.tab === "funding") {
        const r = row as FundingFeeRecord;
        if (!r.symbol.toLowerCase().includes(q)) return false;
      } else {
        const r = row as TransferRecord;
        if (
          !r.transfer_type.toLowerCase().includes(q) &&
          !r.note.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
    }
    return true;
  });

  const start = (page - 1) * pageSize;
  return {
    tab: params.tab,
    total: filtered.length,
    page,
    pageSize,
    items: filtered.slice(start, start + pageSize),
  };
}

let mockSettingsCache: SettingsResponse | null = null;

function maskMockSecret(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  if (s.length <= 7) return "****";
  return `${s.slice(0, 3)}****${s.slice(-4)}`;
}

export function getMockSettings(): SettingsResponse {
  if (!mockSettingsCache) {
    mockSettingsCache = createMockSettings();
  }
  return {
    ...mockSettingsCache,
    config: {
      ...mockSettingsCache.config,
      s1_pool: [...(mockSettingsCache.config.s1_pool ?? [])],
    },
  };
}

export function updateMockSettings(req: SettingsUpdateRequest): SettingsResponse {
  const cur = getMockSettings();
  mockSettingsCache = {
    ...cur,
    mode: req.mode ?? cur.mode,
    proxy: req.proxy !== undefined ? req.proxy : cur.proxy,
    apiKeyMasked:
      req.apiKey && !req.apiKey.includes("****") ? maskMockSecret(req.apiKey) : cur.apiKeyMasked,
    apiSecretMasked:
      req.apiSecret && !req.apiSecret.includes("****")
        ? maskMockSecret(req.apiSecret)
        : cur.apiSecretMasked,
    testnetApiKeyMasked:
      req.testnetApiKey && !req.testnetApiKey.includes("****")
        ? maskMockSecret(req.testnetApiKey)
        : cur.testnetApiKeyMasked,
    testnetApiSecretMasked:
      req.testnetApiSecret && !req.testnetApiSecret.includes("****")
        ? maskMockSecret(req.testnetApiSecret)
        : cur.testnetApiSecretMasked,
    notifyWebhookUrlMasked:
      req.notifyWebhookUrl && !req.notifyWebhookUrl.includes("****")
        ? maskMockSecret(req.notifyWebhookUrl)
        : cur.notifyWebhookUrlMasked,
    optLlmBaseUrl: req.optLlmBaseUrl !== undefined ? req.optLlmBaseUrl : cur.optLlmBaseUrl,
    optLlmApiKeyMasked:
      req.optLlmApiKey && !req.optLlmApiKey.includes("****")
        ? maskMockSecret(req.optLlmApiKey)
        : cur.optLlmApiKeyMasked,
    optLlmModel: req.optLlmModel !== undefined ? req.optLlmModel : cur.optLlmModel,
    optLlmTimeoutSec:
      req.optLlmTimeoutSec !== undefined ? req.optLlmTimeoutSec : cur.optLlmTimeoutSec,
    config: {
      ...cur.config,
      ...(req.config ?? {}),
      mode: req.mode ?? req.config?.mode ?? cur.config.mode,
    },
  };
  return getMockSettings();
}

export function createMockSettings(): SettingsResponse {
  return {
    mode: "PAPER",
    config: {
      mode: "PAPER",
      symbol: "ETHUSDT",
      market: "futures",
      timeframe: "1h",
      watchlist: MOCK_WATCHLIST_ITEMS,
      watchlist_tags: MOCK_WATCHLIST_TAGS,
      paper_initial_usdt: 500,
      leverage: 3,
      risk_per_trade_pct: 2.0,
      max_notional_equity_ratio: 0.8,
      max_concurrent_positions: 3,
      daily_max_loss_pct: 6.0,
      max_drawdown_pct: 20.0,
      max_single_order_usdt: 500,
      fat_finger_confirm_usdt: 200,
      fee_rate: 0.0005,
      slippage_rate: 0.0008,
      enable_s1_donchian: true,
      s1_enable_short: true,
      s1_min_quote_volume: 100_000_000,
      enable_s2a_squeeze_long: true,
      enable_s2b_exhaustion_short: true,
      s2_min_quote_volume: 30_000_000,
      include_watchlist_in_scan: true,
      s1_pool: ["ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT", "SUIUSDT"],
      poll_interval_sec: 30,
      notify_on_fill: true,
      notify_on_stop_loss: true,
      notify_on_disconnect: true,
      notify_on_error: true,
      notify_sound: false,
    },
    apiKeyMasked: "",
    apiSecretMasked: "",
    testnetApiKeyMasked: "tst****9a21",
    testnetApiSecretMasked: "",
    proxy: "http://127.0.0.1:7890",
    notifyWebhookUrlMasked: "",
    optLlmBaseUrl: "",
    optLlmApiKeyMasked: "",
    optLlmModel: "deepseek-chat",
    optLlmTimeoutSec: 90,
    redisUrl: "redis://127.0.0.1:6379/0",
    gatewayHost: "127.0.0.1",
    gatewayPort: 8000,
  };
}
