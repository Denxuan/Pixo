import { listen } from "@tauri-apps/api/event";

import { clipboardStatus, takeClipboardMainRequest } from "@/api/clipboard";
import { screenshotGetSettings } from "@/api/screenshot";
import FirstRun from "@/components/FirstRun";
import Launcher from "@/components/Launcher";
import PermissionPrompt from "@/components/PermissionPrompt";
import UpdatePrompt from "@/components/UpdatePrompt";
import type { ClipboardStatus } from "@/types/clipboard";
import Kbd from "@/components/Kbd";
import PluginBoundary from "@/components/PluginBoundary";
import { useInstalledPlugins } from "@/hooks/useInstalledPlugins";
import PluginNavIcon from "@/plugins/navIcon";
import { plugins, pluginsFor } from "@/plugins/registry";
import { useSettingsStore } from "@/stores/settings";
import { isDesktop } from "@/utils/desktop";
import { arrangeSidebar } from "@/utils/navPlace";
import { useHostOs } from "@/hooks/useHostOs";
import { formatShortcut, isApplePlatform } from "@/utils/shortcut";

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

function SearchLaunch({ collapsed, onOpen }: { collapsed: boolean; onOpen: () => void }) {
  const { t } = useTranslation();
  const shortcut = useSettingsStore((state) => state.launcherShortcut);
  const label = t("zdx.label.launcher.open");
  const keys = formatShortcut(shortcut, isApplePlatform());

  if (collapsed) {
    return (
      <div className="flex justify-center px-2 pb-2">
        <Tooltip title={`${label} ${keys}`} placement="right">
          <Button type="text" aria-label={label} icon={<SearchOutlined />} onClick={onOpen} />
        </Tooltip>
      </div>
    );
  }

  return (
    <button type="button" className="pixo-search mx-3 mb-2 flex h-8 cursor-pointer items-center gap-2 rounded-lg border-0 px-2.5 text-left" onClick={onOpen} aria-label={label}>
      <SearchOutlined aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-[13px]">{label}</span>
      <Kbd label={keys}>{keys}</Kbd>
    </button>
  );
}

