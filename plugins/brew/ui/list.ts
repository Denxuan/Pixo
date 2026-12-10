import type { BrewFilter, BrewKind, BrewPackage } from "@plugins/brew/ui/types";

export function allowsKind(filter: BrewFilter, kind: BrewKind): boolean {
  return filter === "all" || filter === kind;
}

export function installedMatches(item: BrewPackage, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return item.name.toLowerCase().includes(needle) || item.displayName.toLowerCase().includes(needle);
}
