import { expect, test, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { clipboardQueue, clipboardGroups, clipboardCopyProcessed } from "@/api/clipboard";
import { splitImage, trimRecording } from "@/api/screenshot";
import { smartClip } from "@/utils/smartClip";
import { difference, layout, masksFor, sensitiveKind, paint } from "@/utils/imageStudio";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/utils/desktop", () => ({ isDesktop: () => true }));
test("queue order, cancellation and group membership are explicit", async () => {
  await clipboardQueue([9, 3]);
  await clipboardQueue([]);
  const change = { action: "toggle" as const, id: 3, clip: 8, add: true };
  await clipboardGroups(change);
  expect(invoke).toHaveBeenCalledWith("clipboard_queue", { ids: [9, 3] });
  expect(invoke).toHaveBeenCalledWith("clipboard_queue", { ids: [] });
  expect(invoke).toHaveBeenCalledWith("clipboard_groups", { change });
});
test("processed text preserves indentation", async () => {
  await clipboardCopyProcessed("  value\n");
  expect(invoke).toHaveBeenCalledWith("clipboard_copy_processed", { text: "  value\n" });
});
test("formatting JSON keeps duplicate keys, spaces and exact integers", () => {
  const s = smartClip('{"n": 9007199254740993, "n":"a b"}', "en");
  expect(s.compact).toBe('{"n":9007199254740993,"n":"a b"}');
  expect(s.value).toContain("9007199254740993");
  expect(JSON.parse(s.value).n).toBe("a b");
});
test("URL processing keeps original and refuses active schemes", () => {
  const url = "https://example.com/?utm_source=ads&q=z&fbclid=1#top";
  expect(smartClip(url, "en")).toMatchObject({ href: url, value: "https://example.com/?q=z#top" });
  expect(smartClip("javascript:alert(1)", "en").href).toBeUndefined();
});
test.each([
  ["#a1f", "rgb(170, 17, 255)"],
  ["rgb(0, 17, 255)", "#0011FF"],
  ["SGVsbG8=", "Hello"],
])("converts %s", (text, value) => expect(smartClip(text, "en").value).toBe(value));
test.each([
  ["138 1234 5678", "phone"],
  ["a@example.org", "email"],
  ["11010119900307123X", "identity"],
  ["4111-1111-1111-1111", "card"],
  ["192.168.0.1", "ip"],
  ["api_key=12345678", "secret"],
  ["999.222.0.1", ""],
])("reviews %s", (text, kind) => expect(sensitiveKind(text)).toBe(kind));
test("OCR masks pad rows without retaining secrets or exceeding image bounds", () => {
  const masks = masksFor([
    { text: "13812345678", top: 0, bottom: 0.1 },
    { text: "safe", top: 0.3, bottom: 0.4 },
    { text: "a@example.org", top: 0.9, bottom: 1 },
  ]);
  expect(masks).toHaveLength(2);
  expect(masks[0].top).toBe(0);
  expect(masks[0].bottom).toBeGreaterThan(0.1);
  expect(masks[1].bottom).toBe(1);
  expect(JSON.stringify(masks)).not.toContain("example");
});
test("export paints opaque rows after the source at native resolution", () => {
  const ctx = { drawImage: vi.fn(), fillRect: vi.fn(), scale: vi.fn(), fillStyle: "" };
  const canvas = { getContext: () => ctx } as unknown as HTMLCanvasElement;
  paint(
    canvas,
    [{ naturalWidth: 500, naturalHeight: 100 } as HTMLImageElement],
    {
      mode: "privacy",
      masks: [{ kind: "manual", top: 0.111, bottom: 0.229, enabled: true }],
      pad: 0,
      radius: 0,
      frame: false,
      ratio: 0,
      bg: "transparent",
      divider: 50,
      part: 1920,
      shadow: false,
    },
    false,
  );
  expect(ctx.fillStyle).toBe("#101218");
  expect(ctx.fillRect).toHaveBeenCalledWith(0, 11, 500, 12);
  expect(ctx.fillRect.mock.invocationCallOrder[0]).toBeGreaterThan(ctx.drawImage.mock.invocationCallOrder[0]);
});
test("frame and padding always fit within selected aspect", () => {
  expect(layout(100, 64, 10, true, 2)).toEqual({ width: 240, height: 120, x: 70, y: 10, bar: 36 });
});
test("difference includes alpha and treats equal pixels as background", () => {
  const pixels = Uint8ClampedArray.of(1, 1, 1, 255, 1, 2, 3, 255);
  difference(pixels, Uint8ClampedArray.of(1, 1, 1, 255, 1, 2, 3, 0));
  expect(pixels[0]).toBe(24);
  expect(pixels[4]).toBe(255);
});
test("split and trim use scoped handles, never filesystem paths", async () => {
  await splitImage(1080, undefined, 7);
  await trimRecording(4, 500, 1400);
  expect(invoke).toHaveBeenCalledWith("screenshot_split", { height: 1080, sessionId: 7, id: undefined });
  expect(invoke).toHaveBeenCalledWith("screenshot_record_trim", { generation: 4, start: 500, end: 1400 });
});
