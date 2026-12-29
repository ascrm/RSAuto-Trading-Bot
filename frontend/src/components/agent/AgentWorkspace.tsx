import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Bot,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  FileSearch,
  Loader2,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  TrendingDown,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { fetchAgentMessages, streamAgentChatMessage } from "@/api/endpoints";
import { MarkdownRenderer } from "@/components/agent/MarkdownRenderer";
import { OptimizerProposalCard } from "@/components/agent/OptimizerProposalCard";
import { SessionSummaryCard } from "@/components/agent/SessionSummaryCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useOptimizerStore } from "@/stores/useOptimizerStore";
import type { AgentChatMessage, AgentToolCallTrace, OptimizerProposal } from "@/types/agent";
import { cn } from "@/utils/cn";
import { formatTime } from "@/utils/format";
import { isImeComposing } from "@/utils/keyboard";

function upsertMessage(
  list: AgentChatMessage[],
  msg: AgentChatMessage
): AgentChatMessage[] {
  const idx = list.findIndex((m) => m.id === msg.id);
  if (idx >= 0) {
    const next = list.slice();
    next[idx] = msg;
    return next;
  }
  return [...list, msg];
}

const QUICK_CARDS = [
  {
    icon: Sparkles,
    title: "设计 S1 优化提案",
    subtitle: "读取配置与近期实验，生成待确认的参数搜索提案。",
    prompt: "请读取当前系统配置与最近实验，帮我设计并提案一个新的 S1 防过拟合优化方案",
  },
  {
    icon: FileSearch,
    title: "审计当前优化会话",
    subtitle: "核查 IS/OOS 衰减、高原正期望率与 2x 滑点压测。",
    prompt: "请审计当前关联的优化会话：检查 IS/OOS 衰减、高原正期望率、2x滑点压测和能否上实盘",
  },
  {
    icon: TrendingDown,
    title: "分析最差亏损单",
    subtitle: "定位震荡市磨损来源，给出收窄搜索空间建议。",
    prompt: "请查一下当前最优实验的 OOS 最差亏损单，分析横盘震荡磨损来源并给出收窄搜索空间建议",
  },
  {
    icon: Activity,
    title: "退化与参数包体检",
    subtitle: "检查 L0~L3 实盘退化监控与签名包完整性。",
    prompt: "检查当前实盘退化监控 L0~L3 状态与已签发策略参数包签名完整性",
  },
];

interface LiveToolPill {
  callId: string;
  tool: string;
  args: Record<string, unknown>;
  done: boolean;
  resultBytes?: number;
}

interface HoveredTurnState {
  id: number;
  index: number;
  content: string;
  createdAtTs: number;
  x: number;
  y: number;
}

