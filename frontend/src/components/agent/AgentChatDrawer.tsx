import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  ChevronDown,
  ChevronRight,
  Database,
  Loader2,
  Plus,
  Send,
  ShieldCheck,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  deleteAgentThread,
  fetchAgentMessages,
  fetchAgentThreads,
  sendAgentChatMessage,
} from "@/api/endpoints";
import { MarkdownRenderer } from "@/components/agent/MarkdownRenderer";
import { OptimizerProposalCard } from "@/components/agent/OptimizerProposalCard";
import { SessionSummaryCard } from "@/components/agent/SessionSummaryCard";
import { ConfirmActionDialog } from "@/components/optimizer/ConfirmActionDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAgentChatStore } from "@/stores/useAgentChatStore";
import { useMarketStore } from "@/stores/useMarketStore";
import type { AgentChatMessage } from "@/types/agent";
import { cn } from "@/utils/cn";
import { isImeComposing } from "@/utils/keyboard";

const QUICK_PROMPTS = [
  "用通俗语言解释 S1 可调 4 个参数与锁死风控红线的含义",
  "审计当前优化会话是否存在过拟合风险，能上实盘吗？",
  "分析当前最优实验的 OOS 最差亏损单和横盘磨损",
  "检查当前实盘退化监控状态与已签发参数包",
];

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

