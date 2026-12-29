import { expect, test, vi } from "vitest";
import type { ClipSummary } from "@/types/clipboard";
import { mergeHistory, quietCopy, readHistoryRange, suppressCopyEcho } from "@/utils/clipboardHistory";

function row(id: number, kind = "text"): ClipSummary {
  return {
    id, kind, preview: String(id), fileNames: [], imageWidth: null, imageHeight: null,
    sizeBytes: 1, sourceApp: null, pinned: false, createdAt: id, lastCopiedAt: id,
    copyCount: 1, formatted: false, pinKey: null, label: null,
  };
}

test("quiet arrow copies allow external copies, pin changes and removals through", () => {
  const quiet = new Map([[7, 1200]]);
  for (const reason of ["copied", "self_write"]) {
    expect(suppressCopyEcho(quiet, { id: 7, reason }, 500)).toBe(true);
    expect(suppressCopyEcho(quiet, { id: 8, reason }, 500)).toBe(false);
  }
  for (const reason of ["added", "updated", "removed"]) {
    expect(suppressCopyEcho(quiet, { id: 7, reason }, 500)).toBe(false);
  }
  expect(suppressCopyEcho(quiet, { id: 7, reason: "copied" }, 1200)).toBe(false);
});

test("refresh after a new copy keeps three loaded pages plus the new row", async () => {
  const rows = Array.from({ length: 602 }, (_, index) => row(602 - index));
  const page = await readHistoryRange(async (_, limit) => ({
    items: rows.slice(0, limit), nextCursor: String(limit),
  }), undefined, 601, () => true);
  expect(page?.items).toHaveLength(601);
  expect(page?.items[600].id).toBe(2);
  expect(page?.nextCursor).toBe("601");
});

test("large refresh respects the command limit and follows its cursor", async () => {
  const read = vi.fn(async (cursor: string | undefined, limit: number) => ({
    items: Array.from({ length: limit }, (_, i) => row(Number(cursor ?? 0) + i)),
    nextCursor: cursor ? null : "5000",
  }));
  const page = await readHistoryRange(read, undefined, 5003, () => true);
  expect(read.mock.calls).toEqual([[undefined, 5000], ["5000", 3]]);
  expect(page?.items).toHaveLength(5003);
  expect(page?.nextCursor).toBeNull();
});

test("an obsolete response stops before the next page", async () => {
  const read = vi.fn(async () => ({ items: [row(1)], nextCursor: "more" }));
  expect(await readHistoryRange(read, undefined, 5010, () => false)).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});

test("pagination deduplicates shared rows and hides pending deletions", () => {
  const changed = { ...row(2), pinned: true };
  expect(mergeHistory([row(1), row(2)], [changed, row(3)], 1, "page2")).toEqual([changed, row(3)]);
});

test("undo replaces stale rows with the active filter, including an empty search", () => {
  const image = row(2, "image");
  const before = mergeHistory([], [row(1), row(3)], 1);
  expect(before).toEqual([row(3)]);
  expect(mergeHistory(before, [image], null)).toEqual([image]);
  expect(mergeHistory(before, [], null)).toEqual([]);
  expect(mergeHistory(before, [row(1), row(3)], null)).toEqual([row(1), row(3)]);
});

test("a failed command cancels suppression even when it emitted synchronously", async () => {
  const quiet = new Map<number, number>();
  const change = { id: 7, reason: "copied" };
  await expect(quietCopy(quiet, 7, async () => {
    expect(suppressCopyEcho(quiet, change, Date.now())).toBe(true);
    throw new Error("failed");
  })).rejects.toThrow("failed");
  expect(suppressCopyEcho(quiet, change, Date.now())).toBe(false);
});

test("an older failed copy cannot cancel the next quiet copy", async () => {
  const quiet = new Map<number, number>();
  await expect(quietCopy(quiet, 7, async () => {
    await quietCopy(quiet, 7, async () => true);
    throw new Error("failed");
  })).rejects.toThrow("failed");
  expect(suppressCopyEcho(quiet, { id: 7, reason: "copied" }, Date.now())).toBe(true);
});
