import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  Loader2,
  Plus,
  Send,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  deleteAgentThread,
  fetchAgentMessages,
  fetchAgentThreads,
  streamAgentChatMessage,
} from "@/api/endpoints";
import { MarkdownRenderer } from "@/components/agent/MarkdownRenderer";
import { ParamActionCard } from "@/components/agent/ParamActionCard";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import { useBacktestStore } from "@/stores/useBacktestStore";
import type {
  AgentChatMessage,
  ParamActionProposal,
} from "@/types/agent";
import { cn } from "@/utils/cn";
import { isImeComposing } from "@/utils/keyboard";

const STARTER_PROMPTS = [
  {
    label: "帮我提高收益",
    prompt:
      "基于当前工作台的参数和结果，只在已解锁参数里帮我跑几组回测对比，看看有没有更高收益的方案，并给我方案卡片。",
  },
  {
    label: "帮我压低回撤",
    prompt:
      "结合当前亏损最惨的几笔单子，只在已解锁参数里帮我调整对比，尽量把最大回撤降下来同时保持盈利，给我方案卡片。",
  },
  {
    label: "顺便验算其他几个币",
    prompt:
      "用我当前工作台的参数帮我快速验算一下主流几个永续币种，看看这套参数整体盈利情况如何。",
  },
];

const TOOL_LABELS: Record<string, string> = {
  get_system_config_and_params: "读取账户配置",
  run_backtest_batch: "并行回测对比",
  run_multi_symbol_check: "多币种验算",
  propose_param_action: "生成调参方案",
  list_recent_backtests: "查看历史回测",
  get_strategy_implementation: "核对策略规则",
};

interface LiveToolPill {
  callId: string;
  tool: string;
  done: boolean;
}

export interface BacktestAiPanelProps {
  workbenchContext: Record<string, unknown>;
  contextSummary: string;
  runtimeMode: string;
  runtimeRiskConfig?: Record<string, number>;
  onPreviewInChart: (action: ParamActionProposal) => void;
  onOpenApplyModal: (action: ParamActionProposal) => void;
}

