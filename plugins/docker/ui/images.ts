import type { ImageRow } from "@plugins/docker/ui/types";

export function acceptImage(rows: ImageRow[], image: ImageRow): ImageRow[] {
  const index = rows.findIndex((row) => row.id === image.id);
  if (index < 0) return [...rows, image];
  const next = rows.slice();
  next[index] = image;
  return next;
}

export function keepSeenImages(rows: ImageRow[], seen: ReadonlySet<string>): ImageRow[] {
  return rows.filter((row) => seen.has(row.id));
}
