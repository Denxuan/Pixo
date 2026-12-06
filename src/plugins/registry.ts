import type { PixoPlugin, PluginPlatform } from "@/plugins/types";

export const plugins: PixoPlugin[] = [];

export function pluginsFor(hostOs: string | null): PixoPlugin[] {
  if (hostOs === "macos" || hostOs === "windows" || hostOs === "linux") {
    return plugins.filter((plugin) => plugin.platforms.includes(hostOs));
  }
  return plugins.filter((plugin) => coversDesktop(plugin.platforms));
}

function coversDesktop(platforms: PluginPlatform[]) {
  return platforms.includes("macos") && platforms.includes("windows") && platforms.includes("linux");
}
