export type BuiltinAvailability = {
  clipboard: boolean | null;
  screenshot: boolean | null;
};

export type PluginHome = {
  platforms: string[];
  route: string;
  order: number;
  enabled: boolean | null;
};

export function homeForTools(flags: BuiltinAvailability, plugins: PluginHome[], hostOs: string | null): string | null {
  if (hostOs === null) return null;
  if (flags.clipboard === null || flags.screenshot === null) return null;
  const applicable = plugins.filter((plugin) => plugin.platforms.includes(hostOs));
  if (applicable.some((plugin) => plugin.enabled === null)) return null;
  if (flags.clipboard) return "/clipboard";
  if (flags.screenshot) return "/screenshot";
  const next = applicable.filter((plugin) => plugin.enabled).sort((left, right) => left.order - right.order)[0];
  if (next) return next.route;
  return "/clipboard";
}
