import { create } from "zustand";
import type { CreateOptimizerSessionRequest, OptimizerProgress } from "@/types/optimizer";

export type ReportDrawerTab = "wfa" | "plateau" | "attribution" | "ai" | "trades" | "vault";
export type RightPanelMode = "report" | "sessions";
export type SystemStatusModalTab = "drift" | "profiles" | "params" | "risk";

const SUBMITTED_PROPOSALS_KEY = "quant_opt_submitted_proposals";
const MAX_SUBMITTED_PROPOSALS = 100;

function readSubmittedProposals(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(SUBMITTED_PROPOSALS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function writeSubmittedProposals(map: Record<string, string>): void {
  try {
    const entries = Object.entries(map);
    const trimmed =
      entries.length > MAX_SUBMITTED_PROPOSALS
        ? Object.fromEntries(entries.slice(entries.length - MAX_SUBMITTED_PROPOSALS))
        : map;
    window.localStorage.setItem(SUBMITTED_PROPOSALS_KEY, JSON.stringify(trimmed));
  } catch {
    // 忽略本地存储写入异常
  }
}

export interface OptimizerModalDraft extends Partial<CreateOptimizerSessionRequest> {
  title?: string;
  rationale?: string;
}

interface OptimizerState {
  activeSessionId: string | null;
  reportSessionId: string | null;
  liveProgressBySession: Record<string, OptimizerProgress>;
  rightPanelOpen: boolean;
  rightPanelMode: RightPanelMode;
  reportDrawerOpen: boolean;
  reportDrawerTab: ReportDrawerTab;
  sessionsDrawerOpen: boolean;
  driftModalOpen: boolean;
  driftModalTab: SystemStatusModalTab;
  createModalOpen: boolean;
  createModalDraft: OptimizerModalDraft | null;
  submittedProposals: Record<string, string>;
  chatFocusNonce: number;
  setActiveSessionId: (sessionId: string | null) => void;
  setReportSessionId: (sessionId: string | null) => void;
  setLiveProgress: (progress: OptimizerProgress) => void;
  clearLiveProgress: (sessionId: string) => void;
  openReportDrawer: (tab?: ReportDrawerTab, sessionId?: string | null) => void;
  closeReportDrawer: () => void;
  setReportDrawerTab: (tab: ReportDrawerTab) => void;
  setSessionsDrawerOpen: (open: boolean) => void;
  setRightPanelMode: (mode: RightPanelMode) => void;
  setRightPanelOpen: (open: boolean) => void;
  toggleRightPanel: (defaultMode?: RightPanelMode) => void;
  setDriftModalOpen: (open: boolean) => void;
  openDriftModal: (tab?: SystemStatusModalTab) => void;
  setDriftModalTab: (tab: SystemStatusModalTab) => void;
  openCreateModal: (draft?: OptimizerModalDraft | null) => void;
  closeCreateModal: () => void;
  markProposalSubmitted: (proposalId: string, sessionId: string) => void;
  requestChatFocus: () => void;
}

export const useOptimizerStore = create<OptimizerState>((set) => ({
  activeSessionId: null,
  reportSessionId: null,
  liveProgressBySession: {},
  rightPanelOpen: false,
  rightPanelMode: "report",
  reportDrawerOpen: false,
  reportDrawerTab: "wfa",
  sessionsDrawerOpen: false,
  driftModalOpen: false,
  driftModalTab: "drift",
  createModalOpen: false,
  createModalDraft: null,
  submittedProposals: readSubmittedProposals(),
  chatFocusNonce: 0,
  setActiveSessionId: (activeSessionId) => set({ activeSessionId }),
  setReportSessionId: (reportSessionId) => set({ reportSessionId }),
  setLiveProgress: (progress) =>
    set((s) => {
      if (progress.status === "RUNNING") {
        return {
          liveProgressBySession: {
            ...s.liveProgressBySession,
            [progress.sessionId]: progress,
          },
        };
      }
      const next = { ...s.liveProgressBySession };
      delete next[progress.sessionId];
      return { liveProgressBySession: next };
    }),
  clearLiveProgress: (sessionId) =>
    set((s) => {
      if (!(sessionId in s.liveProgressBySession)) return s;
      const next = { ...s.liveProgressBySession };
      delete next[sessionId];
      return { liveProgressBySession: next };
    }),
  openReportDrawer: (tab, sessionId) =>
    set((s) => ({
      rightPanelOpen: true,
      rightPanelMode: "report",
      reportDrawerOpen: true,
      sessionsDrawerOpen: false,
      reportDrawerTab: tab ?? s.reportDrawerTab,
      reportSessionId:
        sessionId !== undefined ? sessionId : (s.reportSessionId ?? s.activeSessionId),
    })),
  closeReportDrawer: () =>
    set({
      rightPanelOpen: false,
      reportDrawerOpen: false,
      sessionsDrawerOpen: false,
    }),
  setReportDrawerTab: (reportDrawerTab) => set({ reportDrawerTab }),
  setSessionsDrawerOpen: (open) =>
    set(
      open
        ? {
            rightPanelOpen: true,
            rightPanelMode: "sessions",
            sessionsDrawerOpen: true,
            reportDrawerOpen: false,
          }
        : {
            rightPanelOpen: false,
            sessionsDrawerOpen: false,
            reportDrawerOpen: false,
          }
    ),
  setRightPanelMode: (mode) =>
    set((s) => ({
      rightPanelMode: mode,
      reportDrawerOpen: s.rightPanelOpen && mode === "report",
      sessionsDrawerOpen: s.rightPanelOpen && mode === "sessions",
    })),
  setRightPanelOpen: (open) =>
    set((s) => ({
      rightPanelOpen: open,
      reportDrawerOpen: open && s.rightPanelMode === "report",
      sessionsDrawerOpen: open && s.rightPanelMode === "sessions",
    })),
  toggleRightPanel: (defaultMode) =>
    set((s) => {
      if (s.rightPanelOpen) {
        return {
          rightPanelOpen: false,
          reportDrawerOpen: false,
          sessionsDrawerOpen: false,
        };
      }
      const mode: RightPanelMode =
        defaultMode ?? ((s.reportSessionId ?? s.activeSessionId) ? "report" : "sessions");
      return {
        rightPanelOpen: true,
        rightPanelMode: mode,
        reportDrawerOpen: mode === "report",
        sessionsDrawerOpen: mode === "sessions",
      };
    }),
  setDriftModalOpen: (driftModalOpen) => set({ driftModalOpen }),
  openDriftModal: (tab = "drift") => set({ driftModalOpen: true, driftModalTab: tab }),
  setDriftModalTab: (driftModalTab) => set({ driftModalTab }),
  openCreateModal: (draft = null) => set({ createModalOpen: true, createModalDraft: draft }),
  closeCreateModal: () => set({ createModalOpen: false, createModalDraft: null }),
  markProposalSubmitted: (proposalId, sessionId) =>
    set((s) => {
      const next = { ...s.submittedProposals, [proposalId]: sessionId };
      writeSubmittedProposals(next);
      return { submittedProposals: next };
    }),
  requestChatFocus: () => set((s) => ({ chatFocusNonce: s.chatFocusNonce + 1 })),
}));
