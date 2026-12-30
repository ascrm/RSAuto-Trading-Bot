import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { BacktestFormValues } from "@/components/backtest/BacktestParamsSections";
import type { S1RangeMode, S2RangeMode } from "@/components/backtest/strategyMeta";
import type { BacktestConfig, BacktestResult } from "@/types/backtest";

export interface PendingBacktestApply {
  nonce: number;
  config: Partial<BacktestConfig>;
  s1RangeMode: S1RangeMode;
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
      strategyParamsOpen: false,
      panelCollapsed: false,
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
        s1RangeMode: state.s1RangeMode,
        s2RangeMode: state.s2RangeMode,
        startDate: state.startDate,
        endDate: state.endDate,
      }),
    }
  )
);
