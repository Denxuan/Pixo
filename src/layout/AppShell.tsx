import { useDevelopmentPlugins } from "@/hooks/useDevelopmentPlugins";
import { activeTool } from "@/utils/workspace";
import { useToolPresence } from "@/hooks/useToolPresence";
import { ToolSwitcher } from "@/layout/WorkspaceNav";
import { useWorkspaceTools } from "@/hooks/useWorkspaceTools";
import HomePage from "@/pages/Home";
import { setPaletteShortcut } from "@/api/system";
import { useSettingsStore } from "@/stores/settings";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { takeClipboardMainRequest } from "@/api/clipboard";
import FirstRun from "@/components/FirstRun";
import { PageChromeContext, type PageChromeValue } from "@/components/PageChrome";
import PermissionPrompt from "@/components/PermissionPrompt";
import UpdatePrompt from "@/components/UpdatePrompt";
import PluginBoundary from "@/components/PluginBoundary";
import KeepAlive from "@/layout/KeepAlive";
import { isDesktop } from "@/utils/desktop";
import { useHostOs } from "@/hooks/useHostOs";

function showsAppChrome() {
  if (!isDesktop()) return true;
  try {
    return getCurrentWindow().label === "main";
  } catch {
    return true;
  }
}

function macHost(hostOs: string | null) {
  if (hostOs === "macos") return true;
  if (hostOs) return false;
  return /Mac/i.test(navigator.userAgent);
}

function mainWindowTarget(path: string) {
  const clean = path.split("?")[0];
  if (clean === "/settings/clipboard" || clean === "/clipboard/settings") return { path: "/clipboard", openSettings: true };
  if (clean === "/settings/screenshot") return { path: "/screenshot", openSettings: true };
  if (clean === "/settings/plugins" || clean === "/plugins") return { path: "/plugins", openSettings: false };
  if (clean === "/settings" || clean === "/settings/data") return { path: clean, openSettings: false };
  if (/^\/settings\/[a-z0-9-]+$/.test(clean)) return { path: `/${clean.slice("/settings/".length)}`, openSettings: true };
  if (/^\/[a-z0-9-]+$/.test(clean)) return { path: clean, openSettings: false };
  return { path: "/", openSettings: false };
}

