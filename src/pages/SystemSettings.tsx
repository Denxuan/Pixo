import { openUrl } from "@tauri-apps/plugin-opener";

import { clipboardStatus } from "@/api/clipboard";
import { screenshotStatus } from "@/api/screenshot";
import { getAutostart, setAutostart, setBackground, setLauncherShortcut, setTrayIcon } from "@/api/system";
import ShortcutField from "@/components/clipboard/ShortcutField";
import { usePluginSurfaces } from "@/hooks/usePluginSurfaces";
import type { ClipboardStatus } from "@/types/clipboard";
import type { ShotStatus } from "@/types/screenshot";
import { clipboardReasonText } from "@/utils/clipboardMessage";
import { screenshotReasonText } from "@/utils/screenshotMessage";
import { isApplePlatform } from "@/utils/shortcut";
import { TRAY_ICONS, TrayMarkGlyph, type TrayIconId } from "@/components/icons/TrayMark";
import Page from "@/components/Page";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import DataSettingsPage from "@/pages/DataSettings";
import { plugins } from "@/plugins/registry";
import { useSettingsStore, useTrayIcon, type Language, type ThemeMode } from "@/stores/settings";
import { useUpdateStore } from "@/stores/update";
import { isDesktop } from "@/utils/desktop";

function VersionCheck({ desktop }: { desktop: boolean }) {
  const { t } = useTranslation();
  const currentVersion = useUpdateStore((state) => state.currentVersion);
  const update = useUpdateStore((state) => state.update);
  const checking = useUpdateStore((state) => state.checking);
  const updateError = useUpdateStore((state) => state.error);
  const check = useUpdateStore((state) => state.check);

  return (
    <SettingRow
      label={currentVersion ? t("zdx.text.system.versionCurrent", { version: currentVersion }) : t("zdx.label.system.version")}
      description={
        <>
          <div>{t("zdx.text.system.versionHelp")}</div>
          {update?.updateAvailable && <Typography.Text type="success" style={{ fontSize: "inherit" }}>{t("zdx.text.system.updateAvailable", { version: update.latest })}</Typography.Text>}
          {update && !update.updateAvailable && <div>{t("zdx.text.system.upToDate")}</div>}
          {updateError && <Typography.Text type="warning" style={{ fontSize: "inherit" }}>{t("zdx.text.system.updateError")}</Typography.Text>}
        </>
      }
    >
      <Space>
        <Button onClick={() => void check()} loading={checking} disabled={!desktop}>{t("zdx.label.system.checkUpdate")}</Button>
        {update?.updateAvailable && <Button type="primary" onClick={() => void openUrl(update.url)}>{t("zdx.label.system.install")}</Button>}
      </Space>
    </SettingRow>
  );
}

function LauncherShortcut() {
  const { t } = useTranslation();
  const shortcut = useSettingsStore((state) => state.launcherShortcut);
  const save = useSettingsStore((state) => state.setLauncherShortcut);
  const [error, setError] = useState("");
  const desktop = isDesktop();

  async function change(next: string) {
    const previous = shortcut;
    save(next);
    if (!desktop) return;
    setError("");
    try {
      await setLauncherShortcut(next);
    } catch {
      save(previous);
      setError(t("zdx.text.system.launcherFailed"));
    }
  }

  return (
    <SettingGroup title={t("zdx.label.launcher.title")}>
      <SettingRow label={t("zdx.label.system.launcher")} description={error || t("zdx.text.system.launcher")}>
        <ShortcutField value={shortcut} macos={isApplePlatform()} label={t("zdx.label.system.launcher")} onChange={(next) => void change(next)} />
      </SettingRow>
    </SettingGroup>
  );
}

