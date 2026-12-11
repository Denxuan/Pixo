import { Eraser } from "lucide-react";

import Kbd from "@/components/Kbd";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { formatShortcut, isApplePlatform } from "@/utils/shortcut";

type Translate = (key: string) => string;

export function confirmClipboardClear(t: Translate, all: boolean, onClear: () => Promise<unknown> | unknown, onDone?: () => void) {
  let settled = false;
  const done = () => {
    if (settled) return;
    settled = true;
    onDone?.();
  };
  confirm({
    title: t(all ? "zdx.label.clipboard.clearPinned" : "zdx.label.clipboard.clear"),
    content: t(all ? "zdx.text.clipboard.clearAllConfirm" : "zdx.text.clipboard.clearConfirm"),
    okText: t("zdx.label.clipboard.confirm"),
    cancelText: t("zdx.label.clipboard.cancel"),
    okButtonProps: { danger: true },
    onOk: () => {
      done();
      return onClear();
    },
    onCancel: done,
  });
}

export function ClearHistoryButton({ compact = false, onClear }: { compact?: boolean; onClear: (all: boolean) => Promise<unknown> | unknown }) {
  const { t } = useTranslation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={compact ? "ghost" : "outline"}
          size={compact ? "icon-sm" : "default"}
          className="text-destructive"
          aria-label={t("zdx.label.clipboard.clear")}
        >
          <Eraser />
          {compact ? null : t("zdx.label.clipboard.clear")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={() => confirmClipboardClear(t, false, () => onClear(false))}>{t("zdx.label.clipboard.clearUnpinned")}</DropdownMenuItem>
        <DropdownMenuItem destructive onSelect={() => confirmClipboardClear(t, true, () => onClear(true))}>{t("zdx.label.clipboard.clearPinned")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DeleteUndo({ open, onUndo }: { open: boolean; onUndo: () => void }) {
  const { t } = useTranslation();
  if (!open) return null;
  return (
    <div role="status" className="flex items-center justify-between gap-3 rounded-md border border-border bg-card px-3 py-2 text-sm">
      <span>{t("zdx.text.clipboard.deletedUndo")}</span>
      <Button size="sm" variant="outline" onClick={onUndo}>{t("zdx.label.clipboard.undo")}</Button>
    </div>
  );
}

export function ClipboardUseHints({ pasteAutomatically }: { pasteAutomatically: boolean }) {
  const { t } = useTranslation();
  const macos = isApplePlatform();
  const hints = pasteAutomatically
    ? [
        { keys: formatShortcut("Enter", macos), label: t("zdx.label.clipboard.paste") },
        { keys: formatShortcut("Alt+Enter", macos), label: t("zdx.label.clipboard.copy") },
        { keys: formatShortcut("Alt+Shift+Enter", macos), label: t("zdx.label.clipboard.pastePlain") },
      ]
    : [
        { keys: formatShortcut("Enter", macos), label: t("zdx.label.clipboard.copy") },
        { keys: formatShortcut("Alt+Enter", macos), label: t("zdx.label.clipboard.paste") },
        { keys: formatShortcut("Alt+Shift+Enter", macos), label: t("zdx.label.clipboard.pastePlain") },
      ];
  return (
    <div aria-label={t("zdx.label.clipboard.shortcutHints")} className="flex min-w-0 items-center gap-3 overflow-hidden">
      {hints.map((hint) => (
        <span key={hint.label} className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground">
          <Kbd>{hint.keys}</Kbd>
          {hint.label}
        </span>
      ))}
    </div>
  );
}
