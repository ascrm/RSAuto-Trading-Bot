import { useEffect, useMemo, useRef } from "react";
import {
  MessageSquare,
  PanelLeftClose,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
import type { AgentChatThread } from "@/types/agent";
import { cn } from "@/utils/cn";
import { formatTime } from "@/utils/format";
import { isImeComposing } from "@/utils/keyboard";

function groupThreadsByDate(
  threads: AgentChatThread[]
): Array<{ label: string; items: AgentChatThread[] }> {
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const sevenDaysAgo = startOfToday - 6 * 24 * 3600 * 1000;

  const today: AgentChatThread[] = [];
  const last7: AgentChatThread[] = [];
  const earlier: AgentChatThread[] = [];

  for (const t of threads) {
    const ts = t.updatedAtTs || t.createdAtTs || 0;
    if (ts >= startOfToday) today.push(t);
    else if (ts >= sevenDaysAgo) last7.push(t);
    else earlier.push(t);
  }

  return [
    { label: "今天", items: today },
    { label: "近 7 天", items: last7 },
    { label: "更早", items: earlier },
  ].filter((g) => g.items.length > 0);
}

export interface OptimizerThreadsSidebarProps {
  width: number;
  threads: AgentChatThread[];
  activeThreadId: string | null;
  searchOpen: boolean;
  threadSearch: string;
  editingThreadId: string | null;
  editingTitle: string;
  onToggleSearch: () => void;
  onChangeSearch: (v: string) => void;
  onCloseSearch: () => void;
  onCollapse: () => void;
  onNewThread: () => void;
  onSelectThread: (tid: string) => void;
  onStartRename: (tid: string, curTitle: string) => void;
  onChangeEditingTitle: (v: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onRequestDeleteThread: (t: AgentChatThread) => void;
}

export function OptimizerThreadsSidebar({
  width,
  threads,
  activeThreadId,
  searchOpen,
  threadSearch,
  editingThreadId,
  editingTitle,
  onToggleSearch,
  onChangeSearch,
  onCloseSearch,
  onCollapse,
  onNewThread,
  onSelectThread,
  onStartRename,
  onChangeEditingTitle,
  onCommitRename,
  onCancelRename,
  onRequestDeleteThread,
}: OptimizerThreadsSidebarProps) {
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (searchOpen) {
      const timer = window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 40);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [searchOpen]);

  const filteredThreads = useMemo(() => {
    const kw = threadSearch.trim().toLowerCase();
    if (!kw) return threads;
    return threads.filter((t) => t.title.toLowerCase().includes(kw));
  }, [threads, threadSearch]);

  const groupedThreads = useMemo(
    () => groupThreadsByDate(filteredThreads),
    [filteredThreads]
  );

  const hasActiveFilter = threadSearch.trim().length > 0;

  return (
    <aside
      style={{ width }}
      className="flex h-full shrink-0 flex-col bg-panel"
    >
      <div className="flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-line px-2.5">
        <Button
          size="sm"
          variant="secondary"
          className="h-8 flex-1 justify-start px-2.5 text-xs"
          onClick={onNewThread}
        >
          <Plus className="h-3.5 w-3.5 shrink-0" /> 新建对话
        </Button>

        <Tooltip content={searchOpen ? "收起搜索" : "搜索对话"}>
          <button
            type="button"
            aria-label="搜索对话"
            onClick={onToggleSearch}
            className={cn(
              "relative flex h-8 w-8 shrink-0 items-center justify-center rounded-md border transition-colors",
              searchOpen
                ? "border-accent/50 bg-accent/15 text-accent-soft"
                : "border-transparent text-muted hover:bg-hover hover:text-ink"
            )}
          >
            <Search className="h-4 w-4" />
            {!searchOpen && hasActiveFilter ? (
              <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-accent" />
            ) : null}
          </button>
        </Tooltip>

        <Tooltip content="收起对话栏">
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8 shrink-0"
            aria-label="收起对话栏"
            onClick={onCollapse}
          >
            <PanelLeftClose className="h-4 w-4" />
          </Button>
        </Tooltip>
      </div>

      <div
        className={cn(
          "grid shrink-0 transition-[grid-template-rows,opacity] duration-200 ease-out",
          searchOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        )}
      >
        <div className="overflow-hidden">
          <div className="border-b border-line/70 px-2.5 py-2">
            <Input
              ref={searchInputRef}
              size="sm"
              prefix={<Search className="h-3.5 w-3.5" />}
              clearable
              onClear={() => onChangeSearch("")}
              value={threadSearch}
              onChange={(e) => onChangeSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  if (threadSearch) onChangeSearch("");
                  else onCloseSearch();
                }
              }}
              placeholder="搜索历史对话…"
            />
          </div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 pt-1">
        {groupedThreads.length === 0 ? (
          <div className="py-12 text-center text-[11.5px] text-muted">
            {threads.length === 0 ? "暂无历史对话" : "无匹配对话"}
          </div>
        ) : (
          groupedThreads.map((group) => (
            <div key={group.label} className="mb-1.5">
              <div className="px-2 pb-1 pt-2 text-[11px] font-medium text-muted/75">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map((t) => {
                  const isSelected = activeThreadId === t.threadId;
                  const isEditing = editingThreadId === t.threadId;
                  const linkedSid =
                    typeof t.context?.activeSessionId === "string"
                      ? t.context.activeSessionId.trim()
                      : "";
                  return (
                    <div
                      key={t.threadId}
                      onClick={() => !isEditing && onSelectThread(t.threadId)}
                      onDoubleClick={() => onStartRename(t.threadId, t.title)}
                      className={cn(
                        "group flex cursor-pointer items-center justify-between gap-1.5 rounded-md border-l-2 py-2 pl-2 pr-2 text-xs transition-colors",
                        isSelected
                          ? "border-l-accent bg-accent/15 text-ink"
                          : "border-l-transparent text-muted hover:bg-hover/60 hover:text-ink"
                      )}
                    >
                      {isEditing ? (
                        <Input
                          size="sm"
                          autoFocus
                          value={editingTitle}
                          onChange={(e) => onChangeEditingTitle(e.target.value)}
                          onBlur={onCommitRename}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !isImeComposing(e)) {
                              e.preventDefault();
                              onCommitRename();
                            }
                            if (e.key === "Escape") {
                              e.stopPropagation();
                              onCancelRename();
                            }
                          }}
                          className="h-6 border-accent px-1.5 text-xs"
                        />
                      ) : (
                        <>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <MessageSquare className="h-3 w-3 shrink-0 opacity-70" />
                              <span className="truncate font-medium">{t.title}</span>
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 pl-[18px] text-[10px] text-muted/75">
                              {linkedSid ? (
                                <span className="num rounded bg-elevated px-1 py-0 text-accent-soft/90">
                                  #{linkedSid.slice(-6)}
                                </span>
                              ) : (
                                <span className="num">{formatTime(t.updatedAtTs)}</span>
                              )}
                            </div>
                          </div>
                          <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                            <Tooltip content="重命名对话">
                              <button
                                type="button"
                                aria-label="重命名对话"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onStartRename(t.threadId, t.title);
                                }}
                                className="rounded p-1 hover:bg-control hover:text-ink"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                            </Tooltip>
                            <Tooltip content="删除对话">
                              <button
                                type="button"
                                aria-label="删除对话"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onRequestDeleteThread(t);
                                }}
                                className="rounded p-1 hover:bg-down/20 hover:text-down"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </Tooltip>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
