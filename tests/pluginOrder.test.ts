import { expect, test } from "vitest";
import { movePlugin, orderedPlugins } from "@/utils/pluginOrder";

const items = ["widget", "sample", "example", "extra"].map((id, order) => ({ id, order }));

test("favorites lead, missing plugins are ignored and new ones follow the custom order", () => {
  const prefs = { favorites: ["example"], order: ["removed", "sample", "widget"] };
  expect(orderedPlugins(items, prefs).map(p => p.id)).toEqual(["example", "sample", "widget", "extra"]);
  expect(orderedPlugins(items, { favorites: [], order: [] })).toEqual(items);
});

test("reorder within a group without crossing favorites or mutating the source", () => {
  const ids = items.map(p => p.id);
  expect(movePlugin(ids, "extra", "sample", ["widget"])).toEqual(["widget", "extra", "sample", "example"]);
  expect(movePlugin(ids, "sample", "widget", ["widget"])).toBe(ids);
  expect(movePlugin(ids, "missing", "example", [])).toBe(ids);
});
