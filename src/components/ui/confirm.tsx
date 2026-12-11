import * as Dialog from "@radix-ui/react-dialog";
import type { CSSProperties, ReactNode } from "react";

import { Button } from "@/components/ui/button";

export type ConfirmOptions = {
  title?: ReactNode;
  content?: ReactNode;
  okText?: ReactNode;
  cancelText?: ReactNode;
  okButtonProps?: { danger?: boolean; disabled?: boolean; style?: CSSProperties };
  cancelButtonProps?: { danger?: boolean; disabled?: boolean; style?: CSSProperties };
  onOk?: () => unknown;
  onCancel?: () => void;
  afterClose?: () => void;
  warning?: boolean;
};

type Entry = {
  id: number;
  options: ConfirmOptions;
  busy: boolean;
};

let entries: Entry[] = [];
const listeners = new Set<() => void>();
const closed = new Set<number>();
let nextId = 1;

function publish(next: Entry[]) {
  entries = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot() {
  return entries;
}

function finish(id: number, kind: "ok" | "cancel") {
  if (closed.has(id)) return;
  closed.add(id);
  const entry = entries.find((item) => item.id === id);
  publish(entries.filter((item) => item.id !== id));
  if (kind === "cancel") entry?.options.onCancel?.();
  entry?.options.afterClose?.();
}

async function accept(id: number) {
  const entry = entries.find((item) => item.id === id);
  if (!entry || entry.busy || closed.has(id)) return;
  publish(entries.map((item) => item.id === id ? { ...item, busy: true } : item));
  try {
    await entry.options.onOk?.();
    finish(id, "ok");
  } catch {
    if (!closed.has(id)) publish(entries.map((item) => item.id === id ? { ...item, busy: false } : item));
  }
}

export function confirm(options: ConfirmOptions) {
  const id = nextId;
  nextId += 1;
  publish([...entries, { id, options, busy: false }]);
  return { destroy: () => finish(id, "cancel") };
}

function ConfirmDialog({ entry, zIndex }: { entry: Entry; zIndex: number }) {
  const { t } = useTranslation();
  const danger = Boolean(entry.options.okButtonProps?.danger);
  const hideCancel = entry.options.warning || entry.options.cancelButtonProps?.style?.display === "none";
  return (
    <Dialog.Root open onOpenChange={(next) => { if (!next) finish(entry.id, "cancel"); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0" style={{ zIndex, background: "rgba(0,0,0,0.45)" }} />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border bg-background p-5 text-foreground shadow-lg outline-none"
          style={{ zIndex: zIndex + 1, width: "min(420px, calc(100vw - 32px))" }}
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            finish(entry.id, "cancel");
          }}
        >
          <Dialog.Title className="text-base font-semibold tracking-tight">{entry.options.title}</Dialog.Title>
          {entry.options.content ? <div className="mt-2 text-sm text-muted-foreground">{entry.options.content}</div> : null}
          <div className="mt-5 flex justify-end gap-2">
            {hideCancel ? null : (
              <Button variant="outline" autoFocus={danger} disabled={entry.options.cancelButtonProps?.disabled} onClick={() => finish(entry.id, "cancel")}>
                {entry.options.cancelText ?? t("zdx.label.ui.cancel")}
              </Button>
            )}
            <Button
              variant={danger ? "destructive" : "default"}
              autoFocus={!danger}
              loading={entry.busy}
              disabled={entry.options.okButtonProps?.disabled}
              onClick={() => void accept(entry.id)}
            >
              {entry.options.okText ?? t("zdx.label.ui.ok")}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ConfirmHost() {
  const items = useSyncExternalStore(subscribe, snapshot, snapshot);
  return items.map((entry, index) => <ConfirmDialog key={entry.id} entry={entry} zIndex={4000 + index * 2} />);
}
