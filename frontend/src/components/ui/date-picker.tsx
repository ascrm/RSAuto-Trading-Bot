import * as React from "react";
import { DayPicker, type ClassNames, type DateRange } from "react-day-picker";
import { endOfDay, format, isValid, parse, startOfDay, startOfMonth, subDays } from "date-fns";
import { zhCN } from "date-fns/locale/zh-CN";
import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/utils/cn";

function parseDateStr(str?: string): Date | undefined {
  if (!str) return undefined;
  const parsed = parse(str, "yyyy-MM-dd", new Date());
  return isValid(parsed) ? parsed : undefined;
}

function formatDateStr(date?: Date): string {
  if (!date || !isValid(date)) return "";
  return format(date, "yyyy-MM-dd");
}

const CALENDAR_CLASS_NAMES: Partial<ClassNames> = {
  root: "p-3 select-none",
  months: "flex flex-col",
  month: "space-y-2.5",
  month_caption: "relative flex h-7 items-center justify-center",
  caption_label: "text-[13px] font-semibold text-ink",
  nav: "pointer-events-none absolute inset-x-0 top-0 flex h-7 items-center justify-between",
  button_previous:
    "pointer-events-auto inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-muted transition-colors hover:border-line hover:bg-hover hover:text-ink disabled:opacity-35",
  button_next:
    "pointer-events-auto inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-muted transition-colors hover:border-line hover:bg-hover hover:text-ink disabled:opacity-35",
  month_grid: "w-full border-collapse",
  weekdays: "grid grid-cols-7",
  weekday: "flex h-7 w-8 items-center justify-center text-[11px] font-medium text-muted",
  weeks: "mt-1 space-y-0.5",
  week: "grid grid-cols-7",
  day: "relative flex h-8 w-8 items-center justify-center p-0 text-center",
  day_button:
    "num flex h-8 w-8 items-center justify-center rounded-md text-xs text-ink transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30",
  today:
    "after:pointer-events-none after:absolute after:bottom-1 after:left-1/2 after:h-1 after:w-1 after:-translate-x-1/2 after:rounded-full after:bg-accent",
  selected: "[&>button]:bg-accent [&>button]:text-white [&>button]:font-semibold [&>button]:hover:bg-accent/90",
  range_start:
    "rounded-l-md bg-accent/20 [&>button]:rounded-md [&>button]:bg-accent [&>button]:text-white [&>button]:font-semibold",
  range_end:
    "rounded-r-md bg-accent/20 [&>button]:rounded-md [&>button]:bg-accent [&>button]:text-white [&>button]:font-semibold",
  range_middle:
    "bg-accent/20 [&>button]:rounded-none [&>button]:bg-transparent [&>button]:text-ink [&>button]:hover:bg-accent/25",
  outside: "opacity-35",
  disabled: "pointer-events-none opacity-25",
  hidden: "invisible",
};

const CALENDAR_COMPONENTS = {
  Chevron: ({ orientation }: { orientation?: "up" | "down" | "left" | "right" }) =>
    orientation === "left" ? (
      <ChevronLeft className="h-3.5 w-3.5" />
    ) : (
      <ChevronRight className="h-3.5 w-3.5" />
    ),
};

interface DatePreset {
  label: string;
  getRange: () => { from: Date; to: Date };
}

const DEFAULT_PRESETS: DatePreset[] = [
  {
    label: "今日",
    getRange: () => {
      const today = startOfDay(new Date());
      return { from: today, to: today };
    },
  },
  {
    label: "近 7 天",
    getRange: () => {
      const today = startOfDay(new Date());
      return { from: subDays(today, 6), to: today };
    },
  },
  {
    label: "近 14 天",
    getRange: () => {
      const today = startOfDay(new Date());
      return { from: subDays(today, 13), to: today };
    },
  },
  {
    label: "近 30 天",
    getRange: () => {
      const today = startOfDay(new Date());
      return { from: subDays(today, 29), to: today };
    },
  },
  {
    label: "本月",
    getRange: () => {
      const today = startOfDay(new Date());
      return { from: startOfMonth(today), to: today };
    },
  },
];

export interface DatePickerProps {
  value?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  size?: "sm" | "md";
  disableFuture?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
}

