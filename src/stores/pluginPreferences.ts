import { movePlugin, type PluginPreferences } from "@/utils/pluginOrder";

export const usePluginPreferences = createZustandStore<PluginPreferences & {
  toggleFavorite: (id: string) => void;
  move: (ids: string[], id: string, target: string) => void;
  reset: () => void;
}>()(persist(set => ({
  order: [],
  favorites: [],
  toggleFavorite: id => set(({ favorites }) => ({
    favorites: favorites.includes(id) ? favorites.filter(item => item !== id) : [...favorites, id],
  })),
  move: (ids, id, target) => set(({ favorites }) => ({ order: movePlugin(ids, id, target, favorites) })),
  reset: () => set({ order: [], favorites: [] }),
}), { name: "pixo-plugin-preferences" }));
