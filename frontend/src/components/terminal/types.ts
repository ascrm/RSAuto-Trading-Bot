import type { Order, Position } from "@/types/trading";

export type PendingConfirm =
  | { kind: "CLOSE"; pos: Position }
  | { kind: "REVERSE"; pos: Position }
  | { kind: "CANCEL"; order: Order }
  | { kind: "CANCEL_ALL" };

export function makeClientOrderId(): string {
  const rand = Math.random().toString(16).slice(2, 6);
  return `b_ui_ord_${Date.now()}_${rand}`.slice(0, 36);
}
