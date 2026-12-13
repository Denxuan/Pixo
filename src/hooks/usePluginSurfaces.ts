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
    void (async () => {
      const next: PluginSurface[] = [];
      for (const plugin of ready) {
        const result = await loadPluginSurface(plugin, { navigate, i18n, t: (key, options) => (options ? t(key, options) : t(key)) });
        if (result.surface) next.push(result.surface);
      }
      if (alive) setSurfaces(next);
    })();
    return () => {
      alive = false;
    };
  }, [installed, i18n, navigate, t]);

  return surfaces;
}
