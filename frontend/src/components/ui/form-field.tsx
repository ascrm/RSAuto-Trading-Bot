import * as React from "react";
import { cn } from "@/utils/cn";

export interface FormFieldProps {
  label?: React.ReactNode;
  htmlFor?: string;
  extra?: React.ReactNode;
  error?: string;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}

export function FormField({
  label,
  htmlFor,
  extra,
  error,
  hint,
  className,
  children,
}: FormFieldProps) {
  return (
    <div className={cn("space-y-1", className)}>
      {label || extra ? (
        <div className="flex items-center justify-between gap-2">
          {label ? (
            <label htmlFor={htmlFor} className="text-xs font-medium text-muted">
              {label}
            </label>
          ) : (
            <span />
          )}
          {extra ? <span className="shrink-0 text-[11px] text-muted/85">{extra}</span> : null}
        </div>
      ) : null}
      {children}
      <p
        className={cn(
          "min-h-[16px] text-[11px] leading-[16px]",
          error ? "text-down" : "text-muted/80"
        )}
      >
        {error || hint || ""}
      </p>
    </div>
  );
}
