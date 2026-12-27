import type { useToolPresence } from "@/hooks/useToolPresence";
import ClipboardPage from "@/pages/Clipboard";
import HomePage from "@/pages/Home";
import InstalledPluginPage from "@/pages/InstalledPlugin";
import PluginSettings from "@/pages/PluginSettings";
import ScreenshotPage from "@/pages/Screenshot";
import SystemSettingsPage from "@/pages/SystemSettings";
import { pluginInstalled } from "@/api/plugins";
import { PageActiveContext } from "@/components/PageChrome";
import { plugins } from "@/plugins/registry";
import { shellPane, type ShellPane } from "@/utils/shellNav";

function paneRoutes(installed: Array<{ id: string; route: string }>) {
  return [
    ...plugins.map((plugin) => ({ id: plugin.id, route: plugin.route })),
    ...installed.filter((plugin) => plugin.route.length > 1),
  ];
}

export default function KeepAlive({ presence }: { presence: ReturnType<typeof useToolPresence> }) {
  const { i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { plugins: installed, loaded } = presence;
  const routes = paneRoutes(installed);
  const pane = shellPane(location.pathname, routes);
  const [visited, setVisited] = useState<ShellPane[]>(() => (pane ? [pane] : []));

  useEffect(() => {
    if (location.pathname === "/clipboard/settings") {
      navigate("/clipboard", { replace: true, state: { openSettings: true } });
      return;
    }
    if (location.pathname === "/settings/plugins") {
      navigate("/plugins", { replace: true });
      return;
    }
    if (pane || !loaded) return;
    if (!/^\/[a-z0-9-]+$/.test(location.pathname)) {
      navigate("/", { replace: true });
      return;
    }
    let cancelled = false;
    void pluginInstalled(i18n.language || "zh-CN").then((items) => {
      if (cancelled) return;
      const found = items.find((item) => item.route.length > 1 && (location.pathname === item.route || location.pathname.startsWith(`${item.route}/`)));
      if (!found) navigate("/", { replace: true });
      else if (!found.ready) navigate("/plugins", { replace: true });
    }).catch(() => {
      if (!cancelled) navigate("/", { replace: true });
    });
    return () => {
      cancelled = true;
    };
  }, [i18n.language, loaded, location.pathname, navigate, pane]);

  useEffect(() => {
    if (!pane) return;
    setVisited((current) => (current.includes(pane) ? current : [...current, pane]));
  }, [pane]);

  useEffect(() => {
    const alive = new Set<ShellPane>([
      "home",
      "clipboard",
      "screenshot",
      "plugins",
      "settings",
      ...plugins.map((plugin) => `plugin:${plugin.id}` as const),
      ...installed.map((plugin) => `plugin:${plugin.id}` as const),
    ]);
    setVisited((current) => current.filter((item) => alive.has(item)));
  }, [installed]);

  if (!pane) {
    return <div className="flex h-full items-center justify-center"><Spin /></div>;
  }

  const panes: Array<{ key: ShellPane; node: ReactNode }> = [
    { key: "home", node: <HomePage presence={presence} /> },
    { key: "clipboard", node: <ClipboardPage /> },
    { key: "screenshot", node: <ScreenshotPage /> },
    { key: "plugins", node: <PluginSettings presence={presence} /> },
    { key: "settings", node: <SystemSettingsPage /> },
    ...installed.filter((plugin) => plugin.route.length > 1).map((plugin) => ({
      key: `plugin:${plugin.id}` as const,
      node: <InstalledPluginPage plugin={plugin} />,
    })),
    ...plugins.map((plugin) => ({
      key: `plugin:${plugin.id}` as const,
      node: <plugin.Page />,
    })),
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {panes.filter((item) => visited.includes(item.key) || item.key === pane).map((item) => {
        const active = item.key === pane;
        return (
          <PageActiveContext.Provider key={item.key} value={active}>
            <div
              className={active ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "hidden"}
              hidden={!active}
              inert={!active || undefined}
              aria-hidden={!active}
            >
              {item.node}
            </div>
          </PageActiveContext.Provider>
        );
      })}
    </div>
  );
}
