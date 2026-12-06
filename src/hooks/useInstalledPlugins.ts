import { listen } from "@tauri-apps/api/event";

import { invalidatePluginInstalled, pluginInstalled, type InstalledPlugin } from "@/api/plugins";
import { invalidatePluginSurfaces } from "@/plugins/surface";
import { isDesktop } from "@/utils/desktop";

export function useInstalledPlugins() {
  const { i18n } = useTranslation();
  const [items, setItems] = useState<InstalledPlugin[]>([]);

  useEffect(() => {
    if (!isDesktop()) return;
    let alive = true;
    const load = () => {
      void pluginInstalled(i18n.language || "zh-CN")
        .then((next) => {
          if (alive) setItems(next.filter((item) => item.ready));
        })
        .catch(() => {
          if (alive) setItems([]);
        });
    };
    load();
    const unlisten = listen("plugin://changed", () => {
      invalidatePluginInstalled();
      invalidatePluginSurfaces();
      load();
    });
    return () => {
      alive = false;
      void unlisten.then((stop) => stop());
    };
  }, [i18n.language]);

  return items;
}
