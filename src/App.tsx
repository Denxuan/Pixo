import { AppIconContext } from "@/hooks/useAppIcon";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { setAppIcon, setBackground, setTrayIcon, systemHostOs } from "@/api/system";

import BootScreen from "@/components/BootScreen";
import { useSharedSettings } from "@/hooks/useSharedSettings";
import { materialIsTranslucent, useWindowMaterial } from "@/hooks/useWindowMaterial";
import { useSettingsStore } from "@/stores/settings";
import { isTrayIcon } from "@/components/icons/TrayMark";
import { isDesktop } from "@/utils/desktop";
import { accentColor, ILLUSTRATION, illustrationConfig, illustrationPalette, isDarkTheme, SHELL_BACKGROUND } from "@/utils/theme";

const ClipboardPanel = lazy(() => import("@/pages/ClipboardPanel"));
const ScreenshotOverlay = lazy(() => import("@/pages/ScreenshotOverlay"));
const ScreenshotPin = lazy(() => import("@/pages/ScreenshotPin"));
const ScreenshotCamera = lazy(() => import("@/pages/ScreenshotCamera"));
const ScreenshotRecorder = lazy(() => import("@/pages/ScreenshotRecorder"));
const ScreenshotDelay = lazy(() => import("@/pages/ScreenshotDelay"));
const ScreenshotScrollHud = lazy(() => import("@/pages/ScreenshotScrollHud"));
const AppRouter = lazy(() => import("@/router"));

const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
const subscribe = (onChange: () => void) => {
  colorScheme.addEventListener("change", onChange);
  return () => colorScheme.removeEventListener("change", onChange);
};

function useSurface(): "app" | "panel" | "overlay" | "pin" | "recorder" | "camera" | "scroll" | "delay" {
  if (!isDesktop()) {
    const view = new URLSearchParams(window.location.search).get("view");
    if (view === "panel") return "panel";
    return "app";
  }
  try {
    const label = getCurrentWindow().label;
    if (label === "clipboard-panel") return "panel";
    if (label === "screenshot-recorder") return "recorder";
    if (label === "screenshot-delay") return "delay";
    if (label === "screenshot-camera") return "camera";
    if (label === "screenshot-scroll") return "scroll";
    if (label.startsWith("screenshot-overlay-")) return "overlay";
    if (label.startsWith("screenshot-pin-")) return "pin";
  } catch {
    return "app";
  }
  return "app";
}

function themeProps(illustrated: boolean, dark: boolean) {
  const algorithm = dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm;
  if (!illustrated) return { button: { autoInsertSpace: false }, theme: { algorithm } };
  const skin = illustrationConfig(dark);
  return { ...skin, theme: { ...skin.theme, algorithm } };
}

function IllustrationVars({ active, canvas, dark, translucent }: { active: boolean; canvas: boolean; dark: boolean; translucent: boolean }) {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const names = ["--pixo-ink", "--pixo-muted", "--pixo-line", "--pixo-radius", "--pixo-radius-lg", "--pixo-paper", "--pixo-primary", "--pixo-sider", "--pixo-border", "--pixo-hover", "--pixo-shadow", "--pixo-shadow-sm"];
    if (!active) {
      for (const name of names) root.style.removeProperty(name);
      root.style.removeProperty("background");
      root.style.removeProperty("color-scheme");
      return;
    }
    const palette = illustrationPalette(dark);
    root.style.setProperty("--pixo-ink", palette.ink);
    root.style.setProperty("--pixo-muted", palette.muted);
    root.style.setProperty("--pixo-line", `${ILLUSTRATION.line}px`);
    root.style.setProperty("--pixo-radius", `${ILLUSTRATION.radius}px`);
    root.style.setProperty("--pixo-radius-lg", `${ILLUSTRATION.radiusLG}px`);
    root.style.setProperty("--pixo-paper", palette.container);
    root.style.setProperty("--pixo-primary", accentColor(dark));
    root.style.setProperty("--pixo-sider", palette.sider);
    root.style.setProperty("--pixo-border", palette.stroke);
    root.style.setProperty("--pixo-hover", palette.hoverBg);
    root.style.setProperty("--pixo-shadow", `${ILLUSTRATION.shadow}px`);
    root.style.setProperty("--pixo-shadow-sm", `${ILLUSTRATION.shadowSm}px`);
    if (canvas) root.style.background = translucent ? "transparent" : palette.paper;
    else root.style.removeProperty("background");
    root.style.colorScheme = dark ? "dark" : "light";
  }, [active, canvas, dark, translucent]);
  return null;
}

