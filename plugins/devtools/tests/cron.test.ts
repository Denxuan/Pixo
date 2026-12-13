import { expect, test } from "vitest";

import { CRON_LOOKAHEAD_YEARS, describeCron } from "@plugins/devtools/ui/cron";

const utc = Date.UTC(2024, 0, 1, 10, 7, 30);

test("a five-field step fires at second zero", () => {
  const result = describeCron("*/15 * * * *", "UTC", utc, 4);
  expect(result).toMatchObject({ ok: true, reboot: false, either: false });
  if (!result.ok || result.reboot) return;
  expect(result.fields.find((field) => field.id === "minute")?.values).toEqual([0, 15, 30, 45]);
  expect(result.fields.find((field) => field.id === "second")?.values).toEqual([0]);
  expect(result.runs.map((run) => run.text)).toEqual([
    "2024-01-01 10:15:00",
    "2024-01-01 10:30:00",
    "2024-01-01 10:45:00",
    "2024-01-01 11:00:00",
  ]);
  const withSeconds = describeCron("0 */15 * * * *", "UTC", utc, 4);
  if (!withSeconds.ok || withSeconds.reboot) return;
  expect(withSeconds.runs).toEqual(result.runs);
});

test("weekdays skip the weekend and names match numbers", () => {
  const friday = Date.UTC(2024, 0, 5, 9, 0, 0);
  const named = describeCron("0 9 * * MON-FRI", "UTC", friday, 2);
  const numbered = describeCron("0 9 * * 1-5", "UTC", friday, 2);
  expect(named.ok && !named.reboot && numbered.ok && !numbered.reboot).toBe(true);
  if (!named.ok || named.reboot || !numbered.ok || numbered.reboot) return;
  expect(named.runs.map((run) => run.text)).toEqual(["2024-01-08 09:00:00", "2024-01-09 09:00:00"]);
  expect(numbered.runs).toEqual(named.runs);
  expect(named.fields.find((field) => field.id === "week")?.values).toEqual([1, 2, 3, 4, 5]);
});

test("sunday accepts 0, 7, and SUN", () => {
  const saturday = Date.UTC(2024, 0, 6, 12, 0, 0);
  const zero = describeCron("0 0 * * 0", "UTC", saturday, 1);
  const seven = describeCron("0 0 * * 7", "UTC", saturday, 1);
  const name = describeCron("0 0 * * SUN", "UTC", saturday, 1);
  expect(zero.ok && seven.ok && name.ok).toBe(true);
  if (!zero.ok || zero.reboot || !seven.ok || seven.reboot || !name.ok || name.reboot) return;
  expect(seven.runs).toEqual(zero.runs);
  expect(name.runs).toEqual(zero.runs);
  expect(zero.runs[0]?.text).toBe("2024-01-07 00:00:00");
});

test("a specific day and weekday match either side", () => {
  const either = describeCron("0 0 1 * MON", "UTC", Date.UTC(2024, 0, 31, 12), 2);
  expect(either).toMatchObject({ ok: true, reboot: false, either: true });
  if (!either.ok || either.reboot) return;
  expect(either.runs.map((run) => run.text)).toEqual(["2024-02-01 00:00:00", "2024-02-05 00:00:00"]);
  const onlyDay = describeCron("0 0 1 * *", "UTC", Date.UTC(2024, 0, 2), 1);
  if (!onlyDay.ok || onlyDay.reboot) return;
  expect(onlyDay.either).toBe(false);
  expect(onlyDay.runs[0]?.text).toBe("2024-02-01 00:00:00");
});

test("question marks leave a field unrestricted", () => {
  const instant = Date.UTC(2024, 0, 1, 11, 0, 0);
  const result = describeCron("0 0 12 ? * MON", "UTC", instant, 1);
  expect(result).toMatchObject({ ok: true, reboot: false, either: false });
  if (!result.ok || result.reboot) return;
  expect(result.runs[0]?.text).toBe("2024-01-01 12:00:00");
  expect(describeCron("? 12 * * *", "UTC", instant).ok).toBe(false);
});

