import type { BrewFilter, BrewKind, BrewPackage } from "@plugins/brew/ui/types";

export function allowsKind(filter: BrewFilter, kind: BrewKind): boolean {
  return filter === "all" || filter === kind;
}

export function installedMatches(item: BrewPackage, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return item.name.toLowerCase().includes(needle) || item.displayName.toLowerCase().includes(needle);
}

export function launcherPackages(items: BrewPackage[], query: string): BrewPackage[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return items.filter((item) => installedMatches(item, needle)).slice(0, 6);
}
