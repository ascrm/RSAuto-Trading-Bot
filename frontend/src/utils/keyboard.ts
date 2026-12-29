import type { KeyboardEvent as ReactKeyboardEvent } from "react";

export function isImeComposing(
  e: ReactKeyboardEvent | KeyboardEvent
): boolean {
  const native = "nativeEvent" in e ? e.nativeEvent : e;
  return Boolean(
    native.isComposing || (e as { keyCode?: number }).keyCode === 229
  );
}
