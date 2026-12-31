import { afterEach, expect, test, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { clipboardQueue, clipboardSetPaused } from "@/api/clipboard";
import { screenshotEditClipboard, screenshotLibrary, screenshotStartMode } from "@/api/screenshot";
import { moveQueueItem } from "@/utils/clipboardQueue";
import { fitRegion, readRegions, regionKey } from "@/utils/shotRegions";
import { paintOverlay } from "@/utils/screenshotRender";
import { shotShortcut } from "@/utils/screenshotActions";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/utils/desktop", () => ({ isDesktop: () => true }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

test("paste queue preserves the selected order", async () => {
  const ids = [3, 10, 7];
  expect(moveQueueItem(ids, 0, -1)).toBe(ids);
  const ordered = moveQueueItem(ids, 1, 1);
  expect(ordered).toEqual([3, 7, 10]);
  expect(ids).toEqual([3, 10, 7]);
  await clipboardQueue(ordered);
  expect(invoke).toHaveBeenCalledWith("clipboard_queue", { ids: ordered });
});

test("pause until restart is distinct from timed pause and manual resume", async () => {
  await clipboardSetPaused(true, 0);
  await clipboardSetPaused(true, 15);
  await clipboardSetPaused(false);
  expect(vi.mocked(invoke).mock.calls.map(call => call[1])).toEqual([
    { paused: true, minutes: 0 }, { paused: true, minutes: 15 }, { paused: false },
  ]);
});

test("history search, region recall and clipboard annotation pass identifiers only", async () => {
  await screenshotLibrary("hello", "scroll");
  expect(invoke).toHaveBeenCalledWith("screenshot_library_list", { query: "hello", category: "scroll" });
  await screenshotStartMode("repeat");
  expect(invoke).toHaveBeenCalledWith("screenshot_start", { mode: "repeat" });
  await screenshotEditClipboard(52);
  expect(invoke).toHaveBeenCalledWith("screenshot_edit_clipboard", { id: 52 });
});

test("region sizes stay exact at the screen edge and incompatible displays are isolated", () => {
  const monitor = { index: 1, x: -800, y: 0, width: 800, height: 600, scaleFactor: 2 };
  const area = { x: 750, y: 480, w: 320, h: 180 };
  expect(fitRegion(area, monitor)).toEqual({ x: 480, y: 420, w: 320, h: 180 });
  expect(fitRegion({ ...area, w: 801 }, monitor)).toBeNull();
  expect(fitRegion({ ...area, h: NaN }, monitor)).toBeNull();
  expect(regionKey(monitor)).not.toBe(regionKey({ ...monitor, scaleFactor: 1 }));
  vi.stubGlobal("localStorage", { getItem: () => "broken" });
  expect(readRegions(monitor)).toEqual([]);
});

test("number badges and spotlights render together on a single dimmed mask", () => {
  const ctx = { save:vi.fn(), restore:vi.fn(), setTransform:vi.fn(), clearRect:vi.fn(), fillRect:vi.fn(),
    drawImage:vi.fn(), putImageData:vi.fn(), beginPath:vi.fn(), arc:vi.fn(), ellipse:vi.fn(),
    stroke:vi.fn(), fill:vi.fn(), fillText:vi.fn(), clip:vi.fn() };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ctx }) });
  const area = { x: 0, y: 0, w: 120, h: 100 };
  paintOverlay(ctx as unknown as CanvasRenderingContext2D, {width:120,height:100} as ImageData, area, [
    { kind:"highlightShape", shape:"spotlight", ...area, color:"red", size:"md", opacity:0.5 },
    { kind:"number", number:12, x:60, y:50, size:"md", color:"blue" },
  ], null, null, false);
  expect(ctx.ellipse).toHaveBeenCalledWith(60,50,60,50,0,0,Math.PI*2);
  expect(ctx.fillRect).toHaveBeenCalledTimes(1);
  expect(ctx.fillText).toHaveBeenCalledWith("12",60,50,expect.any(Number));
  for (const [key,tool] of [["b","number"],["l","spotlight"]]) {
    expect(shotShortcut({ key, ctrlKey:false, metaKey:false, altKey:false, shiftKey:false, repeat:false },false)).toEqual({kind:"tool", tool});
  }
});