function SessionCapabilities({ desktop }: { desktop: boolean }) {
  const { t } = useTranslation();
  const surfaces = usePluginSurfaces();
  const [clipboard, setClipboard] = useState<ClipboardStatus | null>(null);
  const [screenshot, setScreenshot] = useState<ShotStatus | null>(null);

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    void clipboardStatus().then((current) => { if (alive) setClipboard(current); }).catch(() => undefined);
    void screenshotStatus().then((current) => { if (alive) setScreenshot(current); }).catch(() => undefined);
    return () => { alive = false; };
  }, [desktop]);

  const pending = t("zdx.text.system.sessionPending");
  const clipboardLines = clipboard
    ? [clipboard.canMonitor ? t("zdx.text.system.canListen") : t("zdx.text.system.cannotListen"), clipboard.canGlobalShortcut ? t("zdx.text.system.canShortcut") : t("zdx.text.system.cannotShortcut"), clipboardReasonText(t, clipboard.reason)].filter(Boolean)
    : [pending];
  const screenshotLines = screenshot
    ? [screenshot.canCapture ? t("zdx.text.system.canCapture") : t("zdx.text.system.cannotCapture"), screenshot.canOcr ? t("zdx.text.system.canOcr") : t("zdx.text.system.cannotOcr"), screenshot.canRecord ? t("zdx.text.system.canRecord") : t("zdx.text.system.cannotRecord"), screenshotReasonText(t, screenshot.captureReason)].filter(Boolean)
    : [pending];

  const { token } = antdTheme.useToken();
  return (
    <details>
      <summary className="cursor-pointer px-1" style={{ fontSize: token.fontSizeSM, fontWeight: 600, color: token.colorTextSecondary }}>{t("zdx.label.system.session")}</summary>
      <div className="pt-2">
        <SettingGroup>
          <SettingRow label={t("zdx.label.system.clipboardFeature")} description={<CapabilityLines lines={desktop ? clipboardLines : [t("zdx.text.system.desktopOnly")]} />} />
          <SettingRow label={t("zdx.label.system.screenshotFeature")} description={<CapabilityLines lines={desktop ? screenshotLines : [t("zdx.text.system.desktopOnly")]} />} />
          {surfaces.map((surface) => {
            const Capability = surface.capability;
            return Capability ? <Capability key={surface.id} desktop={desktop} /> : null;
          })}
        </SettingGroup>
      </div>
    </details>
  );
}

function CapabilityLines({ lines }: { lines: string[] }) {
  return (
    <>
      {lines.map((line) => <div key={line}>{line}</div>)}
    </>
  );
}

function isThemeMode(value: string | number): value is ThemeMode {
  return value === "system" || value === "light" || value === "dark";
}

function isLanguage(value: string): value is Language {
  return value === "zh-CN" || value === "en";
}

function AppearanceSettings() {
  const { t } = useTranslation();
  const mode = useSettingsStore((state) => state.mode);
  const setMode = useSettingsStore((state) => state.setMode);
  const language = useSettingsStore((state) => state.language);
  const setLanguage = useSettingsStore((state) => state.setLanguage);

  return (
    <SettingGroup title={t("zdx.label.system.appearance")}>
      <SettingRow label={t("zdx.label.theme.title")} description={t("zdx.text.system.theme")}>
        <Segmented
          aria-label={t("zdx.label.theme.title")}
          value={mode}
          onChange={(value) => {
            if (isThemeMode(value)) setMode(value);
          }}
          options={[
            { value: "system", label: t("zdx.label.theme.system") },
            { value: "light", label: t("zdx.label.theme.light") },
            { value: "dark", label: t("zdx.label.theme.dark") },
          ]}
        />
      </SettingRow>
      <SettingRow label={t("zdx.label.language.title")} description={t("zdx.text.system.language")}>
        <Select
          aria-label={t("zdx.label.language.title")}
          value={language}
          style={{ width: 160 }}
          onChange={(value) => {
            if (isLanguage(value)) setLanguage(value);
          }}
          options={[
            { value: "zh-CN", label: t("zdx.label.language.chinese") },
            { value: "en", label: t("zdx.label.language.english") },
          ]}
        />
      </SettingRow>
    </SettingGroup>
  );
}

