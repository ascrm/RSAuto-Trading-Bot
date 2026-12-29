import Decimal from "decimal.js";
import { StrategyName, getStrategyDisplayName } from "@/constants/strategies";
import type { TradingMode } from "@/types/trading";
import { toDec } from "./math";

function addThousandsSeparator(numStr: string): string {
  const sign = numStr.startsWith("-") || numStr.startsWith("+") ? numStr[0] : "";
  const unsigned = sign ? numStr.slice(1) : numStr;
  const dotIdx = unsigned.indexOf(".");
  const intPart = dotIdx >= 0 ? unsigned.slice(0, dotIdx) : unsigned;
  const fracPart = dotIdx >= 0 ? unsigned.slice(dotIdx) : "";
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${grouped}${fracPart}`;
}

function priceDecimalPlaces(d: Decimal): number {
  if (d.gte(1000)) return 2;
  if (d.gte(1)) return 4;
  if (d.gte(0.001)) return 6;
  return Math.min(10, Math.max(6, Math.max(0, -d.e - 1) + 4));
}

export function getPricePrecision(val: number | string | null | undefined): number {
  if (val === null || val === undefined || val === "") return 2;
  const d = toDec(val, "NaN");
  if (!d.isFinite() || d.lte(0)) return 2;
  return priceDecimalPlaces(d);
}

export function formatPriceRaw(val: number | string | null | undefined): string {
  if (val === null || val === undefined || val === "") return "--";
  const d = toDec(val, "NaN");
  if (!d.isFinite() || d.lte(0)) return "--";
  return d.toFixed(priceDecimalPlaces(d));
}

export function formatPrice(val: number | string | null | undefined): string {
  const raw = formatPriceRaw(val);
  return raw === "--" ? raw : addThousandsSeparator(raw);
}

export function formatQty(val: number | string | null | undefined, digits: number = 4): string {
  if (val === null || val === undefined || val === "") return "--";
  const d = toDec(val, "NaN");
  if (!d.isFinite()) return "--";
  return addThousandsSeparator(d.toFixed(digits));
}

export function formatUsdt(val: number | string | null | undefined, digits: number = 2): string {
  if (val === null || val === undefined || val === "") return "--";
  const d = toDec(val, "NaN");
  if (!d.isFinite()) return "--";
  return addThousandsSeparator(d.toFixed(digits));
}

export function formatSignedUsdt(val: number | string | null | undefined, digits: number = 2): string {
  if (val === null || val === undefined || val === "") return "--";
  const d = toDec(val, "NaN");
  if (!d.isFinite()) return "--";
  const rounded = d.toDecimalPlaces(digits);
  if (rounded.isZero()) return new Decimal(0).toFixed(digits);
  const sign = rounded.gt(0) ? "+" : "";
  return `${sign}${addThousandsSeparator(rounded.toFixed(digits))}`;
}

export function formatPct(val: number | string | null | undefined, digits: number = 2, signed: boolean = true): string {
  if (val === null || val === undefined || val === "") return "--";
  const d = toDec(val, "NaN");
  if (!d.isFinite()) return "--";
  const rounded = d.toDecimalPlaces(digits);
  if (rounded.isZero()) return `${new Decimal(0).toFixed(digits)}%`;
  const sign = signed && rounded.gt(0) ? "+" : "";
  return `${sign}${addThousandsSeparator(rounded.toFixed(digits))}%`;
}

export function formatVolume(val: number | string | null | undefined): string {
  if (val === null || val === undefined || val === "") return "--";
  const d = toDec(val, "NaN");
  if (!d.isFinite() || d.lt(0)) return "--";
  if (d.isZero()) return "0";
  if (d.gte(1e9)) return `${addThousandsSeparator(d.div(1e9).toFixed(2))}B`;
  if (d.gte(1e6)) return `${addThousandsSeparator(d.div(1e6).toFixed(2))}M`;
  if (d.gte(1e3)) return `${addThousandsSeparator(d.div(1e3).toFixed(2))}K`;
  return addThousandsSeparator(d.toFixed(2));
}

export function formatTime(tsMs: number | null | undefined, withSeconds: boolean = false): string {
  if (!tsMs) return "--";
  const d = new Date(tsMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return withSeconds ? `${date} ${hm}:${pad(d.getSeconds())}` : `${date} ${hm}`;
}

export function formatFullTime(tsMs: number | null | undefined): string {
  if (!tsMs) return "--";
  const d = new Date(tsMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h >= 24) return `${Math.floor(h / 24)}天 ${h % 24}小时`;
  if (h > 0) return `${h}小时 ${m}分`;
  if (m > 0) return `${m}分 ${s % 60}秒`;
  return `${s}秒`;
}

export function formatCountdown(targetTsMs: number | null | undefined): string {
  if (!targetTsMs) return "--";
  const diff = Math.max(0, Math.floor((targetTsMs - Date.now()) / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(diff / 3600))}:${pad(Math.floor((diff % 3600) / 60))}:${pad(diff % 60)}`;
}

