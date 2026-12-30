import { useEffect, useMemo, useRef, useState } from "react";

export interface SidebarWidthBounds {
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
}

export interface UseResizableSidebarsOptions {
  leftOpen: boolean;
  rightOpen: boolean;
  onAutoCollapseLeft?: () => void;
  leftStorageKey: string;
  rightStorageKey: string;
  leftBounds: SidebarWidthBounds;
  rightBounds: SidebarWidthBounds;
  minCenterWidth: number;
  narrowBreakpoint?: number;
}

function readStoredWidth(key: string, bounds: SidebarWidthBounds): number {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return bounds.defaultWidth;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return bounds.defaultWidth;
    return Math.min(bounds.maxWidth, Math.max(bounds.minWidth, Math.round(parsed)));
  } catch {
    return bounds.defaultWidth;
  }
}

function writeStoredWidth(key: string, value: number): void {
  try {
    window.localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // 忽略本地存储写入异常
  }
}

export function useResizableSidebars({
  leftOpen,
  rightOpen,
  onAutoCollapseLeft,
  leftStorageKey,
  rightStorageKey,
  leftBounds,
  rightBounds,
  minCenterWidth,
  narrowBreakpoint = 1040,
}: UseResizableSidebarsOptions) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const autoCollapseRef = useRef(onAutoCollapseLeft);

  const [preferredLeftWidth, setPreferredLeftWidth] = useState(() =>
    readStoredWidth(leftStorageKey, leftBounds)
  );
  const [preferredRightWidth, setPreferredRightWidth] = useState(() =>
    readStoredWidth(rightStorageKey, rightBounds)
  );
  const [containerWidth, setContainerWidth] = useState(0);
  const [resizingSide, setResizingSide] = useState<"left" | "right" | null>(null);

  useEffect(() => {
    autoCollapseRef.current = onAutoCollapseLeft;
  }, [onAutoCollapseLeft]);

  const { effectiveLeftWidth, effectiveRightWidth } = useMemo(() => {
    let effLeft = preferredLeftWidth;
    let effRight = preferredRightWidth;
    if (containerWidth <= 0) {
      return { effectiveLeftWidth: effLeft, effectiveRightWidth: effRight };
    }
    const curLeft = leftOpen ? effLeft : 0;
    const curRight = rightOpen ? effRight : 0;
    let overflow = curLeft + curRight + minCenterWidth - containerWidth;
    if (overflow > 0 && rightOpen) {
      const nextRight = Math.max(rightBounds.minWidth, effRight - overflow);
      overflow -= effRight - nextRight;
      effRight = nextRight;
    }
    if (overflow > 0 && leftOpen) {
      effLeft = Math.max(leftBounds.minWidth, effLeft - overflow);
    }
    return { effectiveLeftWidth: effLeft, effectiveRightWidth: effRight };
  }, [
    preferredLeftWidth,
    preferredRightWidth,
    containerWidth,
    leftOpen,
    rightOpen,
    minCenterWidth,
    leftBounds.minWidth,
    rightBounds.minWidth,
  ]);

  const effectiveLeftWidthRef = useRef(effectiveLeftWidth);
  const effectiveRightWidthRef = useRef(effectiveRightWidth);
  const leftOpenRef = useRef(leftOpen);
  const rightOpenRef = useRef(rightOpen);

  useEffect(() => {
    effectiveLeftWidthRef.current = effectiveLeftWidth;
  }, [effectiveLeftWidth]);
  useEffect(() => {
    effectiveRightWidthRef.current = effectiveRightWidth;
  }, [effectiveRightWidth]);
  useEffect(() => {
    leftOpenRef.current = leftOpen;
  }, [leftOpen]);
  useEffect(() => {
    rightOpenRef.current = rightOpen;
  }, [rightOpen]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setContainerWidth(el.getBoundingClientRect().width);
    const obs = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      setContainerWidth(entry.contentRect.width);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // 窄视口同时展开左右两栏时自动收起左侧栏，避免挤压主舞台
  useEffect(() => {
    if (containerWidth > 0 && containerWidth < narrowBreakpoint && leftOpen && rightOpen) {
      autoCollapseRef.current?.();
    }
  }, [containerWidth, narrowBreakpoint, leftOpen, rightOpen]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
    };
  }, []);

  const startResize = (side: "left" | "right", e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCleanupRef.current?.();

    const startX = e.clientX;
    const startLeft = effectiveLeftWidthRef.current;
    const startRight = effectiveRightWidthRef.current;
    const cw = containerRef.current?.getBoundingClientRect().width ?? 1440;

    setResizingSide(side);
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    let latestValue = side === "left" ? startLeft : startRight;

    const handleMove = (ev: PointerEvent) => {
      const delta = ev.clientX - startX;
      if (side === "left") {
        const reservedRight = rightOpenRef.current ? effectiveRightWidthRef.current : 0;
        const maxLeft = Math.max(
          leftBounds.minWidth,
          Math.min(leftBounds.maxWidth, cw - minCenterWidth - reservedRight)
        );
        latestValue = Math.round(
          Math.min(maxLeft, Math.max(leftBounds.minWidth, startLeft + delta))
        );
        setPreferredLeftWidth(latestValue);
      } else {
        const reservedLeft = leftOpenRef.current ? effectiveLeftWidthRef.current : 0;
        const maxRight = Math.max(
          rightBounds.minWidth,
          Math.min(rightBounds.maxWidth, cw - minCenterWidth - reservedLeft)
        );
        latestValue = Math.round(
          Math.min(maxRight, Math.max(rightBounds.minWidth, startRight - delta))
        );
        setPreferredRightWidth(latestValue);
      }
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      setResizingSide(null);
      dragCleanupRef.current = null;
    };

    const handleUp = () => {
      writeStoredWidth(side === "left" ? leftStorageKey : rightStorageKey, latestValue);
      cleanup();
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
  };

  const resetPanelWidth = (side: "left" | "right") => {
    const cw = containerRef.current?.getBoundingClientRect().width ?? 1440;
    if (side === "left") {
      const reservedRight = rightOpenRef.current ? effectiveRightWidthRef.current : 0;
      const maxLeft = Math.max(
        leftBounds.minWidth,
        Math.min(leftBounds.maxWidth, cw - minCenterWidth - reservedRight)
      );
      const next = Math.min(leftBounds.defaultWidth, maxLeft);
      setPreferredLeftWidth(next);
      writeStoredWidth(leftStorageKey, next);
    } else {
      const reservedLeft = leftOpenRef.current ? effectiveLeftWidthRef.current : 0;
      const maxRight = Math.max(
        rightBounds.minWidth,
        Math.min(rightBounds.maxWidth, cw - minCenterWidth - reservedLeft)
      );
      const next = Math.min(rightBounds.defaultWidth, maxRight);
      setPreferredRightWidth(next);
      writeStoredWidth(rightStorageKey, next);
    }
  };

  return {
    containerRef,
    containerWidth,
    resizingSide,
    effectiveLeftWidth,
    effectiveRightWidth,
    startResize,
    resetPanelWidth,
  };
}