function ScrollbarTone() {
  const { token } = antdTheme.useToken();
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--pixo-scrollbar", token.colorTextTertiary);
    root.style.setProperty("--pixo-scrollbar-hover", token.colorTextSecondary);
  }, [token.colorTextSecondary, token.colorTextTertiary]);
  return null;
}

function useSettingsHydrated() {
  return useSyncExternalStore(
    (onChange) => useSettingsStore.persist.onFinishHydration(onChange),
    () => useSettingsStore.persist.hasHydrated(),
    () => true,
  );
}

export default function App() {
  const mode = useSettingsStore((state) => state.mode);
  const systemDark = useSyncExternalStore(subscribe, () => colorScheme.matches);
  const surface = useSurface();
  const appWindow = surface === "app";
  const hydrated = useSettingsHydrated();
  useSharedSettings(appWindow);
  const dark = surface === "overlay" || surface === "pin" || surface === "delay" || isDarkTheme(mode, systemDark);
  const appIcon = dark ? "/pixo-icon.png" : "/pixo-icon-light.png";
  useEffect(() => {
    if (!appWindow || !hydrated) return;
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (favicon) favicon.href = appIcon;
    if (isDesktop()) {
      void setAppIcon(dark).catch((error) => console.error("Failed to apply app icon", error));
    }
  }, [appIcon, appWindow, dark, hydrated]);

  const material = useWindowMaterial(appWindow);
  const translucent = appWindow && materialIsTranslucent(material);

  useEffect(() => {
    if (!isDesktop() || !appWindow || !hydrated) return;
    void setBackground(useSettingsStore.getState().background).catch((error) => {
      console.error("Failed to apply background mode", error);
      useSettingsStore.getState().setBackground(false);
    });
    const trayIcon = useSettingsStore.getState().trayIcon;
    void setTrayIcon(isTrayIcon(trayIcon) ? trayIcon : "board").catch((error) => {
      console.error("Failed to apply taskbar icon", error);
    });
  }, [appWindow, hydrated]);

  useEffect(() => {
    if (!isDesktop() || !appWindow || !hydrated) return;
    const current = getCurrentWindow();
    void current.setTheme(mode === "system" ? null : dark ? "dark" : "light").catch(() => undefined);
    void current.setBackgroundColor(translucent ? "#00000000" : dark ? SHELL_BACKGROUND.dark : SHELL_BACKGROUND.light).catch(() => undefined);
  }, [appWindow, dark, hydrated, mode, translucent]);

  useEffect(() => {
    if (!isDesktop() || !appWindow) return;
    void systemHostOs().then((os) => {
      document.documentElement.dataset.platform = os;
    }).catch(() => undefined);
  }, [appWindow]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const mount = document.getElementById("root");
    root.dataset.material = appWindow ? material : "opaque";
    if (!appWindow) return;
    const canvas = dark ? SHELL_BACKGROUND.dark : SHELL_BACKGROUND.light;
    const paint = translucent ? "transparent" : canvas;
    root.style.background = paint;
    document.body.style.background = paint;
    if (mount) mount.style.background = paint;
  }, [appWindow, dark, material, translucent]);

  const illustrated = appWindow || surface === "panel";
  const provider = themeProps(illustrated, dark);

  useEffect(() => {
    const props = themeProps(illustrated, dark);
    ConfigProvider.config({
      holderRender: (children) => <ConfigProvider {...props}>{children}</ConfigProvider>,
      theme: props.theme,
    });
  }, [dark, illustrated]);

  return (
    <ConfigProvider {...provider}>
      <IllustrationVars active={illustrated} canvas={appWindow} dark={dark} translucent={translucent} />
      <ScrollbarTone />
        <div className={dark ? "dark h-full overflow-hidden" : "h-full overflow-hidden"} style={{ colorScheme: dark ? "dark" : "light", background: surface === "panel" || surface === "recorder" || surface === "camera" || surface === "overlay" || surface === "pin" || surface === "delay" ? "transparent" : surface === "scroll" ? "#1c1c1c" : appWindow ? (translucent ? "transparent" : undefined) : "#000" }}>
        <AppIconContext.Provider value={appIcon}>
        <Suspense fallback={appWindow ? <BootScreen /> : null}>
          {surface === "recorder" ? <ScreenshotRecorder /> : surface === "delay" ? <ScreenshotDelay /> : surface === "camera" ? <ScreenshotCamera /> : surface === "scroll" ? <ScreenshotScrollHud /> : surface === "overlay" ? <ScreenshotOverlay /> : surface === "pin" ? <ScreenshotPin /> : surface === "panel" ? <ClipboardPanel /> : <AppRouter />}
        </Suspense>
        </AppIconContext.Provider>
      </div>
    </ConfigProvider>
  );
}
