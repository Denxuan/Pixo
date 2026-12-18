export type ClipGesture = "copy" | "paste" | "plain";

type Pointer = { altKey: boolean; shiftKey: boolean };

export function clipGesture(pasteAutomatically: boolean, pointer?: Pointer): ClipGesture {
  if (pointer?.altKey && pointer.shiftKey) return "plain";
  if (pointer?.altKey) return pasteAutomatically ? "copy" : "paste";
  return pasteAutomatically ? "paste" : "copy";
}

type ArrowTarget = { closest?: (selector: string) => unknown };

function matchesSelector(target: unknown, selector: string): boolean {
  if (!target || typeof target !== "object" || !("closest" in target)) return false;
  const query = (target as ArrowTarget).closest;
  return typeof query === "function" && Boolean(query.call(target, selector));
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

export function isTextEditingTarget(target: unknown): boolean {
  if (!target || typeof target !== "object" || !("closest" in target)) return false;
  const field = (target as FieldLike).closest?.("input, textarea, [contenteditable='true']");
  if (!field || typeof field !== "object") return false;
  const input = field as { tagName?: string; type?: string };
  if (input.tagName?.toUpperCase() !== "INPUT") return true;
  const type = (input.type || "text").toLowerCase();
  return type !== "button" && type !== "checkbox" && type !== "radio" && type !== "file" && type !== "submit" && type !== "reset" && type !== "range";
}