export default function AppShell() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { token } = antdTheme.useToken();
  const [collapsed, setCollapsed] = useState(false);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [launcherYield, setLauncherYield] = useState(false);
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
  const clipboardItem = { key: "clipboard", icon: <HistoryOutlined />, label: t("zdx.label.nav.clipboard") };
  const screenshotItem = { key: "screenshot", icon: <ScissorOutlined />, label: t("zdx.label.nav.screenshot") };
  const pluginsItem = { key: "plugins", icon: <AppstoreOutlined />, label: t("zdx.label.nav.plugins") };
  const availablePlugins = pluginsFor(hostOs);
  const launcherPlugins = useMemo(
    () => pluginsFor(hostOs).map((plugin) => ({ plugin, enabled: pluginOn[plugin.id] ?? null })),
    [hostOs, pluginOn],
  );

  useEffect(() => {
    if (!isDesktop()) return;
    let stop: (() => void) | undefined;
    let stopLauncher: (() => void) | undefined;
    let disposed = false;
    const open = (request: { path: string; enable: boolean; hostId?: number | null }) => {
      const hostId = typeof request.hostId === "number" ? request.hostId : null;
      const target = mainWindowTarget(request.path);
      const state = request.enable || hostId || target.openSettings ? { enable: request.enable, hostId, openSettings: target.openSettings } : null;
      navigate(target.path, { state });
    };
    void listen<boolean>("launcher://toggle", (event) => {
      setLauncherOpen((open) => {
        const next = !open;
        setLauncherYield(next && event.payload === true);
        return next;
      });
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stopLauncher = unlisten;
    });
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
      stopLauncher?.();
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

  return (
    <Layout className="h-full overflow-hidden" style={{ height: "100%" }}>
      <Layout.Sider
        theme="light"
        collapsible
        collapsed={collapsed}
        onCollapse={setCollapsed}
        width={216}
        collapsedWidth={64}
        trigger={null}
        style={{ height: "100%", borderInlineEnd: `1px solid ${token.colorBorder}`, transition: reduceMotion ? "none" : undefined }}
      >
        <nav aria-label={t("zdx.label.nav.tools")} className="flex h-full flex-col">
          <div className={collapsed ? "flex shrink-0 justify-center px-0 pb-4 pt-5" : "flex shrink-0 items-center gap-2.5 px-5 pb-4 pt-5"}>
            <img src="/pixo-icon.png" alt="" className="h-8 w-8 shrink-0 rounded-lg" />
            {!collapsed && (
              <div className="min-w-0">
                <div className="truncate text-[15px] font-semibold leading-tight" style={{ color: token.colorText }}>Pixo</div>
                <div className="truncate text-xs leading-snug" style={{ color: token.colorTextTertiary }}>{t("zdx.text.app.tagline")}</div>
              </div>
            )}
          </div>
          <SearchLaunch collapsed={collapsed} onOpen={() => { setLauncherYield(false); setLauncherOpen(true); }} />
          <Menu
            mode="inline"
            inlineCollapsed={collapsed}
            selectedKeys={selected ? [selected] : []}
            className="pixo-nav min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
            style={{ borderInlineEnd: 0, background: "transparent" }}
            onClick={({ key }) => {
              if (key === "clipboard") navigate("/clipboard");
              if (key === "screenshot") navigate("/screenshot");
              if (key === "plugins") navigate("/plugins");
              const plugin = installedPlugins.find((item) => item.id === key) ?? plugins.find((item) => item.id === key);
              if (plugin) navigate(plugin.route);
            }}
            items={collapsed ? [...dailyItems, ...moreItems] : [
              { type: "group", label: t("zdx.label.nav.daily"), children: dailyItems },
              ...(moreItems.length > 0 ? [{ type: "group" as const, label: t("zdx.label.nav.more"), children: moreItems }] : []),
            ]}
          />
          <div className="shrink-0 pb-3">
            <Menu
              mode="inline"
              inlineCollapsed={collapsed}
              selectedKeys={onSettings ? ["settings"] : []}
              className="pixo-nav"
              style={{ borderInlineEnd: 0, background: "transparent" }}
              onClick={({ key }) => {
                if (key === "settings") navigate("/settings");
              }}
              items={[
                { key: "settings", icon: <SettingOutlined />, label: t("zdx.label.nav.settings") },
              ]}
            />
            <div className={collapsed ? "flex justify-center pt-1" : "flex px-3 pt-1"}>
              <Tooltip title={collapsed ? t("zdx.label.nav.expand") : t("zdx.label.nav.collapse")} placement="right">
                <Button
                  type="text"
                  aria-label={collapsed ? t("zdx.label.nav.expand") : t("zdx.label.nav.collapse")}
                  icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
                  onClick={() => setCollapsed((value) => !value)}
                  style={{ color: token.colorTextSecondary }}
                />
              </Tooltip>
            </div>
          </div>
        </nav>
      </Layout.Sider>
      <Layout.Content className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" style={{ background: token.colorBgContainer }}>
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <PluginBoundary resetKey={location.pathname} fallback={
            <div className="flex h-full items-center justify-center p-6">
              <Alert type="error" showIcon message={t("zdx.text.system.plugin.uiFailed")} />
            </div>
          }>
            <Outlet />
          </PluginBoundary>
        </main>
      </Layout.Content>
      <Launcher
        open={launcherOpen}
        clipboardOn={clipboardOn}
        screenshotOn={screenshotOn}
        plugins={launcherPlugins}
        yieldPaste={launcherYield}
        onClose={() => { setLauncherYield(false); setLauncherOpen(false); }}
      />
      <PermissionPrompt />
      <UpdatePrompt />
      <FirstRun />
    </Layout>
  );
}
