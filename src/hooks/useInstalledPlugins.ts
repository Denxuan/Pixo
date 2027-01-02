import { listen } from "@tauri-apps/api/event";

import { invalidatePluginInstalled, pluginInstalled, type InstalledPlugin } from "@/api/plugins";
import { readyPlugins } from "@/plugins/registry";
import { invalidatePluginSurfaces } from "@/plugins/surface";
import { isDesktop } from "@/utils/desktop";

export function useInstalledPlugins() {
  const { i18n } = useTranslation();
  const [items, setItems] = useState<InstalledPlugin[]>([]);
  const [loaded, setLoaded] = useState(!isDesktop());
  const [pluginLoadFailed, setFailed] = useState(false);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++generation.current;
    try {
      const records = await pluginInstalled(i18n.language || "zh-CN");
      if (ticket !== generation.current) return;
      setItems(records);
      setFailed(false);
    } catch {
      // A failed read must not discard active plugin pages or their unsaved state.
      if (ticket === generation.current) setFailed(true);
    } finally {
      if (ticket === generation.current) setLoaded(true);
    }
  }, [i18n.language]);

  const refreshPlugins = useCallback(() => {
    invalidatePluginInstalled();
    return load();
  }, [load]);

  useEffect(() => {
    if (!isDesktop()) return;
    let active = true;
    const unlisten = listen<string | { id: string } | null>("plugin://changed", ({ payload }) => {
      if (!active) return;
      invalidatePluginSurfaces(typeof payload === "string" ? payload : payload?.id);
      void refreshPlugins();
    });
    void load();
    return () => {
      active = false;
      generation.current++;
      void unlisten.then(stop => stop());
    };
  }, [load, refreshPlugins]);

  const plugins = useMemo(() => readyPlugins(items), [items]);
  return { plugins, installedAll: items, loaded, pluginLoadFailed, refreshPlugins };
}
