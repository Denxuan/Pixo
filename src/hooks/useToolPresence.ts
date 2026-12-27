import { listen } from "@tauri-apps/api/event";

import { clipboardStatus } from "@/api/clipboard";
import { pluginCall, pluginUpdates, subscribePluginUpdates } from "@/api/plugins";
import { screenshotGetSettings } from "@/api/screenshot";
import type { ClipboardStatus } from "@/types/clipboard";
import { usePluginPreferences } from "@/stores/pluginPreferences";
import { orderedPlugins } from "@/utils/pluginOrder";
import { useInstalledPlugins } from "@/hooks/useInstalledPlugins";
import { isDesktop } from "@/utils/desktop";

export function useToolPresence() {
  const { plugins, installedAll, loaded } = useInstalledPlugins();
  const preferences = usePluginPreferences();
  const sorted = useMemo(() => orderedPlugins(plugins, preferences), [plugins, preferences]);
  const { i18n } = useTranslation();
  const [clipboardOn, setClipboardOn] = useState<boolean | null>(null);
  const [screenshotOn, setScreenshotOn] = useState<boolean | null>(null);
  const [pluginOn, setPluginOn] = useState<Record<string, boolean | null>>({});
  const [pluginUpdateIds, setPluginUpdateIds] = useState<string[]>([]);

  useEffect(() => subscribePluginUpdates((items) => setPluginUpdateIds(items.map((item) => item.id))), []);

  useEffect(() => {
    if (!isDesktop()) return;
    let disposed = false;
    void clipboardStatus().then((status) => {
      if (!disposed) setClipboardOn(status.enabled);
    }).catch(() => undefined);
    void screenshotGetSettings().then((settings) => {
      if (!disposed) setScreenshotOn(settings.enabled);
    }).catch(() => undefined);
    const loadUpdates = () => {
      void pluginUpdates(i18n.language || "zh-CN").catch(() => undefined);
    };
    loadUpdates();
    const stops: Array<Promise<() => void>> = [
      listen<ClipboardStatus>("clipboard://status", (event) => {
        setClipboardOn(event.payload.enabled);
      }),
      listen<boolean>("screenshot://enabled", (event) => {
        setScreenshotOn(event.payload);
      }),
      listen("plugin://changed", () => {
        loadUpdates();
      }),
    ];
    return () => {
      disposed = true;
      for (const stop of stops) void stop.then((unlisten) => unlisten());
    };
  }, [i18n.language]);

  useEffect(() => {
    if (!isDesktop()) return;
    let disposed = false;
    const stops: Array<Promise<() => void>> = [];
    for (const plugin of plugins) {
      let changed = false;
      void pluginCall<{ enabled?: boolean }>(plugin.id, `${plugin.id}.status`)
        .then((status) => {
          if (!disposed && !changed) setPluginOn((current) => ({ ...current, [plugin.id]: typeof status.enabled === "boolean" ? status.enabled : null }));
        })
        .catch(() => {
          if (!disposed && !changed) setPluginOn((current) => ({ ...current, [plugin.id]: null }));
        });
      stops.push(listen<boolean>(`${plugin.id}://enabled`, (event) => {
        if (disposed || typeof event.payload !== "boolean") return;
        changed = true;
        setPluginOn(current => ({ ...current, [plugin.id]: event.payload }));
      }));
    }
    return () => {
      disposed = true;
      for (const stop of stops) void stop.then((unlisten) => unlisten());
    };
  }, [plugins]);

  return {
    plugins: sorted, installedAll, loaded, favorites: preferences.favorites,
    clipboardOn,
    screenshotOn,
    pluginOn,
    updateEnabled: (id: string, enabled: boolean) => setPluginOn(current => ({ ...current, [id]: enabled })),
    pluginUpdateIds,
    pluginUpdateCount: pluginUpdateIds.length,
  };
}
