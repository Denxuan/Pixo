import { expect, test } from "vitest";

import { folderSubtreeIds, retargetTab, tabCloseTargets, tabsAfterClose, tabsAfterCloseMany } from "@plugins/api/ui/tabs";

test("closing the active tab selects the neighbor that slides into its place", () => {
  const tabs = [{ key: "a" }, { key: "b" }, { key: "c" }];
  expect(tabsAfterClose(tabs, "b", "b")).toEqual({ tabs: [{ key: "a" }, { key: "c" }], activeKey: "c" });
  expect(tabsAfterClose(tabs, "c", "c")).toEqual({ tabs: [{ key: "a" }, { key: "b" }], activeKey: "b" });
  expect(tabsAfterClose(tabs, "a", "c")).toEqual({ tabs: [{ key: "a" }, { key: "b" }], activeKey: "a" });
  expect(tabsAfterClose([{ key: "a" }], "a", "a")).toEqual({ tabs: [], activeKey: null });
  expect(tabsAfterClose(tabs, "a", "missing")).toEqual({ tabs, activeKey: "a" });
});

test("saving a new request retargets its tab and drops a duplicate key", () => {
  const tabs = [{ key: "scratch:1", name: "new" }, { key: "request:4", name: "old" }];
  const next = retargetTab(tabs, "scratch:1", "scratch:1", "request:9", (tab) => ({ ...tab, name: "saved" }));
  expect(next).toEqual({ tabs: [{ key: "request:9", name: "saved" }, { key: "request:4", name: "old" }], activeKey: "request:9" });
  const replaced = retargetTab(tabs, "scratch:1", "scratch:1", "request:4", (tab) => ({ ...tab, name: "saved" }));
  expect(replaced.tabs).toEqual([{ key: "request:4", name: "saved" }]);
  expect(retargetTab(tabs, "a", "missing", "request:1", (tab) => tab)).toEqual({ tabs, activeKey: "a" });
});

test("tab context actions choose the tabs to close", () => {
  const keys = ["a", "b", "c"];
  expect(tabCloseTargets(keys, "b", "one")).toEqual(["b"]);
  expect(tabCloseTargets(keys, "b", "others")).toEqual(["a", "c"]);
  expect(tabCloseTargets(keys, "b", "right")).toEqual(["c"]);
  expect(tabCloseTargets(keys, "c", "right")).toEqual([]);
  expect(tabCloseTargets(keys, "b", "all")).toEqual(keys);
  expect(tabCloseTargets(keys, "missing", "one")).toEqual([]);
});

test("closing several tabs keeps the current tab, or the one that was right-clicked", () => {
  const tabs = [{ key: "a" }, { key: "b" }, { key: "c" }];
  expect(tabsAfterCloseMany(tabs, "a", ["b", "c"], "b")).toEqual({ tabs: [{ key: "a" }], activeKey: "a" });
  expect(tabsAfterCloseMany(tabs, "c", ["a", "c"], "b")).toEqual({ tabs: [{ key: "b" }], activeKey: "b" });
  expect(tabsAfterCloseMany(tabs, "a", ["a", "b", "c"], null)).toEqual({ tabs: [], activeKey: null });
});

test("folder subtree includes nested folders", () => {
  const folders = [
    { id: 1, parentId: null },
    { id: 2, parentId: 1 },
    { id: 3, parentId: 2 },
    { id: 4, parentId: null },
  ];
  expect(folderSubtreeIds(folders, 1).sort()).toEqual([1, 2, 3]);
  expect(folderSubtreeIds(folders, 4)).toEqual([4]);
});
