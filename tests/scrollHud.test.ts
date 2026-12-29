import { expect, test } from "vitest";

import { clampScrollSpeed, isScrollReason, scrollCanRetry } from "@/utils/scrollHud";

test("scroll end reasons stay distinct", () => {
  expect(isScrollReason("normal")).toBe(true);
  expect(isScrollReason("no_growth")).toBe(true);
  expect(isScrollReason("timeout")).toBe(true);
  expect(isScrollReason("limit")).toBe(true);
  expect(isScrollReason("interrupt")).toBe(true);
  expect(isScrollReason("done")).toBe(false);
});

test("partial or interrupted scrolls can be retried", () => {
  expect(scrollCanRetry("interrupt")).toBe(true);
  expect(scrollCanRetry("normal")).toBe(false);
  expect(scrollCanRetry(null)).toBe(false);
});

test("scroll speed stays in the three steps", () => {
  expect(clampScrollSpeed(0)).toBe(1);
  expect(clampScrollSpeed(2.4)).toBe(2);
  expect(clampScrollSpeed(9)).toBe(3);
});
