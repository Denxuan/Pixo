export type PluginDownloadProgress = {
  id: string;
  received: number;
  total: number | null;
};

export function downloadPercent(received: number, total: number | null): number | null {
  if (total == null || total <= 0 || received < 0) return null;
  return Math.min(100, Math.floor((received / total) * 100));
}
