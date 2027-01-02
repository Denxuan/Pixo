import { useSettingsStore as useHostSettings, type ThemeMode } from "@/stores/settings";

type PublicSettings = Readonly<{ mode: ThemeMode }>;

function snapshot(): PublicSettings {
  return { mode: useHostSettings.getState().mode };
}

// Keep the selector and getState shape used by existing bundles.
export function useSettingsStore<T>(select: (settings: PublicSettings) => T): T {
  return select({ mode: useHostSettings(state => state.mode) });
}

useSettingsStore.getState = snapshot;
