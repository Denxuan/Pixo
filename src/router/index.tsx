import { clipboardStatus } from "@/api/clipboard";
import { dockerStatus } from "@/api/docker";
import { screenshotGetSettings } from "@/api/screenshot";
import { sshStatus } from "@/api/ssh";
import AppShell from "@/layout/AppShell";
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
    void Promise.all([clipboardStatus(), screenshotGetSettings(), sshStatus(), dockerStatus()])
      .then(([clipboard, screenshot, ssh, docker]) => {
        if (!alive) return;
        navigate(homeForTools({
          clipboard: clipboard.enabled,
          screenshot: screenshot.enabled,
          ssh: ssh.enabled,
          docker: docker.enabled,
        }) ?? "/settings", { replace: true });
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
          <Route path="/clipboard/settings" element={<Navigate to="/settings/clipboard" replace />} />
          <Route path="/settings/:section?" element={<SystemSettingsPage />} />
          <Route path="*" element={<HomeRedirect />} />
        </Route>
      </Routes>
    </HashRouter>
  );
}
