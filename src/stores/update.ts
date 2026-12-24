import { listen } from "@tauri-apps/api/event";
import { getVersion } from "@tauri-apps/api/app";

import { checkForUpdate, installUpdate, type UpdateProgress, type UpdateStatus } from "@/api/system";
import { isDesktop } from "@/utils/desktop";

export const useUpdateStore = createZustandStore<{
  currentVersion: string;
  update: UpdateStatus | null;
  checking: boolean;
  error: boolean;
  promptOpen: boolean;
  installing: boolean;
  installError: boolean;
  opened: boolean;
  progress: UpdateProgress | null;
  check: () => Promise<void>;
  install: () => Promise<void>;
  closePrompt: () => void;
}>()((set, get) => ({
  currentVersion: "",
  update: null,
  checking: false,
  error: false,
  promptOpen: false,
  installing: false,
  installError: false,
  opened: false,
  progress: null,
  check: async () => {
    if (!isDesktop() || get().checking) return;
    set({ checking: true, error: false, installError: false, opened: false });
    if (!get().currentVersion) {
      const currentVersion = await getVersion().catch(() => "");
      set({ currentVersion });
    }
    try {
      const update = await checkForUpdate();
      set({ update, checking: false, promptOpen: update.updateAvailable });
    } catch {
      set({ update: null, checking: false, error: true, promptOpen: false });
    }
  },
  install: async () => {
    if (!isDesktop() || get().installing || !get().update?.updateAvailable) return;
    set({ installing: true, installError: false, opened: false, progress: null });
    const stop = await listen<UpdateProgress>("system://update", (event) => {
      set({ progress: event.payload });
    }).catch(() => () => undefined);
    try {
      const result = await installUpdate();
      set({
        installing: false,
        progress: null,
        promptOpen: result.restarting,
        opened: !result.restarting,
      });
    } catch {
      set({ installing: false, installError: true, progress: null });
    } finally {
      stop();
    }
  },
  closePrompt: () => {
    if (get().installing) return;
    set({ promptOpen: false });
  },
}));
