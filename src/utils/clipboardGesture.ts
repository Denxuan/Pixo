export type ClipGesture = "copy" | "paste" | "plain";

type Pointer = { altKey: boolean; shiftKey: boolean };

export function clipGesture(pasteAutomatically: boolean, pointer?: Pointer): ClipGesture {
  if (pointer?.altKey && pointer.shiftKey) return "plain";
  if (pointer?.altKey) return pasteAutomatically ? "copy" : "paste";
  return pasteAutomatically ? "paste" : "copy";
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
