import { clipboardStatus } from "@/api/clipboard";
import { screenshotGetSettings } from "@/api/screenshot";
import { systemHostOs } from "@/api/system";
import PluginBoundary from "@/components/PluginBoundary";
import AppShell from "@/layout/AppShell";
import ClipboardPage from "@/pages/Clipboard";
import PluginSettings from "@/pages/PluginSettings";
import ScreenshotPage from "@/pages/Screenshot";
import SystemSettingsPage from "@/pages/SystemSettings";
import { useInstalledPlugins } from "@/hooks/useInstalledPlugins";
import InstalledPluginPage from "@/pages/InstalledPlugin";
import { plugins, pluginsFor } from "@/plugins/registry";
import { isDesktop } from "@/utils/desktop";
import { homeForTools } from "@/utils/toolEntry";

function HomeRedirect() {
  const navigate = useNavigate();

  useEffect(() => {
    let alive = true;
    const sshHost = new URLSearchParams(window.location.search).get("sshHost");
    if (sshHost && /^[1-9]\d*$/.test(sshHost)) {
      navigate("/ssh", { replace: true });
      return () => {
        alive = false;
      };
    }
    if (!isDesktop()) {
      navigate("/clipboard", { replace: true });
      return () => {
        alive = false;
      };
    }
    void systemHostOs()
      .then(async (host) => {
        const [clipboard, screenshot] = await Promise.all([
          clipboardStatus(),
          screenshotGetSettings(),
        ]);
        const available = pluginsFor(host);
        const pluginHomes = await Promise.all(available.map(async (plugin) => ({
          platforms: plugin.platforms,
          route: plugin.route,
          order: plugin.order,
          enabled: (await plugin.status()).enabled,
        })));
        if (!alive) return;
        navigate(homeForTools({
          clipboard: clipboard.enabled,
          screenshot: screenshot.enabled,
        }, pluginHomes, host) ?? "/settings", { replace: true });
      })
      .catch(() => {
        if (alive) navigate("/settings", { replace: true });
      });
    return () => {
      alive = false;
    };
  }, [navigate]);

  return <div className="flex h-full items-center justify-center"><Spin /></div>;
}

function GuardedShell() {
  const { t } = useTranslation();
  const location = useLocation();
  return (
    <PluginBoundary resetKey={location.pathname} fallback={
      <div className="flex h-full items-center justify-center p-6">
        <Alert type="error" showIcon message={t("zdx.text.system.plugin.uiFailed")} />
      </div>
    }>
      <AppShell />
    </PluginBoundary>
  );
}

export default function AppRouter() {
  const installed = useInstalledPlugins();
  return (
    <HashRouter>
      <Routes>
        <Route element={<GuardedShell />}>
          <Route index element={<HomeRedirect />} />
          <Route path="/clipboard" element={<ClipboardPage />} />
          <Route path="/screenshot" element={<ScreenshotPage />} />
          <Route path="/plugins" element={<PluginSettings />} />
          {plugins.map((plugin) => <Route key={plugin.id} path={plugin.route} element={<plugin.Page />} />)}
          {installed.filter((plugin) => plugin.route.length > 1).map((plugin) => <Route key={plugin.id} path={plugin.route} element={<InstalledPluginPage plugin={plugin} />} />)}
          <Route path="/clipboard/settings" element={<Navigate to="/clipboard" replace state={{ openSettings: true }} />} />
          <Route path="/settings/:section?" element={<SystemSettingsPage />} />
          <Route path="*" element={<HomeRedirect />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}
