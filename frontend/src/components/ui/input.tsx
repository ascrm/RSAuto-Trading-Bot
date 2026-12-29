import * as React from "react";
import { Eye, EyeOff, X } from "lucide-react";
import { cn } from "@/utils/cn";

export interface InputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "size" | "prefix"> {
  size?: "sm" | "md";
  prefix?: React.ReactNode;
  suffix?: React.ReactNode;
  clearable?: boolean;
  onClear?: () => void;
  passwordToggle?: boolean;
  invalid?: boolean;
  inputClassName?: string;
}

function setNativeValue(input: HTMLInputElement, next: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (setter) {
    setter.call(input, next);
  } else {
    input.value = next;
  }
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      inputClassName,
      type = "text",
      size = "md",
      prefix,
      suffix,
      clearable = false,
      onClear,
      passwordToggle = false,
      invalid,
      disabled,
      value,
      defaultValue,
      onChange,
      ...props
    },
    ref
  ) => {
    const innerRef = React.useRef<HTMLInputElement | null>(null);
    const [showPassword, setShowPassword] = React.useState(false);
    const [hasInternalVal, setHasInternalVal] = React.useState(() => {
      if (value !== undefined) return String(value ?? "").length > 0;
      if (defaultValue !== undefined) return String(defaultValue ?? "").length > 0;
      return false;
    });

    React.useImperativeHandle(ref, () => innerRef.current as HTMLInputElement);

    const isInvalid = Boolean(invalid || props["aria-invalid"] === true || props["aria-invalid"] === "true");
    const isControlled = value !== undefined;
    const hasValue = isControlled ? String(value ?? "").length > 0 : hasInternalVal;
    const effectiveType = passwordToggle ? (showPassword ? "text" : "password") : type;

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!isControlled) {
        setHasInternalVal(e.target.value.length > 0);
      }
      onChange?.(e);
    };

    const handleClear = () => {
      if (onClear) {
        onClear();
      } else if (innerRef.current) {
        setNativeValue(innerRef.current, "");
      }
      if (!isControlled) {
        setHasInternalVal(false);
      }
      innerRef.current?.focus();
    };

    return (
      <div
        className={cn(
          "flex w-full items-center gap-1.5 rounded-md border bg-control text-ink transition-colors",
          size === "sm" ? "h-8 px-2.5 text-[13px]" : "h-9 px-3 text-[13px]",
          isInvalid
            ? "border-down focus-within:border-down focus-within:ring-2 focus-within:ring-down/25"
            : "border-line hover:border-line-strong focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25",
          disabled && "cursor-not-allowed opacity-50 hover:border-line",
          className
        )}
      >
        {prefix ? <span className="flex shrink-0 items-center text-muted">{prefix}</span> : null}
        <input
          ref={innerRef}
          type={effectiveType}
          disabled={disabled}
          value={value}
          defaultValue={defaultValue}
          onChange={handleChange}
          aria-invalid={isInvalid || undefined}
          className={cn(
            "min-w-0 flex-1 bg-transparent py-0 text-inherit outline-none placeholder:text-muted/65 disabled:cursor-not-allowed",
            inputClassName
          )}
          {...props}
        />
        {clearable && hasValue && !disabled ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label="清空输入"
            onClick={handleClear}
            className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-ink"
          >
            <X className="h-3 w-3" />
          </button>
        ) : null}
        {passwordToggle ? (
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            aria-label={showPassword ? "隐藏内容" : "显示内容"}
            onClick={() => setShowPassword((v) => !v)}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-ink disabled:pointer-events-none"
          >
            {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </button>
        ) : null}
        {suffix ? <span className="flex shrink-0 items-center text-muted">{suffix}</span> : null}
      </div>
    );
  }
);
Input.displayName = "Input";
