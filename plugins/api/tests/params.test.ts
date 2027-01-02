import { expect, test } from "vitest";

import { appendPathToken, bodyCount, enabledFieldCount, pathNames, removePathToken, syncPathFields } from "@plugins/api/ui/params";
import type { Field } from "@plugins/api/ui/types";

test("path names come from the path, not the port or a variable", () => {
  expect(pathNames("http://localhost:8080/users/:id/posts/{postId}?q={{q}}")).toEqual(["id", "postId"]);
  expect(pathNames("https://example.com/{{base}}/items")).toEqual([]);
});

test("path fields keep values for names that are still in the url", () => {
  const current: Field[] = [{ enabled: false, name: "id", value: "7", description: "user", required: true, type: "integer" }];
  expect(syncPathFields("https://example.com/users/:id/orders/{order}", current).map((field) => [field.name, field.value, field.enabled])).toEqual([
    ["id", "7", false],
    ["order", "", true],
  ]);
});

test("adding and removing a path token updates the url", () => {
  expect(appendPathToken("https://example.com/users?x=1")).toBe("https://example.com/users/:id?x=1");
  expect(appendPathToken("https://example.com/users/:id")).toBe("https://example.com/users/:id/:id2");
  expect(removePathToken("https://example.com/users/:id/orders/{order}?x=1", "id")).toBe("https://example.com/users/orders/{order}?x=1");
  expect(removePathToken("https://example.com/users/:id/orders/{order}?x=1", "order")).toBe("https://example.com/users/:id/orders?x=1");
});

test("body count follows the filled body", () => {
  expect(bodyCount({ kind: "none" })).toBe(0);
  expect(bodyCount({ kind: "json", text: "{\n}\n" })).toBe(1);
  expect(bodyCount({ kind: "text", contentType: "text/plain", text: "  " })).toBe(0);
  expect(bodyCount({ kind: "file", path: "/tmp/a.txt", contentType: "" })).toBe(1);
});

test("parameter badges skip disabled fields and unnamed input rows", () => {
  const field = { enabled: true, name: "page", value: "", description: "", required: false, type: "string" };
  expect(enabledFieldCount([field, { ...field, enabled: false }, { ...field, name: " " }])).toBe(1);
  expect(enabledFieldCount([])).toBe(0);
});
