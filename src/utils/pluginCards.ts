export type PluginCardSource = {
  id: string;
  order: number;
  categoryId: string;
  category: string;
};

export type PluginCardGroup<T> = {
  id: string;
  title: string;
  items: T[];
};

export function groupPluginCards<T extends PluginCardSource>(items: T[]): PluginCardGroup<T>[] {
  const sorted = [...items].sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
  const groups = new Map<string, PluginCardGroup<T>>();
  for (const item of sorted) {
    const id = item.categoryId || "other";
    const current = groups.get(id);
    if (current) {
      if (!current.title && item.category) current.title = item.category;
      current.items.push(item);
      continue;
    }
    groups.set(id, { id, title: item.category, items: [item] });
  }
  return [...groups.values()].sort((left, right) => {
    if (left.id === "other") return 1;
    if (right.id === "other") return -1;
    return left.items[0].order - right.items[0].order || left.id.localeCompare(right.id);
  });
}