export function DatePicker({
  value,
  onChange,
  placeholder = "选择日期",
  size = "md",
  disableFuture = true,
  disabled = false,
  invalid = false,
  className,
}: DatePickerProps) {
  const [open, setOpen] = React.useState(false);
  const selected = parseDateStr(value);
  const maxDate = React.useMemo(() => endOfDay(new Date()), []);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className={cn("relative flex w-full items-center", className)}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-expanded={open}
            className={cn(
              "flex w-full items-center gap-2 rounded-md border bg-control text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50",
              size === "sm" ? "h-8 px-2.5" : "h-9 px-3",
              selected && !disabled && "pr-7",
              invalid
                ? "border-down focus-visible:border-down focus-visible:ring-down/25"
                : "border-line hover:border-line-strong focus-visible:border-accent focus-visible:ring-accent/25 data-[state=open]:border-accent"
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <Calendar className="h-3.5 w-3.5 shrink-0 text-muted" />
              <span className={cn("num truncate", selected ? "text-ink" : "font-sans text-muted/75")}>
                {selected ? formatDateStr(selected) : placeholder}
              </span>
            </span>
          </button>
        </PopoverTrigger>
        {selected && !disabled ? (
          <button
            type="button"
            aria-label="清空日期"
            onClick={() => onChange("")}
            className="absolute right-2 flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-ink"
          >
            <X className="h-3 w-3" />
          </button>
        ) : null}
      </div>
      <PopoverContent className="w-auto p-0" align="start">
        <DayPicker
          mode="single"
          locale={zhCN}
          weekStartsOn={1}
          showOutsideDays
          selected={selected}
          disabled={disableFuture ? { after: maxDate } : undefined}
          onSelect={(date) => {
            onChange(date ? formatDateStr(date) : "");
            setOpen(false);
          }}
          classNames={CALENDAR_CLASS_NAMES}
          components={CALENDAR_COMPONENTS}
        />
      </PopoverContent>
    </Popover>
  );
}

export interface DateRangeValue {
  start: string;
  end: string;
}

export interface DateRangePickerProps {
  value: DateRangeValue;
  onChange: (next: DateRangeValue) => void;
  placeholder?: string;
  size?: "sm" | "md";
  disableFuture?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  showPresets?: boolean;
  className?: string;
}

export function DateRangePicker({
  value,
  onChange,
  placeholder = "选择起止日期",
  size = "md",
  disableFuture = true,
  disabled = false,
  invalid = false,
  showPresets = true,
  className,
}: DateRangePickerProps) {
  const [open, setOpen] = React.useState(false);
  const fromDate = parseDateStr(value.start);
  const toDate = parseDateStr(value.end);
  const hasValue = Boolean(value.start || value.end);
  const maxDate = React.useMemo(() => endOfDay(new Date()), []);

  const range: DateRange | undefined =
    fromDate || toDate ? { from: fromDate, to: toDate } : undefined;

  const displayText = React.useMemo(() => {
    if (value.start && value.end) return `${value.start}  →  ${value.end}`;
    if (value.start) return `${value.start}  →  结束日`;
    if (value.end) return `开始日  →  ${value.end}`;
    return placeholder;
  }, [value.start, value.end, placeholder]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className={cn("relative flex w-full items-center", className)}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-expanded={open}
            className={cn(
              "flex w-full items-center gap-2 rounded-md border bg-control text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50",
              size === "sm" ? "h-8 px-2.5 text-xs" : "h-9 px-3 text-[13px]",
              hasValue && !disabled && "pr-7",
              invalid
                ? "border-down focus-visible:border-down focus-visible:ring-down/25"
                : "border-line hover:border-line-strong focus-visible:border-accent focus-visible:ring-accent/25 data-[state=open]:border-accent"
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <Calendar className="h-3.5 w-3.5 shrink-0 text-muted" />
              <span className={cn("truncate", hasValue ? "num text-ink" : "text-muted/75")}>
                {displayText}
              </span>
            </span>
          </button>
        </PopoverTrigger>
        {hasValue && !disabled ? (
          <button
            type="button"
            aria-label="清空日期区间"
            onClick={() => onChange({ start: "", end: "" })}
            className="absolute right-2 flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-ink"
          >
            <X className="h-3 w-3" />
          </button>
        ) : null}
      </div>
      <PopoverContent className="w-auto p-0" align="start">
        <div className="flex flex-col sm:flex-row">
          {showPresets ? (
            <div className="flex flex-row flex-wrap gap-1 border-b border-line p-2 sm:w-[104px] sm:flex-col sm:border-b-0 sm:border-r">
              <div className="hidden px-2 pb-1 text-[11px] font-medium text-muted sm:block">
                快捷区间
              </div>
              {DEFAULT_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    const next = preset.getRange();
                    onChange({
                      start: formatDateStr(next.from),
                      end: formatDateStr(next.to),
                    });
                    setOpen(false);
                  }}
                  className="rounded-md px-2 py-1.5 text-left text-xs text-muted transition-colors hover:bg-hover hover:text-ink"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          ) : null}
          <DayPicker
            mode="range"
            locale={zhCN}
            weekStartsOn={1}
            showOutsideDays
            selected={range}
            defaultMonth={fromDate ?? new Date()}
            disabled={disableFuture ? { after: maxDate } : undefined}
            onSelect={(nextRange) => {
              onChange({
                start: formatDateStr(nextRange?.from),
                end: formatDateStr(nextRange?.to),
              });
            }}
            classNames={CALENDAR_CLASS_NAMES}
            components={CALENDAR_COMPONENTS}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
