import { expect, test } from "vitest";

import { captureNames, testRegex } from "@plugins/devtools/ui/regex";

test("flags, numbered groups, and named groups are reported", () => {
  const numbered = testRegex("(\\d+)", "g", "a 12 b 3");
  expect(numbered.error).toBeNull();
  expect(numbered.matches.map((match) => match.text)).toEqual(["12", "3"]);
  expect(numbered.matches[0]?.groups).toEqual([{ index: 1, name: null, value: "12" }]);
  const named = testRegex("(?<id>\\d+)-(?<name>\\w+)", "", "7-ada");
  expect(named.matches[0]?.groups).toEqual([
    { index: 1, name: "id", value: "7" },
    { index: 2, name: "name", value: "ada" },
  ]);
  expect(testRegex("a+", "i", "baA").matches.map((match) => match.text)).toEqual(["aA"]);
});

test("non-capturing groups are skipped and an invalid pattern is rejected", () => {
  expect(captureNames("(?:https?)://(?<host>[^/]+)")).toEqual(["host"]);
  expect(captureNames("(\\d+)(?<price>\\d+)")).toEqual([null, "price"]);
  expect(testRegex("(", "g", "abc").error).toBe("invalid");
  expect(testRegex("", "g", "abc")).toEqual({ error: null, matches: [], truncated: false });
  expect(testRegex("a".repeat(2001), "", "a").error).toBe("too_long");
});

test("sticky search starts at the beginning and empty matches stay bounded", () => {
  expect(testRegex("a", "y", "ba").matches).toEqual([]);
  expect(testRegex("a", "g", "ba").matches.map((match) => match.text)).toEqual(["a"]);
  const empty = testRegex("a*", "g", "bbb");
  expect(empty.error).toBeNull();
  expect(empty.matches.length).toBeGreaterThan(0);
  expect(empty.matches.length).toBeLessThanOrEqual(200);
  for (const match of empty.matches) {
    expect(match.end).toBeGreaterThanOrEqual(match.start);
    expect(match.end).toBeLessThanOrEqual(3);
  }
});
