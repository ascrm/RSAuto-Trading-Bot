import type { ReactNode } from "react";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/utils/cn";

export type ConfirmActionTone = "danger" | "warn" | "accent";

const TONE_META: Record<
  ConfirmActionTone,
  {
    borderClass: string;
    iconWrapClass: string;
    summaryClass: string;
    buttonVariant: "destructive" | "warn" | "default";
    Icon: typeof AlertTriangle;
  }
> = {
  danger: {
    borderClass: "border-down/45",
    iconWrapClass: "border-down/35 bg-down/15 text-down",
    summaryClass: "border-down/30 bg-down/10",
    buttonVariant: "destructive",
    Icon: AlertTriangle,
  },
  warn: {
    borderClass: "border-warn/45",
    iconWrapClass: "border-warn/35 bg-warn/15 text-warn",
    summaryClass: "border-warn/30 bg-warn/10",
    buttonVariant: "warn",
    Icon: AlertTriangle,
  },
  accent: {
    borderClass: "border-accent/45",
    iconWrapClass: "border-accent/35 bg-accent/15 text-accent-soft",
    summaryClass: "border-accent/30 bg-accent/10",
    buttonVariant: "default",
    Icon: ShieldCheck,
  },
};

export function ConfirmActionDialog({
  open,
  onOpenChange,
  tone,
  title,
  description,
  summary,
  confirmText,
  cancelText = "取消",
  loading = false,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tone: ConfirmActionTone;
  title: string;
  description: ReactNode;
  summary?: ReactNode;
  confirmText: string;
  cancelText?: string;
  loading?: boolean;
  onConfirm: () => void;
}) {
  const meta = TONE_META[tone];
  const ToneIcon = meta.Icon;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (loading) return;
        onOpenChange(next);
      }}
    >
      <DialogContent
        preventClose={loading}
        className={cn(
          "flex max-h-[88vh] w-[min(92vw,460px)] flex-col overflow-hidden p-0",
          meta.borderClass
        )}
      >
        <DialogHeader className="mb-0 shrink-0 border-b border-line bg-elevated/40 px-5 py-4 pr-11">
          <div className="flex items-start gap-3">
            <div
              className={cn(
                "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border",
                meta.iconWrapClass
              )}
            >
              <ToneIcon className="h-[18px] w-[18px]" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <DialogTitle className="text-[15px] leading-snug">{title}</DialogTitle>
              <DialogDescription className="text-xs leading-relaxed">
                {description}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {summary ? (
          <DialogBody className="py-3.5">
            <div className={cn("rounded-lg border p-3 text-xs text-ink", meta.summaryClass)}>
              {summary}
            </div>
          </DialogBody>
        ) : null}

        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => onOpenChange(false)}
          >
            {cancelText}
          </Button>
          <Button
            variant={meta.buttonVariant}
            size="sm"
            loading={loading}
            onClick={onConfirm}
          >
            {confirmText}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
