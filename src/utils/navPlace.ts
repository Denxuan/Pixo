export type SidebarPlace = "common" | "more";

export type SidebarEntry = {
  id: string;
  order: number;
  group: string;
};

export function sidebarPlace(group: string): SidebarPlace {
  return group === "common" || group === "daily" ? "common" : "more";
}

export function arrangeSidebar<T extends SidebarEntry>(entries: T[]): { common: T[]; more: T[] } {
  const sorted = [...entries].sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
  return {
    common: sorted.filter((entry) => sidebarPlace(entry.group) === "common"),
    more: sorted.filter((entry) => sidebarPlace(entry.group) === "more"),
  };
}