test("aliases expand and reboot has no timetable", () => {
  const daily = describeCron("@Daily", "UTC", Date.UTC(2024, 5, 2, 1, 0, 0), 1);
  expect(daily).toMatchObject({ ok: true, reboot: false, alias: "@daily", expression: "0 0 * * *" });
  if (!daily.ok || daily.reboot) return;
  expect(daily.runs[0]?.text).toBe("2024-06-03 00:00:00");
  expect(describeCron("@reboot", "UTC", utc)).toEqual({ ok: true, reboot: true, alias: "@reboot" });
  const yearly = describeCron("@yearly", "UTC", Date.UTC(2024, 0, 1), 8);
  expect(yearly).toMatchObject({ ok: true, reboot: false });
  if (!yearly.ok || yearly.reboot) return;
  expect(yearly.runs).toHaveLength(8);
  expect(yearly.runs[0]?.text).toBe("2025-01-01 00:00:00");
  expect(yearly.runs[7]?.text).toBe("2032-01-01 00:00:00");
});

test("the selected timezone and a spring-forward gap are honored", () => {
  const shanghai = describeCron("15 10 * * *", "Asia/Shanghai", Date.parse("2024-06-01T00:30:00+08:00"), 1);
  expect(shanghai).toMatchObject({ ok: true, reboot: false });
  if (!shanghai.ok || shanghai.reboot) return;
  expect(shanghai.runs[0]).toEqual({ ms: Date.parse("2024-06-01T02:15:00Z"), text: "2024-06-01 10:15:00" });

  const gap = describeCron("30 2 * * *", "America/New_York", Date.parse("2024-03-10T00:00:00-05:00"), 1);
  if (!gap.ok || gap.reboot) return;
  expect(gap.runs[0]).toEqual({ ms: Date.parse("2024-03-11T06:30:00Z"), text: "2024-03-11 02:30:00" });
});

test("impossible dates stop inside the lookahead window", () => {
  const missing = describeCron("0 0 31 2 *", "UTC", Date.UTC(2024, 0, 1), 3);
  expect(missing).toMatchObject({ ok: true, reboot: false, exhausted: true, runs: [] });
  const leap = describeCron("0 0 29 2 *", "UTC", Date.UTC(2024, 2, 1), 3);
  expect(leap).toMatchObject({ ok: true, reboot: false });
  if (!leap.ok || leap.reboot) return;
  expect(leap.exhausted).toBe(false);
  expect(leap.runs.map((run) => run.text)).toEqual([
    "2028-02-29 00:00:00",
    "2032-02-29 00:00:00",
    "2036-02-29 00:00:00",
  ]);
  expect(CRON_LOOKAHEAD_YEARS).toBe(8);
});

test("lists, ranges, and month names keep their values", () => {
  const listed = describeCron("5,20 1 * JAN-MAR *", "UTC", Date.UTC(2024, 0, 1), 3);
  expect(listed).toMatchObject({ ok: true, reboot: false });
  if (!listed.ok || listed.reboot) return;
  expect(listed.fields.find((field) => field.id === "minute")?.values).toEqual([5, 20]);
  expect(listed.fields.find((field) => field.id === "month")?.values).toEqual([1, 2, 3]);
  expect(listed.runs.map((run) => run.text)).toEqual([
    "2024-01-01 01:05:00",
    "2024-01-01 01:20:00",
    "2024-01-02 01:05:00",
  ]);
  const stepped = describeCron("10-20/5 * * * *", "UTC", Date.UTC(2024, 0, 1, 0, 0, 0), 1);
  if (!stepped.ok || stepped.reboot) return;
  expect(stepped.fields.find((field) => field.id === "minute")?.values).toEqual([10, 15, 20]);
  expect(stepped.runs[0]?.text).toBe("2024-01-01 00:10:00");
});

test("blank, short, and unknown expressions are rejected", () => {
  expect(describeCron("  ", "UTC", utc)).toEqual({ ok: false, code: "empty" });
  expect(describeCron("* * *", "UTC", utc)).toEqual({ ok: false, code: "invalid" });
  expect(describeCron("60 * * * *", "UTC", utc)).toEqual({ ok: false, code: "invalid" });
  expect(describeCron("*/0 * * * *", "UTC", utc)).toEqual({ ok: false, code: "invalid" });
  expect(describeCron("0 0 * * FOO", "UTC", utc)).toEqual({ ok: false, code: "invalid" });
  expect(describeCron("* * * * * * *", "UTC", utc)).toEqual({ ok: false, code: "invalid" });
  expect(describeCron(`${"* ".repeat(80)}`, "UTC", utc)).toEqual({ ok: false, code: "too_long" });
});
