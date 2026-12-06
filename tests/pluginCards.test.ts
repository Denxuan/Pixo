import { groupPluginCards } from "@/utils/pluginCards";
import { expect, test } from "vitest";

test("plugin cards keep each category together and leave the rest for last", () => {
  const groups = groupPluginCards([
    { id: "brew", order: 30, categoryId: "packages", category: "软件包" },
    { id: "notes", order: 5, categoryId: "", category: "" },
    { id: "ssh", order: 10, categoryId: "remote", category: "远程" },
    { id: "docker", order: 20, categoryId: "containers", category: "容器" },
  ]);
  expect(groups.map((group) => [group.id, group.title, group.items.map((item) => item.id)])).toEqual([
    ["remote", "远程", ["ssh"]],
    ["containers", "容器", ["docker"]],
    ["packages", "软件包", ["brew"]],
    ["other", "", ["notes"]],
  ]);
});
