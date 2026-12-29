import { TickMarkType, type Time } from "lightweight-charts";

export interface ChartTheme {
  bgCanvas: string;
  bgPanel: string;
  bgElevated: string;
  borderSubtle: string;
  borderBase: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  up: string;
  down: string;
  warn: string;
  accent: string;
  accentSoft: string;
  ma25: string;
  heatDownMid: string;
  heatUpMid: string;
  fontMono: string;
}

const FALLBACK_THEME: ChartTheme = {
  bgCanvas: "#0b0e11",
  bgPanel: "#13171e",
  bgElevated: "#1a202a",
  borderSubtle: "#1f2630",
  borderBase: "#2a3340",
  borderStrong: "#3a4658",
  textPrimary: "#eaecef",
  textSecondary: "#848e9c",
  up: "#0ecb81",
  down: "#f6465d",
  warn: "#f0b90b",
  accent: "#2962ff",
  accentSoft: "#7fa4ff",
  ma25: "#a855f7",
  heatDownMid: "#3b1d24",
  heatUpMid: "#0e3325",
  fontMono: '"JetBrains Mono Variable", "JetBrains Mono", "Consolas", monospace',
};

function readCssVar(style: CSSStyleDeclaration | null, name: string, fallback: string): string {
  if (!style) return fallback;
  const val = style.getPropertyValue(name).trim();
  return val || fallback;
}

export function getChartTheme(): ChartTheme {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return FALLBACK_THEME;
  }
  const style = window.getComputedStyle(document.documentElement);
  return {
    bgCanvas: readCssVar(style, "--bg-canvas", FALLBACK_THEME.bgCanvas),
    bgPanel: readCssVar(style, "--bg-panel", FALLBACK_THEME.bgPanel),
    bgElevated: readCssVar(style, "--bg-elevated", FALLBACK_THEME.bgElevated),
    borderSubtle: readCssVar(style, "--border-subtle", FALLBACK_THEME.borderSubtle),
    borderBase: readCssVar(style, "--border-base", FALLBACK_THEME.borderBase),
    borderStrong: readCssVar(style, "--border-strong", FALLBACK_THEME.borderStrong),
    textPrimary: readCssVar(style, "--text-primary", FALLBACK_THEME.textPrimary),
    textSecondary: readCssVar(style, "--text-secondary", FALLBACK_THEME.textSecondary),
    up: readCssVar(style, "--color-up", FALLBACK_THEME.up),
    down: readCssVar(style, "--color-down", FALLBACK_THEME.down),
    warn: readCssVar(style, "--color-warn", FALLBACK_THEME.warn),
    accent: readCssVar(style, "--color-accent", FALLBACK_THEME.accent),
    accentSoft: readCssVar(style, "--color-accent-soft", FALLBACK_THEME.accentSoft),
    ma25: readCssVar(style, "--color-ma25", FALLBACK_THEME.ma25),
    heatDownMid: readCssVar(style, "--color-heat-down-mid", FALLBACK_THEME.heatDownMid),
    heatUpMid: readCssVar(style, "--color-heat-up-mid", FALLBACK_THEME.heatUpMid),
    fontMono: readCssVar(style, "--font-mono", FALLBACK_THEME.fontMono),
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function timeToLocalDate(time: Time): Date | null {
  if (typeof time === "number") {
    const d = new Date(time * 1000);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  if (typeof time === "string") {
    const d = new Date(time);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  const d = new Date(time.year, time.month - 1, time.day);
  return Number.isFinite(d.getTime()) ? d : null;
}

export function formatChartCrosshairTime(time: Time): string {
  const d = timeToLocalDate(time);
  if (!d) return "";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatChartTickMark(time: Time, tickMarkType: TickMarkType): string {
  const d = timeToLocalDate(time);
  if (!d) return "";
  switch (tickMarkType) {
    case TickMarkType.Year:
      return `${d.getFullYear()}年`;
    case TickMarkType.Month:
      return `${d.getMonth() + 1}月`;
    case TickMarkType.DayOfMonth:
      return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    case TickMarkType.Time:
      return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    case TickMarkType.TimeWithSeconds:
      return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
    default:
      return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
}
