import { parseHomeQuery, collectSearchHits, visibleSearchHits, type SearchBatch, type HomeHit, clipHit, rankHomeHits, readPluginHits, shotHit, toolHit } from "@/utils/homeSearch";
import { expect, test } from "vitest";

test("recent hits sort by time, then clipboard before screenshots", () => {
  const ranked = rankHomeHits([
    shotHit({ id: 2, kind: "image", path: "/tmp/a.png", name: "a.png", bytes: 1, createdAt: 20, text: null }),
    clipHit({
      id: 1,
      kind: "text",
      preview: "hello",
      fileNames: [],
      imageWidth: null,
      imageHeight: null,
      sizeBytes: 5,
      sourceApp: null,
      pinned: false,
      createdAt: 10,
      lastCopiedAt: 20,
      copyCount: 1,
      formatted: false,
      pinKey: null,
      label: null,
    }),
    toolHit("settings", "/settings", "Settings", "Theme"),
  ]);
  expect(ranked.map((item) => item.id)).toEqual(["clipboard:1", "screenshot:2", "tool:settings"]);
});

test("plugin hits keep a host id and drop oversized rows", () => {
  const hits = readPluginHits("widget", {
    items: [
      { id: "3", title: "prod", subtitle: "deploy@10.0.0.8:22", usedAt: 9, hostId: 3 },
      { id: "", title: "missing" },
      { id: "4", title: "x".repeat(121) },
    ],
  });
  expect(hits).toEqual([{
    id: "widget:3",
    group: "plugin",
    title: "prod",
    subtitle: "deploy@10.0.0.8:22",
    usedAt: 9,
    pluginId: "widget",
    hostId: 3,
    focus: undefined,
  }]);
});

test("late hits never apply to a different query, even when a plugin fails", async () => {
  const batches: SearchBatch[] = [];
  const first = toolHit("extra", "/extra", "Extra", "");
  const second = toolHit("example", "/example", "EXAMPLE", "");
  let finish: () => void = () => { throw new Error("source was not started"); };
  const slow = new Promise<HomeHit[]>(resolve => { finish = () => resolve([second]); });
  const result = collectSearchHits("old", [
    async () => [first],
    () => slow,
    async () => { throw new Error("unavailable"); },
  ], batch => batches.push(batch));
  await Promise.resolve();
  expect(batches[0].complete).toBe(false);
  expect(visibleSearchHits("old", batches[0])).toEqual([first]);
  finish();
  await result;
  const last = batches[batches.length - 1];
  expect(last.complete).toBe(true);
  expect(visibleSearchHits("old", last)).toEqual([first, second]);
  expect(visibleSearchHits("new", last)).toEqual([]);
});

test("exact tool names outrank recent copied text and partial matches", () => {
  const sample = toolHit("sample", "/sample", "Sample", "");
  const recent: HomeHit = { id: "clipboard:1", group: "clipboard", title: "Sample", subtitle: "", usedAt: 100 };
  const partial = { ...recent, title: "Sample log", usedAt: 200 };
  expect(rankHomeHits([partial, recent, sample], " SAMPLE ")).toEqual([sample, recent, partial]);
});

test("commands stay local and only searchable plugin IDs scope a query", () => {
  expect(parseHomeQuery(" > widget prod ", ["widget"])).toEqual({ commands: true, term: "widget prod" });
  expect(parseHomeQuery("WIDGET   prod 01", ["widget"])).toEqual({ commands: false, plugin: "widget", term: "prod 01" });
  expect(parseHomeQuery("widget prod", [])).toEqual({ commands: false, term: "widget prod" });
  expect(parseHomeQuery("widget", ["widget"])).toEqual({ commands: false, term: "widget" });
});

test("singular plugin prefix prefers an exact plugin ID", () => {
  expect(parseHomeQuery("item 8080", ["items"])).toEqual({ commands: false, plugin: "items", term: "8080" });
  expect(parseHomeQuery("item 8080", ["items", "item"]).plugin).toBe("item");
});
