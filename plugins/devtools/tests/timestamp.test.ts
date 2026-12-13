import { expect, test } from "vitest";

import { convertLine, convertTimestamps, describeNow } from "@plugins/devtools/ui/timestamp";

test("ten digits are seconds and thirteen digits are milliseconds", () => {
  const seconds = convertLine("1704067200", "UTC");
  const millis = convertLine("1704067200000", "UTC");
  expect(seconds.ok && millis.ok).toBe(true);
  if (!seconds.ok || !millis.ok) return;
  expect(seconds.seconds).toBe("1704067200");
  expect(seconds.milliseconds).toBe("1704067200000");
  expect(seconds.text).toBe("2024-01-01 00:00:00");
  expect(millis).toEqual({ ...seconds, input: "1704067200000" });
});

test("a wall clock is read in the selected timezone", () => {
  const shanghai = convertLine("2024-01-01 00:00:00", "Asia/Shanghai");
  const utc = convertLine("2024-01-01 00:00:00", "UTC");
  expect(shanghai.ok && utc.ok).toBe(true);
  if (!shanghai.ok || !utc.ok) return;
  expect(shanghai.seconds).toBe(String(Date.UTC(2023, 11, 31, 16) / 1000));
  expect(utc.seconds).toBe(String(Date.UTC(2024, 0, 1) / 1000));
  expect(convertLine(shanghai.seconds, "Asia/Shanghai")).toMatchObject({ ok: true, text: "2024-01-01 00:00:00" });
});

test("an offset in the input wins over the display timezone", () => {
  const row = convertLine("2024-01-01T00:00:00Z", "Asia/Shanghai");
  expect(row).toMatchObject({ ok: true, text: "2024-01-01 08:00:00", seconds: String(Date.UTC(2024, 0, 1) / 1000) });
});

test("daylight saving changes the offset", () => {
  const winter = convertLine("2024-01-15 12:00:00", "America/New_York");
  const summer = convertLine("2024-07-15 12:00:00", "America/New_York");
  expect(winter).toMatchObject({ ok: true, seconds: String(Date.UTC(2024, 0, 15, 17) / 1000) });
  expect(summer).toMatchObject({ ok: true, seconds: String(Date.UTC(2024, 6, 15, 16) / 1000) });
});

test("a spring-forward gap and a short number are rejected", () => {
  expect(convertLine("2024-03-10 02:30:00", "America/New_York").ok).toBe(false);
  expect(convertLine("123", "UTC").ok).toBe(false);
  expect(convertLine("2024-02-31", "UTC").ok).toBe(false);
  expect(convertLine("not a date", "UTC").ok).toBe(false);
});

test("blank lines are skipped and extra lines are marked", () => {
  const converted = convertTimestamps("\n1704067200\n\n2024-01-01\n", "UTC");
  expect(converted.truncated).toBe(false);
  expect(converted.rows).toHaveLength(2);
  expect(converted.rows[1]).toMatchObject({ ok: true, text: "2024-01-01 00:00:00" });
  const many = convertTimestamps(`${"1\n".repeat(201)}`, "UTC");
  expect(many.truncated).toBe(true);
  expect(many.rows).toHaveLength(200);
});

test("the current instant formats in the selected timezone", () => {
  const now = describeNow(0, "Asia/Shanghai");
  expect(now).toMatchObject({ ok: true, seconds: "0", milliseconds: "0", text: "1970-01-01 08:00:00" });
});
