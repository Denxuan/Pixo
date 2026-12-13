const MAX_DEPTH = 40;
const MAX_DIFFS = 300;
const PREVIEW_LIMIT = 180;

export type DiffKind = "added" | "removed" | "changed" | "type";

export type DiffEntry = {
  kind: DiffKind;
  path: string;
  before?: string;
  after?: string;
};

export type JsonDiffResult =
  | { state: "empty" }
  | { state: "incomplete"; invalid: "left" | "right" | null }
  | { state: "invalid"; side: "left" | "right" | "both" }
  | { state: "same" }
  | { state: "diff"; entries: DiffEntry[]; truncated: boolean };

export function diffJsonText(left: string, right: string): JsonDiffResult {
  const leftTrimmed = left.trim();
  const rightTrimmed = right.trim();
  if (!leftTrimmed && !rightTrimmed) return { state: "empty" };
  const leftValue = leftTrimmed ? parseJson(leftTrimmed) : null;
  const rightValue = rightTrimmed ? parseJson(rightTrimmed) : null;
  if (!leftTrimmed || !rightTrimmed) {
    const invalid = leftTrimmed && !leftValue ? "left" : rightTrimmed && !rightValue ? "right" : null;
    return { state: "incomplete", invalid };
  }
  if (!leftValue || !rightValue) {
    return { state: "invalid", side: !leftValue && !rightValue ? "both" : !leftValue ? "left" : "right" };
  }
  const entries: DiffEntry[] = [];
  let truncated = false;
  walk(leftValue.value, rightValue.value, "", 0, entries, () => {
    truncated = true;
  });
  if (entries.length === 0) return { state: "same" };
  return { state: "diff", entries, truncated };
}

export function joinPath(parent: string, key: string, kind: "key" | "index") {
  if (kind === "index") return `${parent}[${key}]`;
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) return parent ? `${parent}.${key}` : key;
  return `${parent}[${JSON.stringify(key)}]`;
}

function parseJson(text: string) {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return null;
  }
}

function walk(left: unknown, right: unknown, path: string, depth: number, entries: DiffEntry[], limit: () => void) {
  if (entries.length >= MAX_DIFFS) {
    limit();
    return;
  }
  const leftType = jsonType(left);
  const rightType = jsonType(right);
  if (leftType !== rightType) {
    entries.push({ kind: "type", path, before: preview(left), after: preview(right) });
    return;
  }
  if ((leftType === "object" || leftType === "array") && depth >= MAX_DEPTH) {
    entries.push({ kind: "changed", path, before: preview(left), after: preview(right) });
    return;
  }
  if (leftType === "array") {
    const leftItems = left as unknown[];
    const rightItems = right as unknown[];
    const length = Math.max(leftItems.length, rightItems.length);
    for (let index = 0; index < length; index += 1) {
      if (entries.length >= MAX_DIFFS) {
        limit();
        return;
      }
      const next = `${path}[${index}]`;
      if (index >= leftItems.length) entries.push({ kind: "added", path: next, after: preview(rightItems[index]) });
      else if (index >= rightItems.length) entries.push({ kind: "removed", path: next, before: preview(leftItems[index]) });
      else walk(leftItems[index], rightItems[index], next, depth + 1, entries, limit);
    }
    return;
  }
  if (leftType === "object") {
    const leftRecord = left as Record<string, unknown>;
    const rightRecord = right as Record<string, unknown>;
    const seen = new Set<string>();
    for (const key of Object.keys(leftRecord)) {
      if (entries.length >= MAX_DIFFS) {
        limit();
        return;
      }
      seen.add(key);
      const next = joinPath(path, key, "key");
      if (!Object.prototype.hasOwnProperty.call(rightRecord, key)) entries.push({ kind: "removed", path: next, before: preview(leftRecord[key]) });
      else walk(leftRecord[key], rightRecord[key], next, depth + 1, entries, limit);
    }
    for (const key of Object.keys(rightRecord)) {
      if (seen.has(key)) continue;
      if (entries.length >= MAX_DIFFS) {
        limit();
        return;
      }
      entries.push({ kind: "added", path: joinPath(path, key, "key"), after: preview(rightRecord[key]) });
    }
    return;
  }
  if (!Object.is(left, right)) entries.push({ kind: "changed", path, before: preview(left), after: preview(right) });
}

function jsonType(value: unknown) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function preview(value: unknown) {
  const text = JSON.stringify(value);
  if (text.length <= PREVIEW_LIMIT) return text;
  return `${text.slice(0, PREVIEW_LIMIT)}…`;
}
