import { expect, test } from "vitest";
import { historyStep } from "@/utils/clipboardGesture";

test("history arrows browse exactly one visible record in display order", () => {
  const ids = [88, 13, 51];
  expect(historyStep(ids, 88, "ArrowDown")).toBe(13);
  expect(historyStep(ids, 13, "ArrowUp")).toBe(88);
  expect(historyStep(ids, 51, "ArrowDown")).toBe(51);
  expect(historyStep(ids, 88, "ArrowUp")).toBe(88);
});
test("a refreshed or empty list never skips the first available record", () => {
  expect(historyStep([5, 2], 99, "ArrowDown")).toBe(5);
  expect(historyStep([5, 2], null, "ArrowUp")).toBe(5);
  expect(historyStep([], null, "ArrowDown")).toBeNull();
  expect(historyStep([5, 2], 5, "Enter")).toBeNull();
});
