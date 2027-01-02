import { groupPluginCards } from "@/utils/pluginCards";
import { expect, test } from "vitest";

test("plugin cards keep each category together and leave the rest for last", () => {
  const groups = groupPluginCards([
    { id: "demo", order: 30, categoryId: "packages", category: "软件包" },
    { id: "extra", order: 5, categoryId: "", category: "" },
    { id: "widget", order: 10, categoryId: "remote", category: "远程" },
    { id: "sample", order: 20, categoryId: "containers", category: "容器" },
  ]);
  expect(groups.map((group) => [group.id, group.title, group.items.map((item) => item.id)])).toEqual([
    ["remote", "远程", ["widget"]],
    ["containers", "容器", ["sample"]],
    ["packages", "软件包", ["demo"]],
    ["other", "", ["extra"]],
  ]);
});
