import { expect, test } from "vitest";
import { movePlugin, orderedPlugins } from "@/utils/pluginOrder";

const items = ["ssh", "docker", "api", "notes"].map((id, order) => ({ id, order }));

test("favorites lead, missing plugins are ignored and new ones follow the custom order", () => {
  const prefs = { favorites: ["api"], order: ["removed", "docker", "ssh"] };
  expect(orderedPlugins(items, prefs).map(p => p.id)).toEqual(["api", "docker", "ssh", "notes"]);
  expect(orderedPlugins(items, { favorites: [], order: [] })).toEqual(items);
});

test("reorder within a group without crossing favorites or mutating the source", () => {
  const ids = items.map(p => p.id);
  expect(movePlugin(ids, "notes", "docker", ["ssh"])).toEqual(["ssh", "notes", "docker", "api"]);
  expect(movePlugin(ids, "docker", "ssh", ["ssh"])).toBe(ids);
  expect(movePlugin(ids, "missing", "api", [])).toBe(ids);
});
