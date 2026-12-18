import { clipboardArrowAction, clipGesture, isTextEditingTarget } from "@/utils/clipboardGesture";
import { expect, test } from "vitest";

test("clipboard click follows the same paste, copy, and plain-text rules", () => {
  expect(clipGesture(true)).toBe("paste");
  expect(clipGesture(true, { altKey: true, shiftKey: false })).toBe("copy");
  expect(clipGesture(true, { altKey: true, shiftKey: true })).toBe("plain");
  expect(clipGesture(false)).toBe("copy");
  expect(clipGesture(false, { altKey: true, shiftKey: false })).toBe("paste");
  expect(clipGesture(false, { altKey: true, shiftKey: true })).toBe("plain");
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
