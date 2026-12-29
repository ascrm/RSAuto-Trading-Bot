import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/utils/cn";

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap border",
  {
    variants: {
      variant: {
        default: "bg-hover text-ink border-line",
        accent: "bg-accent/15 text-accent-soft border-accent/40",
        up: "bg-up/15 text-up border-up/35",
        down: "bg-down/15 text-down border-down/35",
        warn: "bg-warn/15 text-warn border-warn/35",
        muted: "bg-canvas text-muted border-line",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
