import * as React from "react";
import Decimal from "decimal.js";
import { Minus, Plus } from "lucide-react";
import { toDec } from "@/utils/math";
import { cn } from "@/utils/cn";

export interface NumberInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    "type" | "size" | "value" | "defaultValue" | "onChange" | "min" | "max" | "step"
  > {
  size?: "sm" | "md";
  unit?: string;
  stepper?: boolean;
  step?: number;
  min?: number;
  max?: number;
  integer?: boolean;
  allowNegative?: boolean;
  invalid?: boolean;
  suffix?: React.ReactNode;
  value?: string | number | null;
  onValueChange?: (val: string) => void;
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
  inputClassName?: string;
}

function buildPattern(integer: boolean, allowNegative: boolean): RegExp {
  if (integer) {
    return allowNegative ? /^-?\d*$/ : /^\d*$/;
  }
  return allowNegative ? /^-?\d*(\.\d*)?$/ : /^\d*(\.\d*)?$/;
}

function normalizeOnBlur(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "-" || trimmed === "." || trimmed === "-.") return "";
  let s = trimmed;
  if (s.startsWith(".")) s = `0${s}`;
  if (s.startsWith("-.")) s = `-0${s.slice(1)}`;
  if (s.endsWith(".")) s = s.slice(0, -1);
  return s;
}

function clampDecimal(d: Decimal, min?: number, max?: number): Decimal {
  let out = d;
  if (min !== undefined && Number.isFinite(min)) {
    out = Decimal.max(out, new Decimal(min));
  }
  if (max !== undefined && Number.isFinite(max)) {
    out = Decimal.min(out, new Decimal(max));
  }
  return out;
}

export const NumberInput = React.forwardRef<HTMLInputElement, NumberInputProps>(
  (
    {
      className,
      inputClassName,
      size = "md",
      unit,
      stepper = false,
      step = 1,
      min,
      max,
      integer = false,
      allowNegative = false,
      invalid,
      suffix,
      disabled,
      value,
      onValueChange,
      onChange,
      onBlur,
      onKeyDown,
      onPaste,
      ...props
    },
    ref
  ) => {
    const pattern = React.useMemo(
      () => buildPattern(integer, allowNegative),
      [integer, allowNegative]
    );
    const strValue = value === null || value === undefined ? "" : String(value);
    const isInvalid = Boolean(
      invalid || props["aria-invalid"] === true || props["aria-invalid"] === "true"
    );

    const emitString = (next: string) => {
      onValueChange?.(next);
      if (onChange) {
        const synthetic = {
          target: { value: next, name: props.name ?? "" },
          currentTarget: { value: next, name: props.name ?? "" },
        } as React.ChangeEvent<HTMLInputElement>;
        onChange(synthetic);
      }
    };

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const next = e.target.value;
      if (next !== "" && !pattern.test(next)) return;
      onValueChange?.(next);
      onChange?.(e);
    };

    const stepBy = (dir: 1 | -1) => {
      if (disabled) return;
      const base = strValue.trim() ? toDec(strValue, String(min ?? 0)) : new Decimal(min ?? 0);
      const delta = new Decimal(step).mul(dir);
      const rawNext = base.plus(delta);
      const clamped = clampDecimal(rawNext, min, max);
      const nextStr = integer ? clamped.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toString() : clamped.toString();
      emitString(nextStr);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "ArrowUp") {
        e.preventDefault();
        stepBy(1);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        stepBy(-1);
      }
      onKeyDown?.(e);
    };

    const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
      const normalized = normalizeOnBlur(e.target.value);
      if (normalized !== e.target.value) {
        emitString(normalized);
      }
      onBlur?.(e);
    };

    const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
      const raw = e.clipboardData.getData("text");
      const cleaned = raw.replace(/[,\s]/g, "");
      if (cleaned !== raw) {
        const target = e.currentTarget;
        const start = target.selectionStart ?? strValue.length;
        const end = target.selectionEnd ?? strValue.length;
        const candidate = `${strValue.slice(0, start)}${cleaned}${strValue.slice(end)}`;
        if (candidate === "" || pattern.test(candidate)) {
          e.preventDefault();
          emitString(candidate);
        }
      }
      onPaste?.(e);
    };

    return (
      <div
        className={cn(
          "flex min-w-0 w-full items-center gap-1.5 rounded-md border bg-control text-ink transition-colors",
          size === "sm" ? "h-8 text-[13px]" : "h-9 text-[13px]",
          stepper ? "px-1" : size === "sm" ? "px-2.5" : "px-3",
          isInvalid
            ? "border-down focus-within:border-down focus-within:ring-2 focus-within:ring-down/25"
            : "border-line hover:border-line-strong focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25",
          disabled && "cursor-not-allowed opacity-50 hover:border-line",
          className
        )}
      >
        {stepper ? (
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            aria-label="减少数值"
            onClick={() => stepBy(-1)}
            className={cn(
              "flex shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none",
              size === "sm" ? "h-6 w-6" : "h-7 w-7"
            )}
          >
            <Minus className="h-3 w-3" />
          </button>
        ) : null}
        <input
          ref={ref}
          type="text"
          size={1}
          inputMode={integer ? "numeric" : "decimal"}
          disabled={disabled}
          value={strValue}
          onChange={handleChange}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          aria-invalid={isInvalid || undefined}
          className={cn(
            "num min-w-0 w-full flex-1 bg-transparent py-0 text-inherit outline-none placeholder:text-muted/65 disabled:cursor-not-allowed",
            stepper && "text-center",
            inputClassName
          )}
          {...props}
        />
        {suffix ? <span className="flex shrink-0 items-center">{suffix}</span> : null}
        {unit ? (
          <span className="shrink-0 border-l border-line/70 pl-2 font-sans text-[11px] text-muted select-none">
            {unit}
          </span>
        ) : null}
        {stepper ? (
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            aria-label="增加数值"
            onClick={() => stepBy(1)}
            className={cn(
              "flex shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-hover hover:text-ink disabled:pointer-events-none",
              size === "sm" ? "h-6 w-6" : "h-7 w-7"
            )}
          >
            <Plus className="h-3 w-3" />
          </button>
        ) : null}
      </div>
    );
  }
);
NumberInput.displayName = "NumberInput";
