import { History, LayoutGrid, PanelLeft, Scissors, Settings } from "lucide-react";
import { listen } from "@tauri-apps/api/event";

import { clipboardStatus, takeClipboardMainRequest } from "@/api/clipboard";
import { Alert } from "@/components/ui/alert";
import { Tooltip } from "@/components/ui/tooltip";
import { screenshotGetSettings } from "@/api/screenshot";
import FirstRun from "@/components/FirstRun";
import PermissionPrompt from "@/components/PermissionPrompt";
import UpdatePrompt from "@/components/UpdatePrompt";
import type { ClipboardStatus } from "@/types/clipboard";
import PluginBoundary from "@/components/PluginBoundary";
import { useInstalledPlugins } from "@/hooks/useInstalledPlugins";
import PluginNavIcon from "@/plugins/navIcon";
import { plugins, pluginsFor } from "@/plugins/registry";
import { isDesktop } from "@/utils/desktop";
import { arrangeSidebar } from "@/utils/navPlace";
import { useHostOs } from "@/hooks/useHostOs";

const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
const subscribeMotion = (onChange: () => void) => {
  motionQuery.addEventListener("change", onChange);
  return () => motionQuery.removeEventListener("change", onChange);
};

function mainWindowTarget(path: string) {
  const clean = path.split("?")[0];
  const plugin = plugins.find((item) => clean === item.route || clean === `/settings/${item.id}`);
  if (plugin) return { path: plugin.route, openSettings: clean.startsWith("/settings/") };
  if (clean === "/settings/clipboard" || clean === "/clipboard/settings") return { path: "/clipboard", openSettings: true };
  if (clean === "/settings/screenshot") return { path: "/screenshot", openSettings: true };
  if (clean === "/settings/plugins" || clean === "/plugins") return { path: "/plugins", openSettings: false };
  if (clean === "/settings" || clean === "/settings/data") return { path: clean, openSettings: false };
  if (/^\/settings\/[a-z0-9-]+$/.test(clean)) return { path: `/${clean.slice("/settings/".length)}`, openSettings: true };
  if (/^\/[a-z0-9-]+$/.test(clean)) return { path: clean, openSettings: false };
  return { path: "/clipboard", openSettings: false };
}

