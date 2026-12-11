import { Ellipsis, ScanText, Scissors, UnfoldVertical, Video } from "lucide-react";
import { listen } from "@tauri-apps/api/event";

import { ScreenshotRequestError, openScreenRecordingSettings, screenshotGetSettings, screenshotLibrary, screenshotRequestAccess, screenshotSetEnabled, screenshotStartMode, screenshotStatus, toScreenshotError } from "@/api/screenshot";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import ShotLibrary from "@/components/screenshot/ShotLibrary";
import { StatusDot } from "@/components/ToolState";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import ScreenshotSettingsPage from "@/pages/ScreenshotSettings";
import type { ShotFile, ShotStatus } from "@/types/screenshot";
import { isDesktop } from "@/utils/desktop";
import { screenshotErrorText, screenshotReasonText } from "@/utils/screenshotMessage";
import { confirmToolChange } from "@/utils/toolToggle";

function ActionCard({ icon, title, description, primary, loading, disabled, onClick }: { icon: ReactNode; title: string; description: string; primary?: boolean; loading?: boolean; disabled?: boolean; onClick: () => void }) {
  const unavailable = disabled || loading;
  return (
    <button
      type="button"
      aria-label={`${title}. ${description}`}
      aria-busy={loading || undefined}
      disabled={unavailable}
      onClick={onClick}
      className={primary
        ? "flex min-h-[88px] w-full items-start gap-3 rounded-lg bg-primary px-4 py-3 text-left text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
        : "flex min-h-[88px] w-full items-start gap-3 rounded-lg border border-border bg-card px-4 py-3 text-left text-foreground disabled:cursor-not-allowed disabled:opacity-50 hover:bg-accent"}
    >
      <span className={primary
        ? "flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-white/15 text-primary-foreground dark:bg-black/10"
        : "flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-foreground"} aria-hidden="true">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className={primary ? "mt-0.5 block text-xs leading-5 opacity-80" : "mt-0.5 block text-xs leading-5 text-muted-foreground"}>{description}</span>
      </span>
      {loading && <Spinner className={primary ? "text-primary-foreground" : undefined} />}
    </button>
  );
}

