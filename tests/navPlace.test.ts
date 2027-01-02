import { arrangeSidebar } from "@/utils/navPlace";
import { expect, test } from "vitest";

test("plugins sit with screenshot or in the other menu", () => {
  const placed = arrangeSidebar([
    { id: "demo", order: 30, group: "more" },
    { id: "widget", order: 10, group: "more" },
    { id: "sample", order: 20, group: "more" },
    { id: "extra", order: 15, group: "daily" },
  ]);
  expect(placed.common.map((entry) => entry.id)).toEqual(["extra"]);
  expect(placed.more.map((entry) => entry.id)).toEqual(["widget", "sample", "demo"]);
});
