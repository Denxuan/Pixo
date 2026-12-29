// Keep explicit splits while all terminals fit. Otherwise use rows of equal panes.
export function paneLayout(count: number, width: number, height: number, layout: string, ratio: number, secondary: number) {
  const stack = layout === "splitY";
  const mixed = layout === "mixed" && count > 2;
  const across = stack ? 1 : mixed ? 2 : count;
  const down = stack ? count : mixed ? count - 1 : 1;
  const wrap = across * 320 > width || down * 190 > height;
  const columns = Math.max(1, Math.min(Math.ceil(Math.sqrt(count)), Math.floor(width / 320)));
  const limit = (size: number, available: number, minimum: number, panes: number) =>
    Math.max(minimum, Math.min(size * available / 100, available - minimum * (panes - 1)));
  const first = stack ? limit(ratio, height, 190, down) : limit(ratio, width, 320, across);
  const second = limit(secondary, height, 190, down);
  return { wrap, columns, first, second };
}