export function AgentChatDrawer() {
  const location = useLocation();
  const queryClient = useQueryClient();

  const open = useAgentChatStore((s) => s.open);
  const activeThreadId = useAgentChatStore((s) => s.activeThreadId);
  const contextSessionId = useAgentChatStore((s) => s.contextSessionId);
  const draftPrompt = useAgentChatStore((s) => s.draftPrompt);
  const setOpen = useAgentChatStore((s) => s.setOpen);
  const setActiveThreadId = useAgentChatStore((s) => s.setActiveThreadId);
  const clearDraftPrompt = useAgentChatStore((s) => s.clearDraftPrompt);
  const activeSymbol = useMarketStore((s) => s.activeSymbol);

  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [localMessages, setLocalMessages] = useState<AgentChatMessage[]>([]);
  const [expandedTraces, setExpandedTraces] = useState<Set<number>>(new Set());
  const [expandedReasonings, setExpandedReasonings] = useState<Set<number>>(new Set());
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingThread, setDeletingThread] = useState(false);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const reqIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const cancelPendingRequest = useCallback(() => {
    reqIdRef.current += 1;
    const ctrl = abortRef.current;
    abortRef.current = null;
    ctrl?.abort();
    setSending(false);
  }, []);

  const threadsQuery = useQuery({
    queryKey: ["agent-threads"],
    queryFn: fetchAgentThreads,
    enabled: open,
  });

  const messagesQuery = useQuery({
    queryKey: ["agent-messages", activeThreadId],
    queryFn: () => fetchAgentMessages(activeThreadId as string),
    enabled: open && Boolean(activeThreadId),
  });

  useEffect(() => {
    if (!activeThreadId) {
      setLocalMessages([]);
      return;
    }
    if (messagesQuery.data && !sending) {
      setLocalMessages(messagesQuery.data);
    }
  }, [activeThreadId, messagesQuery.data, sending]);

  useEffect(() => {
    if (open && !activeThreadId && threadsQuery.data?.length) {
      setActiveThreadId(threadsQuery.data[0].threadId);
    }
  }, [open, activeThreadId, threadsQuery.data, setActiveThreadId]);

  useEffect(() => {
    if (draftPrompt && open) {
      setInput(draftPrompt);
      clearDraftPrompt();
    }
  }, [draftPrompt, open, clearDraftPrompt]);

  useEffect(() => {
    if (!open) return;
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [open, localMessages.length, sending]);

  useEffect(() => {
    if (!open || confirmDeleteOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, confirmDeleteOpen, setOpen]);

  useEffect(() => {
    return () => {
      cancelPendingRequest();
    };
  }, [cancelPendingRequest]);

  if (!open) return null;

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

  const handleSend = async (rawText?: string) => {
    const text = (rawText ?? input).trim();
    if (!text || sending) return;
    setInput("");
    setSending(true);

    const tempId = -Date.now();
    const tempUserMsg: AgentChatMessage = {
      id: tempId,
      threadId: activeThreadId ?? "pending",
      role: "user",
      content: text,
      toolCalls: [],
      model: "",
      createdAtTs: Date.now(),
    };
    setLocalMessages((prev) => [...prev, tempUserMsg]);

    const reqId = ++reqIdRef.current;
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const reply = await sendAgentChatMessage(
        {
          threadId: activeThreadId,
          message: text,
          context: {
            route: location.pathname,
            sessionId: contextSessionId,
            symbol: activeSymbol,
          },
        },
        { signal: controller.signal }
      );
      if (reqIdRef.current !== reqId) return;
      if (reply.threadId !== activeThreadId) {
        setActiveThreadId(reply.threadId);
      }
      setLocalMessages((prev) => {
        const cleaned = prev.filter((m) => m.id !== tempId);
        return upsertMessage(upsertMessage(cleaned, reply.userMessage), reply.assistantMessage);
      });
      void queryClient.invalidateQueries({ queryKey: ["agent-threads"] });
      void queryClient.invalidateQueries({ queryKey: ["agent-messages", reply.threadId] });
    } catch (err) {
      if (reqIdRef.current !== reqId) return;
      setLocalMessages((prev) => prev.filter((m) => m.id !== tempId));
      setInput((cur) => (cur ? cur : text));
      const aborted = err instanceof DOMException && err.name === "AbortError";
      if (!aborted) {
        toast.error(err instanceof Error ? err.message : "发送消息失败");
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      if (reqIdRef.current === reqId) {
        setSending(false);
      }
    }
  };

  const handleSwitchThread = (v: string) => {
    cancelPendingRequest();
    setExpandedTraces(new Set());
    setExpandedReasonings(new Set());
    if (v === "__new__") {
      setActiveThreadId(null);
      setLocalMessages([]);
    } else {
      setActiveThreadId(v);
      const cached = queryClient.getQueryData<AgentChatMessage[]>(["agent-messages", v]);
      setLocalMessages(cached ?? []);
    }
  };

  const handleNewThread = () => {
    cancelPendingRequest();
    setActiveThreadId(null);
    setLocalMessages([]);
    setExpandedTraces(new Set());
    setExpandedReasonings(new Set());
  };

  const handleConfirmDeleteThread = async () => {
    if (!activeThreadId) return;
    const tid = activeThreadId;
    cancelPendingRequest();
    setDeletingThread(true);
    try {
      await deleteAgentThread(tid);
      setActiveThreadId(null);
      setLocalMessages([]);
      setConfirmDeleteOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["agent-threads"] });
      toast.info("已删除该对话线程");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "删除失败");
    } finally {
      setDeletingThread(false);
    }
  };

  const activeThreadTitle =
    threadsQuery.data?.find((t) => t.threadId === activeThreadId)?.title ?? activeThreadId ?? "";

  return (
    <aside
      aria-label="AI 量化审计对话面板"
      className="fixed inset-y-0 right-0 z-40 flex w-[min(94vw,460px)] flex-col border-l border-line-strong bg-panel shadow-[0_0_50px_rgba(0,0,0,0.65)]"
    >
      {/* 头部 */}
      <header className="shrink-0 space-y-2 border-b border-line bg-elevated/60 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Bot className="h-4 w-4 shrink-0 text-accent-soft" />
            <span className="truncate text-sm font-semibold text-ink">AI 量化审计助手</span>
            <Badge variant="up" className="shrink-0 text-[10px]">
              <ShieldCheck className="h-3 w-3" /> 只读安全
            </Badge>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted hover:text-ink"
            onClick={() => setOpen(false)}
            aria-label="关闭对话面板"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <Select
              value={activeThreadId ?? "__new__"}
              onValueChange={handleSwitchThread}
            >
              <SelectTrigger className="h-7 text-xs">
                <SelectValue placeholder="新对话" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__new__">+ 当前新对话（未保存）</SelectItem>
                {(threadsQuery.data ?? []).map((t) => (
                  <SelectItem key={t.threadId} value={t.threadId}>
                    {t.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Tooltip content="开启新对话">
            <Button variant="secondary" size="xs" onClick={handleNewThread}>
              <Plus className="h-3.5 w-3.5" /> 新对话
            </Button>
          </Tooltip>
          {activeThreadId ? (
            <Tooltip content="删除当前对话">
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted hover:text-down"
                onClick={() => setConfirmDeleteOpen(true)}
                aria-label="删除当前对话"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </Tooltip>
          ) : null}
        </div>

        <div className="num flex flex-wrap items-center gap-1.5 text-[10px] text-muted">
          <span className="rounded border border-line bg-canvas px-1.5 py-0.5">
            页面：{location.pathname}
          </span>
          {contextSessionId ? (
            <span className="rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 text-accent-soft">
              已关联会话：{contextSessionId.replace(/^opt_/, "")}
            </span>
          ) : null}
        </div>
      </header>

      {/* 消息列表 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {!localMessages.length ? (
          <div className="space-y-3 pt-4">
            <div className="rounded-md border border-line bg-elevated/40 p-3 text-xs leading-relaxed text-muted">
              我是你的<strong className="text-ink">只读量化审计与答疑助手</strong>。你可以随时问我看不懂的参数、指标公式，或让我直接查 SQLite 账本帮你审计某次优化会话的过拟合风险。
            </div>
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-muted">快捷提问</div>
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void handleSend(q)}
                  className="w-full rounded-md border border-line bg-canvas px-3 py-2 text-left text-xs text-ink transition-colors hover:border-accent/50 hover:bg-hover"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {localMessages.map((msg) => {
          if (msg.role === "system_card") {
            const sid = msg.metadata?.sessionId;
            return (
              <div key={msg.id} className="w-full">
                {sid ? (
                  <SessionSummaryCard
                    sessionId={sid}
                    onAskAudit={(targetId) =>
                      void handleSend(
                        `请对优化会话 ${targetId} 做一次完整的反过拟合深度审计（检查 IS/OOS 衰减、高原正期望率、压力测试、最差亏损单及盲测状态）。`
                      )
                    }
                  />
                ) : (
                  <div className="rounded-lg border border-line bg-elevated/40 px-3 py-2 text-xs text-muted">
                    {msg.content}
                  </div>
                )}
              </div>
            );
          }

          const isUser = msg.role === "user";
          const traceOpen = expandedTraces.has(msg.id);
          const reasonOpen = expandedReasonings.has(msg.id);
          const reasoning = msg.metadata?.reasoning;
          const proposals = msg.metadata?.proposals ?? [];

          return (
            <div
              key={msg.id}
              className={cn("flex flex-col", isUser ? "items-end" : "items-start")}
            >
              <div
                className={cn(
                  "max-w-[92%] rounded-lg px-3 py-2.5",
                  isUser
                    ? "bg-accent text-white text-[12.5px] leading-relaxed"
                    : "w-full border border-line bg-elevated/60 text-ink"
                )}
              >
                {isUser ? (
                  <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                ) : (
                  <div className="space-y-2">
                    {reasoning ? (
                      <div className="rounded border border-line/70 bg-canvas/60 px-2.5 py-1.5">
                        <button
                          type="button"
                          onClick={() => toggleSet(setExpandedReasonings, msg.id)}
                          className="flex w-full items-center gap-1 text-[10.5px] text-muted hover:text-ink"
                        >
                          {reasonOpen ? (
                            <ChevronDown className="h-3 w-3" />
                          ) : (
                            <ChevronRight className="h-3 w-3" />
                          )}
                          <span>深度思考过程</span>
                        </button>
                        {reasonOpen ? (
                          <div className="mt-1 whitespace-pre-wrap border-t border-line/60 pt-1 text-[11px] leading-relaxed text-muted">
                            {reasoning}
                          </div>
                        ) : null}
                      </div>
                    ) : null}

                    <MarkdownRenderer content={msg.content} className="text-[12.5px]" />

                    {proposals.map((prop) => (
                      <OptimizerProposalCard
                        key={prop.proposalId}
                        proposal={prop}
                        threadId={activeThreadId}
                      />
                    ))}
                  </div>
                )}

                {!isUser && msg.toolCalls?.length ? (
                  <div className="mt-2 border-t border-line/70 pt-1.5">
                    <button
                      type="button"
                      onClick={() => toggleSet(setExpandedTraces, msg.id)}
                      className="flex items-center gap-1 text-[10px] text-muted hover:text-ink"
                    >
                      {traceOpen ? (
                        <ChevronDown className="h-3 w-3" />
                      ) : (
                        <ChevronRight className="h-3 w-3" />
                      )}
                      <Database className="h-3 w-3 text-up" />
                      已核查真实账本数据（{msg.toolCalls.length} 次只读查询）
                    </button>
                    {traceOpen ? (
                      <div className="mt-1.5 space-y-1">
                        {msg.toolCalls.map((tc, i) => (
                          <div
                            key={i}
                            className="num rounded bg-canvas px-2 py-1 text-[10px] text-muted"
                          >
                            <strong className="text-ink">{tc.tool}</strong>(
                            {JSON.stringify(tc.args)}) · {tc.resultBytes}B
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
              {!isUser && msg.model ? (
                <span className="num mt-0.5 px-1 text-[10px] text-muted/80">{msg.model}</span>
              ) : null}
            </div>
          );
        })}

        {sending ? (
          <div className="flex items-center gap-2 rounded-lg border border-line bg-elevated/40 px-3 py-2 text-xs text-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-soft" />
            正在查询账本并思考回答…
          </div>
        ) : null}
        <div ref={scrollEndRef} />
      </div>

      {/* 底部输入栏 */}
      <footer className="shrink-0 border-t border-line bg-elevated/40 p-3">
        {localMessages.length > 0 ? (
          <div className="mb-2 flex gap-1.5 overflow-x-auto pb-0.5">
            {QUICK_PROMPTS.slice(0, 3).map((q) => (
              <button
                key={q}
                type="button"
                disabled={sending}
                onClick={() => void handleSend(q)}
                className="shrink-0 rounded border border-line bg-canvas px-2 py-1 text-[10px] text-muted transition-colors hover:border-accent/50 hover:text-ink disabled:opacity-50"
              >
                {q.slice(0, 14)}…
              </button>
            ))}
          </div>
        ) : null}
        <div className="flex items-end gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !isImeComposing(e)) {
                e.preventDefault();
                void handleSend();
              }
            }}
            rows={2}
            placeholder="提问参数含义、审计某次优化会话过拟合风险…（Enter 发送，Shift+Enter 换行）"
            className="min-h-[42px] max-h-[120px] flex-1 resize-none rounded-md border border-line bg-control px-3 py-2 text-xs text-ink outline-none placeholder:text-muted focus:border-accent focus:ring-2 focus:ring-accent/25"
          />
          {sending ? (
            <Tooltip content="停止请求">
              <Button
                variant="danger"
                size="icon"
                className="h-[42px] w-[42px] shrink-0"
                onClick={cancelPendingRequest}
                aria-label="停止请求"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </Button>
            </Tooltip>
          ) : (
            <Button
              size="icon"
              className="h-[42px] w-[42px] shrink-0"
              disabled={!input.trim()}
              onClick={() => void handleSend()}
              aria-label="发送消息"
            >
              <Send className="h-4 w-4" />
            </Button>
          )}
        </div>
        <div className="mt-1.5 text-center text-[10px] text-muted/80">
          Ctrl/Cmd+J 开关面板 · Esc 关闭 · 严格只读账本与配置
        </div>
      </footer>

      <ConfirmActionDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        tone="danger"
        title="删除当前对话？"
        description="删除后该对话的全部消息记录将无法恢复，已关联的优化实验记录不受影响。"
        summary={
          activeThreadTitle ? (
            <div className="truncate font-medium text-ink">{activeThreadTitle}</div>
          ) : undefined
        }
        confirmText="确认删除"
        loading={deletingThread}
        onConfirm={() => void handleConfirmDeleteThread()}
      />
    </aside>
  );
}
