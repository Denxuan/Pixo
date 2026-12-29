import type { ClipListPage, ClipSummary } from "@/types/clipboard";
import { CLIP_LIST_PAGE_SIZE, QUIET_COPY_MS, quietCopySuppressed } from "@/utils/clipboardGesture";

export type HistoryChange = { id?: number; reason?: string };

// The command can emit before its promise resolves. Register first, and only
// release our own entry if another copy of the same item has already started.
export async function quietCopy<T>(quiet: Map<number, number>, id: number, copy: () => Promise<T>) {
  const now = Date.now();
  for (const [key, until] of quiet) if (until <= now) quiet.delete(key);
  const until = Math.max(now + QUIET_COPY_MS, (quiet.get(id) ?? 0) + 1);
  quiet.set(id, until);
  try {
    return await copy();
  } catch (caught) {
    if (quiet.get(id) === until) quiet.delete(id);
    throw caught;
  }
}

export function suppressCopyEcho(quiet: Map<number, number>, change: HistoryChange, now: number) {
  return change.id != null && (change.reason === "copied" || change.reason === "self_write")
    && quietCopySuppressed(quiet, change.id, now);
}

// Refresh the loaded range, including any pins beyond the command's 5000-row limit.
export async function readHistoryRange(
  read: (cursor: string | undefined, limit: number) => Promise<ClipListPage>,
  cursor: string | undefined,
  count: number,
  current: () => boolean,
): Promise<ClipListPage | null> {
  const items: ClipSummary[] = [];
  const target = cursor ? CLIP_LIST_PAGE_SIZE : Math.max(CLIP_LIST_PAGE_SIZE, count);
  do {
    const page = await read(cursor, Math.min(5000, target - items.length));
    if (!current()) return null;
    items.push(...page.items);
    if (!page.nextCursor || !page.items.length || items.length >= target) {
      return { items, nextCursor: page.nextCursor };
    }
    cursor = page.nextCursor;
  } while (current());
  return null;
}

export function mergeHistory(current: ClipSummary[], incoming: ClipSummary[], hidden: number | null, cursor?: string) {
  // Only cursor requests append. Reloads (including undo) replace the old filter's rows.
  const rows = new Map((cursor ? current : []).map(item => [item.id, item]));
  for (const item of incoming) rows.set(item.id, item);
  if (hidden != null) rows.delete(hidden);
  return [...rows.values()];
}
