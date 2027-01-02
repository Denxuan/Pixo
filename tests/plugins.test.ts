// @ts-expect-error type error without @types/node package
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { readyPlugins } from "@/plugins/registry";

type PluginDir = { isDirectory: () => boolean; name: string };

test("the host has no plugin implementation imports or plugin-specific TS aliases", () => {
  const files = (readdirSync("src", { recursive: true }) as string[]).filter(file => /\.tsx?$/.test(file));
  for (const file of files) {
    expect(readFileSync("src/" + file, "utf8"), file).not.toMatch(/["']@plugins\/|["'](?:\.\.\/)+plugins\/[^/]+\/ui\//);
  }
  expect(readFileSync("tsconfig.json", "utf8")).not.toMatch(/"\.\/plugins\/[a-z0-9-]+\//);
  const rust = readFileSync("src-tauri/src/plugins.rs", "utf8");
  const entries = readdirSync("plugins", { withFileTypes: true }) as PluginDir[];
  for (const entry of entries.filter(e => e.isDirectory())) {
    if (!(readdirSync("plugins/" + entry.name) as string[]).includes("plugin.json")) continue;
    expect(rust.includes(`plugins/${entry.name}/`)).toBe(false);
  }
});

test("runtime routes depend on readiness, not a built-in list", () => {
  const records = Array.from({ length: 3 }, (_, i) => ({
    id: "fixture-" + i, route: i === 2 ? "" : "/fixture-" + i, ready: i !== 1,
  }));
  expect(readyPlugins(records)).toEqual([records[0]]);
  expect(readyPlugins([])).toEqual([]);
});

test("plugin UI modules consume the public SDK without importing host internals", () => {
  for (const entry of readdirSync("plugins", { withFileTypes: true }) as PluginDir[]) {
    if (!entry.isDirectory()) continue;
    const dir = "plugins/" + entry.name;
    if (!(readdirSync(dir) as string[]).includes("plugin.json")) continue;
    for (const file of readdirSync(dir + "/ui", { recursive: true }) as string[]) {
      if (!/\.tsx?$/.test(file)) continue;
      const source = readFileSync(dir + "/ui/" + file, "utf8");
      expect(source, file).not.toMatch(/(?:from\s+|import\()["']@\//);
    }
  }
});
