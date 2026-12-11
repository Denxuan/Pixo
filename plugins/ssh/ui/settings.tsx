import { sshExportHosts, sshImportHosts, sshStatus, type HostImportReport } from "@/api/ssh";
import { SettingRow } from "@/components/SettingGroup";
import { Button } from "@/components/ui/button";
import { isDesktop } from "@/utils/desktop";
import { revealItemInDir } from "@tauri-apps/plugin-opener";

type Notice = (message: string) => void;

type Slot = {
  onNotice: Notice;
  onError: Notice;
};

export function SshPlace({ onNotice, onError }: Slot) {
  const { t } = useTranslation();
  const [path, setPath] = useState("");

  useEffect(() => {
    let alive = true;
    void sshStatus()
      .then((status) => {
        if (alive) setPath(status.dbPath);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  async function reveal() {
    onNotice("");
    onError("");
    try {
      await revealItemInDir(path);
    } catch {
      onError(t("zdx.text.system.dataFailed"));
    }
  }

  return (
    <SettingRow label={t("zdx.label.system.dataSsh")} description={path}>
      {path && <Button variant="outline" onClick={() => void reveal()}>{t("zdx.label.system.reveal")}</Button>}
    </SettingRow>
  );
}

export function SshExport({ onNotice, onError }: Slot) {
  const { t } = useTranslation();
  const desktop = isDesktop();
  const [busy, setBusy] = useState<"" | "out" | "in">("");

  async function exportHosts() {
    setBusy("out");
    onNotice("");
    onError("");
    try {
      const saved = await sshExportHosts(t("zdx.label.system.exportHosts"));
      if (saved) onNotice(t("zdx.text.system.exportDone"));
    } catch {
      onError(t("zdx.text.system.dataFailed"));
    } finally {
      setBusy("");
    }
  }

  async function importHosts() {
    setBusy("in");
    onNotice("");
    onError("");
    try {
      const report = await sshImportHosts(t("zdx.label.system.importHosts"));
      if (report) onNotice(importNotice(t, report));
    } catch (caught) {
      onError(importErrorText(t, caught));
    } finally {
      setBusy("");
    }
  }

  return (
    <SettingRow label={t("zdx.label.system.exportHosts")} description={t("zdx.text.system.exportHosts")}>
      <div className="flex gap-2">
        <Button variant="outline" onClick={() => void exportHosts()} loading={busy === "out"} disabled={!desktop || busy === "in"}>{t("zdx.label.system.exportHosts")}</Button>
        <Button variant="outline" onClick={() => void importHosts()} loading={busy === "in"} disabled={!desktop || busy === "out"}>{t("zdx.label.system.importHosts")}</Button>
      </div>
    </SettingRow>
  );
}

export function SshSession() {
  const { t } = useTranslation();
  return <SettingRow label={t("zdx.label.nav.ssh")} description={t("zdx.text.ssh.sessionNote")} />;
}

export function SshCapability({ desktop }: { desktop: boolean }) {
  const { t } = useTranslation();
  const [lines, setLines] = useState<string[]>([t("zdx.text.system.sessionPending")]);

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    void sshStatus()
      .then((status) => {
        if (!alive) return;
        setLines([
          status.keyringAvailable ? t("zdx.text.system.keyringOn") : t("zdx.text.system.keyringOff"),
          status.agentAvailable ? t("zdx.text.system.agentOn") : t("zdx.text.system.agentOff"),
        ]);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [desktop, t]);

  const shown = desktop ? lines : [t("zdx.text.system.desktopOnly")];
  return (
    <SettingRow
      label={t("zdx.label.system.sshFeature")}
      description={<>{shown.map((line) => <div key={line}>{line}</div>)}</>}
    />
  );
}

export async function sshActivity(_profile: unknown, t: (key: string, options?: Record<string, unknown>) => string) {
  if (!isDesktop()) return "";
  try {
    const status = await sshStatus();
    return status.sessions > 0 ? t("zdx.text.system.activitySsh", { count: status.sessions }) : "";
  } catch {
    return "";
  }
}

function importNotice(t: (key: string, options?: Record<string, unknown>) => string, report: HostImportReport) {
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
