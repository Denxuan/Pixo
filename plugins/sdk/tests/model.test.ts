import { expect, test } from "vitest";
import { filterReleases, branchUpdates, codes, projectRows, projectChoices } from "../ui/model";
import zh from "../ui/lang/zh-CN.json";
import en from "../ui/lang/en.json";

test("project compares exact releases per tool without returning environment variables", () => {
  const result = projectRows({ found: true, versions: { java: "21", go: "1.27", nodejs: "24.1.0" } }, [
    { tool: "java", version: "21.0.1", current: true },
    { tool: "go", version: "1.27", current: false },
    { tool: "nodejs", version: "24.1.0", current: true },
  ]);
  expect(result.map((item) => item.state)).toEqual(["notExact", "default", "installed"]);
});
test("SDK errors never present the underlying exception", () => {
  expect(codes('{"code":"expired","detail":"private"}')).toBe("expired");
  expect(codes(new Error("private"))).toBe("failed");
  expect(codes({ code: "not a localized message" })).toBe("failed");
});
test("SDK language packs provide the same keys and arguments", () => {
  function fields(value: unknown): unknown {
    if (typeof value === "string") return value.match(/{{[^}]+}}/g) ?? [];
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, fields(entry)]),
    );
  }
  expect(fields(zh)).toEqual(fields(en));
});
test("shared and local versions stay distinct from resolved pins and installed choices", () => {
  const p = {
    directory: "repo",
    revision: 1,
    found: true,
    versions: { go: "1.26", java: "21" },
    shared: { versions: { go: "1.25" }, locked: ["go" as const] },
    local: { versions: { go: "1.26" }, locked: [] },
  };
  const go = { tool: "go" as const, version: "1.27", current: true };
  const shared = projectChoices(p, "shared", [go, go]);
  expect(shared[0]).toMatchObject({
    tool: "go",
    saved: "1.25",
    override: "1.26",
    locked: true,
    options: ["1.27"],
    effective: { version: "1.26", state: "notExact" },
  });
  expect(shared[1]).toMatchObject({ tool: "java", saved: undefined, options: [] });
  expect(projectChoices(p, "local", []).find((r) => r.tool === "go")).toMatchObject({
    saved: "1.26",
    override: undefined,
    locked: false,
  });
});

test("LTS tracks each installed major, compares numerically and skips installed patches", () => {
  const node = (version: string, lts = true) => ({ tool: "nodejs" as const, version, lts, current: false });
  const summary = { tool: "nodejs" as const, current: "22.9.0", latest: "25.1.0", available: true };
  const catalog = [node("25.1.0", false), node("24.4.0"), node("22.9.0"), node("22.10.0"), node("20.1.0")];
  const rows = branchUpdates(summary, [node("22.9.0"), node("20.1.0")], catalog);
  expect(rows).toMatchObject([
    { current: "22.9.0", latest: "22.10.0", available: true, lts: true },
    { current: "20.1.0", latest: "20.1.0", available: false, lts: true },
  ]);
  expect(branchUpdates(summary, [node("22.9.0"), node("22.10.0")], catalog)).toMatchObject([
    { available: false, alreadyInstalled: true },
  ]);
  expect(branchUpdates({ ...summary, current: "" }, [node("22.9.0")], catalog)).toMatchObject([{ latest: "22.10.0" }]);
  expect(branchUpdates({ ...summary, current: "25.1.0" }, [node("25.1.0", false)], catalog)[0].lts).toBeUndefined();
});
test("Java LTS patch respects distribution even when old patch is absent from catalog", () => {
  const java = (version: string) => ({ tool: "java" as const, version, lts: true, current: false });
  expect(
    branchUpdates(
      { tool: "java", current: "21.0.8-tem", latest: "25.0.1-tem", available: true },
      [java("21.0.8-tem")],
      [java("21.0.10-zulu"), java("25.0.1-tem"), java("21.0.9-tem")],
    ),
  ).toMatchObject([{ latest: "21.0.9-tem", available: true, lts: true }]);
});

test("missing Java distribution never offers an unrelated update", () => {
  const summary = { tool: "java" as const, current: "21.0.8-zulu", latest: "25.0.1-tem", available: true };
  expect(
    branchUpdates(
      summary,
      [{ tool: "java", version: summary.current, current: true }],
      [{ tool: "java", version: summary.latest, current: false, lts: true }],
    ),
  ).toMatchObject([{ unknown: true, available: false, latest: summary.current }]);
});
test("search combines LTS and installed filters without changing the catalog", () => {
  const items = ["21-tem", "21-zulu", "17-tem", "23-tem"].map((version, i) => ({
    tool: "java" as const,
    version,
    current: false,
    installed: i === 2,
    lts: i !== 3,
  }));
  expect(filterReleases(items, " TEM ", true, true)).toEqual([items[0]]);
  expect(filterReleases(items, "", false, false)).toHaveLength(4);
});
