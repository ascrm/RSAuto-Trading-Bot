import { create } from "zustand";

interface AgentChatState {
  open: boolean;
  activeThreadId: string | null;
  contextSessionId: string | null;
  draftPrompt: string | null;
  setOpen: (open: boolean) => void;
  toggleOpen: () => void;
  setActiveThreadId: (threadId: string | null) => void;
  setContextSessionId: (sessionId: string | null) => void;
  openWithPrompt: (prompt: string, sessionId?: string | null) => void;
  clearDraftPrompt: () => void;
}

export const useAgentChatStore = create<AgentChatState>((set) => ({
  open: false,
  activeThreadId: null,
  contextSessionId: null,
  draftPrompt: null,
  setOpen: (open) => set({ open }),
  toggleOpen: () => set((s) => ({ open: !s.open })),
  setActiveThreadId: (activeThreadId) => set({ activeThreadId }),
  setContextSessionId: (contextSessionId) => set({ contextSessionId }),
  openWithPrompt: (prompt, sessionId) =>
    set((s) => ({
      open: true,
      contextSessionId: sessionId !== undefined ? sessionId : s.contextSessionId,
      draftPrompt: prompt,
    })),
  clearDraftPrompt: () => set({ draftPrompt: null }),
}));
