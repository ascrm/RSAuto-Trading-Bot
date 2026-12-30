import type * as React from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/utils/cn";

export interface PanelEdgeHandleProps {
  side: "left" | "right";
  active: boolean;
  ariaLabel: string;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onDoubleClick: () => void;
}

export function PanelEdgeHandle({
  side,
  active,
  ariaLabel,
  onPointerDown,
  onDoubleClick,
}: PanelEdgeHandleProps) {
  return (
    <Tooltip
      content="拖拽调整宽度，双击恢复默认"
      side={side === "left" ? "right" : "left"}
      delayMs={500}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={ariaLabel}
        onPointerDown={onPointerDown}
        onDoubleClick={onDoubleClick}
        className="relative z-20 w-0 shrink-0 select-none"
      >
        <div className="group absolute inset-y-0 -left-1 flex w-2 cursor-col-resize items-stretch justify-center">
          <div
            className={cn(
              "w-[2px] transition-colors",
              active ? "bg-accent/90" : "bg-transparent group-hover:bg-accent/65"
            )}
          />
        </div>
      </div>
    </Tooltip>
  );
}