function TrayIconPicker() {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const trayIcon = useTrayIcon();
  const saveTrayIcon = useSettingsStore((state) => state.setTrayIcon);
  const [failed, setFailed] = useState(false);
  const desktop = isDesktop();

  function choose(id: TrayIconId) {
    saveTrayIcon(id);
    if (!desktop) return;
    setFailed(false);
    void setTrayIcon(id).catch(() => setFailed(true));
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const current = TRAY_ICONS.findIndex((icon) => icon.id === trayIcon);
    const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
    const backward = event.key === "ArrowLeft" || event.key === "ArrowUp";
    if (!forward && !backward) return;
    event.preventDefault();
    const next = TRAY_ICONS[(current + (forward ? 1 : -1) + TRAY_ICONS.length) % TRAY_ICONS.length];
    choose(next.id);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-tray-icon="${next.id}"]`)?.focus();
  }

  return (
    <SettingRow stacked label={t("zdx.label.system.trayIcon")} description={t("zdx.text.system.trayIcon")}>
      <div role="radiogroup" aria-label={t("zdx.label.system.trayIcon")} className="flex flex-wrap gap-2" onKeyDown={onKeyDown}>
        {TRAY_ICONS.map((icon) => {
          const selected = trayIcon === icon.id;
          return (
            <button
              key={icon.id}
              type="button"
              role="radio"
              data-tray-icon={icon.id}
              aria-checked={selected}
              aria-label={t(icon.label)}
              tabIndex={selected ? 0 : -1}
              onClick={() => choose(icon.id)}
              className="flex cursor-pointer flex-col items-center justify-center gap-1 bg-transparent"
              style={{
                minWidth: 72,
                height: 68,
                padding: "0 8px",
                background: selected ? token.colorPrimaryBg : token.colorFillQuaternary,
                color: selected ? token.colorPrimary : token.colorText,
                border: `1px solid ${selected ? token.colorPrimary : token.colorBorderSecondary}`,
                borderRadius: token.borderRadius,
              }}
            >
              <TrayMarkGlyph id={icon.id} />
              <span style={{ fontSize: 12 }}>{t(icon.label)}</span>
            </button>
          );
        })}
      </div>
      {failed && <Typography.Text type="danger">{t("zdx.text.system.error")}</Typography.Text>}
    </SettingRow>
  );
}

export default function SystemSettingsPage() {
  const { t } = useTranslation();
  const background = useSettingsStore((state) => state.background);
  const saveBackground = useSettingsStore((state) => state.setBackground);
  const [autostart, setAutostartState] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const desktop = isDesktop();
  const { token } = antdTheme.useToken();
  const toolPath: Record<string, string> = {
    "/settings/clipboard": "/clipboard",
    "/settings/screenshot": "/screenshot",
    ...Object.fromEntries(plugins.map((plugin) => [`/settings/${plugin.id}`, plugin.route])),
  };
  const named = location.pathname.match(/^\/settings\/([a-z0-9-]+)$/);
  const pluginRedirect = named && !["data", "clipboard", "screenshot", "plugins"].includes(named[1]) ? `/${named[1]}` : undefined;
  const redirect = toolPath[location.pathname] ?? pluginRedirect;
  const section = location.pathname === "/settings/data" ? "data" : "general";
  const heading = section === "data"
    ? { title: t("zdx.label.system.data"), description: t("zdx.text.system.sectionData") }
    : { title: t("zdx.label.system.general"), description: t("zdx.text.system.sectionGeneral") };
  const sections = [
    { key: "general" as const, label: t("zdx.label.system.general") },
    { key: "data" as const, label: t("zdx.label.system.data") },
  ];

  useEffect(() => {
    if (!desktop) { setLoading(false); return; }
    let alive = true;
    void getAutostart().then((enabled) => {
      if (alive) setAutostartState(enabled);
    }).catch(() => { if (alive) setError(true); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [desktop]);

  async function update(kind: "autostart" | "background", enabled: boolean) {
    setBusy(true);
    setError(false);
    try {
      if (kind === "autostart") { await setAutostart(enabled); setAutostartState(await getAutostart()); }
      else { await setBackground(enabled); saveBackground(enabled); }
    } catch { setError(true); }
    finally { setBusy(false); }
  }

  if (location.pathname === "/settings/plugins") return <Navigate to="/plugins" replace />;
  if (redirect) return <Navigate to={redirect} replace state={{ openSettings: true }} />;

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <nav aria-label={t("zdx.label.nav.settings")} className="flex w-[188px] shrink-0 flex-col gap-0.5 overflow-y-auto px-3 py-4" style={{ borderInlineEnd: `1px solid ${token.colorBorderSecondary}` }}>
        {sections.map((item) => {
          const active = item.key === section;
          return (
            <button
              key={item.key}
              type="button"
              aria-current={active ? "page" : undefined}
              className="pixo-rail-item flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-3 py-2 text-left"
              style={{
                background: active ? token.colorBgElevated : undefined,
                color: active ? token.colorText : token.colorTextSecondary,
                fontWeight: active ? 600 : 400,
                boxShadow: active ? `inset 2px 0 0 ${token.colorPrimary}` : undefined,
              }}
              onClick={() => navigate(item.key === "general" ? "/settings" : `/settings/${item.key}`)}
            >
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <Page title={heading.title} description={heading.description}>
          {section === "general" && (
            <Flex vertical gap={24}>
              {!desktop && <Alert type="info" showIcon message={t("zdx.text.system.desktopOnly")} />}
              {error && <Alert type="error" showIcon message={t("zdx.text.system.error")} />}
              <AppearanceSettings />
              <SettingGroup title={t("zdx.label.system.startup")}>
                <SettingRow label={t("zdx.label.system.autostart")} description={t("zdx.text.system.autostart")}>
                  <Switch aria-label={t("zdx.label.system.autostart")} checked={autostart} disabled={!desktop || loading || busy} onChange={(enabled) => void update("autostart", enabled)} />
                </SettingRow>
                <SettingRow label={t("zdx.label.system.background")} description={t("zdx.text.system.background")}>
                  <Switch aria-label={t("zdx.label.system.background")} checked={background} disabled={!desktop || busy} onChange={(enabled) => void update("background", enabled)} />
                </SettingRow>
                <TrayIconPicker />
              </SettingGroup>
              <LauncherShortcut />
              <SessionCapabilities desktop={desktop} />
              <SettingGroup title={t("zdx.label.system.about")}>
                <VersionCheck desktop={desktop} />
              </SettingGroup>
            </Flex>
          )}
          {section === "data" && <DataSettingsPage />}
        </Page>
      </div>
    </div>
  );
}
