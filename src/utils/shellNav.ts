export type ShellPane =
  | "home"
  | "clipboard"
  | "screenshot"
  | "plugins"
  | "settings"
  | `plugin:${string}`;

export function shellPane(pathname: string, pluginRoutes: Array<{ id: string; route: string }>): ShellPane | null {
  if (pathname === "/") return "home";
  if (pathname === "/clipboard" || pathname === "/clipboard/settings") return "clipboard";
  if (pathname === "/screenshot") return "screenshot";
  if (pathname === "/plugins" || pathname === "/settings/plugins") return "plugins";
  if (pathname === "/settings" || pathname.startsWith("/settings/")) return "settings";
  const plugin = pluginRoutes.find((item) => item.route.length > 1 && (pathname === item.route || pathname.startsWith(`${item.route}/`)));
  return plugin ? `plugin:${plugin.id}` : null;
}

export function canGoBack(state: unknown): boolean {
  if (!state || typeof state !== "object" || !("idx" in state)) return false;
  const idx = (state as { idx: unknown }).idx;
  return typeof idx === "number" && idx > 0;
}

export function homeMatches(query: string, title: string, description: string): boolean {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return true;
  return `${title} ${description}`.toLocaleLowerCase().includes(needle);
}
