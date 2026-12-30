export interface AgentToolCallTrace {
  tool: string;
  args: Record<string, unknown>;
  resultBytes: number;
}

export interface ParamDiffItem {
  param: string;
  label: string;
  currentVal: number;
  newVal: number;
}

export interface SplitMetricsSnapshot {
  totalReturnPct?: number;
  buyAndHoldPct?: number;
  maxDrawdownPct?: number;
  profitFactor?: number;
  winRatePct?: number;
  tradeCount?: number;
  closedTrades?: number;
  finalEquity?: number;
}

export interface SplitValidationSummary {
  enabled: boolean;
  trainDays: number;
  examDays: number;
  trainMetrics?: SplitMetricsSnapshot | null;
  examMetrics?: SplitMetricsSnapshot | null;
}

export interface ParamActionProposal {
  actionId: string;
  title: string;
  rationale: string;
  strategy: "s1_donchian" | "s2_oi_funding" | string;
  symbol: string;
  market: "futures" | "spot" | string;
  timeframe: string;
  days: number;
  enableShort?: boolean;
  enable2a?: boolean;
  enable2b?: boolean;
  params: Record<string, number>;
  paramDiffs?: ParamDiffItem[];
  riskOverrides?: Record<string, number | boolean> | null;
  metrics?: Record<string, number> | null;
  splitValidation?: SplitValidationSummary | null;
  createdAtTs: number;
}

export interface AgentMessageMetadata {
  paramActions?: ParamActionProposal[];
  reasoning?: string;
  truncated?: boolean;
  error?: boolean;
}

export interface AgentChatMessage {
  id: number;
  threadId: string;
  role: "user" | "assistant" | string;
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
  symbol?: string | null;
  workbench?: Record<string, unknown>;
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
  | { event: "param_action"; data: { paramAction: ParamActionProposal } }
  | { event: "reasoning_delta"; data: { text: string } }
  | { event: "delta"; data: { text: string } }
  | { event: "done"; data: { threadId: string; assistantMessage: AgentChatMessage } }
  | { event: "error"; data: { message: string } };
