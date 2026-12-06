import { brewCached } from "@plugins/brew/ui/api";
import { launcherPackages } from "@plugins/brew/ui/list";
import type { BrewPackage } from "@plugins/brew/ui/types";

export function brewCommands(query: string, enabled: boolean) {
  const text = query.trim().toLowerCase();
  const matched = !text || ["brew", "homebrew", "软件"].some((word) => word.startsWith(text));
  if (!enabled || !matched) return [];
  return [{
    id: "brew.open",
    titleKey: "zdx.label.launcher.brew",
    detailKey: "zdx.text.launcher.brew",
  }];
}

export async function brewSearchHits(query: string) {
  const current = await brewCached();
  return launcherPackages(current.packages, query).map((item) => packageHit(item));
}

function packageHit(item: BrewPackage) {
  return {
    key: `brew-${item.id}`,
    mark: "brew",
    groupKey: "zdx.label.nav.brew",
    title: item.displayName,
    detail: item.installedVersion,
    usedAt: 0,
    packageId: item.id,
  };
}