export function BacktestAiPanel({
  workbenchContext,
  contextSummary,
  runtimeMode,
  runtimeRiskConfig,
  onPreviewInChart,
  onOpenApplyModal,
}: BacktestAiPanelProps) {
  const queryClient = useQueryClient();
  const aiFocusNonce = useBacktestStore((s) => s.aiFocusNonce);

  const [threadId, setThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AgentChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [streamReasoning, setStreamReasoning] = useState("");
  const [reasoningExpanded, setReasoningExpanded] = useState(false);
  const [liveTools, setLiveTools] = useState<LiveToolPill[]>([]);
  const [liveActions, setLiveActions] = useState<ParamActionProposal[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const threadsQuery = useQuery({
    queryKey: ["agent-threads"],
    queryFn: fetchAgentThreads,
    staleTime: 15_000,
  });
  const threads = threadsQuery.data ?? [];

  useEffect(() => {
    if (!threadId && threads.length > 0 && !streaming) {
      setThreadId(threads[0].threadId);
    }
  }, [threads, threadId, streaming]);

  useEffect(() => {
    if (!threadId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    void fetchAgentMessages(threadId)
      .then((list) => {
        if (!cancelled) setMessages(list);
      })
      .catch(() => {
        if (!cancelled) setMessages([]);
      });
    return () => {
      cancelled = true;
    };
  }, [threadId]);

  useEffect(() => {
    if (aiFocusNonce > 0) {
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [aiFocusNonce]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, streamText, liveTools, liveActions]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleNewThread = () => {
    abortRef.current?.abort();
    setStreaming(false);
    setStreamText("");
    setStreamReasoning("");
    setLiveTools([]);
    setLiveActions([]);
    setThreadId(null);
    setMessages([]);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };

  const handleDeleteThread = async () => {
    if (!threadId) return;
    const id = threadId;
    try {
      await deleteAgentThread(id);
      setThreadId(null);
      setMessages([]);
      void queryClient.invalidateQueries({ queryKey: ["agent-threads"] });
      toast.info("已删除当前对话");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "删除对话失败");
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setStreaming(false);
  };

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || streaming) return;

      const tempUserMsg: AgentChatMessage = {
        id: -Date.now(),
        threadId: threadId ?? "",
        role: "user",
        content: text,
        toolCalls: [],
        model: "",
        createdAtTs: Date.now(),
      };
      setMessages((prev) => [...prev, tempUserMsg]);
      setInput("");
      setStreaming(true);
      setStreamText("");
      setStreamReasoning("");
      setReasoningExpanded(false);
      setLiveTools([]);
      setLiveActions([]);

      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        await streamAgentChatMessage(
          {
            threadId,
            message: text,
            context: {
              route: "/backtest",
              symbol: String(workbenchContext.symbol ?? ""),
              workbench: workbenchContext,
            },
          },
          {
            signal: ctrl.signal,
            onEvent: (evt) => {
              if (evt.event === "meta") {
                const tid = evt.data.threadId;
                setThreadId(tid);
                setMessages((prev) =>
                  prev.map((m) => (m.id === tempUserMsg.id ? evt.data.userMessage : m))
                );
                void queryClient.invalidateQueries({ queryKey: ["agent-threads"] });
              } else if (evt.event === "tool_start") {
                setLiveTools((prev) => [
                  ...prev,
                  { callId: evt.data.callId, tool: evt.data.tool, done: false },
                ]);
              } else if (evt.event === "tool_end") {
                setLiveTools((prev) =>
                  prev.map((t) =>
                    t.callId === evt.data.callId ? { ...t, done: true } : t
                  )
                );
              } else if (evt.event === "param_action") {
                setLiveActions((prev) => [...prev, evt.data.paramAction]);
              } else if (evt.event === "reasoning_delta") {
                setStreamReasoning((prev) => prev + evt.data.text);
              } else if (evt.event === "delta") {
                setStreamText((prev) => prev + evt.data.text);
              } else if (evt.event === "done") {
                const asst = evt.data.assistantMessage;
                setMessages((prev) => [...prev, asst]);
                setStreamText("");
                setStreamReasoning("");
                setLiveTools([]);
                setLiveActions([]);
                void queryClient.invalidateQueries({ queryKey: ["agent-threads"] });
              } else if (evt.event === "error") {
                toast.error(evt.data.message || "AI 响应异常");
              }
            },
          }
        );
      } catch (err) {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          toast.error(err instanceof Error ? err.message : "发送消息失败");
        }
      } finally {
        setStreaming(false);
        abortRef.current = null;
      }
    },
    [queryClient, streaming, threadId, workbenchContext]
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-panel">
      {/* 会话管理行 */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-line/70 px-2.5 py-2">
        <Select
          value={threadId ?? "__new__"}
          onValueChange={(v) => {
            if (v === "__new__") {
              handleNewThread();
            } else {
              setThreadId(v);
            }
          }}
        >
          <SelectTrigger size="sm" className="h-7 min-w-0 flex-1 text-xs">
            <SelectValue placeholder="新对话" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__new__">新对话</SelectItem>
            {threads.map((t) => (
              <SelectItem key={t.threadId} value={t.threadId}>
                <span className="block max-w-[210px] truncate">{t.title}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Tooltip content="新建对话">
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className="h-7 w-7 shrink-0"
            onClick={handleNewThread}
            aria-label="新建对话"
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
        </Tooltip>
        {threadId ? (
          <Tooltip content="删除当前对话">
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="h-7 w-7 shrink-0 text-muted hover:text-down"
              onClick={() => void handleDeleteThread()}
              aria-label="删除当前对话"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </Tooltip>
        ) : null}
      </div>

      {/* 上下文提示条 */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line/50 bg-canvas/50 px-3 py-1.5 text-[10.5px] text-muted">
        <span className="truncate">{contextSummary}</span>
      </div>

      {/* 消息区域 */}
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {messages.length === 0 && !streaming ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 py-6 text-center">
            <div className="flex h-9 w-9 items-center justify-center rounded-full border border-accent/35 bg-accent/10 text-accent-soft">
              <Sparkles className="h-4 w-4" />
            </div>
            <p className="max-w-[240px] text-xs leading-relaxed text-muted">
              我会读取你左侧的参数和已解锁项，按前 60% 调参、后 40% 未见行情自动验卷，用大白话给你对比结果。
            </p>
            <div className="flex w-full max-w-[260px] flex-col gap-1.5">
              {STARTER_PROMPTS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => void sendMessage(item.prompt)}
                  className="rounded-md border border-line bg-control px-3 py-2 text-left text-xs text-ink transition-colors hover:border-accent/50 hover:bg-hover"
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {messages.map((msg) => {
              if (msg.role === "user") {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[88%] rounded-lg rounded-br-sm border border-accent/35 bg-accent/15 px-3 py-2 text-xs leading-relaxed text-ink">
                      {msg.content}
                    </div>
                  </div>
                );
              }
              if (msg.role !== "assistant") return null;
              const actions = msg.metadata?.paramActions ?? [];
              return (
                <div key={msg.id} className="space-y-1.5">
                  <div className="rounded-lg rounded-bl-sm border border-line/70 bg-elevated/55 px-3 py-2 text-xs leading-relaxed text-ink">
                    <MarkdownRenderer content={msg.content || "（无文本输出）"} />
                  </div>
                  {actions.map((act) => (
                    <ParamActionCard
                      key={act.actionId}
                      action={act}
                      runtimeMode={runtimeMode}
                      runtimeRiskConfig={runtimeRiskConfig}
                      onPreviewInChart={onPreviewInChart}
                      onOpenApplyModal={onOpenApplyModal}
                    />
                  ))}
                </div>
              );
            })}

            {streaming ? (
              <div className="space-y-2">
                {liveTools.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {liveTools.map((t) => (
                      <span
                        key={t.callId}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px]",
                          t.done
                            ? "border-up/35 bg-up/10 text-up"
                            : "border-accent/40 bg-accent/10 text-accent-soft"
                        )}
                      >
                        {!t.done ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : null}
                        {TOOL_LABELS[t.tool] ?? t.tool}
                      </span>
                    ))}
                  </div>
                ) : null}

                {streamReasoning ? (
                  <div className="rounded-md border border-line/60 bg-canvas/50">
                    <button
                      type="button"
                      onClick={() => setReasoningExpanded((v) => !v)}
                      className="flex w-full items-center gap-1 px-2.5 py-1.5 text-[10.5px] text-muted hover:text-ink"
                    >
                      {reasoningExpanded ? (
                        <ChevronDown className="h-3 w-3" />
                      ) : (
                        <ChevronRight className="h-3 w-3" />
                      )}
                      <span>思考过程</span>
                    </button>
                    {reasoningExpanded ? (
                      <div className="border-t border-line/50 px-2.5 py-2 text-[11px] leading-relaxed text-muted whitespace-pre-wrap">
                        {streamReasoning}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {streamText ? (
                  <div className="rounded-lg rounded-bl-sm border border-line/70 bg-elevated/55 px-3 py-2 text-xs leading-relaxed text-ink">
                    <MarkdownRenderer content={streamText} />
                  </div>
                ) : liveTools.length === 0 && !streamReasoning ? (
                  <div className="inline-flex items-center gap-1.5 text-xs text-muted">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    正在分析当前参数…
                  </div>
                ) : null}

                {liveActions.map((act) => (
                  <ParamActionCard
                    key={act.actionId}
                    action={act}
                    runtimeMode={runtimeMode}
                    runtimeRiskConfig={runtimeRiskConfig}
                    onPreviewInChart={onPreviewInChart}
                    onOpenApplyModal={onOpenApplyModal}
                  />
                ))}
              </div>
            ) : null}
          </>
        )}
      </div>

      {/* 输入栏 */}
      <div className="shrink-0 border-t border-line/70 p-2.5">
        <div className="flex items-end gap-1.5 rounded-md border border-line bg-control px-2.5 py-1.5 focus-within:border-accent/60">
          <textarea
            ref={inputRef}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !isImeComposing(e)) {
                e.preventDefault();
                void sendMessage(input);
              }
            }}
            placeholder="说说你想怎么调参（Enter 发送）…"
            className="max-h-24 min-h-[36px] flex-1 resize-none bg-transparent text-xs leading-relaxed text-ink outline-none placeholder:text-muted"
          />
          {streaming ? (
            <Button
              type="button"
              size="icon-sm"
              variant="danger"
              className="h-7 w-7 shrink-0"
              onClick={handleStop}
              aria-label="停止生成"
            >
              <Square className="h-3 w-3" />
            </Button>
          ) : (
            <Button
              type="button"
              size="icon-sm"
              className="h-7 w-7 shrink-0"
              disabled={!input.trim()}
              onClick={() => void sendMessage(input)}
              aria-label="发送"
            >
              <Send className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