export default function AppShell() {
  useDevelopmentPlugins();
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { token } = antdTheme.useToken();
  const [pageChrome, setPageChrome] = useState<PageChromeValue | null>(null);
  const [extraHost, setExtraHost] = useState<HTMLElement | null>(null);
  const hostOs = useHostOs();
  const presence = useToolPresence();
  const { plugins: installedPlugins } = presence;
  useEffect(() => {
    if (!isDesktop() || !showsAppChrome()) return;
    for (const plugin of installedPlugins) {
      if (!plugin.ready || (!plugin.workspace && localStorage.getItem(`pixo.plugin.autoload.${plugin.id}`) !== "1")) continue;
      void import("@/plugins/surface").then(({ loadPluginSurface }) =>
        loadPluginSurface(plugin, { navigate, i18n, t: (key, options) => t(key, options ?? {}) }),
      );
    }
  }, [installedPlugins, navigate, i18n, t]);
  const macos = macHost(hostOs);
  const home = location.pathname === "/";
  const chromeValue = useMemo(() => ({ setChrome: setPageChrome, extraHost }), [extraHost]);

  const goHome = useCallback(() => {
    if (location.pathname !== "/") navigate("/");
  }, [location.pathname, navigate]);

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

  const [palette, setPalette] = useState(false);
  const [shortcutError, setShortcutError] = useState(false);
  useEffect(() => {
    if (!isDesktop() || !showsAppChrome()) return;
    let disposed = false;
    const listener = listen("palette://open", () => {
      setPalette(true);
      document.getElementById("palette-search")?.focus();
    });
    void listener.then(async () => {
      if (!disposed && useSettingsStore.getState().paletteShortcut) await setPaletteShortcut(true);
    }).catch(() => {
      if (disposed) return;
      useSettingsStore.getState().setPaletteShortcut(false);
      setShortcutError(true);
    });
    return () => {
      disposed = true;
      void listener.then(stop => stop(), () => undefined);
    };
  }, []);
  const tools = useWorkspaceTools(presence);
  useEffect(() => {
    const timers = new Map<HTMLElement, number>();
    function onScroll(event: Event) {
      const node = event.target;
      if (!(node instanceof HTMLElement) || node.classList.contains("xterm-viewport")) return;
      node.classList.add("pixo-scrolling");
      window.clearTimeout(timers.get(node));
      timers.set(node, window.setTimeout(() => {
        node.classList.remove("pixo-scrolling");
        timers.delete(node);
      }, 750));
    }
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("scroll", onScroll, true);
      timers.forEach((timer, node) => {
        window.clearTimeout(timer);
        node.classList.remove("pixo-scrolling");
      });
    };
  }, []);
  const shortcut = macos ? "⌘" : "Ctrl+";
  const nav = { tools, shortcut, updates: presence.pluginUpdateCount };

  useEffect(() => {
    if (!showsAppChrome()) return;
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.shiftKey) return;
      if (macos ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return;
      if (event.target instanceof Element && event.target.closest('[role="dialog"], .xterm')) return;
      const key = event.key.toLowerCase();
      if (palette) return;
      const route = /^[1-9]$/.test(key) ? tools[Number(key) - 1]?.route : undefined;
      if (key === "k") setPalette(true);
      else if (key === "[") goHome();
      else if (key === ",") navigate("/settings");
      else if (route) navigate(route);
      else if (key === "f" && home) document.getElementById("home-search")?.focus();
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goHome, home, macos, navigate, palette, tools]);

  const chrome = showsAppChrome();
  const installedTitle = activeTool(installedPlugins, location.pathname)?.name;
  const fallbackTitle = home
    ? "Pixo"
    : location.pathname.startsWith("/settings")
      ? t("zdx.label.system.title")
      : location.pathname.startsWith("/clipboard")
        ? t("zdx.label.clipboard.title")
        : location.pathname.startsWith("/screenshot")
          ? t("zdx.label.screenshot.title")
          : location.pathname === "/plugins"
            ? t("zdx.label.nav.plugins")
            : installedTitle ?? "Pixo";
  const toolbarTitle = pageChrome?.title ?? fallbackTitle;


  return (
    <PageChromeContext.Provider value={chromeValue}>
    <Layout className="h-full overflow-hidden" style={{ height: "100%", background: "transparent" }}>
      <Layout.Content className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" style={{ background: home ? "color-mix(in srgb, " + token.colorBgContainer + " 58%, " + token.colorBgLayout + ")" : token.colorBgLayout }}>
        {chrome && (
          <header aria-label={t("zdx.label.nav.toolbar")} data-tauri-drag-region
            className="relative flex h-[48px] shrink-0 items-center gap-1 pr-4"
            style={{ paddingLeft: macos ? 86 : 16, borderBottom: home ? undefined : "1px solid " + token.colorBorderSecondary }}>
            {!home && <>
              <Tooltip title={t("zdx.label.nav.backToTools") + "  " + shortcut + "["}>
                <Button type="text" aria-label={t("zdx.label.nav.home")} icon={<ArrowLeftOutlined />} onClick={goHome} />
              </Tooltip>
              <ToolSwitcher {...nav} title={toolbarTitle} search={() => setPalette(true)} />
            </>}
            <div className="h-full min-w-4 flex-1" data-tauri-drag-region />
            <div ref={setExtraHost} className="relative z-1 flex min-w-0 overflow-x-auto items-center gap-2" />
            {home ? <>
              <Tooltip title={t("zdx.label.nav.plugins")}>
                <Button type="text" aria-label={t("zdx.label.nav.plugins")}
                  icon={<Badge dot={presence.pluginUpdateCount > 0}><AppstoreOutlined /></Badge>} onClick={() => navigate("/plugins")} />
              </Tooltip>
              <Tooltip title={t("zdx.label.nav.settings") + "  " + shortcut + ","}>
                <Button type="text" aria-label={t("zdx.label.nav.settings")} icon={<SettingOutlined />} onClick={() => navigate("/settings")} />
              </Tooltip>
            </> : (
              <Tooltip title={t("zdx.label.home.search") + "  " + shortcut + "K"}>
                <Button type="text" aria-label={t("zdx.label.home.quickSearch")} icon={<SearchOutlined />} onClick={() => setPalette(true)} />
              </Tooltip>
            )}
          </header>
        )}
          <main className="flex min-w-0 min-h-0 flex-1 flex-col overflow-hidden">
            <PluginBoundary resetKey="main" fallback={
              <div className="flex h-full items-center justify-center p-6">
                <Alert type="error" showIcon message={t("zdx.text.system.plugin.uiFailed")} />
              </div>
            }>
              <KeepAlive presence={presence} />
            </PluginBoundary>
          </main>
        {shortcutError && <Alert closable onClose={() => setShortcutError(false)} type="warning" message={t("zdx.text.system.paletteFailed")} />}
        <Modal open={palette} destroyOnHidden footer={null} width={680} title={t("zdx.label.home.palette")}
          onCancel={() => setPalette(false)} afterOpenChange={open => { if (open) document.getElementById("palette-search")?.focus(); }}>
          <HomePage presence={presence} onDismiss={() => setPalette(false)} />
        </Modal>
      </Layout.Content>
      {chrome && <PermissionPrompt />}
      {chrome && <UpdatePrompt />}
      {chrome && <FirstRun />}
    </Layout>
    </PageChromeContext.Provider>
  );
}
