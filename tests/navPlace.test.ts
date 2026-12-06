import { arrangeSidebar } from "@/utils/navPlace";
import { expect, test } from "vitest";

test("plugins sit with screenshot or in the other menu", () => {
  const placed = arrangeSidebar([
    { id: "brew", order: 30, group: "more" },
    { id: "ssh", order: 10, group: "common" },
    { id: "docker", order: 20, group: "more" },
    { id: "notes", order: 15, group: "daily" },
  ]);
  expect(placed.common.map((entry) => entry.id)).toEqual(["ssh", "notes"]);
  expect(placed.more.map((entry) => entry.id)).toEqual(["docker", "brew"]);
});