export function pnlColorClass(val: number | string | null | undefined): string {
  const d = toDec(val);
  if (d.gt(0)) return "text-up";
  if (d.lt(0)) return "text-down";
  return "text-muted";
}

export function normalizeBinanceSymbol(raw: string): string {
  return String(raw || "").replace("/", "").toUpperCase();
}

export function formatStrategyName(strategy: string | null | undefined): string {
  return getStrategyDisplayName(strategy, StrategyName.MANUAL);
}

export function formatOrderSide(side: string | null | undefined): {
  label: string;
  variant: "up" | "down" | "muted" | "warn";
} {
  switch ((side || "").toUpperCase()) {
    case "OPEN_LONG":
      return { label: "开多", variant: "up" };
    case "LONG":
      return { label: "多单", variant: "up" };
    case "BUY":
      return { label: "买入", variant: "up" };
    case "OPEN_SHORT":
      return { label: "开空", variant: "down" };
    case "SHORT":
      return { label: "空单", variant: "down" };
    case "SELL":
      return { label: "卖出", variant: "down" };
    case "CLOSE_LONG":
      return { label: "平多", variant: "muted" };
    case "CLOSE_SHORT":
      return { label: "平空", variant: "muted" };
    case "PARTIAL_LONG":
      return { label: "分批平多", variant: "warn" };
    case "PARTIAL_SHORT":
      return { label: "分批平空", variant: "warn" };
    default:
      return { label: side || "--", variant: "muted" };
  }
}

export function formatOrderType(type: string | null | undefined): string {
  switch ((type || "").toUpperCase()) {
    case "MARKET":
      return "市价";
    case "LIMIT":
      return "限价";
    case "STOP_MARKET":
      return "市价止损";
    case "TAKE_PROFIT_MARKET":
      return "市价止盈";
    case "STOP":
      return "限价止损";
    case "TAKE_PROFIT":
      return "限价止盈";
    default:
      return type || "--";
  }
}

export function formatTradeRole(role: string | null | undefined): string {
  switch ((role || "").toUpperCase()) {
    case "MAKER":
      return "挂单";
    case "TAKER":
      return "吃单";
    default:
      return role || "--";
  }
}

export function formatTransferType(type: string | null | undefined): string {
  switch ((type || "").toUpperCase()) {
    case "INITIAL":
      return "初始本金";
    case "DEPOSIT":
      return "转入";
    case "WITHDRAW":
      return "转出";
    case "TRANSFER_IN":
      return "划入";
    case "TRANSFER_OUT":
      return "划出";
    case "ADJUSTMENT":
      return "账务调整";
    default:
      return type || "--";
  }
}

export function formatTransferStatus(status: string | null | undefined): {
  label: string;
  variant: "up" | "down" | "warn" | "muted";
} {
  switch ((status || "").toUpperCase()) {
    case "COMPLETED":
    case "SUCCESS":
      return { label: "已完成", variant: "up" };
    case "PENDING":
    case "PROCESSING":
      return { label: "处理中", variant: "warn" };
    case "FAILED":
    case "REJECTED":
    case "CANCELED":
      return { label: "失败", variant: "down" };
    default:
      return { label: status || "--", variant: "muted" };
  }
}

export function formatTradingMode(
  mode: TradingMode | string,
  mockMode: boolean = false
): { badge: string; label: string } {
  if (mockMode) {
    return { badge: "演示", label: "演示模式 (MOCK)" };
  }
  switch ((mode || "").toUpperCase()) {
    case "LIVE":
      return { badge: "实盘", label: "实盘 (LIVE)" };
    case "TESTNET":
      return { badge: "测试", label: "测试网 (TESTNET)" };
    case "PAPER":
    default:
      return { badge: "模拟", label: "模拟盘 (PAPER)" };
  }
}

export function formatWsStatus(status: string | null | undefined): string {
  switch ((status || "").toUpperCase()) {
    case "CONNECTED":
      return "已连接";
    case "CONNECTING":
      return "连接中";
    case "STALE":
      return "行情超时";
    case "DISCONNECTED":
      return "已断开";
    default:
      return status || "--";
  }
}

export function formatStreamState(state: string | null | undefined): string {
  switch ((state || "").toLowerCase()) {
    case "connected":
      return "已连接";
    case "connecting":
      return "连接中";
    case "idle":
      return "空闲";
    case "disconnected":
      return "已断开";
    case "error":
      return "异常";
    default:
      return state || "--";
  }
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function exportToCsv(filename: string, headers: string[], rows: Array<Array<string | number>>): void {
  const escapeCell = (cell: string | number) => {
    const str = String(cell ?? "");
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [headers.map(escapeCell).join(","), ...rows.map((r) => r.map(escapeCell).join(","))];
  const blob = new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
