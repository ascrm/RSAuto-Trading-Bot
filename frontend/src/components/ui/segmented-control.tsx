import * as React from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/utils/cn";

export interface SegmentedOption<T extends string> {
  value: T;
  label: React.ReactNode;
  tone?: "default" | "buy" | "sell";
  disabled?: boolean;
  title?: string;
}

interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onValueChange: (value: T) => void;
  size?: "xs" | "sm" | "md";
  fullWidth?: boolean;
  className?: string;
  "aria-label"?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onValueChange,
  size = "sm",
  fullWidth = false,
  className,
  "aria-label": ariaLabel,
}: SegmentedControlProps<T>) {
  const heightCls =
    size === "xs"
      ? "h-6 px-2 text-xs"
      : size === "sm"
        ? "h-7 px-2.5 text-xs"
        : "h-8 px-3 text-[13px]";

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-md border border-line/80 bg-control p-0.5",
        fullWidth && "flex w-full",
        className
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        const activeCls =
          opt.tone === "buy"
            ? "bg-up text-up-ink font-semibold shadow-sm"
            : opt.tone === "sell"
              ? "bg-down text-white font-semibold shadow-sm"
              : "bg-elevated text-ink font-medium shadow-sm ring-1 ring-white/[0.06]";
        const btn = (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={opt.disabled}
            onClick={() => onValueChange(opt.value)}
            className={cn(
              "inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-[5px] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 disabled:pointer-events-none disabled:opacity-45",
              heightCls,
              fullWidth && "flex-1",
              active ? activeCls : "text-muted hover:text-ink"
            )}
          >
            {opt.label}
          </button>
        );
        return opt.title ? (
          <Tooltip key={opt.value} content={opt.title}>
            {btn}
          </Tooltip>
        ) : (
          btn
        );
      })}
    </div>
  );
}
