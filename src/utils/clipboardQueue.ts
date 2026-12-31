export function moveQueueItem(ids: number[], from: number, step: -1 | 1) {
  const to = from + step;
  if (from < 0 || from >= ids.length || to < 0 || to >= ids.length) return ids;
  const next = ids.slice();
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}
