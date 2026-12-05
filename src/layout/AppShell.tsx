import { listen } from "@tauri-apps/api/event";

import { clipboardStatus, takeClipboardMainRequest } from "@/api/clipboard";
import { brewStatus } from "@/api/brew";
import { dockerStatus } from "@/api/docker";
import { screenshotGetSettings } from "@/api/screenshot";
import { sshStatus } from "@/api/ssh";
import FirstRun from "@/components/FirstRun";
import Launcher from "@/components/Launcher";
import PermissionPrompt from "@/components/PermissionPrompt";
import UpdatePrompt from "@/components/UpdatePrompt";
import type { ClipboardStatus } from "@/types/clipboard";
import Kbd from "@/components/Kbd";
import { useSettingsStore } from "@/stores/settings";
import { isDesktop } from "@/utils/desktop";
import { useHostOs } from "@/hooks/useHostOs";
import { formatShortcut, isApplePlatform } from "@/utils/shortcut";

const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
const subscribeMotion = (onChange: () => void) => {
  motionQuery.addEventListener("change", onChange);
  return () => motionQuery.removeEventListener("change", onChange);
};

function mainWindowTarget(path: string) {
  const clean = path.split("?")[0];
  if (clean === "/settings/clipboard" || clean === "/clipboard/settings") return { path: "/clipboard", openSettings: true };
  if (clean === "/settings/screenshot") return { path: "/screenshot", openSettings: true };
  if (clean === "/settings/ssh") return { path: "/ssh", openSettings: true };
  if (clean === "/settings/docker") return { path: "/docker", openSettings: true };
  if (clean === "/settings/brew") return { path: "/brew", openSettings: true };
  if (clean === "/settings" || clean === "/settings/data") return { path: clean, openSettings: false };
  if (clean === "/clipboard" || clean === "/screenshot" || clean === "/ssh" || clean === "/docker" || clean === "/brew") return { path: clean, openSettings: false };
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
  const [sshOn, setSshOn] = useState<boolean | null>(null);
  const [dockerOn, setDockerOn] = useState<boolean | null>(null);
  const [brewOn, setBrewOn] = useState<boolean | null>(null);
  const hostOs = useHostOs();
  const reduceMotion = useSyncExternalStore(subscribeMotion, () => motionQuery.matches);
  const onSettings = location.pathname.startsWith("/settings");
  const selected = location.pathname.startsWith("/screenshot")
    ? "screenshot"
    : location.pathname.startsWith("/ssh")
      ? "ssh"
      : location.pathname.startsWith("/docker")
        ? "docker"
        : location.pathname.startsWith("/brew")
          ? "brew"
          : location.pathname.startsWith("/clipboard")
        ? "clipboard"
        : "";
  const clipboardItem = { key: "clipboard", icon: <HistoryOutlined />, label: t("zdx.label.nav.clipboard") };
  const screenshotItem = { key: "screenshot", icon: <ScissorOutlined />, label: t("zdx.label.nav.screenshot") };
  const sshItem = { key: "ssh", icon: <CloudServerOutlined />, label: t("zdx.label.nav.ssh") };
  const dockerItem = { key: "docker", icon: <DockerOutlined />, label: t("zdx.label.nav.docker") };
  const brewItem = { key: "brew", icon: <CoffeeOutlined />, label: t("zdx.label.nav.brew") };
  const showBrew = hostOs === "macos";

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
    void sshStatus().then((status) => {
      if (!disposed) setSshOn(status.enabled);
    }).catch(() => undefined);
    void dockerStatus().then((status) => {
      if (!disposed) setDockerOn(status.enabled);
    }).catch(() => undefined);
    if (hostOs === "macos") {
      void brewStatus().then((status) => {
        if (!disposed) setBrewOn(status.enabled);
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
    let stopSsh: (() => void) | undefined;
    void listen<boolean>("ssh://enabled", (event) => {
      setSshOn(event.payload);
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stopSsh = unlisten;
    });
    let stopDocker: (() => void) | undefined;
    void listen<boolean>("docker://enabled", (event) => {
      setDockerOn(event.payload);
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stopDocker = unlisten;
    });
    let stopBrew: (() => void) | undefined;
    if (hostOs === "macos") {
      void listen<boolean>("brew://enabled", (event) => {
        setBrewOn(event.payload);
      }).then((unlisten) => {
        if (disposed) unlisten();
        else stopBrew = unlisten;
      });
    }
    return () => {
      disposed = true;
      stopStatus?.();
      stopScreenshot?.();
      stopSsh?.();
      stopDocker?.();
      stopBrew?.();
    };
  }, [hostOs]);

  const toolLabel = (name: string, off: boolean) => off ? t("zdx.label.nav.toolOff", { name }) : name;
  const dailyItems = [
    { ...clipboardItem, label: toolLabel(clipboardItem.label, clipboardOn === false) },
    { ...screenshotItem, label: toolLabel(screenshotItem.label, screenshotOn === false) },
  ];
  const moreItems = [
    { ...sshItem, label: toolLabel(sshItem.label, sshOn === false) },
    { ...dockerItem, label: toolLabel(dockerItem.label, dockerOn === false) },
    ...(showBrew ? [{ ...brewItem, label: toolLabel(brewItem.label, brewOn === false) }] : []),
  ];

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
              if (key === "ssh") navigate("/ssh");
              if (key === "docker") navigate("/docker");
              if (key === "brew") navigate("/brew");
            }}
            items={collapsed ? [...dailyItems, ...moreItems] : [
              { type: "group", label: t("zdx.label.nav.daily"), children: dailyItems },
              { type: "group", label: t("zdx.label.nav.more"), children: moreItems },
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
          <Outlet />
        </main>
      </Layout.Content>
      <Launcher
        open={launcherOpen}
        clipboardOn={clipboardOn}
        screenshotOn={screenshotOn}
        sshOn={sshOn}
        dockerOn={dockerOn}
        brewOn={hostOs === "macos" ? brewOn : false}
        yieldPaste={launcherYield}
        onClose={() => { setLauncherYield(false); setLauncherOpen(false); }}
      />
      <PermissionPrompt />
      <UpdatePrompt />
      <FirstRun />
    </Layout>
  );
}
