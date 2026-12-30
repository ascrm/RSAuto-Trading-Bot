import type {
  S1FixedParamsOverride,
  SearchSpaceDiffItem,
  SearchSpaceOverride,
  SessionOverrideDiffItem,
  SessionRiskOverride,
} from "@/types/optimizer";

export interface AgentToolCallTrace {
  tool: string;
  args: Record<string, unknown>;
  resultBytes: number;
}

export interface OptimizerProposal {
  proposalId: string;
  title: string;
  rationale: string;
  strategy: string;
  timeframe: string;
  symbols: string[];
  lookbackMonths: number;
  maxRounds: number;
  trialsPerRound: number;
  isDays: number;
  oosDays: number;
  embargoDays?: number;
  minOosTrades: number;
  enableShort: boolean;
  initialUsdt: number;
  searchSpaceOverride?: SearchSpaceOverride;
  spaceDiffs?: SearchSpaceDiffItem[];
  riskOverride?: SessionRiskOverride;
  fixedParamsOverride?: S1FixedParamsOverride;
  overrideDiffs?: SessionOverrideDiffItem[];
  estimatedFolds: number;
  devDays: number;
  holdoutDays: number;
  estimatedTrials: number;
  createdAtTs: number;
}

export interface AgentMessageMetadata {
  proposals?: OptimizerProposal[];
  reasoning?: string;
  truncated?: boolean;
  error?: boolean;
  cardType?: "session_launched" | "session_linked" | string;
  sessionId?: string;
}

export interface AgentChatMessage {
  id: number;
  threadId: string;
  role: "user" | "assistant" | "system_card" | string;
  content: string;
  toolCalls: AgentToolCallTrace[];
  metadata?: AgentMessageMetadata;
  model: string;
  createdAtTs: number;
}

export interface AgentChatThread {
  threadId: string;
  title: string;
  context: Record<string, unknown>;
  createdAtTs: number;
  updatedAtTs: number;
}

export interface AgentChatContext {
  route?: string;
  sessionId?: string | null;
  activeSessionId?: string | null;
  linkedSessionIds?: string[];
  symbol?: string | null;
}

export interface AgentChatReply {
  threadId: string;
  userMessage: AgentChatMessage;
  assistantMessage: AgentChatMessage;
}

export type AgentStreamEvent =
  | { event: "meta"; data: { threadId: string; userMessage: AgentChatMessage; model: string } }
  | { event: "tool_start"; data: { callId: string; tool: string; args: Record<string, unknown> } }
  | {
      event: "tool_end";
      data: { callId: string; tool: string; args: Record<string, unknown>; resultBytes: number };
    }
  | { event: "proposal"; data: { proposal: OptimizerProposal } }
  | { event: "reasoning_delta"; data: { text: string } }
  | { event: "delta"; data: { text: string } }
  | { event: "done"; data: { threadId: string; assistantMessage: AgentChatMessage } }
  | { event: "error"; data: { message: string } };