export default function ScreenshotPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const desktop = isDesktop();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [status, setStatus] = useState<ShotStatus | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(desktop ? null : false);
  const [libraryItems, setLibraryItems] = useState<ShotFile[]>([]);
  const [ready, setReady] = useState(!desktop);
  const [notice, setNotice] = useState("");
  const [relaunch, setRelaunch] = useState(false);
  const [busyMode, setBusyMode] = useState<string | null>(null);

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    let stopEnabled: (() => void) | undefined;
    void Promise.all([
      screenshotStatus().then((current) => {
        if (alive) setStatus(current);
      }).catch((error) => {
        if (alive) setNotice(screenshotErrorText(t, toScreenshotError(error)));
      }),
      screenshotGetSettings().then((current) => {
        if (alive) setEnabled(current.enabled);
      }).catch(() => undefined),
      screenshotLibrary().then((items) => {
        if (alive) setLibraryItems(items);
      }).catch((error) => {
        if (alive) setNotice(screenshotErrorText(t, toScreenshotError(error)));
      }),
    ]).finally(() => {
      if (alive) setReady(true);
    });
    void listen<boolean>("screenshot://enabled", (event) => {
      setEnabled(event.payload);
    }).then((unlisten) => {
      if (alive) stopEnabled = unlisten;
      else unlisten();
    });
    return () => {
      alive = false;
      stopEnabled?.();
    };
  }, [desktop, t]);

  useEffect(() => {
    const state = location.state as { openSettings?: boolean } | null;
    if (!state?.openSettings) return;
    setSettingsOpen(true);
    navigate("/screenshot", { replace: true, state: null });
  }, [location.state, navigate]);

  async function start(mode: "capture" | "record" | "scroll" | "ocr") {
    setBusyMode(mode);
    setNotice("");
    setRelaunch(false);
    try {
      await screenshotStartMode(mode);
    } catch (error) {
      if (error instanceof ScreenshotRequestError) {
        setNotice(screenshotErrorText(t, error));
        setRelaunch(error.params.reason === "relaunch_required");
      }
      const current = await screenshotStatus().catch(() => null);
      if (current) setStatus(current);
    } finally {
      setBusyMode(null);
    }
  }

  async function allow() {
    setBusyMode("access");
    try {
      const current = await screenshotRequestAccess();
      setStatus(current);
      if (!current.screenRecording && current.platform === "macos") await openScreenRecordingSettings();
    } catch (error) {
      if (error instanceof ScreenshotRequestError) setNotice(screenshotErrorText(t, error));
    } finally {
      setBusyMode(null);
    }
  }

  function turnOn() {
    confirmToolChange(t, "screenshot", true, async () => {
      setEnabled((await screenshotSetEnabled(true)).enabled);
    });
  }

  function turnOff() {
    confirmToolChange(t, "screenshot", false, async () => {
      setEnabled((await screenshotSetEnabled(false)).enabled);
    });
  }

  const reason = screenshotReasonText(t, status?.captureReason ?? null);
  const blocked = status?.captureReason === "wayland";

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <header className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-border px-6 py-4">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight text-foreground">{t("zdx.label.screenshot.title")}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{t("zdx.text.screenshot.description")}</p>
          </div>
          {desktop && (
            <div className="flex items-center gap-2">
              {enabled === true && status && <StatusDot tone={status.canCapture ? "ok" : "warn"} label={status.canCapture ? t("zdx.text.screenshot.ready") : t("zdx.text.screenshot.unavailable")} />}
              {enabled === false && <StatusDot tone="off" label={t("zdx.text.screenshot.disabled")} />}
              {enabled === false && <Button size="sm" onClick={turnOn}>{t("zdx.label.screenshot.enable")}</Button>}
              {enabled != null && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="icon-sm" aria-label={t("zdx.label.nav.moreActions")}>
                      <Ellipsis />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    <DropdownMenuItem onSelect={() => setSettingsOpen(true)}>{t("zdx.label.screenshot.settings")}</DropdownMenuItem>
                    {enabled ? <DropdownMenuItem onSelect={() => { setSettingsOpen(false); turnOff(); }}>{t("zdx.label.screenshot.disable")}</DropdownMenuItem> : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          )}
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-6 py-4">
          {desktop && !ready && (
            <div className="flex min-h-40 items-center justify-center gap-2 text-sm text-muted-foreground" role="status" aria-live="polite">
              <Spinner />
              {t("zdx.text.screenshot.loading")}
            </div>
          )}
          {ready && !desktop && <Alert>{t("zdx.text.screenshot.desktopOnly")}</Alert>}
          {ready && desktop && enabled !== false && status && !status.canCapture && (
            <Alert tone="warning">{reason ? `${t("zdx.text.screenshot.unavailable")} ${reason}` : t("zdx.text.screenshot.unavailable")}</Alert>
          )}
          {ready && desktop && enabled !== false && status?.platform === "macos" && !status.screenRecording && (
            <Alert
              tone="warning"
              action={relaunch ? undefined : <Button size="sm" variant="outline" onClick={() => void allow()} disabled={busyMode !== null}>{t("zdx.label.screenshot.allow")}</Button>}
            >
              {relaunch ? t("zdx.text.screenshot.relaunch") : t("zdx.text.screenshot.permission")}
            </Alert>
          )}
          {ready && notice && <Alert tone="error">{notice}</Alert>}
          {ready && desktop && enabled === true && (
            <div className="grid shrink-0 grid-cols-1 gap-2 min-[720px]:grid-cols-2 min-[1100px]:grid-cols-4">
              <ActionCard
                icon={<Scissors className="h-4 w-4" />}
                title={t("zdx.label.screenshot.cardCapture")}
                description={t("zdx.text.screenshot.cardCapture")}
                primary
                loading={busyMode === "capture"}
                disabled={blocked || (busyMode !== null && busyMode !== "capture")}
                onClick={() => void start("capture")}
              />
              <ActionCard
                icon={<Video className="h-4 w-4" />}
                title={t("zdx.label.screenshot.cardRecord")}
                description={t("zdx.text.screenshot.cardRecord")}
                loading={busyMode === "record"}
                disabled={blocked || !status?.canRecord || (busyMode !== null && busyMode !== "record")}
                onClick={() => void start("record")}
              />
              <ActionCard
                icon={<UnfoldVertical className="h-4 w-4" />}
                title={t("zdx.label.screenshot.scroll")}
                description={t("zdx.text.screenshot.cardScroll")}
                loading={busyMode === "scroll"}
                disabled={blocked || !status?.canScroll || (busyMode !== null && busyMode !== "scroll")}
                onClick={() => void start("scroll")}
              />
              <ActionCard
                icon={<ScanText className="h-4 w-4" />}
                title={t("zdx.label.screenshot.cardOcr")}
                description={t("zdx.text.screenshot.cardOcr")}
                loading={busyMode === "ocr"}
                disabled={blocked || !status?.canOcr || (busyMode !== null && busyMode !== "ocr")}
                onClick={() => void start("ocr")}
              />
            </div>
          )}
          {ready && desktop && <ShotLibrary initialItems={libraryItems} />}
          {ready && <p className="shrink-0 text-xs text-muted-foreground">{t("zdx.text.screenshot.local")}</p>}
        </div>
      </div>
      <Sheet open={settingsOpen} onOpenChange={setSettingsOpen} title={t("zdx.label.system.screenshot")}>
        <div className="flex flex-col gap-6">
          {enabled && (
            <SettingGroup>
              <SettingRow label={t("zdx.label.system.screenshotFeature")} description={t("zdx.text.system.toolOn")}>
                <Switch label={t("zdx.label.system.screenshotFeature")} checked onCheckedChange={(value) => {
                  if (!value) {
                    setSettingsOpen(false);
                    turnOff();
                  }
                }} />
              </SettingRow>
            </SettingGroup>
          )}
          <ScreenshotSettingsPage />
        </div>
      </Sheet>
    </>
  );
}
