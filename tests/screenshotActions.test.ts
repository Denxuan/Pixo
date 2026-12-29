import { expect, test, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { screenshotCancel, screenshotCopyText, screenshotEditorUndo, screenshotFinish, screenshotLibraryDelete, screenshotRevealSaved, screenshotSave } from "@/api/screenshot";
import { exportGate, matchingText, pinOpacity, shotQueue, shotShortcut, TOOL_KEYS } from "@/utils/screenshotActions";
import { moveSelection } from "@/utils/screenshotGeometry";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/utils/desktop", () => ({ isDesktop: () => true }));

const key = (key: string) => ({ key, metaKey: false, ctrlKey: false, altKey: false, repeat: false, shiftKey: false });

test("Enter activates a focused control without copying the screenshot", () => {
  expect(shotShortcut(key("Enter"), true)).toBeNull();
  expect(shotShortcut(key("Enter"), false)).toEqual({ kind: "copy" });
  expect(shotShortcut({ ...key("Enter"), repeat: true }, false)).toBeNull();
  expect(shotShortcut(key("ArrowRight"), true)).toBeNull();
});

test("save and choose-folder shortcuts work for both platform modifiers", () => {
  for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
    expect(shotShortcut({ ...key("s"), ...modifier }, false)).toEqual({ kind: "save", choose: false });
    expect(shotShortcut({ ...key("S"), ...modifier, shiftKey: true }, false)).toEqual({ kind: "save", choose: true });
  }
  expect(shotShortcut(key("s"), false)).toBeNull();
});

test("nudging uses image pixels, allows key repeat and clamps at both edges", () => {
  const origin = { x: 5, y: 5, w: 10, h: 10 };
  for (const [name, x, y] of [["ArrowLeft", 4, 5], ["ArrowRight", 6, 5], ["ArrowUp", 5, 4], ["ArrowDown", 5, 6]] as const) {
    const action = shotShortcut({ ...key(name), repeat: true }, false);
    const fast = shotShortcut({ ...key(name), shiftKey: true }, false);
    if (action?.kind !== "move" || fast?.kind !== "move") throw Error(name);
    expect(moveSelection(origin, action.x, action.y, 20, 20)).toEqual({ ...origin, x, y });
    expect(moveSelection(origin, fast.x, fast.y, 20, 20)).toEqual({ ...origin, x: (x - 4) * 5, y: (y - 4) * 5 });
  }
});

test("each tool has its own shortcut and leaves color picking and system shortcuts alone", () => {
  for (const [tool, letter] of Object.entries(TOOL_KEYS)) {
    expect(shotShortcut(key(letter.toLowerCase()), false)).toEqual({ kind: "tool", tool });
    expect(shotShortcut({ ...key(letter), metaKey: true }, false)).toBeNull();
    expect(shotShortcut({ ...key(letter), repeat: true }, false)).toBeNull();
  }
  expect(shotShortcut(key("c"), false)).toBeNull();
});

test("undo and redo wait for the previous edit and a failed edit does not block the next one", async () => {
  const enqueue = shotQueue();
  const events: string[] = [];
  const draw = enqueue(async () => { await Promise.resolve(); events.push("draw"); });
  const undo = enqueue(async () => { events.push("undo"); throw Error("failed"); });
  const redo = enqueue(async () => events.push("redo"));
  await draw;
  await expect(undo).rejects.toThrow("failed");
  await redo;
  expect(events).toEqual(["draw", "undo", "redo"]);
});

test("a second export cannot enter during pending editor work and failure releases the lock", async () => {
  const gate = exportGate();
  const duplicate = vi.fn(async () => {});
  await expect(gate.run(async () => {
    expect(gate.busy()).toBe(true);
    await gate.run(duplicate);
    throw Error("storage");
  })).rejects.toThrow("storage");
  expect(duplicate).not.toHaveBeenCalled();
  await gate.run(duplicate);
  expect(duplicate).toHaveBeenCalledTimes(1);
});

test("a previous capture finishing cannot release the new capture's export lock", async () => {
  const gate = exportGate();
  const old = gate.run(async () => {});
  gate.reset();
  await gate.run(async () => {
    await old;
    expect(gate.busy()).toBe(true);
  });
  expect(gate.busy()).toBe(false);
});

test("only the recognized session and document version supply an OCR note", async () => {
  const note = { id: 1, version: 2, text: "recognized" };
  expect(matchingText(note, { id: 2, version: 2 })).toBeUndefined();
  expect(matchingText(note, { id: 1, version: 3 })).toBeUndefined();
  await screenshotSave(1, "png", undefined, matchingText(note, { id: 1, version: 2 }));
  expect(invoke).toHaveBeenLastCalledWith("screenshot_save", { sessionId: 1, pngBase64: "png", directory: undefined, note: "recognized" });
  await screenshotCopyText("#112233");
  expect(invoke).toHaveBeenLastCalledWith("screenshot_copy_text", { text: "#112233" });
});

test("session commands include the originating id and reveal accepts no path", async () => {
  for (const [command, action] of [["finish", screenshotFinish], ["cancel", screenshotCancel], ["editor_undo", screenshotEditorUndo], ["reveal_saved", screenshotRevealSaved]] as const) {
    await action(42);
    expect(invoke).toHaveBeenLastCalledWith("screenshot_" + command, { sessionId: 42 });
  }
});

test("history removal defaults to keeping the original file", async () => {
  const item = { id: 3, path: "/test/example.png", name: "example.png", kind: "image", text: null, bytes: 1, createdAt: 2 };
  await screenshotLibraryDelete([item]);
  expect(invoke).toHaveBeenLastCalledWith("screenshot_library_delete", { targets: [[3, item.path]], deleteFile: false });
});

test("pin opacity rounds to tenths and cannot become invisible", () => {
  expect(pinOpacity(0.3 - 0.1)).toBe(0.2);
  expect(pinOpacity(0)).toBe(0.2);
  expect(pinOpacity(1.1)).toBe(1);
});