export function AgentWorkspace({
  threadId,
  activeSessionId,
  onThreadCreated,
  onClearLinkedSession,
  pendingPrompt,
  onConsumePendingPrompt,
}: {
  threadId: string | null;
  activeSessionId: string | null;
  onThreadCreated: (tid: string) => void;
  onClearLinkedSession: () => void;
  pendingPrompt: string | null;
  onConsumePendingPrompt: () => void;
}) {
  const queryClient = useQueryClient();
  const chatFocusNonce = useOptimizerStore((s) => s.chatFocusNonce);

  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<AgentChatMessage[]>(() =>
    threadId
      ? queryClient.getQueryData<AgentChatMessage[]>(["agent-messages", threadId]) ?? []
      : []
  );
  const [streaming, setStreaming] = useState(false);
  const [streamContent, setStreamContent] = useState("");
  const [streamReasoning, setStreamReasoning] = useState("");
  const [streamReasoningOpen, setStreamReasoningOpen] = useState(true);
  const [streamTools, setStreamTools] = useState<LiveToolPill[]>([]);
  const [streamProposals, setStreamProposals] = useState<OptimizerProposal[]>([]);
  const [expandedTraces, setExpandedTraces] = useState<Set<number>>(new Set());
  const [expandedReasonings, setExpandedReasonings] = useState<Set<number>>(new Set());

  const [showScrollTop, setShowScrollTop] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [activeTurnId, setActiveTurnId] = useState<number | null>(null);
  const [highlightedTurnId, setHighlightedTurnId] = useState<number | null>(null);
  const [hoveredTurn, setHoveredTurn] = useState<HoveredTurnState | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const streamRunIdRef = useRef(0);
  const manualStopRef = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const shouldStickBottomRef = useRef(true);
  const prevThreadRef = useRef<string | null>(threadId);
  const scrollRafRef = useRef<number>(0);
  const highlightTimerRef = useRef<number>(0);

  const cancelActiveStream = useCallback(() => {
    streamRunIdRef.current += 1;
    manualStopRef.current = false;
    const ctrl = abortRef.current;
    abortRef.current = null;
    ctrl?.abort();
  }, []);

  const messagesQuery = useQuery({
    queryKey: ["agent-messages", threadId],
    queryFn: () => fetchAgentMessages(threadId as string),
    enabled: Boolean(threadId),
  });

  const userTurns = useMemo(
    () => messages.filter((m) => m.role === "user"),
    [messages]
  );

  // 自动同步当前线程消息并避免切换线程闪烁
  useEffect(() => {
    if (prevThreadRef.current !== threadId) {
      cancelActiveStream();
      setStreaming(false);
      setStreamContent("");
      setStreamReasoning("");
      setStreamTools([]);
      setStreamProposals([]);
      setExpandedTraces(new Set());
      setExpandedReasonings(new Set());
      setHoveredTurn(null);
      setHighlightedTurnId(null);
      setActiveTurnId(null);
      setShowScrollTop(false);
      setShowScrollBottom(false);
      shouldStickBottomRef.current = true;
      prevThreadRef.current = threadId;

      if (threadId) {
        const cached = queryClient.getQueryData<AgentChatMessage[]>([
          "agent-messages",
          threadId,
        ]);
        setMessages(cached ?? []);
      } else {
        setMessages([]);
      }
      return;
    }

    if (!threadId) {
      if (!streaming) {
        setMessages([]);
      }
      return;
    }
    if (messagesQuery.data && !streaming) {
      setMessages(messagesQuery.data);
    }
  }, [threadId, messagesQuery.data, streaming, queryClient, cancelActiveStream]);

  useEffect(() => {
    if (chatFocusNonce > 0) {
      textareaRef.current?.focus();
    }
  }, [chatFocusNonce]);

  // 输入框自动增高（44px ~ 160px）
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const next = Math.min(160, Math.max(44, el.scrollHeight));
    el.style.height = `${next}px`;
  }, [input]);

  const updateScrollIndicators = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldStickBottomRef.current = distance < 120;
    setShowScrollTop(el.scrollTop > 320);
    setShowScrollBottom(distance > 160);

    const containerRect = el.getBoundingClientRect();
    const nodes = el.querySelectorAll<HTMLElement>("[data-user-turn-id]");
    let currentId: number | null = null;
    nodes.forEach((node) => {
      const topRel = node.getBoundingClientRect().top - containerRect.top;
      if (topRel <= 120) {
        const parsed = Number(node.dataset.userTurnId);
        if (Number.isFinite(parsed)) currentId = parsed;
      }
    });
    if (currentId === null && nodes.length > 0) {
      const firstId = Number(nodes[0].dataset.userTurnId);
      if (Number.isFinite(firstId)) currentId = firstId;
    }
    setActiveTurnId((prev) => (prev === currentId ? prev : currentId));
  }, []);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (shouldStickBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
    const raf = window.requestAnimationFrame(updateScrollIndicators);
    return () => window.cancelAnimationFrame(raf);
  }, [
    messages.length,
    streamContent,
    streamReasoning,
    streamTools.length,
    streamProposals.length,
    updateScrollIndicators,
  ]);

  useEffect(() => {
    return () => {
      cancelActiveStream();
      if (scrollRafRef.current) window.cancelAnimationFrame(scrollRafRef.current);
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    };
  }, [cancelActiveStream]);

  const handleScroll = () => {
    if (hoveredTurn) setHoveredTurn(null);
    if (scrollRafRef.current) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      updateScrollIndicators();
    });
  };

  const scrollToTurn = (turnId: number) => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const target = container.querySelector<HTMLElement>(
      `[data-user-turn-id="${turnId}"]`
    );
    if (!target) return;
    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const nextTop = container.scrollTop + (targetRect.top - containerRect.top) - 20;
    container.scrollTo({ top: Math.max(0, nextTop), behavior: "smooth" });
    setActiveTurnId(turnId);
    setHighlightedTurnId(turnId);
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedTurnId((prev) => (prev === turnId ? null : prev));
    }, 900);
  };

  const scrollToTop = () => {
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const scrollToBottom = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    shouldStickBottomRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  const resetStreamState = () => {
    setStreamContent("");
    setStreamReasoning("");
    setStreamTools([]);
    setStreamProposals([]);
  };

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || streaming) return;

    shouldStickBottomRef.current = true;
    setInput("");
    setStreaming(true);
    resetStreamState();
    setStreamReasoningOpen(true);

    const tempId = -Date.now();
    const tempUser: AgentChatMessage = {
      id: tempId,
      threadId: threadId ?? "__pending__",
      role: "user",
      content: text,
      toolCalls: [],
      model: "",
      createdAtTs: Date.now(),
    };
    setMessages((prev) => [...prev, tempUser]);

    const controller = new AbortController();
    const runId = ++streamRunIdRef.current;
    manualStopRef.current = false;
    abortRef.current = controller;
    const isCurrentRun = () =>
      streamRunIdRef.current === runId && abortRef.current === controller;

    let resolvedTid = threadId;
    let accContent = "";
    let accReasoning = "";
    const accProposals: OptimizerProposal[] = [];
    const accTraces: AgentToolCallTrace[] = [];

    try {
      const { receivedDone } = await streamAgentChatMessage(
        {
          threadId,
          message: text,
          context: {
            route: "/optimizer",
            sessionId: activeSessionId,
            activeSessionId,
          },
        },
        {
          signal: controller.signal,
          onEvent: (evt) => {
            if (!isCurrentRun()) return;
            if (evt.event === "meta") {
              resolvedTid = evt.data.threadId;
              prevThreadRef.current = resolvedTid;
              if (evt.data.threadId !== threadId) {
                onThreadCreated(evt.data.threadId);
                void queryClient.invalidateQueries({
                  queryKey: ["agent-messages", evt.data.threadId],
                });
              }
              setMessages((prev) => {
                const withoutDup = prev.filter(
                  (m) => m.id !== tempId && m.id !== evt.data.userMessage.id
                );
                return [...withoutDup, evt.data.userMessage];
              });
              void queryClient.invalidateQueries({ queryKey: ["agent-threads"] });
            } else if (evt.event === "tool_start") {
              setStreamTools((prev) => [
                ...prev,
                {
                  callId: evt.data.callId,
                  tool: evt.data.tool,
                  args: evt.data.args,
                  done: false,
                },
              ]);
            } else if (evt.event === "tool_end") {
              accTraces.push({
                tool: evt.data.tool,
                args: evt.data.args,
                resultBytes: evt.data.resultBytes,
              });
              setStreamTools((prev) =>
                prev.map((p) =>
                  p.callId === evt.data.callId
                    ? { ...p, done: true, resultBytes: evt.data.resultBytes }
                    : p
                )
              );
            } else if (evt.event === "proposal") {
              accProposals.push(evt.data.proposal);
              setStreamProposals((prev) => [...prev, evt.data.proposal]);
            } else if (evt.event === "reasoning_delta") {
              accReasoning += evt.data.text;
              setStreamReasoning(accReasoning);
            } else if (evt.event === "delta") {
              accContent += evt.data.text;
              setStreamContent(accContent);
            } else if (evt.event === "error") {
              toast.error(evt.data.message);
            } else if (evt.event === "done") {
              resolvedTid = evt.data.threadId;
              setMessages((prev) => upsertMessage(prev, evt.data.assistantMessage));
              resetStreamState();
              void queryClient.invalidateQueries({ queryKey: ["agent-threads"] });
              void queryClient.invalidateQueries({
                queryKey: ["agent-messages", evt.data.threadId],
              });
            }
          },
        }
      );

      if (!isCurrentRun()) return;
      if (!receivedDone) {
        if (accContent.trim() || accProposals.length > 0 || accReasoning.trim()) {
          setMessages((prev) => [
            ...prev,
            {
              id: -Date.now() - 1,
              threadId: resolvedTid ?? "__truncated__",
              role: "assistant",
              content: accContent.trim() || "流式连接提前结束。",
              toolCalls: accTraces,
              metadata: {
                proposals: accProposals,
                reasoning: accReasoning || undefined,
                truncated: true,
              },
              model: "",
              createdAtTs: Date.now(),
            },
          ]);
        }
        resetStreamState();
        toast.warning("流式连接提前结束，已保留已生成内容");
        if (resolvedTid) {
          void queryClient.invalidateQueries({
            queryKey: ["agent-messages", resolvedTid],
          });
        }
      }
    } catch (err) {
      if (!isCurrentRun()) return;
      const aborted = err instanceof DOMException && err.name === "AbortError";
      if (aborted) {
        if (manualStopRef.current) {
          if (accContent.trim() || accProposals.length > 0 || accReasoning.trim()) {
            setMessages((prev) => [
              ...prev,
              {
                id: -Date.now() - 1,
                threadId: resolvedTid ?? "__aborted__",
                role: "assistant",
                content: accContent.trim() || "已手动停止生成。",
                toolCalls: accTraces,
                metadata: {
                  proposals: accProposals,
                  reasoning: accReasoning || undefined,
                  truncated: true,
                },
                model: "",
                createdAtTs: Date.now(),
              },
            ]);
          }
          toast.info("已停止生成");
        }
      } else {
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        setInput((cur) => (cur ? cur : text));
        toast.error(err instanceof Error ? err.message : "流式对话失败");
      }
      resetStreamState();
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      if (streamRunIdRef.current === runId) {
        manualStopRef.current = false;
        setStreaming(false);
      }
    }
  };

  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;

  useEffect(() => {
    if (!pendingPrompt || streaming) return;
    const p = pendingPrompt;
    onConsumePendingPrompt();
    void sendMessageRef.current(p);
  }, [pendingPrompt, streaming, onConsumePendingPrompt]);

  const handleStop = () => {
    manualStopRef.current = true;
    abortRef.current?.abort();
  };

  const handleCopyMessage = (content: string) => {
    void navigator.clipboard
      ?.writeText(content)
      .then(() => toast.success("已复制回复内容"))
      .catch(() => undefined);
  };

  const lastUserMsg = [...messages].reverse().find((m) => m.role === "user");
  const lastAssistantIdx = (() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "assistant") return i;
    }
    return -1;
  })();

  const toggleSet = (
    setter: React.Dispatch<React.SetStateAction<Set<number>>>,
    id: number
  ) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const isLoadingThread = Boolean(threadId) && messagesQuery.isLoading && !streaming && messages.length === 0;
  const showWelcome = !isLoadingThread && !streaming && messages.length === 0;
  const showTurnRail = !isLoadingThread && userTurns.length >= 2;
  const shortSessionId = activeSessionId
    ? activeSessionId.length > 14
      ? `opt_…${activeSessionId.slice(-6)}`
      : activeSessionId
    : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas">
      {/* 对话主滚动舞台 */}
      <div className="chat-stage-container relative flex min-h-0 flex-1 overflow-hidden">
        {/* 左侧提问历史圆点导航轨 */}
        {showTurnRail ? (
          <nav
            aria-label="本次对话提问历史导航"
            onMouseLeave={() => setHoveredTurn(null)}
            className="chat-turn-rail scrollbar-none absolute left-2.5 top-1/2 z-20 flex max-h-[56%] -translate-y-1/2 flex-col items-center gap-1 overflow-y-auto rounded-full border border-transparent px-1 py-1.5 transition-colors hover:border-line hover:bg-panel hover:shadow-lg"
          >
            {userTurns.map((turn, idx) => {
              const isActive = activeTurnId === turn.id;
              return (
                <button
                  key={turn.id}
                  type="button"
                  aria-label={`跳转到第 ${idx + 1} 轮提问`}
                  onClick={() => scrollToTurn(turn.id)}
                  onMouseEnter={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setHoveredTurn({
                      id: turn.id,
                      index: idx,
                      content: turn.content,
                      createdAtTs: turn.createdAtTs,
                      x: rect.right + 12,
                      y: Math.min(
                        window.innerHeight - 120,
                        Math.max(12, rect.top - 12)
                      ),
                    });
                  }}
                  onMouseLeave={() => setHoveredTurn(null)}
                  className="group/dot flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
                >
                  <span
                    className={cn(
                      "rounded-full transition-all",
                      isActive
                        ? "h-2 w-2 bg-accent shadow-[0_0_0_3px_rgba(41,98,255,0.3)]"
                        : "h-1.5 w-1.5 bg-muted opacity-75 group-hover/dot:scale-125 group-hover/dot:bg-ink group-hover/dot:opacity-100"
                    )}
                  />
                </button>
              );
            })}
          </nav>
        ) : null}

        {/* 消息滚动容器 */}
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="chat-stage-pad min-h-0 flex-1 overflow-y-auto py-5"
        >
          <div className="mx-auto w-full max-w-[820px] space-y-5">
            {/* 切换线程骨架屏 */}
            {isLoadingThread ? (
              <div className="space-y-5 py-2" aria-label="加载对话历史中">
                <div className="flex justify-end">
                  <div className="h-10 w-[52%] animate-pulse rounded-2xl bg-elevated/80" />
                </div>
                <div className="flex items-start gap-3">
                  <div className="h-6 w-6 shrink-0 animate-pulse rounded-md bg-elevated" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 w-[82%] animate-pulse rounded bg-panel" />
                    <div className="h-4 w-[66%] animate-pulse rounded bg-panel" />
                    <div className="h-20 w-full animate-pulse rounded-lg bg-panel" />
                  </div>
                </div>
                <div className="flex justify-end">
                  <div className="h-9 w-[38%] animate-pulse rounded-2xl bg-elevated/80" />
                </div>
              </div>
            ) : null}

            {/* 精炼欢迎空状态 */}
            {showWelcome ? (
              <div className="py-10">
                <div className="mb-7 flex flex-col items-center text-center">
                  <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-accent/45 bg-accent/15 text-accent-soft">
                    <Bot className="h-5 w-5" />
                  </div>
                  <h2 className="text-base font-semibold text-ink">
                    AI 量化优化与反过拟合审计工作台
                  </h2>
                  <p className="mt-1.5 max-w-[500px] text-xs leading-relaxed text-muted">
                    基于真实 SQLite 账本与只读工具给出证据化审计，所有优化提案均需人工确认后才会启动。
                  </p>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {QUICK_CARDS.map(({ icon: Icon, title, subtitle, prompt }) => (
                    <button
                      key={title}
                      type="button"
                      onClick={() => void sendMessage(prompt)}
                      className="group flex items-start gap-3 rounded-xl border border-line bg-panel/90 p-3.5 text-left transition-all hover:border-accent/55 hover:bg-elevated/60"
                    >
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-accent/25 bg-accent/10 text-accent-soft transition-colors group-hover:border-accent/50 group-hover:bg-accent/20">
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[12.5px] font-semibold text-ink group-hover:text-accent-soft">
                          {title}
                        </div>
                        <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">
                          {subtitle}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {/* 消息列表 */}
            {messages.map((msg, idx) => {
              if (msg.role === "system_card") {
                const sid = msg.metadata?.sessionId;
                return (
                  <div key={msg.id} className="w-full">
                    {sid ? (
                      <SessionSummaryCard
                        sessionId={sid}
                        onAskAudit={(targetId) =>
                          void sendMessage(
                            `请对优化会话 ${targetId} 做一次完整的反过拟合深度审计（检查 IS/OOS 衰减、高原正期望率、压力测试、最差亏损单及盲测状态）。`
                          )
                        }
                      />
                    ) : (
                      <div className="rounded-lg border border-line bg-panel px-3 py-2 text-xs text-muted">
                        {msg.content}
                      </div>
                    )}
                  </div>
                );
              }

              if (msg.role === "user") {
                const isHighlighted = highlightedTurnId === msg.id;
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div
                      data-user-turn-id={msg.id}
                      className={cn(
                        "max-w-[78%] rounded-2xl rounded-br-sm bg-accent/90 px-3.5 py-2.5 text-[13px] leading-relaxed text-white shadow-sm",
                        isHighlighted && "turn-highlight"
                      )}
                    >
                      <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                    </div>
                  </div>
                );
              }

              const traceOpen = expandedTraces.has(msg.id);
              const reasonOpen = expandedReasonings.has(msg.id);
              const reasoning = msg.metadata?.reasoning;
              const proposals = msg.metadata?.proposals ?? [];
              const isLastAssistant = idx === lastAssistantIdx;

              return (
                <div key={msg.id} className="group/msg flex items-start gap-3">
                  <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-accent/35 bg-accent/15 text-accent-soft">
                    <Bot className="h-3.5 w-3.5" />
                  </div>

                  <div className="min-w-0 flex-1 space-y-2">
                    {reasoning ? (
                      <div className="rounded-lg border border-line/70 bg-panel/80 px-3 py-1.5">
                        <button
                          type="button"
                          onClick={() => toggleSet(setExpandedReasonings, msg.id)}
                          className="flex w-full items-center gap-1.5 text-[11px] text-muted transition-colors hover:text-ink"
                        >
                          {reasonOpen ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                          <span>深度思考过程</span>
                        </button>
                        {reasonOpen ? (
                          <div className="mt-1.5 whitespace-pre-wrap border-t border-line/60 pt-1.5 text-[11.5px] leading-relaxed text-muted">
                            {reasoning}
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    <div className="min-w-0">
                      <MarkdownRenderer content={msg.content} />
                    </div>

                    {proposals.map((prop) => (
                      <OptimizerProposalCard
                        key={prop.proposalId}
                        proposal={prop}
                        threadId={threadId}
                      />
                    ))}

                    {msg.toolCalls?.length ? (
                      <div className="rounded-lg border border-line/70 bg-panel/80 px-3 py-1.5">
                        <button
                          type="button"
                          onClick={() => toggleSet(setExpandedTraces, msg.id)}
                          className="flex items-center gap-1.5 text-[11px] text-muted transition-colors hover:text-ink"
                        >
                          {traceOpen ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                          <Database className="h-3 w-3 text-up" />
                          <span>已调用 {msg.toolCalls.length} 次只读校验工具</span>
                        </button>
                        {traceOpen ? (
                          <div className="mt-1.5 space-y-1 border-t border-line/60 pt-1.5">
                            {msg.toolCalls.map((tc, i) => (
                              <div
                                key={i}
                                className="num rounded bg-canvas px-2 py-1 text-[10.5px] text-muted"
                              >
                                <strong className="text-ink">{tc.tool}</strong>(
                                {JSON.stringify(tc.args)}) · {tc.resultBytes}B
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    <div
                      className={cn(
                        "flex items-center justify-between pt-0.5 text-[10.5px] text-muted/80 transition-opacity",
                        isLastAssistant
                          ? "opacity-100"
                          : "opacity-0 group-hover/msg:opacity-100 focus-within:opacity-100"
                      )}
                    >
                      <div className="flex items-center gap-2">
                        {msg.model ? <span className="num">{msg.model}</span> : null}
                        {msg.metadata?.truncated ? (
                          <Badge variant="warn" className="px-1.5 py-0 text-[10px]">
                            已中断
                          </Badge>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleCopyMessage(msg.content)}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-hover hover:text-ink"
                        >
                          <Copy className="h-3 w-3" /> 复制
                        </button>
                        {isLastAssistant && lastUserMsg && !streaming ? (
                          <button
                            type="button"
                            onClick={() => void sendMessage(lastUserMsg.content)}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-hover hover:text-ink"
                          >
                            <RotateCcw className="h-3 w-3" /> 重新生成
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* 流式响应（开放式文档流） */}
            {streaming ? (
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-accent/55 bg-accent/20 text-accent-soft">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                </div>
                <div className="min-w-0 flex-1 space-y-2.5">
                  {streamTools.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {streamTools.map((tp) => (
                        <span
                          key={tp.callId}
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px]",
                            tp.done
                              ? "border-up/40 bg-up/10 text-up"
                              : "border-accent/40 bg-accent/10 text-accent-soft"
                          )}
                        >
                          {tp.done ? (
                            <Database className="h-3 w-3" />
                          ) : (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          )}
                          <span className="font-mono">{tp.tool}</span>
                          {tp.done && tp.resultBytes !== undefined ? (
                            <span className="num text-[10px] opacity-80">
                              {tp.resultBytes}B
                            </span>
                          ) : null}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {streamReasoning ? (
                    <div className="rounded-lg border border-line/70 bg-panel/80 px-3 py-1.5">
                      <button
                        type="button"
                        onClick={() => setStreamReasoningOpen((o) => !o)}
                        className="flex w-full items-center gap-1.5 text-[11px] text-muted hover:text-ink"
                      >
                        {streamReasoningOpen ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                        <span>思考中…</span>
                      </button>
                      {streamReasoningOpen ? (
                        <div className="mt-1.5 whitespace-pre-wrap border-t border-line/60 pt-1.5 text-[11.5px] leading-relaxed text-muted">
                          {streamReasoning}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {streamContent ? (
                    <MarkdownRenderer content={streamContent} />
                  ) : (
                    <div className="flex items-center gap-2 pt-0.5 text-xs text-muted">
                      <span>正在核查账本并流式生成回复…</span>
                    </div>
                  )}

                  {streamProposals.map((prop) => (
                    <OptimizerProposalCard
                      key={prop.proposalId}
                      proposal={prop}
                      threadId={threadId}
                    />
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {/* 右下角回到顶部 / 回到底部悬浮按钮 */}
        {showScrollTop || showScrollBottom ? (
          <div className="absolute bottom-4 right-4 z-20 flex flex-col gap-1.5">
            {showScrollTop ? (
              <button
                type="button"
                aria-label="回到顶部"
                title="回到顶部"
                onClick={scrollToTop}
                className="ui-fade-in flex h-8 w-8 items-center justify-center rounded-full border border-line-strong bg-elevated/90 text-muted shadow-lg backdrop-blur-sm transition-all hover:border-accent/60 hover:text-ink"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
            ) : null}
            {showScrollBottom ? (
              <button
                type="button"
                aria-label="回到底部"
                title="回到底部"
                onClick={scrollToBottom}
                className="ui-fade-in relative flex h-8 w-8 items-center justify-center rounded-full border border-line-strong bg-elevated/90 text-muted shadow-lg backdrop-blur-sm transition-all hover:border-accent/60 hover:text-ink"
              >
                <ArrowDown className="h-3.5 w-3.5" />
                {streaming ? (
                  <span className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-accent ring-2 ring-elevated animate-pulse" />
                ) : null}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* 提问预览浮层通过 Portal 挂载到 body，避免 @container 改变 fixed 包含块 */}
      {hoveredTurn && typeof document !== "undefined"
        ? createPortal(
            <div
              style={{ left: hoveredTurn.x, top: hoveredTurn.y }}
              className="ui-pop-in pointer-events-none fixed z-50 w-[260px] rounded-lg border border-line-strong bg-elevated/95 p-2.5 shadow-[0_12px_32px_rgba(0,0,0,0.6)] backdrop-blur-md"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-medium text-accent-soft">
                  第 {hoveredTurn.index + 1} 轮提问
                </span>
                <span className="num text-[10px] text-muted">
                  {formatTime(hoveredTurn.createdAtTs)}
                </span>
              </div>
              <p className="mt-1 line-clamp-3 break-words text-xs leading-relaxed text-ink">
                {hoveredTurn.content}
              </p>
            </div>,
            document.body
          )
        : null}

      {/* 底部一体化圆角输入胶囊 */}
      <div className="shrink-0 border-t border-line/70 bg-canvas px-4 pb-3.5 pt-2.5 sm:px-6">
        <div className="mx-auto w-full max-w-[820px]">
          <div className="rounded-xl border border-line-strong/80 bg-control transition-all focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !isImeComposing(e)) {
                  e.preventDefault();
                  void sendMessage(input);
                }
              }}
              rows={1}
              placeholder="输入问题、反过拟合审计需求，或让 AI 提案一个新的 S1 优化方案…"
              className="block max-h-[160px] min-h-[44px] w-full resize-none overflow-y-auto bg-transparent px-3.5 pb-1.5 pt-3 text-[13px] leading-relaxed text-ink outline-none placeholder:text-muted/65"
            />
            <div className="flex items-center justify-between gap-2 px-2.5 pb-2 pt-1">
              <div className="flex min-w-0 items-center gap-2 text-[11px] text-muted">
                {shortSessionId ? (
                  <span
                    title={activeSessionId ?? undefined}
                    className="inline-flex max-w-[200px] items-center gap-1 rounded-md border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[10.5px] text-accent-soft"
                  >
                    <span className="truncate">{shortSessionId}</span>
                    <button
                      type="button"
                      aria-label="解除关联会话"
                      onClick={onClearLinkedSession}
                      className="shrink-0 rounded hover:bg-accent/20"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ) : null}
                <span className="hidden shrink-0 items-center gap-1 text-[10.5px] text-up/90 sm:inline-flex">
                  <ShieldCheck className="h-3 w-3" /> 人机共决
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <span className="hidden text-[10.5px] text-muted/70 md:inline">
                  Enter 发送 · Shift+Enter 换行
                </span>
                {streaming ? (
                  <Button
                    variant="danger"
                    size="xs"
                    onClick={handleStop}
                    className="h-7 px-2.5"
                  >
                    <Square className="h-3 w-3 fill-current" /> 停止
                  </Button>
                ) : (
                  <Button
                    size="xs"
                    onClick={() => void sendMessage(input)}
                    disabled={!input.trim()}
                    className="h-7 px-2.5"
                  >
                    <Send className="h-3 w-3" /> 发送
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
