import { expect, test } from "vitest";

import { RECORD_COUNTDOWN_MS, clampSeek, formatRecordBytes, ignoreRecordRepeat, recordCountdownSteps } from "@/utils/recordUi";

test("the record countdown lasts three real seconds", () => {
  expect(recordCountdownSteps()).toEqual([3, 2, 1]);
  expect(RECORD_COUNTDOWN_MS * recordCountdownSteps().length).toBe(3000);
});

test("space repeats and held keys are ignored", () => {
  expect(ignoreRecordRepeat({ repeat: true })).toBe(true);
  expect(ignoreRecordRepeat({ repeat: false })).toBe(false);
});

test("record size labels stay short", () => {
  expect(formatRecordBytes(800)).toBe("800 B");
  expect(formatRecordBytes(2048)).toBe("2.0 KB");
  expect(formatRecordBytes(3.2 * 1024 * 1024)).toBe("3.2 MB");
});

test("arrow seek stays inside the clip", () => {
  expect(clampSeek(1, 10, -5)).toBe(0);
  expect(clampSeek(8, 10, 5)).toBe(10);
  expect(clampSeek(4, 10, 5)).toBe(9);
});
