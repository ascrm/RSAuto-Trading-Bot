import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "var(--bg-canvas)",
        panel: "var(--bg-panel)",
        control: "var(--bg-control)",
        elevated: "var(--bg-elevated)",
        hover: "var(--bg-hover)",
        track: "var(--bg-track)",
        line: "var(--border-base)",
        "line-subtle": "var(--border-subtle)",
        "line-strong": "var(--border-strong)",
        ink: "var(--text-primary)",
        muted: "var(--text-secondary)",
        up: "var(--color-up)",
        "up-ink": "var(--color-up-ink)",
        down: "var(--color-down)",
        "down-soft": "var(--color-down-soft)",
        warn: "var(--color-warn)",
        accent: "var(--color-accent)",
        "accent-soft": "var(--color-accent-soft)",
      },
      fontFamily: {
        sans: [
          '"Inter Variable"',
          '"Inter"',
          '"PingFang SC"',
          '"HarmonyOS Sans SC"',
          '"Microsoft YaHei UI"',
          "system-ui",
          "sans-serif",
        ],
        mono: [
          '"JetBrains Mono Variable"',
          '"JetBrains Mono"',
          '"SFMono-Regular"',
          '"Consolas"',
          "monospace",
        ],
      },
    },
  },
  plugins: [],
};

export default config;
