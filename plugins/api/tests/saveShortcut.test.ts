import { expect, test } from "vitest";

import { SAVE_REQUEST_SHORTCUT } from "@plugins/api/ui/saveShortcut";
import { eventMatchesShortcut, formatShortcut } from "@/utils/shortcut";

const save = { code: "KeyS", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };

test("save request is Command S on macOS and Control S elsewhere", () => {
  expect(eventMatchesShortcut({ ...save, metaKey: true }, SAVE_REQUEST_SHORTCUT, true)).toBe(true);
  expect(eventMatchesShortcut({ ...save, ctrlKey: true }, SAVE_REQUEST_SHORTCUT, false)).toBe(true);
  expect(eventMatchesShortcut({ ...save, metaKey: true, shiftKey: true }, SAVE_REQUEST_SHORTCUT, true)).toBe(false);
  expect(eventMatchesShortcut({ ...save, metaKey: true, code: "KeyK" }, SAVE_REQUEST_SHORTCUT, true)).toBe(false);
  expect(formatShortcut(SAVE_REQUEST_SHORTCUT, true)).toBe("⌘S");
  expect(formatShortcut(SAVE_REQUEST_SHORTCUT, false)).toBe("Ctrl+S");
});
