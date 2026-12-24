import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { takeClipboardMainRequest } from "@/api/clipboard";
import FirstRun from "@/components/FirstRun";
import { PageChromeContext, type PageChromeValue } from "@/components/PageChrome";
import PermissionPrompt from "@/components/PermissionPrompt";
import UpdatePrompt from "@/components/UpdatePrompt";
import PluginBoundary from "@/components/PluginBoundary";
import { useInstalledPlugins } from "@/hooks/useInstalledPlugins";
import KeepAlive from "@/layout/KeepAlive";
import { plugins } from "@/plugins/registry";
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
  const plugin = plugins.find((item) => clean === item.route || clean === `/settings/${item.id}`);
  if (plugin) return { path: plugin.route, openSettings: clean.startsWith("/settings/") };
  if (clean === "/settings/clipboard" || clean === "/clipboard/settings") return { path: "/clipboard", openSettings: true };
  if (clean === "/settings/screenshot") return { path: "/screenshot", openSettings: true };
  if (clean === "/settings/plugins" || clean === "/plugins") return { path: "/plugins", openSettings: false };
  if (clean === "/settings" || clean === "/settings/data") return { path: clean, openSettings: false };
  if (/^\/settings\/[a-z0-9-]+$/.test(clean)) return { path: `/${clean.slice("/settings/".length)}`, openSettings: true };
  if (/^\/[a-z0-9-]+$/.test(clean)) return { path: clean, openSettings: false };
  return { path: "/", openSettings: false };
}

export default function AppShell() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { token } = antdTheme.useToken();
  const [pageChrome, setPageChrome] = useState<PageChromeValue | null>(null);
  const [extraHost, setExtraHost] = useState<HTMLElement | null>(null);
  const hostOs = useHostOs();
  const { plugins: installedPlugins } = useInstalledPlugins();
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

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key === "[") {
        event.preventDefault();
        goHome();
        return;
      }
      if (event.key !== "f" && event.key !== "F") return;
      event.preventDefault();
      if (location.pathname === "/") {
        document.getElementById("home-search")?.focus();
        return;
      }
      navigate("/", { state: { focusSearch: true } });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goHome, location.pathname, navigate]);

  const chrome = showsAppChrome();
  const installedTitle = installedPlugins.find((plugin) => plugin.route.length > 1 && location.pathname.startsWith(plugin.route))?.name;
  const builtinPlugin = plugins.find((plugin) => location.pathname.startsWith(plugin.route));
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
            : installedTitle ?? (builtinPlugin ? t(builtinPlugin.nav.labelKey) : "Pixo");
  const toolbarTitle = pageChrome?.title ?? fallbackTitle;
  const toolbarHint = typeof pageChrome?.description === "string" ? pageChrome.description : undefined;

  return (
    <PageChromeContext.Provider value={chromeValue}>
    <Layout className="h-full overflow-hidden" style={{ height: "100%", background: "transparent" }}>
      <Layout.Content className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" style={{ background: token.colorBgLayout }}>
        {chrome && (
          <header aria-label={t("zdx.label.nav.toolbar")} className="pixo-toolbar relative flex h-[52px] shrink-0 items-center gap-2 px-6" style={{ borderBottom: `1px solid ${token.colorBorderSecondary}`, paddingLeft: macos ? 90 : 24, paddingRight: 24 }}>
            {!home && (
              <Button
                type="text"
                icon={<AppstoreOutlined />}
                aria-label={t("zdx.label.nav.backToTools")}
                onClick={goHome}
              >
                {t("zdx.label.home.title")}
              </Button>
            )}
            <div className="flex min-w-0 flex-1 items-center gap-2" data-tauri-drag-region>
              <Typography.Title level={5} title={toolbarHint} data-tauri-drag-region style={{ margin: 0, fontSize: 13, lineHeight: "20px", fontWeight: home ? 500 : 600 }} ellipsis>{toolbarTitle}</Typography.Title>
            </div>
            <div ref={setExtraHost} className="relative z-1 flex shrink-0 items-center gap-2" />
          </header>
        )}
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <PluginBoundary resetKey="main" fallback={
            <div className="flex h-full items-center justify-center p-6">
              <Alert type="error" showIcon message={t("zdx.text.system.plugin.uiFailed")} />
            </div>
          }>
            <KeepAlive />
          </PluginBoundary>
        </main>
      </Layout.Content>
      {chrome && <PermissionPrompt />}
      {chrome && <UpdatePrompt />}
      {chrome && <FirstRun />}
    </Layout>
    </PageChromeContext.Provider>
  );
}
