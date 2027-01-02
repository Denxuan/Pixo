import { useNavigate } from "react-router";

import { useInstalledPlugins } from "@/hooks/useInstalledPlugins";
import { loadPluginSurface, type PluginSurface } from "@/plugins/surface";

export function usePluginSurfaces() {
  const { plugins: installed } = useInstalledPlugins();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const [surfaces, setSurfaces] = useState<PluginSurface[]>([]);

  useEffect(() => {
    let alive = true;
    const ready = installed.filter((plugin) => plugin.ready).sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
    const resolved = new Map<string, PluginSurface>();
    if (!ready.length) setSurfaces([]);
    for (const plugin of ready) {
      void loadPluginSurface(plugin, { navigate, i18n, t: (key, options) => (options ? t(key, options) : t(key)) }).then(result => {
        if (!alive) return;
        if (result.surface) resolved.set(plugin.id, result.surface);
        setSurfaces(ready.flatMap(item => resolved.get(item.id) ?? []));
      });
    }
    return () => {
      alive = false;
    };
  }, [installed, i18n, navigate, t]);

  return surfaces;
}
