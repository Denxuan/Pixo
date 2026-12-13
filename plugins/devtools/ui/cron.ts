import { formatInstant, validTimeZone, wallClock, wallToUtc, type Wall } from "@plugins/devtools/ui/timestamp";

export const CRON_LOOKAHEAD_YEARS = 8;

const MAX_LENGTH = 120;
const MAX_STEPS = 20000;
const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const WEEKDAYS: Record<string, number> = {
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
};
const ALIASES: Record<string, string | "reboot"> = {
  yearly: "0 0 1 1 *",
  annually: "0 0 1 1 *",
  monthly: "0 0 1 * *",
  weekly: "0 0 * * 0",
  daily: "0 0 * * *",
  midnight: "0 0 * * *",
  hourly: "0 * * * *",
  reboot: "reboot",
};

export type CronFieldId = "second" | "minute" | "hour" | "day" | "month" | "week";

export type CronField = {
  id: CronFieldId;
  raw: string;
  any: boolean;
  values: number[];
};

export type CronResult =
  | { ok: false; code: "empty" | "invalid" | "too_long" }
  | { ok: true; reboot: true; alias: string }
  | {
    ok: true;
    reboot: false;
    alias: string | null;
    expression: string;
    fields: CronField[];
    either: boolean;
    runs: Array<{ ms: number; text: string }>;
    exhausted: boolean;
  };

type Bits = CronField & { set: Set<number> };

type Schedule = {
  alias: string | null;
  expression: string;
  second: Bits;
  minute: Bits;
  hour: Bits;
  day: Bits;
  month: Bits;
  week: Bits;
  either: boolean;
};

const FIELD_ORDER: CronFieldId[] = ["second", "minute", "hour", "day", "month", "week"];

export function describeCron(input: string, timeZone: string, afterMs: number, count = 8): CronResult {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, code: "empty" };
  if (trimmed.length > MAX_LENGTH) return { ok: false, code: "too_long" };
  const parsed = parseSchedule(trimmed);
  if (!parsed) return { ok: false, code: "invalid" };
  if (parsed === "reboot") return { ok: true, reboot: true, alias: "@reboot" };
  if (!validTimeZone(timeZone) || !Number.isFinite(afterMs)) return { ok: false, code: "invalid" };

  const total = Math.min(20, Math.max(1, Math.trunc(count)));
  const runs: Array<{ ms: number; text: string }> = [];
  let cursor = afterMs;
  let exhausted = false;
  for (let index = 0; index < total; index += 1) {
    const ms = nextInstant(parsed, timeZone, cursor);
    if (ms == null) {
      exhausted = true;
      break;
    }
    const text = formatInstant(ms, timeZone);
    if (!text) return { ok: false, code: "invalid" };
    runs.push({ ms, text });
    cursor = ms;
  }
  return {
    ok: true,
    reboot: false,
    alias: parsed.alias,
    expression: parsed.expression,
    fields: FIELD_ORDER.map((id) => {
      const field = parsed[id];
      return { id, raw: field.raw, any: field.any, values: field.values };
    }),
    either: parsed.either,
    runs,
    exhausted,
  };
}

