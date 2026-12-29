export type ScrollReason = "normal" | "no_growth" | "timeout" | "limit" | "interrupt";

export function isScrollReason(value: unknown): value is ScrollReason {
  return value === "normal" || value === "no_growth" || value === "timeout" || value === "limit" || value === "interrupt";
}

export function scrollCanRetry(reason: ScrollReason | null) {
  return reason === "interrupt" || reason === "timeout" || reason === "no_growth" || reason === "limit";
}

export function clampScrollSpeed(speed: number) {
  if (!Number.isFinite(speed)) return 2;
  return Math.min(3, Math.max(1, Math.round(speed)));
}
