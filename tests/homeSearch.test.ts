import { clipHit, rankHomeHits, readPluginHits, shotHit, toolHit } from "@/utils/homeSearch";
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
  const hits = readPluginHits("ssh", {
    items: [
      { id: "3", title: "prod", subtitle: "deploy@10.0.0.8:22", usedAt: 9, hostId: 3 },
      { id: "", title: "missing" },
      { id: "4", title: "x".repeat(121) },
    ],
  });
  expect(hits).toEqual([{
    id: "ssh:3",
    group: "plugin",
    title: "prod",
    subtitle: "deploy@10.0.0.8:22",
    usedAt: 9,
    pluginId: "ssh",
    hostId: 3,
    focus: undefined,
  }]);
});
