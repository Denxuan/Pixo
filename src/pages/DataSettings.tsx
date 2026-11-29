import { revealItemInDir } from "@tauri-apps/plugin-opener";

import { ClipboardRequestError, clipboardClear, clipboardGetSettings } from "@/api/clipboard";
import { dataProfile, exportBundle, importBundle, type BundleReport, type DataProfile } from "@/api/system";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import type { ClipboardSettings } from "@/types/clipboard";
import { clipboardErrorText } from "@/utils/clipboardMessage";
import { isDesktop } from "@/utils/desktop";

function importNotice(t: (key: string, options?: Record<string, unknown>) => string, report: BundleReport) {
  const parts = [
    report.imported > 0 ? t("zdx.text.system.importDone", { imported: report.imported }) : "",
    report.skipped > 0 ? t("zdx.text.system.importSkipped", { skipped: report.skipped }) : "",
    report.unmatched > 0 ? t("zdx.text.system.importUnmatched", { unmatched: report.unmatched }) : "",
    report.dropped > 0 ? t("zdx.text.system.importDropped", { dropped: report.dropped }) : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(t("zdx.text.system.activityJoin")) : t("zdx.text.system.importEmpty");
}

function importErrorText(t: (key: string) => string, caught: unknown) {
  const code = typeof caught === "string"
    ? caught
    : caught && typeof caught === "object" && "message" in caught
      ? String((caught as { message: unknown }).message)
      : "";
  if (code === "invalid_input") return t("zdx.text.system.importInvalid");
  if (code === "too_large") return t("zdx.text.system.importTooLarge");
  return t("zdx.text.system.dataFailed");
}

export default function DataSettingsPage() {
  const { t } = useTranslation();
  const desktop = isDesktop();
  const [profile, setProfile] = useState<DataProfile | null>(null);
  const [settings, setSettings] = useState<ClipboardSettings | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"hosts" | "endpoints" | "hosts-in" | "endpoints-in" | "">("");

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    void Promise.all([dataProfile(), clipboardGetSettings()])
      .then(([nextProfile, nextSettings]) => {
        if (!alive) return;
        setProfile(nextProfile);
        setSettings(nextSettings);
      })
      .catch(() => {
        if (alive) setError(t("zdx.text.system.dataFailed"));
      });
    return () => {
      alive = false;
    };
  }, [desktop, t]);

  async function reveal(path: string) {
    setNotice("");
    setError("");
    try {
      await revealItemInDir(path);
    } catch {
      setError(t("zdx.text.system.dataFailed"));
    }
  }

  async function exportKind(kind: "hosts" | "endpoints") {
    setBusy(kind);
    setNotice("");
    setError("");
    try {
      const saved = await exportBundle(kind, t(kind === "hosts" ? "zdx.label.system.exportHosts" : "zdx.label.system.exportEndpoints"));
      if (saved) setNotice(t("zdx.text.system.exportDone"));
    } catch {
      setError(t("zdx.text.system.dataFailed"));
    } finally {
      setBusy("");
    }
  }

  async function importKind(kind: "hosts" | "endpoints") {
    const key = kind === "hosts" ? "hosts-in" : "endpoints-in";
    setBusy(key);
    setNotice("");
    setError("");
    try {
      const report = await importBundle(kind, t(kind === "hosts" ? "zdx.label.system.importHosts" : "zdx.label.system.importEndpoints"));
      if (report) setNotice(importNotice(t, report));
    } catch (caught) {
      setError(importErrorText(t, caught));
    } finally {
      setBusy("");
    }
  }

  function clearClipboard() {
    Modal.confirm({
      title: t("zdx.text.system.clearClipboardTitle"),
      content: t("zdx.text.system.clearClipboardBody"),
      okText: t("zdx.label.system.clearClipboard"),
      cancelText: t("zdx.label.clipboard.cancel"),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await clipboardClear(true);
          setNotice(t("zdx.text.system.clearClipboardDone"));
        } catch (caught) {
          setError(caught instanceof ClipboardRequestError ? clipboardErrorText(t, caught) : t("zdx.text.system.dataFailed"));
        }
      },
    });
  }

  const retention = settings
    ? settings.retentionDays > 0
      ? t("zdx.text.system.dataClipboard", { count: settings.maxItems, days: settings.retentionDays })
      : t("zdx.text.system.dataClipboardKeep", { count: settings.maxItems })
    : t("zdx.text.system.sessionPending");
  const activity = [
    profile?.recording ? t("zdx.text.system.activityRecording") : "",
    profile && profile.sshSessions > 0 ? t("zdx.text.system.activitySsh", { count: profile.sshSessions }) : "",
    profile && profile.dockerLinks > 0 ? t("zdx.text.system.activityDocker", { count: profile.dockerLinks }) : "",
  ].filter(Boolean);

  return (
    <Flex vertical gap={24}>
      {!desktop && <Alert type="info" showIcon message={t("zdx.text.system.desktopOnly")} />}
      {error && <Alert type="error" showIcon message={error} />}
      {notice && <Alert type="success" showIcon message={notice} />}
      {activity.length > 0 && <Alert type="info" showIcon message={activity.join(t("zdx.text.system.activityJoin"))} />}
      <SettingGroup title={t("zdx.label.system.dataPlace")}>
        <SettingRow label={t("zdx.label.system.dataClipboard")} description={profile?.clipboardDb || retention}>
          {profile && <Button onClick={() => void reveal(profile.clipboardDb)}>{t("zdx.label.system.reveal")}</Button>}
        </SettingRow>
        <SettingRow label={t("zdx.label.system.dataShots")} description={profile?.screenshotLibrary}>
          {profile && <Button onClick={() => void reveal(profile.screenshotLibrary)}>{t("zdx.label.system.reveal")}</Button>}
        </SettingRow>
        <SettingRow label={t("zdx.label.system.dataShotFiles")} description={profile?.screenshotSaveDir}>
          {profile?.screenshotSaveDir && <Button onClick={() => void reveal(profile.screenshotSaveDir)}>{t("zdx.label.system.reveal")}</Button>}
        </SettingRow>
        <SettingRow label={t("zdx.label.system.dataSsh")} description={profile?.sshDb}>
          {profile && <Button onClick={() => void reveal(profile.sshDb)}>{t("zdx.label.system.reveal")}</Button>}
        </SettingRow>
        <SettingRow label={t("zdx.label.system.dataDocker")} description={profile?.dockerDb}>
          {profile && <Button onClick={() => void reveal(profile.dockerDb)}>{t("zdx.label.system.reveal")}</Button>}
        </SettingRow>
      </SettingGroup>
      <SettingGroup title={t("zdx.label.system.dataLife")}>
        <SettingRow label={t("zdx.label.system.dataClipboard")} description={retention}>
          <Button danger onClick={clearClipboard} disabled={!desktop}>{t("zdx.label.system.clearClipboard")}</Button>
        </SettingRow>
        <SettingRow label={t("zdx.label.system.dataImages")} description={t("zdx.text.system.dataImages")} />
        <SettingRow label={t("zdx.label.system.dataEncryption")} description={t("zdx.text.system.dataEncryption")} />
      </SettingGroup>
      <SettingGroup title={t("zdx.label.system.dataSession")}>
        <SettingRow label={t("zdx.label.system.sessionHide")} description={t("zdx.text.system.sessionHide")} />
        <SettingRow label={t("zdx.label.system.sessionQuit")} description={t("zdx.text.system.sessionQuit")} />
        <SettingRow label={t("zdx.label.system.sessionRestart")} description={t("zdx.text.system.sessionRestart")} />
      </SettingGroup>
      <SettingGroup title={t("zdx.label.system.dataExport")}>
        <SettingRow label={t("zdx.label.system.exportHosts")} description={t("zdx.text.system.exportHosts")}>
          <Space>
            <Button onClick={() => void exportKind("hosts")} loading={busy === "hosts"} disabled={!desktop || busy === "hosts-in"}>{t("zdx.label.system.exportHosts")}</Button>
            <Button onClick={() => void importKind("hosts")} loading={busy === "hosts-in"} disabled={!desktop || busy === "hosts"}>{t("zdx.label.system.importHosts")}</Button>
          </Space>
        </SettingRow>
        <SettingRow label={t("zdx.label.system.exportEndpoints")} description={t("zdx.text.system.exportEndpoints")}>
          <Space>
            <Button onClick={() => void exportKind("endpoints")} loading={busy === "endpoints"} disabled={!desktop || busy === "endpoints-in"}>{t("zdx.label.system.exportEndpoints")}</Button>
            <Button onClick={() => void importKind("endpoints")} loading={busy === "endpoints-in"} disabled={!desktop || busy === "endpoints"}>{t("zdx.label.system.importEndpoints")}</Button>
          </Space>
        </SettingRow>
      </SettingGroup>
    </Flex>
  );
}
