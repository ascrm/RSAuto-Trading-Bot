import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { BacktestFormValues } from "@/components/backtest/BacktestParamsSections";
import type { S1RangeMode, S2RangeMode } from "@/components/backtest/strategyMeta";
import type {
  BacktestConfig,
  BacktestResult,
  MultiSymbolBacktestResponse,
} from "@/types/backtest";

export type BacktestRightTab = "ai" | "multi" | "history" | "presets";

export const DEFAULT_UNLOCKED_S1_KEYS = [
  "dc_entry_period",
  "adx_threshold",
  "init_sl_atr_mult",
  "trailing_atr_mult",
];

export const DEFAULT_UNLOCKED_S2_KEYS = [
  "s2a_oi_15m_min_pct",
  "s2a_taker_ratio_min",
  "s2a_sl_atr_mult",
  "s2a_trailing_callback_pct",
  "s2b_change_24h_min_pct",
  "s2b_sl_atr_mult",
];

export interface PendingBacktestApply {
  nonce: number;
  config: Partial<BacktestConfig>;
  s1RangeMode: S1RangeMode;
  s2RangeMode?: S2RangeMode;
  startDate: string;
  endDate: string;
  autoRun: boolean;
  sourceLabel?: string;
}

interface BacktestViewState {
  result: BacktestResult | null;
  selectedTradeKey: string | null;
  selectedTradeTs: number | null;
  lastConfig: Partial<BacktestConfig> | null;
  formDraft: Partial<BacktestFormValues> | null;
  advancedOpen: boolean;
  strategyParamsOpen: boolean;
  panelCollapsed: boolean;
  rightPanelOpen: boolean;
  rightPanelTab: BacktestRightTab;
  unlockedS1Params: string[];
  unlockedS2Params: string[];
  multiEvalSymbols: string[];
  multiEvalResult: MultiSymbolBacktestResponse | null;
  aiFocusNonce: number;
  s1RangeMode: S1RangeMode;
  s2RangeMode: S2RangeMode;
  startDate: string;
  endDate: string;
  pendingApply: PendingBacktestApply | null;
  setResult: (result: BacktestResult | null) => void;
  setSelectedTrade: (key: string | null, ts: number | null) => void;
  setLastConfig: (config: Partial<BacktestConfig> | null) => void;
  setFormDraft: (draft: Partial<BacktestFormValues> | null) => void;
  setAdvancedOpen: (open: boolean) => void;
  setStrategyParamsOpen: (open: boolean) => void;
  setPanelCollapsed: (collapsed: boolean) => void;
  setRightPanelOpen: (open: boolean) => void;
  setRightPanelTab: (tab: BacktestRightTab) => void;
  toggleParamUnlock: (strategy: "s1" | "s2", key: string) => void;
  setUnlockedParams: (strategy: "s1" | "s2", keys: string[]) => void;
  setMultiEvalSymbols: (symbols: string[]) => void;
  setMultiEvalResult: (result: MultiSymbolBacktestResponse | null) => void;
  requestAiFocus: () => void;
  setRangeDraft: (patch: {
    s1RangeMode?: S1RangeMode;
    s2RangeMode?: S2RangeMode;
    startDate?: string;
    endDate?: string;
  }) => void;
  queueApplyAndRun: (payload: Omit<PendingBacktestApply, "nonce">) => void;
  clearPendingApply: () => void;
  clearResult: () => void;
}

export const useBacktestStore = create<BacktestViewState>()(
  persist(
    (set) => ({
      result: null,
      selectedTradeKey: null,
      selectedTradeTs: null,
      lastConfig: null,
      formDraft: null,
      advancedOpen: false,
      strategyParamsOpen: true,
      panelCollapsed: false,
      rightPanelOpen: true,
      rightPanelTab: "ai",
      unlockedS1Params: DEFAULT_UNLOCKED_S1_KEYS,
      unlockedS2Params: DEFAULT_UNLOCKED_S2_KEYS,
      multiEvalSymbols: [],
      multiEvalResult: null,
      aiFocusNonce: 0,
      s1RangeMode: "30d",
      s2RangeMode: "7",
      startDate: "",
      endDate: "",
      pendingApply: null,
      setResult: (result) => set({ result }),
      setSelectedTrade: (selectedTradeKey, selectedTradeTs) =>
        set({ selectedTradeKey, selectedTradeTs }),
      setLastConfig: (lastConfig) => set({ lastConfig }),
      setFormDraft: (formDraft) => set({ formDraft }),
      setAdvancedOpen: (advancedOpen) => set({ advancedOpen }),
      setStrategyParamsOpen: (strategyParamsOpen) => set({ strategyParamsOpen }),
      setPanelCollapsed: (panelCollapsed) => set({ panelCollapsed }),
      setRightPanelOpen: (rightPanelOpen) => set({ rightPanelOpen }),
      setRightPanelTab: (rightPanelTab) => set({ rightPanelTab }),
      toggleParamUnlock: (strategy, key) =>
        set((state) => {
          const field = strategy === "s2" ? "unlockedS2Params" : "unlockedS1Params";
          const cur = state[field];
          const next = cur.includes(key)
            ? cur.filter((k) => k !== key)
            : [...cur, key];
          return { [field]: next } as Partial<BacktestViewState>;
        }),
      setUnlockedParams: (strategy, keys) =>
        set(() =>
          strategy === "s2"
            ? { unlockedS2Params: [...keys] }
            : { unlockedS1Params: [...keys] }
        ),
      setMultiEvalSymbols: (multiEvalSymbols) => set({ multiEvalSymbols }),
      setMultiEvalResult: (multiEvalResult) => set({ multiEvalResult }),
      requestAiFocus: () => set({ aiFocusNonce: Date.now() }),
      setRangeDraft: (patch) => set((state) => ({ ...state, ...patch })),
      queueApplyAndRun: (payload) =>
        set({
          pendingApply: { ...payload, nonce: Date.now() },
        }),
      clearPendingApply: () => set({ pendingApply: null }),
      clearResult: () =>
        set({ result: null, selectedTradeKey: null, selectedTradeTs: null }),
    }),
    {
      name: "quant-terminal-backtest-draft",
      partialize: (state) => ({
        formDraft: state.formDraft,
        lastConfig: state.lastConfig,
        advancedOpen: state.advancedOpen,
        strategyParamsOpen: state.strategyParamsOpen,
        panelCollapsed: state.panelCollapsed,
        rightPanelOpen: state.rightPanelOpen,
        rightPanelTab: state.rightPanelTab,
        unlockedS1Params: state.unlockedS1Params,
        unlockedS2Params: state.unlockedS2Params,
        multiEvalSymbols: state.multiEvalSymbols,
        s1RangeMode: state.s1RangeMode,
        s2RangeMode: state.s2RangeMode,
        startDate: state.startDate,
        endDate: state.endDate,
      }),
    }
  )
);
