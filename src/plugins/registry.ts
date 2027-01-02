import type { InstalledPlugin } from "@/api/plugins";

// The native host merges local and installed manifests and resolves platform support.
export function readyPlugins<T extends Pick<InstalledPlugin, "ready" | "route">>(records: readonly T[]) {
  return records.filter(item => item.ready && item.route.length > 1);
}
