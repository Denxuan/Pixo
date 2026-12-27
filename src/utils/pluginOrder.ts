export type PluginPreferences = { order: string[]; favorites: string[] };

export function orderedPlugins<T extends { id: string; order: number }>(plugins: T[], prefs: PluginPreferences) {
  const rank = new Map(prefs.order.map((id, i) => [id, i]));
  const favorite = new Set(prefs.favorites);
  return [...plugins].sort((a, b) =>
    Number(favorite.has(b.id)) - Number(favorite.has(a.id))
    || (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity)
    || a.order - b.order || a.id.localeCompare(b.id));
}

export function movePlugin(ids: string[], id: string, target: string, favorites: string[]) {
  const from = ids.indexOf(id);
  const to = ids.indexOf(target);
  if (from < 0 || to < 0 || from === to || favorites.includes(id) !== favorites.includes(target)) return ids;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}
