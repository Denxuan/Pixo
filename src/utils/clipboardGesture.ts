export type ClipGesture = "copy" | "paste" | "plain";

type Pointer = { altKey: boolean; shiftKey: boolean };

export function clipGesture(pasteAutomatically: boolean, pointer?: Pointer): ClipGesture {
  if (pointer?.altKey && pointer.shiftKey) return "plain";
  if (pointer?.altKey) return pasteAutomatically ? "copy" : "paste";
  return pasteAutomatically ? "paste" : "copy";
}

/// Paste already hides the panel before Command-V. Closing it again afterwards
/// can dismiss the panel the next shortcut just opened.
export function pasteAlreadyClosedPanel(mode: ClipGesture): boolean {
  return mode !== "copy";
}

/// The history page stays inside Pixo, so click and Enter copy. Plain text still
/// drops formatting. Pasting back belongs to the quick panel.
export function panelHelpKey(pasteAutomatically: boolean, copyOnSelect: boolean): string {
  if (pasteAutomatically && copyOnSelect) return "zdx.text.clipboard.panelHelpPaste";
  if (pasteAutomatically) return "zdx.text.clipboard.panelHelpPasteMove";
  if (copyOnSelect) return "zdx.text.clipboard.panelHelpSelect";
  return "zdx.text.clipboard.panelHelp";
}

export function pageClipGesture(pointer?: Pointer): ClipGesture {
  if (pointer?.altKey && pointer.shiftKey) return "plain";
  return "copy";
}

type ArrowTarget = { closest?: (selector: string) => unknown };

function matchesSelector(target: unknown, selector: string): boolean {
  if (!target || typeof target !== "object" || !("closest" in target)) return false;
  const query = (target as ArrowTarget).closest;
  return typeof query === "function" && Boolean(query.call(target, selector));
}

// macOS also sends the key to the webview for text input. First-render work
// can delay that echo arbitrarily, so choose one source for the whole session.
export function takeArrowMove(source: "dom" | "native", nativeCapture: boolean): boolean {
  return source === (nativeCapture ? "native" : "dom");
}

/// Up and down move the clipboard list. An open menu, an IME composition, or the
/// pin title keeps the key. A closed filter menu does not.
export function clipboardArrowAction(
  target: unknown,
  options: { composing: boolean; dialogOpen: boolean },
): "move" | "ignore" {
  if (options.dialogOpen || options.composing) return "ignore";
  if (matchesSelector(target, "#clipboard-pin-title")) return "ignore";
  if (matchesSelector(target, ".ant-select-open, .ant-select-dropdown")) return "ignore";
  return "move";
}

type FieldLike = { closest?: (selector: string) => unknown };

type PanelFieldKey = {
  pinTitle: boolean;
  query: string;
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  repeat: boolean;
};

/// Search can stay focused on the history page. Pin and delete shortcuts still
/// reach the selected item. A pin title keeps typing to itself.
export function pageFieldAllowsShortcut(event: { pinTitle: boolean; pin: boolean; remove: boolean }): boolean {
  if (event.pinTitle) return false;
  return event.pin || event.remove;
}

export function panelPinKey(event: Pick<PanelFieldKey, "code" | "metaKey" | "ctrlKey" | "altKey" | "repeat" | "query">): string | undefined {
  if (event.query || event.repeat || !event.altKey || event.metaKey === event.ctrlKey) return;
  return /^(?:Key([A-Z])|(?:Digit|Numpad)([1-9]))$/.exec(event.code)?.slice(1).find(Boolean)?.toLowerCase();
}

/// The panel search stays focused. Navigation, number chords, and an empty-search
/// pin key still reach the list. A pin title keeps typing to itself.
export function panelFieldAllowsShortcut(event: PanelFieldKey): boolean {
  if (event.pinTitle) return false;
  if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === "Escape") return true;
  if (event.key === "Backspace" && event.altKey && (event.metaKey || event.ctrlKey)) return true;
  const digit = /^Digit([1-9])$/.exec(event.code) ?? /^Numpad([1-9])$/.exec(event.code);
  if (digit && (((event.metaKey || event.ctrlKey) && !event.altKey) || (event.altKey && !event.metaKey && !event.ctrlKey))) return true;
  return Boolean(panelPinKey(event));
}

/// SQLite can reuse a deleted row id. The thumbnail cache must also follow the
/// row creation time, or a new image can show the previous picture.
export function thumbCacheKey(id: number, createdAt: number): string {
  return `${id}:${createdAt}`;
}

/// Retention keeps this many unpinned rows, plus every pin. The list page size
/// stays separate so pins cannot hide the older unpinned rows.
export const CLIP_LIST_PAGE_SIZE = 200;

export const QUIET_COPY_MS = 1200;

/// Arrow copies hide the matching refresh only for a short window. A later copy
/// of the same item must be allowed to update the list.
export function quietCopySuppressed(quiet: Map<number, number>, id: number, now: number): boolean {
  const until = quiet.get(id);
  if (until == null) return false;
  if (now >= until) {
    quiet.delete(id);
    return false;
  }
  return true;
}

export function isTextEditingTarget(target: unknown): boolean {
  if (!target || typeof target !== "object" || !("closest" in target)) return false;
  const field = (target as FieldLike).closest?.("input, textarea, [contenteditable='true']");
  if (!field || typeof field !== "object") return false;
  const input = field as { tagName?: string; type?: string };
  if (input.tagName?.toUpperCase() !== "INPUT") return true;
  const type = (input.type || "text").toLowerCase();
  return type !== "button" && type !== "checkbox" && type !== "radio" && type !== "file" && type !== "submit" && type !== "reset" && type !== "range";
}

export function historyStep(ids: number[], current: number | null, key: string) {
  if (!ids.length || (key !== "ArrowDown" && key !== "ArrowUp")) return null;
  const index = current === null ? -1 : ids.indexOf(current);
  const step = key === "ArrowDown" ? 1 : -1;
  return ids[Math.max(0, Math.min(ids.length - 1, index + step))];
}
