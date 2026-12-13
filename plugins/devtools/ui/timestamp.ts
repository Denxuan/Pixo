export const DEFAULT_TIMEZONE = "Asia/Shanghai";

export const TIMEZONES = [
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Tokyo",
  "Asia/Singapore",
  "Asia/Kolkata",
  "Asia/Dubai",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Moscow",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Sao_Paulo",
  "Australia/Sydney",
  "Pacific/Auckland",
  "UTC",
] as const;

const MAX_LINES = 200;

export type TimeHit = {
  input: string;
  ok: true;
  seconds: string;
  milliseconds: string;
  text: string;
};

export type TimeMiss = {
  input: string;
  ok: false;
};

export type Wall = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

export function validTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function timezoneLabel(timeZone: string, date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "shortOffset" }).formatToParts(date);
    const offset = parts.find((part) => part.type === "timeZoneName")?.value ?? "";
    return offset ? `${timeZone} (${offset})` : timeZone;
  } catch {
    return timeZone;
  }
}

export function describeNow(now: number, timeZone: string): TimeHit | TimeMiss {
  return fromMilliseconds(String(now), now, timeZone);
}

export function convertTimestamps(source: string, timeZone: string) {
  const lines = source.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0);
  return {
    rows: lines.slice(0, MAX_LINES).map((line) => convertLine(line, timeZone)),
    truncated: lines.length > MAX_LINES,
  };
}

export function convertLine(input: string, timeZone: string): TimeHit | TimeMiss {
  if (!validTimeZone(timeZone)) return { input, ok: false };
  const stamp = asTimestamp(input);
  if (stamp) return fromMilliseconds(input, stamp, timeZone);
  const instant = asAbsolute(input);
  if (instant != null) return fromMilliseconds(input, instant, timeZone);
  const wall = asWall(input);
  if (!wall) return { input, ok: false };
  const date = wallToUtc(wall, timeZone);
  if (!date) return { input, ok: false };
  return fromMilliseconds(input, date.getTime(), timeZone);
}

function fromMilliseconds(input: string, ms: number, timeZone: string): TimeHit | TimeMiss {
  if (!Number.isFinite(ms)) return { input, ok: false };
  const text = formatInstant(ms, timeZone);
  if (!text) return { input, ok: false };
  return {
    input,
    ok: true,
    seconds: String(Math.trunc(ms / 1000)),
    milliseconds: String(Math.trunc(ms)),
    text,
  };
}

function asTimestamp(text: string) {
  if (!/^[+-]?\d+$/.test(text)) return null;
  const digits = text.replace(/^[+-]/, "");
  if (digits.length !== 10 && digits.length !== 13) return null;
  const value = Number(text);
  if (!Number.isSafeInteger(value)) return null;
  return digits.length === 13 ? value : value * 1000;
}

function asAbsolute(text: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(text)) return null;
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? null : ms;
}

function asWall(text: string): Wall | null {
  const match = text.match(/^(\d{4})[-/](\d{2})[-/](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!match) return null;
  const wall = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: match[4] == null ? 0 : Number(match[4]),
    minute: match[5] == null ? 0 : Number(match[5]),
    second: match[6] == null ? 0 : Number(match[6]),
  };
  if (wall.hour > 23 || wall.minute > 59 || wall.second > 59) return null;
  const probe = new Date(Date.UTC(wall.year, wall.month - 1, wall.day));
  if (probe.getUTCFullYear() !== wall.year || probe.getUTCMonth() !== wall.month - 1 || probe.getUTCDate() !== wall.day) return null;
  return wall;
}

export function wallClock(date: Date, timeZone: string): Wall | null {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const year = read("year");
  const month = read("month");
  const day = read("day");
  let hour = read("hour");
  const minute = read("minute");
  const second = read("second");
  if (![year, month, day, hour, minute, second].every(Number.isFinite)) return null;
  if (hour === 24) hour = 0;
  return { year, month, day, hour, minute, second };
}

export function wallToUtc(wall: Wall, timeZone: string) {
  const desired = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  let utc = desired;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const shown = wallClock(new Date(utc), timeZone);
    if (!shown) return null;
    const shownUtc = Date.UTC(shown.year, shown.month - 1, shown.day, shown.hour, shown.minute, shown.second);
    const delta = shownUtc - desired;
    if (delta === 0) return new Date(utc);
    utc -= delta;
  }
  const shown = wallClock(new Date(utc), timeZone);
  if (!shown) return null;
  const shownUtc = Date.UTC(shown.year, shown.month - 1, shown.day, shown.hour, shown.minute, shown.second);
  return shownUtc === desired ? new Date(utc) : null;
}

export function formatInstant(ms: number, timeZone: string) {
  const wall = wallClock(new Date(ms), timeZone);
  if (!wall) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${wall.year}-${pad(wall.month)}-${pad(wall.day)} ${pad(wall.hour)}:${pad(wall.minute)}:${pad(wall.second)}`;
}
