import { openUrl } from "@tauri-apps/plugin-opener";

import { clipboardStatus } from "@/api/clipboard";
import { screenshotStatus } from "@/api/screenshot";
import { getAutostart, setAutostart, setBackground, setTrayIcon } from "@/api/system";
import { usePluginSurfaces } from "@/hooks/usePluginSurfaces";
import type { ClipboardStatus } from "@/types/clipboard";
import type { ShotStatus } from "@/types/screenshot";
import { clipboardReasonText } from "@/utils/clipboardMessage";
import { screenshotReasonText } from "@/utils/screenshotMessage";
import { TRAY_ICONS, TrayMarkGlyph, type TrayIconId } from "@/components/icons/TrayMark";
import Page from "@/components/Page";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import DataSettingsPage from "@/pages/DataSettings";
import { plugins } from "@/plugins/registry";
import { useSettingsStore, useTrayIcon, type Language } from "@/stores/settings";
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
          {update?.updateAvailable && <div className="text-green-600 dark:text-green-400">{t("zdx.text.system.updateAvailable", { version: update.latest })}</div>}
          {update && !update.updateAvailable && <div>{t("zdx.text.system.upToDate")}</div>}
          {updateError && <div className="text-amber-600 dark:text-amber-400">{t("zdx.text.system.updateError")}</div>}
        </>
      }
    >
      <div className="flex items-center gap-2">
        <Button variant="outline" onClick={() => void check()} loading={checking} disabled={!desktop}>{t("zdx.label.system.checkUpdate")}</Button>
        {update?.updateAvailable && <Button onClick={() => void openUrl(update.url)}>{t("zdx.label.system.install")}</Button>}
      </div>
    </SettingRow>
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

  return (
    <details>
      <summary className="cursor-pointer px-1 text-xs font-semibold text-muted-foreground">{t("zdx.label.system.session")}</summary>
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
        <div role="radiogroup" aria-label={t("zdx.label.theme.title")} className="inline-flex rounded-md border border-input p-0.5">
          {([
            ["system", t("zdx.label.theme.system")],
            ["light", t("zdx.label.theme.light")],
            ["dark", t("zdx.label.theme.dark")],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              onClick={() => setMode(value)}
              className={mode === value
                ? "h-7 rounded-sm bg-primary px-2.5 text-xs font-medium text-primary-foreground"
                : "h-7 rounded-sm px-2.5 text-xs text-muted-foreground hover:text-foreground"}
            >
              {label}
            </button>
          ))}
        </div>
      </SettingRow>
      <SettingRow label={t("zdx.label.language.title")} description={t("zdx.text.system.language")}>
        <Select
          label={t("zdx.label.language.title")}
          value={language}
          onValueChange={(value) => {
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
              className={selected
                ? "flex h-[68px] min-w-[72px] cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-foreground bg-accent px-2 text-foreground"
                : "flex h-[68px] min-w-[72px] cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-border bg-muted px-2 text-foreground"}
            >
              <TrayMarkGlyph id={icon.id} />
              <span className="text-xs">{t(icon.label)}</span>
            </button>
          );
        })}
      </div>
      {failed && <p className="text-sm text-destructive">{t("zdx.text.system.error")}</p>}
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
      <nav aria-label={t("zdx.label.nav.settings")} className="flex w-52 shrink-0 flex-col gap-1 overflow-y-auto border-r border-border bg-sidebar px-3 py-4">
        {sections.map((item) => {
          const active = item.key === section;
          return (
            <button
              key={item.key}
              type="button"
              aria-current={active ? "page" : undefined}
              className={active
                ? "flex h-8 w-full cursor-pointer items-center rounded-md bg-sidebar-accent px-2 text-left text-sm font-medium text-sidebar-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                : "flex h-8 w-full cursor-pointer items-center rounded-md px-2 text-left text-sm text-sidebar-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"}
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
            <div className="flex flex-col gap-6">
              {!desktop && <Alert>{t("zdx.text.system.desktopOnly")}</Alert>}
              {error && <Alert tone="error">{t("zdx.text.system.error")}</Alert>}
              <AppearanceSettings />
              <SettingGroup title={t("zdx.label.system.startup")}>
                <SettingRow label={t("zdx.label.system.autostart")} description={t("zdx.text.system.autostart")}>
                  <Switch label={t("zdx.label.system.autostart")} checked={autostart} disabled={!desktop || loading || busy} onCheckedChange={(enabled) => void update("autostart", enabled)} />
                </SettingRow>
                <SettingRow label={t("zdx.label.system.background")} description={t("zdx.text.system.background")}>
                  <Switch label={t("zdx.label.system.background")} checked={background} disabled={!desktop || busy} onCheckedChange={(enabled) => void update("background", enabled)} />
                </SettingRow>
                <TrayIconPicker />
              </SettingGroup>
              <SessionCapabilities desktop={desktop} />
              <SettingGroup title={t("zdx.label.system.about")}>
                <VersionCheck desktop={desktop} />
              </SettingGroup>
            </div>
          )}
          {section === "data" && <DataSettingsPage />}
        </Page>
      </div>
    </div>
  );
}
