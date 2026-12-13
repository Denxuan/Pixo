import { expect, test } from "vitest";

import { diffJsonText } from "@plugins/devtools/ui/jsonDiff";

const left = JSON.stringify({ data: { items: [{ price: 12, name: "pen" }] } });
const right = JSON.stringify({ data: { items: [{ price: "12", sku: "p1" }] } });

test("paths list added, removed, changed, and type differences", () => {
  const diff = diffJsonText(left, right);
  expect(diff.state).toBe("diff");
  if (diff.state !== "diff") return;
  expect(diff.entries).toEqual([
    { kind: "type", path: "data.items[0].price", before: "12", after: "\"12\"" },
    { kind: "removed", path: "data.items[0].name", before: "\"pen\"" },
    { kind: "added", path: "data.items[0].sku", after: "\"p1\"" },
  ]);
});

test("object key order is not a change", () => {
  expect(diffJsonText('{"b":1,"a":2}', '{"a":2,"b":1}')).toEqual({ state: "same" });
  expect(diffJsonText("{}", "{}")).toEqual({ state: "same" });
});

test("invalid and incomplete input stay separate from a real diff", () => {
  expect(diffJsonText("", "")).toEqual({ state: "empty" });
  expect(diffJsonText("{", "")).toEqual({ state: "incomplete", invalid: "left" });
  expect(diffJsonText("{}", "")).toEqual({ state: "incomplete", invalid: null });
  expect(diffJsonText("{", "[")).toEqual({ state: "invalid", side: "both" });
  expect(diffJsonText("1", "\"1\"")).toMatchObject({ state: "diff", entries: [{ kind: "type", path: "" }] });
});

test("a very wide object stops after the difference cap", () => {
  const wide: Record<string, number> = {};
  for (let index = 0; index < 320; index += 1) wide[`k${index}`] = index;
  const diff = diffJsonText("{}", JSON.stringify(wide));
  expect(diff.state).toBe("diff");
  if (diff.state !== "diff") return;
  expect(diff.entries).toHaveLength(300);
  expect(diff.truncated).toBe(true);
  expect(diff.entries[0]?.path).toBe("k0");
});
