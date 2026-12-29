import * as React from "react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { cn } from "@/utils/cn";

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;

export const PopoverContent = React.forwardRef<
  React.ComponentRef<typeof PopoverPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>
>(({ className, align = "start", sideOffset = 4, ...props }, ref) => (
  <PopoverPrimitive.Portal>
    <PopoverPrimitive.Content
      ref={ref}
      align={align}
      sideOffset={sideOffset}
      className={cn(
        "ui-pop-in z-50 rounded-lg border border-line-strong bg-panel text-ink shadow-[0_14px_36px_rgba(0,0,0,0.6)] outline-none",
        className
      )}
      {...props}
    />
  </PopoverPrimitive.Portal>
));
PopoverContent.displayName = "PopoverContent";

interface FloatingPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorEl?: HTMLElement | null;
  anchorPoint?: { x: number; y: number } | null;
  width?: number;
  align?: "start" | "end";
  className?: string;
  children: ReactNode;
}

export function FloatingPopover({
  open,
  onOpenChange,
  anchorEl,
  anchorPoint,
  width = 272,
  align = "start",
  className,
  children,
}: FloatingPopoverProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    if (!open) {
      setReady(false);
      return;
    }

    const computePos = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const panelHeight = panelRef.current?.offsetHeight || 280;
      const margin = 8;

      let left = margin;
      let top = margin;

      if (anchorPoint) {
        left = anchorPoint.x;
        top = anchorPoint.y;
      } else if (anchorEl) {
        const rect = anchorEl.getBoundingClientRect();
        left = align === "end" ? rect.right - width : rect.left;
        const belowSpace = vh - rect.bottom - margin;
        if (belowSpace < panelHeight && rect.top - margin > belowSpace) {
          top = Math.max(margin, rect.top - panelHeight - 4);
        } else {
          top = rect.bottom + 4;
        }
      }

      if (left + width > vw - margin) {
        left = Math.max(margin, vw - width - margin);
      }
      if (left < margin) {
        left = margin;
      }
      if (top + panelHeight > vh - margin) {
        top = Math.max(margin, vh - panelHeight - margin);
      }
      setPos({ top, left });
      setReady(true);
    };

    computePos();
    const rafId = window.requestAnimationFrame(computePos);
    window.addEventListener("resize", computePos);
    window.addEventListener("scroll", computePos, true);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", computePos);
      window.removeEventListener("scroll", computePos, true);
    };
  }, [open, anchorEl, anchorPoint, width, align]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (anchorEl?.contains(target)) return;
      onOpenChange(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onOpenChange(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, anchorEl, onOpenChange]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={panelRef}
      style={{ top: pos.top, left: pos.left, width }}
      className={cn(
        "ui-pop-in fixed z-50 rounded-lg border border-line-strong bg-panel text-ink shadow-[0_14px_36px_rgba(0,0,0,0.6)] outline-none",
        !ready && "opacity-0",
        className
      )}
    >
      {children}
    </div>,
    document.body
  );
}
