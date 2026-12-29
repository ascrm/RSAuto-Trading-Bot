import * as React from "react";
import * as SliderPrimitive from "@radix-ui/react-slider";
import { cn } from "@/utils/cn";

const SLIDER_STOPS = [0, 25, 50, 75, 100];

export interface SliderProps
  extends React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root> {
  showStops?: boolean;
  showTooltip?: boolean;
}

export const Slider = React.forwardRef<
  React.ComponentRef<typeof SliderPrimitive.Root>,
  SliderProps
>(({ className, showStops = true, showTooltip = true, value, defaultValue, min = 0, max = 100, onValueChange, disabled, ...props }, ref) => {
  const [dragging, setDragging] = React.useState(false);
  const currentVal = value?.[0] ?? defaultValue?.[0] ?? min;
  const span = Math.max(1, max - min);
  const currentPct = Math.min(100, Math.max(0, ((currentVal - min) / span) * 100));

  return (
    <SliderPrimitive.Root
      ref={ref}
      value={value}
      defaultValue={defaultValue}
      min={min}
      max={max}
      disabled={disabled}
      onValueChange={onValueChange}
      onPointerDown={() => setDragging(true)}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      className={cn("group relative flex w-full touch-none select-none items-center py-1.5", className)}
      {...props}
    >
      <SliderPrimitive.Track className="relative h-1 w-full grow rounded-full bg-track">
        <SliderPrimitive.Range className="absolute h-full rounded-full bg-accent" />
        {showStops
          ? SLIDER_STOPS.map((stop) => {
              const reached = currentPct >= stop;
              const stopVal = min + (span * stop) / 100;
              return (
                <button
                  key={stop}
                  type="button"
                  disabled={disabled}
                  title={`${stop}%`}
                  aria-label={`设至 ${stop}%`}
                  style={{ left: `${stop}%` }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!disabled) onValueChange?.([stopVal]);
                  }}
                  className={cn(
                    "absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border transition-transform hover:scale-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:cursor-not-allowed disabled:opacity-50",
                    reached
                      ? "border-accent bg-accent"
                      : "border-line-strong bg-panel"
                  )}
                />
              );
            })
          : null}
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb className="relative block h-3.5 w-3.5 rounded-full border-2 border-ink bg-accent shadow-md transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/35 disabled:pointer-events-none disabled:opacity-50">
        {showTooltip ? (
          <span
            className={cn(
              "num pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 rounded border border-accent/60 bg-canvas px-1.5 py-0.5 text-[10px] leading-none text-ink shadow-lg transition-opacity",
              dragging ? "opacity-100" : "opacity-0 group-hover:opacity-100"
            )}
          >
            {Math.round(currentPct)}%
          </span>
        ) : null}
      </SliderPrimitive.Thumb>
    </SliderPrimitive.Root>
  );
});
Slider.displayName = "Slider";
