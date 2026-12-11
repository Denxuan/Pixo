import { listen } from "@tauri-apps/api/event";

import { ScreenshotRequestError, openScreenRecordingSettings, screenshotGetSettings, screenshotLibrary, screenshotRequestAccess, screenshotSetEnabled, screenshotStartMode, screenshotStatus, toScreenshotError } from "@/api/screenshot";
import Page from "@/components/Page";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import ShotLibrary from "@/components/screenshot/ShotLibrary";
import { StatusDot } from "@/components/ToolState";
import ScreenshotSettingsPage from "@/pages/ScreenshotSettings";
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
      aria-label={`${title}. ${description}`}
      aria-busy={loading || undefined}
      disabled={unavailable}
      onClick={onClick}
      className={primary
        ? "flex w-full min-w-0 items-center gap-3 px-4 py-3 text-left font-inherit disabled:cursor-not-allowed"
        : "flex w-full min-w-0 items-start gap-3 px-3 py-3 text-left font-inherit disabled:cursor-not-allowed"}
      style={primary ? {
        background: token.colorPrimary,
        color: token.colorTextLightSolid,
        border: 0,
        borderRadius: token.borderRadiusLG,
        cursor: unavailable ? "not-allowed" : "pointer",
        opacity: disabled ? 0.45 : 1,
      } : {
        background: token.colorBgContainer,
        color: token.colorText,
        cursor: unavailable ? "not-allowed" : "pointer",
        opacity: disabled ? 0.45 : 1,
        ...inkFrameStyle(token, token.borderRadiusLG),
      }}
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center" style={{ borderRadius: token.borderRadius, background: primary ? "rgba(255,255,255,0.16)" : token.colorPrimaryBg, color: primary ? token.colorTextLightSolid : token.colorPrimary }} aria-hidden="true">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        <span className="mt-0.5 block text-xs leading-5" style={{ color: primary ? token.colorTextLightSolid : token.colorTextSecondary }}>{description}</span>
      </span>
      {loading && <Spin size="small" />}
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
    <Page
      fill
      title={t("zdx.label.screenshot.title")}
      description={t("zdx.text.screenshot.description")}
      extra={desktop && (
        <>
          {enabled === true && status && <StatusDot tone={status.canCapture ? "ok" : "warn"} label={status.canCapture ? t("zdx.text.screenshot.ready") : t("zdx.text.screenshot.unavailable")} />}
          {enabled === false && <StatusDot tone="off" label={t("zdx.text.screenshot.disabled")} />}
          {enabled === false && <Button type="primary" onClick={turnOn}>{t("zdx.label.screenshot.enable")}</Button>}
          {enabled != null && (
            <Dropdown
              trigger={["click"]}
              menu={{
                items: [
                  { key: "settings", icon: <SettingOutlined />, label: t("zdx.label.screenshot.settings") },
                  ...(enabled ? [{ key: "disable", label: t("zdx.label.screenshot.disable") }] : []),
                ],
                onClick: ({ key }) => {
                  if (key === "settings") setSettingsOpen(true);
                  if (key === "disable") {
                    setSettingsOpen(false);
                    turnOff();
                  }
                },
              }}
            >
              <Button aria-label={t("zdx.label.nav.moreActions")} icon={<EllipsisOutlined />} />
            </Dropdown>
          )}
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
      {ready && desktop && enabled !== false && status && !status.canCapture && (
        <Alert type="warning" showIcon message={t("zdx.text.screenshot.unavailable")} description={reason || undefined} />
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
        <div className="flex shrink-0 flex-col gap-2">
          <ActionCard
            icon={<ScissorOutlined />}
            title={t("zdx.label.screenshot.cardCapture")}
            description={t("zdx.text.screenshot.cardCapture")}
            primary
            loading={busyMode === "capture"}
            disabled={blocked || (busyMode !== null && busyMode !== "capture")}
            onClick={() => void start("capture")}
          />
          <div className="grid grid-cols-1 gap-2 min-[880px]:grid-cols-3">
            {([
              { mode: "record" as const, icon: <VideoCameraOutlined />, title: t("zdx.label.screenshot.cardRecord"), description: t("zdx.text.screenshot.cardRecord"), disabled: blocked || !status?.canRecord },
              { mode: "scroll" as const, icon: <ColumnHeightOutlined />, title: t("zdx.label.screenshot.scroll"), description: t("zdx.text.screenshot.cardScroll"), disabled: blocked || !status?.canScroll },
              { mode: "ocr" as const, icon: <ScanOutlined />, title: t("zdx.label.screenshot.cardOcr"), description: t("zdx.text.screenshot.cardOcr"), disabled: blocked || !status?.canOcr },
            ]).map((item) => (
              <ActionCard
                key={item.mode}
                icon={item.icon}
                title={item.title}
                description={item.description}
                loading={busyMode === item.mode}
                disabled={item.disabled || (busyMode !== null && busyMode !== item.mode)}
                onClick={() => void start(item.mode)}
              />
            ))}
          </div>
        </div>
      )}
      {ready && desktop && <div className="min-h-0 flex-1 overflow-auto"><ShotLibrary initialItems={libraryItems} /></div>}
      {ready && <Typography.Text type="secondary" className="shrink-0 text-xs">{t("zdx.text.screenshot.local")}</Typography.Text>}
    </Page>
    <Drawer title={t("zdx.label.system.screenshot")} open={settingsOpen} onClose={() => setSettingsOpen(false)} width={480} destroyOnHidden>
      <Flex vertical gap={24}>
        {enabled && (
          <SettingGroup>
            <SettingRow label={t("zdx.label.system.screenshotFeature")} description={t("zdx.text.system.toolOn")}>
              <Switch aria-label={t("zdx.label.system.screenshotFeature")} checked onChange={(value) => {
                if (!value) {
                  setSettingsOpen(false);
                  turnOff();
                }
              }} />
            </SettingRow>
          </SettingGroup>
        )}
        <ScreenshotSettingsPage />
      </Flex>
    </Drawer>
    </>
  );
}
