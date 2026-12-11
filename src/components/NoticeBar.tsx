import { X } from "lucide-react";

import { Button } from "@/components/ui/button";

export default function NoticeBar({
  message,
  tone = "info",
  action,
  closeLabel,
  onClose,
  sticky = false,
}: {
  message: string;
  tone?: "success" | "warning" | "info";
  action?: ReactNode;
  closeLabel?: string;
  onClose?: () => void;
  sticky?: boolean;
}) {
  if (!message) return null;
  const dot = tone === "warning"
    ? "inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
    : tone === "success"
      ? "inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-green-500"
      : "inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-foreground";

  return (
    <div className={sticky ? "sticky top-2 z-10 flex justify-center" : "pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-4"}>
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-auto flex max-w-full items-center gap-3 rounded-lg border border-border bg-popover px-3 py-2 text-popover-foreground shadow-lg"
      >
        <span aria-hidden="true" className={dot} />
        <span className="min-w-0 text-sm">{message}</span>
        {action}
        {onClose && closeLabel && (
          <Button variant="ghost" size="icon-sm" aria-label={closeLabel} onClick={onClose}>
            <X />
          </Button>
        )}
      </div>
    </div>
  );
}
