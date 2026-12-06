// @ts-expect-error type error without @types/node package
import { readdirSync, readFileSync } from "node:fs";

import { expect, test } from "vitest";

type PluginDir = { isDirectory: () => boolean; name: string };

test("the host does not link plugin implementations", () => {
  const ids = (readdirSync("plugins", { withFileTypes: true }) as PluginDir[])
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  const registry = readFileSync("src/plugins/registry.ts", "utf8");
  const rust = readFileSync("src-tauri/src/plugins.rs", "utf8");
  expect(ids).toContain("docker");
  expect(ids).toContain("brew");
  for (const id of ids) {
    expect(registry.includes(`@plugins/${id}`)).toBe(false);
    expect(rust.includes(`plugins/${id}`)).toBe(false);
    expect(rust.includes(`${id}::`)).toBe(false);
  }
});