function parseSchedule(input: string): Schedule | "reboot" | null {
  let alias: string | null = null;
  let source = input;
  if (source.startsWith("@")) {
    if (!/^@[A-Za-z]+$/.test(source)) return null;
    const mapped = ALIASES[source.slice(1).toLowerCase()];
    if (!mapped) return null;
    if (mapped === "reboot") return "reboot";
    alias = `@${source.slice(1).toLowerCase()}`;
    source = mapped;
  }
  const parts = source.split(/\s+/).filter((part) => part.length > 0);
  if (parts.length !== 5 && parts.length !== 6) return null;
  const withSeconds = parts.length === 6;
  const raw = withSeconds ? parts : ["0", ...parts];
  const specs: Array<{ id: CronFieldId; min: number; max: number; starMax: number; names: Record<string, number> | null; question: boolean }> = [
    { id: "second", min: 0, max: 59, starMax: 59, names: null, question: false },
    { id: "minute", min: 0, max: 59, starMax: 59, names: null, question: false },
    { id: "hour", min: 0, max: 23, starMax: 23, names: null, question: false },
    { id: "day", min: 1, max: 31, starMax: 31, names: null, question: true },
    { id: "month", min: 1, max: 12, starMax: 12, names: MONTHS, question: false },
    { id: "week", min: 0, max: 7, starMax: 6, names: WEEKDAYS, question: true },
  ];
  const fields = specs.map((spec, index) => parseField(raw[index] ?? "", spec));
  if (fields.some((field) => !field)) return null;
  const [second, minute, hour, day, month, week] = fields as Bits[];
  return {
    alias,
    expression: parts.join(" "),
    second,
    minute,
    hour,
    day,
    month,
    week,
    either: !day.any && !week.any,
  };
}

function parseField(token: string, spec: { id: CronFieldId; min: number; max: number; starMax: number; names: Record<string, number> | null; question: boolean }): Bits | null {
  const raw = token.trim();
  if (!raw || raw.length > 80) return null;
  const items = raw.split(",");
  if (items.some((item) => item.trim() === "")) return null;
  const values: number[] = [];
  let any = false;
  for (const item of items) {
    const piece = parsePiece(item.trim(), spec);
    if (!piece) return null;
    if (piece.any) {
      if (items.length !== 1) return null;
      any = true;
    }
    values.push(...piece.values);
  }
  if (any) return { id: spec.id, raw, any: true, values: [], set: new Set() };
  const unique = [...new Set(values.map((value) => spec.id === "week" && value === 7 ? 0 : value))].sort((left, right) => left - right);
  if (unique.length === 0) return null;
  return { id: spec.id, raw, any: false, values: unique, set: new Set(unique) };
}

function parsePiece(token: string, spec: { min: number; max: number; starMax: number; names: Record<string, number> | null; question: boolean }) {
  if (token === "*" || (token === "?" && spec.question)) return { any: true, values: [] as number[] };
  if (token === "?") return null;
  let step = 1;
  let body = token;
  if (token.includes("/")) {
    const bits = token.split("/");
    if (bits.length !== 2 || !/^\d{1,4}$/.test(bits[1] ?? "")) return null;
    step = Number(bits[1]);
    if (step < 1 || step > spec.max) return null;
    body = bits[0] ?? "";
    if (!body) return null;
  }
  if (body === "*") return { any: false, values: fill(spec.min, spec.starMax, step) };
  if (body.includes("-")) {
    const bits = body.split("-");
    if (bits.length !== 2) return null;
    const start = parseAtom(bits[0] ?? "", spec.names);
    const end = parseAtom(bits[1] ?? "", spec.names);
    if (start == null || end == null || start < spec.min || end > spec.max || start > end) return null;
    return { any: false, values: fill(start, end, step) };
  }
  const start = parseAtom(body, spec.names);
  if (start == null || start < spec.min || start > spec.max) return null;
  if (token.includes("/")) return { any: false, values: fill(start, spec.starMax, step) };
  return { any: false, values: [start] };
}

function parseAtom(token: string, names: Record<string, number> | null) {
  if (/^\d{1,4}$/.test(token)) return Number(token);
  if (!names) return null;
  const named = names[token.toLowerCase()];
  return named == null ? null : named;
}

function fill(start: number, end: number, step: number) {
  const values: number[] = [];
  for (let value = start; value <= end; value += step) values.push(value);
  return values;
}

