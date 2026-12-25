import { externals } from "./externals";

export const useSettingsStore = ((...args: unknown[]) => (externals().useSettingsStore as (...inner: unknown[]) => unknown)(...args)) as typeof import("@/stores/settings").useSettingsStore;
