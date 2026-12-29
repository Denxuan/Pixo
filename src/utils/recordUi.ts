export const RECORD_COUNTDOWN_MS = 1000;
export const RECORD_SEEK_SECONDS = 5;

export function recordCountdownSteps() {
  return [3, 2, 1] as const;
}

export function ignoreRecordRepeat(event: { repeat?: boolean }) {
  return Boolean(event.repeat);
}

export function formatRecordBytes(bytes: number) {
  const value = Math.max(0, bytes);
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export function clampSeek(time: number, duration: number, delta: number) {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) return 0;
  return Math.min(duration, Math.max(0, time + delta));
}