function NavButton({
  item,
  active,
  collapsed,
  onSelect,
}: {
  item: { key: string; icon: ReactNode; label: ReactNode };
  active: boolean;
  collapsed: boolean;
  onSelect: () => void;
}) {
  const label = typeof item.label === "string" ? item.label : undefined;
  const className = active
    ? (collapsed
      ? "flex h-8 w-full items-center justify-center rounded-md bg-sidebar-accent text-sidebar-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      : "flex h-8 w-full items-center gap-2 rounded-md bg-sidebar-accent px-2 text-left text-sm font-medium text-sidebar-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring")
    : (collapsed
      ? "flex h-8 w-full items-center justify-center rounded-md text-sidebar-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
      : "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-sidebar-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring");
  const button = (
    <button type="button" aria-current={active ? "page" : undefined} aria-label={collapsed ? label : undefined} className={className} onClick={onSelect}>
      <span className="flex h-4 w-4 shrink-0 items-center justify-center">{item.icon}</span>
      {collapsed ? null : <span className="truncate">{item.label}</span>}
    </button>
  );
  if (!collapsed || !label) return button;
  return <Tooltip label={label} side="right">{button}</Tooltip>;
}

export default function AppShell() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(false);
  const [clipboardOn, setClipboardOn] = useState<boolean | null>(null);
  const [screenshotOn, setScreenshotOn] = useState<boolean | null>(null);
  const [pluginOn, setPluginOn] = useState<Record<string, boolean | null>>({});
  const hostOs = useHostOs();
  const installedPlugins = useInstalledPlugins();
  const reduceMotion = useSyncExternalStore(subscribeMotion, () => motionQuery.matches);
  const onSettings = location.pathname.startsWith("/settings");
  const selected = location.pathname.startsWith("/screenshot")
    ? "screenshot"
    : location.pathname === "/plugins"
      ? "plugins"
      : installedPlugins.find((plugin) => plugin.route.length > 1 && location.pathname.startsWith(plugin.route))?.id
      ?? plugins.find((plugin) => location.pathname.startsWith(plugin.route))?.id
      ?? (location.pathname.startsWith("/clipboard") ? "clipboard" : "");
  const clipboardItem = { key: "clipboard", icon: <History className="h-4 w-4" />, label: t("zdx.label.nav.clipboard") };
  const screenshotItem = { key: "screenshot", icon: <Scissors className="h-4 w-4" />, label: t("zdx.label.nav.screenshot") };
  const pluginsItem = { key: "plugins", icon: <LayoutGrid className="h-4 w-4" />, label: t("zdx.label.nav.plugins") };
  const availablePlugins = pluginsFor(hostOs);

  useEffect(() => {
    if (!isDesktop()) return;
    let stop: (() => void) | undefined;
    let disposed = false;
    const open = (request: { path: string; enable: boolean; hostId?: number | null }) => {
      const hostId = typeof request.hostId === "number" ? request.hostId : null;
      const target = mainWindowTarget(request.path);
      const state = request.enable || hostId || target.openSettings ? { enable: request.enable, hostId, openSettings: target.openSettings } : null;
      navigate(target.path, { state });
    };
    void listen<{ path: string; enable: boolean; hostId?: number | null }>("clipboard://open-main", (event) => {
      open(event.payload);
      void takeClipboardMainRequest();
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
    });
    void takeClipboardMainRequest().then((request) => {
      if (request) open(request);
    });
    return () => {
      disposed = true;
      stop?.();
    };
  }, [navigate]);

  useEffect(() => {
    if (!isDesktop()) return;
    let disposed = false;
    let stopStatus: (() => void) | undefined;
    let stopScreenshot: (() => void) | undefined;
    void clipboardStatus().then((status) => {
      if (!disposed) setClipboardOn(status.enabled);
    }).catch(() => undefined);
    void screenshotGetSettings().then((settings) => {
      if (!disposed) setScreenshotOn(settings.enabled);
    }).catch(() => undefined);
    const shown = pluginsFor(hostOs);
    for (const plugin of shown) {
      void plugin.status().then((status) => {
        if (!disposed) setPluginOn((current) => ({ ...current, [plugin.id]: status.enabled }));
      }).catch(() => undefined);
    }
    void listen<ClipboardStatus>("clipboard://status", (event) => {
      setClipboardOn(event.payload.enabled);
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stopStatus = unlisten;
    });
    void listen<boolean>("screenshot://enabled", (event) => {
      setScreenshotOn(event.payload);
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stopScreenshot = unlisten;
    });
    const stopPlugins: Array<() => void> = [];
    for (const plugin of pluginsFor(hostOs)) {
      void listen<boolean>(plugin.enabledEvent, (event) => {
        setPluginOn((current) => ({ ...current, [plugin.id]: event.payload }));
      }).then((unlisten) => {
        if (disposed) unlisten();
        else stopPlugins.push(unlisten);
      });
    }
    return () => {
      disposed = true;
      stopStatus?.();
      stopScreenshot?.();
      for (const stop of stopPlugins) stop();
    };
  }, [hostOs]);

  const toolLabel = (name: string, off: boolean) => off ? t("zdx.label.nav.toolOff", { name }) : name;
  const placed = arrangeSidebar([
    ...availablePlugins.map((plugin) => ({
      id: plugin.id,
      order: plugin.order,
      group: plugin.nav.group,
      icon: plugin.nav.icon,
      label: toolLabel(t(plugin.nav.labelKey), pluginOn[plugin.id] === false),
    })),
    ...installedPlugins.filter((plugin) => !availablePlugins.some((item) => item.id === plugin.id)).map((plugin) => ({
      id: plugin.id,
      order: plugin.order,
      group: plugin.navGroup,
      icon: <PluginNavIcon name={plugin.icon} />,
      label: plugin.name,
    })),
  ]);
  const pluginItem = (plugin: (typeof placed.common)[number]) => ({ key: plugin.id, icon: plugin.icon, label: plugin.label });
  const dailyItems = [
    { ...clipboardItem, label: toolLabel(clipboardItem.label, clipboardOn === false) },
    { ...screenshotItem, label: toolLabel(screenshotItem.label, screenshotOn === false) },
    pluginsItem,
    ...placed.common.map(pluginItem),
  ];
  const moreItems = placed.more.map(pluginItem);

  function openNav(key: string) {
    if (key === "clipboard") { navigate("/clipboard"); return; }
    if (key === "screenshot") { navigate("/screenshot"); return; }
    if (key === "plugins") { navigate("/plugins"); return; }
    if (key === "settings") { navigate("/settings"); return; }
    const plugin = installedPlugins.find((item) => item.id === key) ?? plugins.find((item) => item.id === key);
    if (plugin) navigate(plugin.route);
  }

  const settingsItem = { key: "settings", icon: <Settings className="h-4 w-4" />, label: t("zdx.label.nav.settings") };

  return (
    <div className="flex h-full min-h-0 overflow-hidden bg-background">
      <aside
        className="flex h-full shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground"
        style={{ width: collapsed ? 64 : 240, transition: reduceMotion ? "none" : "width 180ms ease" }}
      >
        <nav aria-label={t("zdx.label.nav.tools")} className="flex h-full min-h-0 flex-col">
          <div className={collapsed ? "flex shrink-0 justify-center px-2 pb-2 pt-4" : "flex shrink-0 items-center gap-2.5 px-4 pb-2 pt-4"}>
            <img src="/pixo-icon.png" alt="" className="h-8 w-8 shrink-0 rounded-lg" />
            {collapsed ? null : (
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold leading-tight text-foreground">Pixo</div>
                <div className="truncate text-xs leading-snug text-muted-foreground">{t("zdx.text.app.tagline")}</div>
              </div>
            )}
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overflow-x-hidden px-2">
            <div className={collapsed ? "flex flex-col gap-1" : "flex flex-col gap-1 pt-2"}>
              {collapsed ? null : <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">{t("zdx.label.nav.daily")}</div>}
              {dailyItems.map((item) => (
                <NavButton key={item.key} item={item} active={item.key === selected} collapsed={collapsed} onSelect={() => openNav(item.key)} />
              ))}
            </div>
            {moreItems.length > 0 && (
              <div className={collapsed ? "flex flex-col gap-1" : "flex flex-col gap-1 pt-3"}>
                {collapsed ? <div className="mx-auto my-1 h-px w-6 bg-sidebar-border" /> : <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">{t("zdx.label.nav.more")}</div>}
                {moreItems.map((item) => (
                  <NavButton key={item.key} item={item} active={item.key === selected} collapsed={collapsed} onSelect={() => openNav(item.key)} />
                ))}
              </div>
            )}
          </div>
          <div className="flex shrink-0 flex-col gap-1 border-t border-sidebar-border p-2">
            <NavButton item={settingsItem} active={onSettings} collapsed={collapsed} onSelect={() => openNav("settings")} />
            <Tooltip label={collapsed ? t("zdx.label.nav.expand") : t("zdx.label.nav.collapse")} side="right">
              <button
                type="button"
                aria-label={collapsed ? t("zdx.label.nav.expand") : t("zdx.label.nav.collapse")}
                className={collapsed
                  ? "flex h-8 w-full items-center justify-center rounded-md text-sidebar-foreground outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring"
                  : "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-sidebar-foreground outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring"}
                onClick={() => setCollapsed((value) => !value)}
              >
                <span className="flex h-4 w-4 shrink-0 items-center justify-center"><PanelLeft className="h-4 w-4" /></span>
                {collapsed ? null : <span className="truncate">{t("zdx.label.nav.collapse")}</span>}
              </button>
            </Tooltip>
          </div>
        </nav>
      </aside>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
        <PluginBoundary resetKey={location.pathname} fallback={
          <div className="flex h-full items-center justify-center p-6">
            <Alert tone="error">{t("zdx.text.system.plugin.uiFailed")}</Alert>
          </div>
        }>
          <Outlet />
        </PluginBoundary>
      </main>
      <PermissionPrompt />
      <UpdatePrompt />
      <FirstRun />
    </div>
  );
}
