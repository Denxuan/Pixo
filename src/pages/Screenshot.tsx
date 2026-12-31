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
import { confirmToolChange } from "@/utils/toolToggle";

function ActionCard({ icon, title, description, loading, disabled, onClick }: { icon: ReactNode; title: string; description: string; loading?: boolean; disabled?: boolean; onClick: () => void }) {
  const { token } = antdTheme.useToken();
  const unavailable = disabled || loading;
  return (
    <button
      type="button"
      aria-label={`${title}. ${description}`}
      aria-busy={loading || undefined}
      disabled={unavailable}
      onClick={onClick}
      className="pixo-home-card flex min-h-[88px] w-full min-w-0 cursor-pointer flex-row items-start gap-3 p-3 text-left disabled:cursor-not-allowed"
      style={{
        background: token.colorBgContainer,
        color: token.colorText,
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadiusLG,
        font: "inherit",
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center text-lg" style={{ borderRadius: token.borderRadius, background: token.colorFillQuaternary, color: token.colorTextSecondary }} aria-hidden="true">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className="block text-[15px] font-semibold leading-snug">{title}</span>
          {loading && <Spin size="small" />}
        </span>
        <span className="mt-1 line-clamp-2 block text-sm leading-relaxed" style={{ color: token.colorTextSecondary }}>{description}</span>
      </span>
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
    if (location.pathname !== "/screenshot") return;
    const state = location.state as { openSettings?: boolean } | null;
    if (!state?.openSettings) return;
    setSettingsOpen(true);
    navigate("/screenshot", { replace: true, state: null });
  }, [location.pathname, location.state, navigate]);

  async function start(mode: "repeat" | "capture" | "record" | "scroll" | "ocr") {
    setBusyMode(mode);
    setNotice("");
    setRelaunch(false);
    try {
      await screenshotStartMode(mode);
    } catch (error) {
      if (error instanceof ScreenshotRequestError && error.code !== "cancelled") {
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
          {enabled && <Button disabled={blocked || !status?.canCapture || busyMode !== null} onClick={() => void start("repeat")}>{t("zdx.label.screenshot.repeat")}</Button>}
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
      <div className="flex min-h-0 w-full flex-1 flex-col gap-3">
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
        <div className="grid shrink-0 grid-cols-2 gap-3 min-[980px]:grid-cols-4">
          {([
            { mode: "capture" as const, icon: <ScissorOutlined />, title: t("zdx.label.screenshot.cardCapture"), description: t("zdx.text.screenshot.cardCapture"), disabled: blocked },
            { mode: "record" as const, icon: <VideoCameraOutlined />, title: t("zdx.label.screenshot.cardRecord"), description: t("zdx.text.screenshot.cardRecord"), disabled: blocked || !status?.canRecord },
            { mode: "scroll" as const, icon: <ColumnHeightOutlined />, title: t("zdx.label.screenshot.scroll"), description: t("zdx.text.screenshot.cardScroll"), disabled: blocked || !status?.canScroll },
            { mode: "ocr" as const, icon: <ScanOutlined />, title: t("zdx.label.screenshot.cardOcr"), description: t("zdx.text.screenshot.cardOcr"), disabled: blocked || !status?.canOcr },
          ]).map((item) => (
            <ActionCard
              key={item.mode}
              icon={item.icon}
              title={item.title}
              description={!blocked && item.disabled ? t("zdx.text.screenshot.unsupportedMode") : item.description}
              loading={busyMode === item.mode}
              disabled={item.disabled || (busyMode !== null && busyMode !== item.mode)}
              onClick={() => void start(item.mode)}
            />
          ))}
        </div>
      )}
      {ready && desktop && <div className="min-h-0 flex-1 overflow-auto"><ShotLibrary initialItems={libraryItems} /></div>}
      {ready && <Typography.Text type="secondary" className="shrink-0 text-xs">{t("zdx.text.screenshot.local")}</Typography.Text>}
      </div>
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
