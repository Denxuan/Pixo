const FLAGS = ["g", "i", "m", "s", "u", "y"] as const;
const MAX_PATTERN = 2000;
const MAX_TEXT = 100_000;
const MAX_MATCHES = 200;

export type RegexFlag = (typeof FLAGS)[number];

export type RegexGroup = {
  index: number;
  name: string | null;
  value: string | null;
};

export type RegexMatch = {
  start: number;
  end: number;
  text: string;
  groups: RegexGroup[];
};

export type RegexResult = {
  error: "invalid" | "too_long" | null;
  matches: RegexMatch[];
  truncated: boolean;
};

export function normalizeFlags(flags: string) {
  const selected = new Set<string>();
  for (const flag of flags) {
    if ((FLAGS as readonly string[]).includes(flag)) selected.add(flag);
  }
  return FLAGS.filter((flag) => selected.has(flag)).join("");
}

export function testRegex(pattern: string, flags: string, text: string): RegexResult {
  if (pattern.length > MAX_PATTERN || text.length > MAX_TEXT) {
    return { error: "too_long", matches: [], truncated: false };
  }
  if (!pattern) return { error: null, matches: [], truncated: false };
  let expression: RegExp;
  try {
    expression = new RegExp(pattern, normalizeFlags(flags));
  } catch {
    return { error: "invalid", matches: [], truncated: false };
  }
  const names = captureNames(pattern);
  const matches: RegexMatch[] = [];
  const repeat = expression.global || expression.sticky;
  let truncated = false;
  let previous = -1;
  for (let step = 0; step < 10_000; step += 1) {
    const found = expression.exec(text);
    if (!found) break;
    matches.push(toMatch(found, names));
    if (matches.length >= MAX_MATCHES) {
      truncated = true;
      break;
    }
    if (!repeat) break;
    if (found[0].length === 0) {
      const next = found.index + 1;
      if (next <= expression.lastIndex && next <= previous) break;
      expression.lastIndex = next;
    }
    if (expression.lastIndex === previous) break;
    previous = expression.lastIndex;
  }
  return { error: null, matches, truncated };
}

export function captureNames(pattern: string) {
  const names: Array<string | null> = [];
  let index = 0;
  while (index < pattern.length) {
    const char = pattern[index];
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === "[") {
      index += 1;
      if (pattern[index] === "^") index += 1;
      if (pattern[index] === "]") index += 1;
      while (index < pattern.length && pattern[index] !== "]") {
        if (pattern[index] === "\\") index += 2;
        else index += 1;
      }
      index += 1;
      continue;
    }
    if (char === "(") {
      if (pattern.startsWith("(?:", index) || pattern.startsWith("(?=", index) || pattern.startsWith("(?!", index) || pattern.startsWith("(?<=", index) || pattern.startsWith("(?<!", index)) {
        index += 1;
        continue;
      }
      if (pattern.startsWith("(?<", index)) {
        const end = pattern.indexOf(">", index + 3);
        if (end > index + 3) {
          names.push(pattern.slice(index + 3, end));
          index = end + 1;
          continue;
        }
      }
      names.push(null);
    }
    index += 1;
  }
  return names;
}

function toMatch(found: RegExpExecArray, names: Array<string | null>): RegexMatch {
  const groups: RegexGroup[] = [];
  for (let index = 1; index < found.length; index += 1) {
    const value = found[index];
    groups.push({
      index,
      name: names[index - 1] ?? null,
      value: value == null ? null : value,
    });
  }
  return {
    start: found.index,
    end: found.index + found[0].length,
    text: found[0],
    groups,
  };
}
