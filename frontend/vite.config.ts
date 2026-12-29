import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 5173,
    host: "127.0.0.1",
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
      },
      "/ws": {
        target: "ws://127.0.0.1:8000",
        ws: true,
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, "/");
          if (!norm.includes("/node_modules/")) return undefined;
          if (norm.includes("/zrender/")) {
            return "charts-zrender";
          }
          if (norm.includes("/echarts/")) {
            return "charts-echarts";
          }
          if (norm.includes("/lightweight-charts/")) {
            return "charts-lwc";
          }
          if (norm.includes("/react-day-picker/") || norm.includes("/date-fns/")) {
            return "date-picker";
          }
          if (
            norm.includes("/@radix-ui/") ||
            norm.includes("/cmdk/") ||
            norm.includes("/lucide-react/")
          ) {
            return "ui-vendor";
          }
          if (
            norm.includes("/react/") ||
            norm.includes("/react-dom/") ||
            norm.includes("/react-router/") ||
            norm.includes("/react-router-dom/") ||
            norm.includes("/scheduler/") ||
            norm.includes("/@tanstack/")
          ) {
            return "react-vendor";
          }
          return undefined;
        },
      },
    },
  },
});
