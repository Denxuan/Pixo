import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";

export function Sheet({
  open,
  onOpenChange,
  title,
  children,
  wide = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  children?: ReactNode;
  wide?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => { if (!next) onOpenChange(false); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[1000]" style={{ background: "rgba(0,0,0,0.45)" }} />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className={wide
            ? "fixed inset-y-0 right-0 z-[1001] flex w-[min(720px,100vw)] flex-col border-l border-border bg-background text-foreground shadow-lg outline-none"
            : "fixed inset-y-0 right-0 z-[1001] flex w-[min(440px,100vw)] flex-col border-l border-border bg-background text-foreground shadow-lg outline-none"}
        >
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-3">
            <DialogPrimitive.Title className="text-base font-semibold tracking-tight">{title}</DialogPrimitive.Title>
            <DialogPrimitive.Close className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={t("zdx.label.ui.close")}>
              <X className="h-4 w-4" />
            </DialogPrimitive.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{open ? children : null}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
