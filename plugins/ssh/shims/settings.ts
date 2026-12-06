import { externals } from "./externals";

type SettingsStore = typeof import("@/stores/settings").useSettingsStore;

export const useSettingsStore = new Proxy((() => undefined) as unknown as SettingsStore, {
  apply(_target, thisArg, args: unknown[]) {
    return Reflect.apply(externals().useSettingsStore, thisArg, args);
  },
  get(_target, prop, receiver) {
    const value = Reflect.get(externals().useSettingsStore, prop, receiver);
    return typeof value === "function" ? value.bind(externals().useSettingsStore) : value;
  },
});
