import { expect, test } from "vitest";
import { membersChanged } from "@/utils/pluginUpdate";

test("plugin update confirmation changes only when the granted names differ", () => {
  expect(membersChanged(["path:appdata", "dialog:allow-open"], ["dialog:allow-open", "path:appdata"])).toBe(false);
  expect(membersChanged(["path:appdata"], ["path:appdata", "dialog:allow-open"])).toBe(true);
  expect(membersChanged(["docker", "sh"], ["docker"])).toBe(true);
  expect(membersChanged([], [])).toBe(false);
});
