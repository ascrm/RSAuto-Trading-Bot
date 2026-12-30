import * as React from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Slot } from "@radix-ui/react-slot";
import { HelpCircle } from "lucide-react";
import { cn } from "@/utils/cn";

export type TooltipSide = "top" | "bottom" | "left" | "right";
export type TooltipAlign = "center" | "start" | "end";

export interface TooltipProps {
  content: React.ReactNode;
  children: React.ReactElement;
  side?: TooltipSide;
  align?: TooltipAlign;
  delayMs?: number;
  maxWidth?: number;
  className?: string;
}

const GAP = 8;
const MARGIN = 8;
const ARROW_HALF = 4;

interface TipPosition {
  left: number;
  top: number;
  side: TooltipSide;
  arrowLeft?: number;
  arrowTop?: number;
}

export function Tooltip({
  content,
  children,
  side = "top",
  align = "center",
  delayMs = 320,
  maxWidth = 260,
  className,
}: TooltipProps) {
  const triggerRef = useRef<HTMLElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<TipPosition | null>(null);

  const hasContent =
    content !== null && content !== undefined && content !== "" && content !== false;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const hide = useCallback(() => {
    clearTimer();
    setOpen(false);
    setPos(null);
  }, [clearTimer]);

  const scheduleShow = useCallback(
    (delay: number) => {
      if (!hasContent) return;
      clearTimer();
      if (delay <= 0) {
        setOpen(true);
        return;
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setOpen(true);
      }, delay);
    },
    [hasContent, clearTimer]
  );

  useEffect(() => {
    return () => {
      clearTimer();
    };
  }, [clearTimer]);

  useEffect(() => {
    if (!hasContent && open) {
      hide();
    }
  }, [hasContent, open, hide]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, hide]);

  useLayoutEffect(() => {
    if (!open) return;
    const triggerEl = triggerRef.current;
    const tipEl = tipRef.current;
    if (!triggerEl || !tipEl) return;

    const tr = triggerEl.getBoundingClientRect();
    const tw = tipEl.offsetWidth;
    const th = tipEl.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let resolvedSide: TooltipSide = side;
    if (side === "top" && tr.top - GAP - th < MARGIN && vh - tr.bottom - GAP - th >= MARGIN) {
      resolvedSide = "bottom";
    } else if (
      side === "bottom" &&
      vh - tr.bottom - GAP - th < MARGIN &&
      tr.top - GAP - th >= MARGIN
    ) {
      resolvedSide = "top";
    } else if (
      side === "left" &&
      tr.left - GAP - tw < MARGIN &&
      vw - tr.right - GAP - tw >= MARGIN
    ) {
      resolvedSide = "right";
    } else if (
      side === "right" &&
      vw - tr.right - GAP - tw < MARGIN &&
      tr.left - GAP - tw >= MARGIN
    ) {
      resolvedSide = "left";
    }

    let left = 0;
    let top = 0;

    if (resolvedSide === "top" || resolvedSide === "bottom") {
      top = resolvedSide === "top" ? tr.top - GAP - th : tr.bottom + GAP;
      if (align === "start") {
        left = tr.left;
      } else if (align === "end") {
        left = tr.right - tw;
      } else {
        left = tr.left + tr.width / 2 - tw / 2;
      }
      left = Math.max(MARGIN, Math.min(vw - tw - MARGIN, left));
      top = Math.max(MARGIN, Math.min(vh - th - MARGIN, top));
      const arrowLeft = Math.max(
        10,
        Math.min(tw - 10, tr.left + tr.width / 2 - left)
      );
      setPos({ left, top, side: resolvedSide, arrowLeft });
    } else {
      left = resolvedSide === "left" ? tr.left - GAP - tw : tr.right + GAP;
      if (align === "start") {
        top = tr.top;
      } else if (align === "end") {
        top = tr.bottom - th;
      } else {
        top = tr.top + tr.height / 2 - th / 2;
      }
      left = Math.max(MARGIN, Math.min(vw - tw - MARGIN, left));
      top = Math.max(MARGIN, Math.min(vh - th - MARGIN, top));
      const arrowTop = Math.max(
        10,
        Math.min(th - 10, tr.top + tr.height / 2 - top)
      );
      setPos({ left, top, side: resolvedSide, arrowTop });
    }
  }, [open, side, align, content]);

  if (!hasContent) {
    return children;
  }

  const arrowPosClass =
    pos?.side === "top"
      ? "bottom-[-5px] border-b border-r"
      : pos?.side === "bottom"
        ? "top-[-5px] border-l border-t"
        : pos?.side === "left"
          ? "right-[-5px] border-r border-t"
          : "left-[-5px] border-b border-l";

  return (
    <>
      <Slot
        ref={triggerRef}
        onPointerEnter={() => scheduleShow(delayMs)}
        onPointerLeave={hide}
        onPointerDown={hide}
        onFocus={() => scheduleShow(150)}
        onBlur={hide}
      >
        {children}
      </Slot>
      {open && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={tipRef}
              role="tooltip"
              style={{
                left: pos?.left ?? -9999,
                top: pos?.top ?? -9999,
                maxWidth,
                visibility: pos ? "visible" : "hidden",
              }}
              className={cn(
                "ui-pop-in pointer-events-none fixed z-[80] whitespace-pre-line break-words rounded-lg border border-line-strong/90 bg-elevated/95 px-2.5 py-1.5 text-[11.5px] font-normal leading-relaxed text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_10px_28px_rgba(0,0,0,0.6)] backdrop-blur-md",
                className
              )}
            >
              {content}
              {pos ? (
                <span
                  aria-hidden="true"
                  style={
                    pos.arrowLeft !== undefined
                      ? { left: pos.arrowLeft - ARROW_HALF }
                      : { top: (pos.arrowTop ?? 0) - ARROW_HALF }
                  }
                  className={cn(
                    "absolute h-2 w-2 rotate-45 border-line-strong/90 bg-elevated/95",
                    arrowPosClass
                  )}
                />
              ) : null}
            </div>,
            document.body
          )
        : null}
    </>
  );
}

export interface HelpTipProps {
  content: React.ReactNode;
  side?: TooltipSide;
  maxWidth?: number;
  delayMs?: number;
  className?: string;
}

export function HelpTip({
  content,
  side = "top",
  maxWidth = 280,
  delayMs = 650,
  className,
}: HelpTipProps) {
  if (content === null || content === undefined || content === "") return null;
  return (
    <Tooltip content={content} delayMs={delayMs} side={side} maxWidth={maxWidth}>
      <span
        role="img"
        tabIndex={0}
        aria-label={typeof content === "string" ? content : "说明"}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        className={cn(
          "inline-flex shrink-0 cursor-help items-center justify-center rounded-full text-muted/65 transition-colors hover:text-accent-soft focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60",
          className
        )}
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </span>
    </Tooltip>
  );
}
