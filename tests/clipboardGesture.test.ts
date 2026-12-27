import { CLIP_LIST_PAGE_SIZE, clipboardArrowAction, clipGesture, isTextEditingTarget, pageClipGesture, pageFieldAllowsShortcut, panelFieldAllowsShortcut, panelPinKey, panelHelpKey, pasteAlreadyClosedPanel, quietCopySuppressed, takeArrowMove, thumbCacheKey } from "@/utils/clipboardGesture";
import { expect, test } from "vitest";

test("clipboard click follows the same paste, copy, and plain-text rules", () => {
  expect(clipGesture(true)).toBe("paste");
  expect(clipGesture(true, { altKey: true, shiftKey: false })).toBe("copy");
  expect(clipGesture(true, { altKey: true, shiftKey: true })).toBe("plain");
  expect(clipGesture(false)).toBe("copy");
  expect(clipGesture(false, { altKey: true, shiftKey: false })).toBe("paste");
  expect(clipGesture(false, { altKey: true, shiftKey: true })).toBe("plain");
});

test("a successful paste already closed the panel", () => {
  expect(pasteAlreadyClosedPanel("paste")).toBe(true);
  expect(pasteAlreadyClosedPanel("plain")).toBe(true);
  expect(pasteAlreadyClosedPanel("copy")).toBe(false);
});

test("the history page copies instead of pasting into Pixo", () => {
  expect(pageClipGesture()).toBe("copy");
  expect(pageClipGesture({ altKey: true, shiftKey: false })).toBe("copy");
  expect(pageClipGesture({ altKey: true, shiftKey: true })).toBe("plain");
});

test("arrow keys move the list unless a title, composition, or open menu owns them", () => {
  const idle = { composing: false, dialogOpen: false };
  expect(clipboardArrowAction(null, idle)).toBe("move");
  expect(clipboardArrowAction({ closest: () => null }, idle)).toBe("move");
  expect(clipboardArrowAction(null, { composing: true, dialogOpen: false })).toBe("ignore");
  expect(clipboardArrowAction(null, { composing: false, dialogOpen: true })).toBe("ignore");
  const title = { closest: (selector: string) => (selector === "#clipboard-pin-title" ? {} : null) };
  expect(clipboardArrowAction(title, idle)).toBe("ignore");
  const menu = { closest: (selector: string) => (selector.includes("ant-select-open") ? {} : null) };
  expect(clipboardArrowAction(menu, idle)).toBe("ignore");
});

test("one arrow press moves the list once when it arrives twice", () => {
  const pending = { source: null, at: 0 };
  expect(takeArrowMove("native", pending, 0)).toBe(true);
  expect(takeArrowMove("dom", pending, 12)).toBe(false);
  expect(takeArrowMove("dom", pending, 24)).toBe(true);
  expect(takeArrowMove("native", pending, 36)).toBe(false);
});

test("an unpaired arrow does not swallow the next press", () => {
  const pending = { source: null, at: 0 };
  expect(takeArrowMove("native", pending, 0)).toBe(true);
  expect(takeArrowMove("native", pending, 40)).toBe(true);
  expect(takeArrowMove("dom", pending, 200)).toBe(true);
});

test("typing in empty panel search never triggers a pinned clip", () => {
  const search = { pinTitle: false, query: "", key: "a", code: "KeyA", metaKey: false, ctrlKey: false, altKey: false, repeat: false };
  expect(panelFieldAllowsShortcut(search)).toBe(false);
  const chord = { ...search, altKey: true, metaKey: true };
  expect(panelFieldAllowsShortcut(chord)).toBe(true);
  expect(panelPinKey(chord)).toBe("a");
  expect(panelPinKey({ ...chord, code: "Digit1" })).toBe("1");
  expect(panelPinKey({ ...chord, query: "x" })).toBeUndefined();
  expect(panelPinKey({ ...chord, repeat: true })).toBeUndefined();
  expect(panelFieldAllowsShortcut({ ...search, query: "note" })).toBe(false);
  expect(panelFieldAllowsShortcut({ ...search, pinTitle: true })).toBe(false);
  expect(panelFieldAllowsShortcut({ ...search, key: "ArrowDown", code: "ArrowDown" })).toBe(true);
  expect(panelFieldAllowsShortcut({ ...search, key: "Backspace", code: "Backspace" })).toBe(false);
});

test("a quiet arrow copy stops hiding later updates", () => {
  const quiet = new Map<number, number>([[7, 1200]]);
  expect(quietCopySuppressed(quiet, 7, 1000)).toBe(true);
  expect(quietCopySuppressed(quiet, 7, 1200)).toBe(false);
  expect(quiet.has(7)).toBe(false);
  expect(quietCopySuppressed(quiet, 8, 1000)).toBe(false);
});

test("a reused clipboard id does not keep the previous thumbnail", () => {
  expect(thumbCacheKey(12, 100)).not.toBe(thumbCacheKey(12, 200));
  expect(thumbCacheKey(12, 100)).toBe(thumbCacheKey(12, 100));
});

test("clipboard list pages stay separate from the retention limit", () => {
  expect(CLIP_LIST_PAGE_SIZE).toBe(200);
});

test("panel help follows paste and copy-on-select together", () => {
  expect(panelHelpKey(true, true)).toBe("zdx.text.clipboard.panelHelpPaste");
  expect(panelHelpKey(true, false)).toBe("zdx.text.clipboard.panelHelpPasteMove");
  expect(panelHelpKey(false, true)).toBe("zdx.text.clipboard.panelHelpSelect");
  expect(panelHelpKey(false, false)).toBe("zdx.text.clipboard.panelHelp");
});

test("history search still lets pin and delete shortcuts through", () => {
  expect(pageFieldAllowsShortcut({ pinTitle: false, pin: true, remove: false })).toBe(true);
  expect(pageFieldAllowsShortcut({ pinTitle: false, pin: false, remove: true })).toBe(true);
  expect(pageFieldAllowsShortcut({ pinTitle: false, pin: false, remove: false })).toBe(false);
  expect(pageFieldAllowsShortcut({ pinTitle: true, pin: true, remove: false })).toBe(false);
});

test("text fields keep delete and typing to themselves", () => {
  const text = { tagName: "INPUT", type: "text" };
  const button = { tagName: "INPUT", type: "button" };
  const area = { tagName: "TEXTAREA" };
  expect(isTextEditingTarget({ closest: () => text })).toBe(true);
  expect(isTextEditingTarget({ closest: () => area })).toBe(true);
  expect(isTextEditingTarget({ closest: () => button })).toBe(false);
  expect(isTextEditingTarget({ closest: () => null })).toBe(false);
  expect(isTextEditingTarget(null)).toBe(false);
});