function nextInstant(schedule: Schedule, timeZone: string, afterMs: number) {
  const origin = wallClock(new Date(afterMs), timeZone);
  if (!origin) return null;
  let wall = addSeconds(origin, 1);
  const limit = origin.year + CRON_LOOKAHEAD_YEARS;
  let previous = Number.NEGATIVE_INFINITY;

  for (let step = 0; step < MAX_STEPS; step += 1) {
    if (wall.year > limit) return null;
    const key = calendarKey(wall);
    if (key <= previous) {
      wall = validDate(wall) ? addSeconds(wall, 1) : nextCalendarDay(wall);
      continue;
    }
    previous = key;

    if (!schedule.month.any && !schedule.month.set.has(wall.month)) {
      wall = nextMonth(wall, schedule.month.values);
      continue;
    }
    if (!validDate(wall) || !dayMatches(wall, schedule)) {
      wall = nextCalendarDay(wall);
      continue;
    }
    if (!schedule.hour.any && !schedule.hour.set.has(wall.hour)) {
      const hour = nextValue(schedule.hour.values, wall.hour);
      wall = hour == null ? nextCalendarDay(wall) : { ...wall, hour, minute: 0, second: 0 };
      continue;
    }
    if (!schedule.minute.any && !schedule.minute.set.has(wall.minute)) {
      const minute = nextValue(schedule.minute.values, wall.minute);
      wall = minute == null
        ? fromUtc(Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour + 1, 0, 0))
        : { ...wall, minute, second: 0 };
      continue;
    }
    if (!schedule.second.any && !schedule.second.set.has(wall.second)) {
      const second = nextValue(schedule.second.values, wall.second);
      wall = second == null
        ? fromUtc(Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute + 1, 0))
        : { ...wall, second };
      continue;
    }

    const utc = wallToUtc(wall, timeZone);
    if (!utc) {
      wall = fromUtc(Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour + 1, 0, 0));
      continue;
    }
    if (utc.getTime() <= afterMs) {
      wall = addSeconds(wall, 1);
      continue;
    }
    return utc.getTime();
  }
  return null;
}

// A restricted day-of-month and day-of-week match when either field matches.
function dayMatches(wall: Wall, schedule: Schedule) {
  const dom = schedule.day.any || schedule.day.set.has(wall.day);
  const dow = schedule.week.any || schedule.week.set.has(new Date(Date.UTC(wall.year, wall.month - 1, wall.day)).getUTCDay());
  if (schedule.day.any && schedule.week.any) return true;
  if (schedule.day.any) return dow;
  if (schedule.week.any) return dom;
  return dom || dow;
}

function nextValue(values: number[], current: number) {
  for (const value of values) {
    if (value >= current) return value;
  }
  return null;
}

function nextMonth(wall: Wall, months: number[]): Wall {
  let month = wall.month;
  let year = wall.year;
  for (let index = 0; index < 24; index += 1) {
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    if (months.includes(month)) return { year, month, day: 1, hour: 0, minute: 0, second: 0 };
  }
  return { year: wall.year + 1, month: months[0] ?? 1, day: 1, hour: 0, minute: 0, second: 0 };
}

function nextCalendarDay(wall: Wall): Wall {
  if (!validDate(wall)) {
    return {
      year: wall.month === 12 ? wall.year + 1 : wall.year,
      month: wall.month === 12 ? 1 : wall.month + 1,
      day: 1,
      hour: 0,
      minute: 0,
      second: 0,
    };
  }
  return fromUtc(Date.UTC(wall.year, wall.month - 1, wall.day + 1));
}

function validDate(wall: Wall) {
  const probe = new Date(Date.UTC(wall.year, wall.month - 1, wall.day));
  return probe.getUTCFullYear() === wall.year && probe.getUTCMonth() === wall.month - 1 && probe.getUTCDate() === wall.day;
}

function addSeconds(wall: Wall, seconds: number) {
  return fromUtc(Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second + seconds));
}

function fromUtc(ms: number): Wall {
  const date = new Date(ms);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
  };
}

function calendarKey(wall: Wall) {
  return wall.year * 1e10 + wall.month * 1e8 + wall.day * 1e6 + wall.hour * 1e4 + wall.minute * 100 + wall.second;
}
