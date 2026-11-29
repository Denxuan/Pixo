import { listen } from "@tauri-apps/api/event";

import { ScreenshotRequestError, openScreenRecordingSettings, screenshotGetSettings, screenshotLibrary, screenshotRequestAccess, screenshotSetEnabled, screenshotStartMode, screenshotStatus, toScreenshotError } from "@/api/screenshot";
import Page from "@/components/Page";
import ShotLibrary from "@/components/screenshot/ShotLibrary";
import type { ShotFile, ShotStatus } from "@/types/screenshot";
import { isDesktop } from "@/utils/desktop";
import { screenshotErrorText, screenshotReasonText } from "@/utils/screenshotMessage";
import { inkFrameStyle } from "@/utils/theme";
import { confirmToolChange } from "@/utils/toolToggle";

function ActionCard({ icon, title, description, primary, loading, disabled, onClick }: { icon: ReactNode; title: string; description: string; primary?: boolean; loading?: boolean; disabled?: boolean; onClick: () => void }) {
  const { token } = antdTheme.useToken();
  const unavailable = disabled || loading;
  return (
    <button
      type="button"
      title={description}
      aria-label={title}
      aria-busy={loading || undefined}
      disabled={unavailable}
      onClick={onClick}
      className="flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left font-inherit disabled:cursor-not-allowed"
      style={{
        background: primary ? token.colorPrimaryBg : token.colorBgContainer,
        color: token.colorText,
        cursor: unavailable ? "not-allowed" : "pointer",
        opacity: disabled ? 0.45 : 1,
        ...inkFrameStyle(token, token.borderRadiusLG),
      }}
    >
      <span className="flex h-7 w-7 shrink-0 items-center justify-center" style={{ borderRadius: token.borderRadius, background: primary ? token.colorPrimary : token.colorPrimaryBg, color: primary ? token.colorTextLightSolid : token.colorPrimary }} aria-hidden="true">{icon}</span>
      <Typography.Text strong ellipsis style={{ flex: 1, minWidth: 0, color: primary ? token.colorPrimary : undefined }}>{title}</Typography.Text>
      {loading && <Spin size="small" />}
    </button>
  );
}

export default function ScreenshotPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const desktop = isDesktop();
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
    <Page
      fill
      title={t("zdx.label.screenshot.title")}
      description={t("zdx.text.screenshot.description")}
      extra={desktop && (
        <>
          {enabled === false && <Button type="primary" onClick={turnOn}>{t("zdx.label.screenshot.enable")}</Button>}
          {enabled === true && <Button onClick={turnOff}>{t("zdx.label.screenshot.disable")}</Button>}
          <Tooltip title={t("zdx.label.screenshot.settings")}>
            <Button icon={<SettingOutlined />} aria-label={t("zdx.label.screenshot.settings")} onClick={() => navigate("/settings/screenshot")} />
          </Tooltip>
        </>
      )}
    >
      {desktop && !ready && (
        <div className="flex min-h-0 flex-1 items-center justify-center" role="status" aria-live="polite">
          <Flex vertical align="center" gap={12}>
            <Spin />
            <Typography.Text type="secondary">{t("zdx.text.screenshot.loading")}</Typography.Text>
          </Flex>
        </div>
      )}
      {ready && !desktop && <Alert type="info" showIcon message={t("zdx.text.screenshot.desktopOnly")} />}
      {ready && desktop && enabled === false && <Alert type="info" showIcon message={t("zdx.text.screenshot.disabled")} />}
      {ready && desktop && enabled !== false && status && (
        <Alert
          type={status.canCapture ? "info" : "warning"}
          showIcon
          message={status.canCapture ? t("zdx.text.screenshot.ready") : t("zdx.text.screenshot.unavailable")}
          description={reason || undefined}
        />
      )}
      {ready && desktop && enabled !== false && status?.platform === "macos" && !status.screenRecording && (
        <Alert
          type="warning"
          showIcon
          message={relaunch ? t("zdx.text.screenshot.relaunch") : t("zdx.text.screenshot.permission")}
          action={relaunch ? undefined : <Button size="small" onClick={() => void allow()} disabled={busyMode !== null}>{t("zdx.label.screenshot.allow")}</Button>}
        />
      )}
      {ready && notice && <Alert type="error" showIcon message={notice} />}
      {ready && desktop && enabled === true && (
        <div className="grid shrink-0 grid-cols-4 gap-3">
          {([
            { mode: "capture" as const, icon: <ScissorOutlined />, title: t("zdx.label.screenshot.cardCapture"), description: t("zdx.text.screenshot.cardCapture"), disabled: blocked, primary: true },
            { mode: "record" as const, icon: <VideoCameraOutlined />, title: t("zdx.label.screenshot.cardRecord"), description: t("zdx.text.screenshot.cardRecord"), disabled: blocked || !status?.canRecord, primary: false },
            { mode: "scroll" as const, icon: <ColumnHeightOutlined />, title: t("zdx.label.screenshot.scroll"), description: t("zdx.text.screenshot.cardScroll"), disabled: blocked || !status?.canScroll, primary: false },
            { mode: "ocr" as const, icon: <ScanOutlined />, title: t("zdx.label.screenshot.cardOcr"), description: t("zdx.text.screenshot.cardOcr"), disabled: blocked || !status?.canOcr, primary: false },
          ]).map((item) => (
            <ActionCard
              key={item.mode}
              icon={item.icon}
              title={item.title}
              description={item.description}
              primary={item.primary}
              loading={busyMode === item.mode}
              disabled={item.disabled || (busyMode !== null && busyMode !== item.mode)}
              onClick={() => void start(item.mode)}
            />
          ))}
        </div>
      )}
      {ready && desktop && <div className="min-h-0 flex-1 overflow-auto"><ShotLibrary initialItems={libraryItems} /></div>}
      {ready && <Typography.Text type="secondary" className="shrink-0 text-xs">{t("zdx.text.screenshot.local")}</Typography.Text>}
    </Page>
  );
}
