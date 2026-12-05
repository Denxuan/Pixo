import { clipboardStatus } from "@/api/clipboard";
import { dockerStatus } from "@/api/docker";
import { brewStatus } from "@/api/brew";
import { screenshotGetSettings } from "@/api/screenshot";
import { sshStatus } from "@/api/ssh";
import { systemHostOs } from "@/api/system";
import AppShell from "@/layout/AppShell";
import BrewPage from "@/pages/Brew";
import ClipboardPage from "@/pages/Clipboard";
import DockerPage from "@/pages/Docker";
import ScreenshotPage from "@/pages/Screenshot";
import SshPage from "@/pages/Ssh";
import SystemSettingsPage from "@/pages/SystemSettings";
import { isDesktop } from "@/utils/desktop";
import { homeForTools } from "@/utils/toolEntry";

function HomeRedirect() {
  const navigate = useNavigate();

  useEffect(() => {
    let alive = true;
    if (!isDesktop()) {
      navigate("/clipboard", { replace: true });
      return () => {
        alive = false;
      };
    }
    void systemHostOs()
      .then(async (host) => {
        const [clipboard, screenshot, ssh, docker] = await Promise.all([
          clipboardStatus(),
          screenshotGetSettings(),
          sshStatus(),
          dockerStatus(),
        ]);
        const brew = host === "macos" ? await brewStatus().catch(() => ({ enabled: false })) : null;
        if (!alive) return;
        navigate(homeForTools({
          clipboard: clipboard.enabled,
          screenshot: screenshot.enabled,
          ssh: ssh.enabled,
          docker: docker.enabled,
          brew: host === "macos" ? (brew?.enabled ?? false) : null,
        }, host) ?? "/settings", { replace: true });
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

export default function AppRouter() {
  return (
    <HashRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<HomeRedirect />} />
          <Route path="/clipboard" element={<ClipboardPage />} />
          <Route path="/screenshot" element={<ScreenshotPage />} />
          <Route path="/ssh" element={<SshPage />} />
          <Route path="/docker" element={<DockerPage />} />
          <Route path="/brew" element={<BrewPage />} />
          <Route path="/clipboard/settings" element={<Navigate to="/clipboard" replace state={{ openSettings: true }} />} />
          <Route path="/settings/:section?" element={<SystemSettingsPage />} />
          <Route path="*" element={<HomeRedirect />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}
