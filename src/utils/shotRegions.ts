import type { MonitorInfo, Rect } from "@/types/screenshot";

export type Region = Rect & { name: string };

export function regionKey(monitor: MonitorInfo) {
  const { x, y, width, height, scaleFactor } = monitor;
  return ["pixo.regions", x, y, width, height, scaleFactor].join(":");
}

export function fitRegion(rect: Rect, monitor: MonitorInfo): Rect | null {
  const { x, y, w, h } = rect;
  if (![x, y, w, h].every(Number.isFinite) || !Number.isInteger(w) || !Number.isInteger(h)
    || w < 2 || h < 2 || w > monitor.width || h > monitor.height) return null;
  return { x: Math.max(0, Math.min(Math.round(x), monitor.width - w)),
    y: Math.max(0, Math.min(Math.round(y), monitor.height - h)), w, h };
}

export function readRegions(monitor: MonitorInfo): Region[] {
  try {
    const entries = JSON.parse(localStorage.getItem(regionKey(monitor)) ?? "[]");
    if (!Array.isArray(entries)) return [];
    return entries.filter(item => item && typeof item.name === "string" && fitRegion(item, monitor)).slice(0, 20);
  } catch {
    return [];
  }
}
