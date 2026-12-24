import type { TFunction } from "i18next";
import { revealItemInDir } from "@tauri-apps/plugin-opener";

import { dockerExportEndpoints, dockerImportEndpoints, dockerStatus, toDockerError, type DockerRequestError } from "@plugins/docker/ui/api";
import { SettingRow } from "@/components/SettingGroup";
import { isDesktop } from "@/utils/desktop";

type Notice = (message: string) => void;

type Slot = {
  onNotice: Notice;
  onError: Notice;
};

export async function dockerActivity(_profile: unknown, t: TFunction) {
  try {
    const status = await dockerStatus();
    return status.linkCount > 0 ? t("zdx.text.system.activityDocker", { count: status.linkCount }) : "";
  } catch {
    return "";
  }
}

export function DockerPlace({ onNotice, onError }: Slot) {
  const { t } = useTranslation();
  const [path, setPath] = useState("");

  useEffect(() => {
    let alive = true;
    void dockerStatus()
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
    <SettingRow label={t("zdx.label.system.dataDocker")} description={path}>
      {path && <Button onClick={() => void reveal()}>{t("zdx.label.system.reveal")}</Button>}
    </SettingRow>
  );
}

export function DockerExport({ onNotice, onError }: Slot) {
  const { t } = useTranslation();
  const desktop = isDesktop();
  const [busy, setBusy] = useState<"" | "out" | "in">("");

  async function exportConnections() {
    setBusy("out");
    onNotice("");
    onError("");
    try {
      const saved = await dockerExportEndpoints(t("zdx.label.system.exportEndpoints"));
      if (saved) onNotice(t("zdx.text.system.exportDone"));
    } catch {
      onError(t("zdx.text.system.dataFailed"));
    } finally {
      setBusy("");
    }
  }

  async function importConnections() {
    setBusy("in");
    onNotice("");
    onError("");
    try {
      const report = await dockerImportEndpoints(t("zdx.label.system.importEndpoints"));
      if (report) onNotice(importNotice(t, report));
    } catch (caught) {
      onError(importErrorText(t, caught));
    } finally {
      setBusy("");
    }
  }

  return (
    <SettingRow label={t("zdx.label.system.exportEndpoints")} description={t("zdx.text.system.exportEndpoints")}>
      <Space>
        <Button onClick={() => void exportConnections()} loading={busy === "out"} disabled={!desktop || busy === "in"}>{t("zdx.label.system.exportEndpoints")}</Button>
        <Button onClick={() => void importConnections()} loading={busy === "in"} disabled={!desktop || busy === "out"}>{t("zdx.label.system.importEndpoints")}</Button>
      </Space>
    </SettingRow>
  );
}

function importNotice(t: TFunction, report: { imported: number; skipped: number; unmatched: number; dropped: number }) {
  const parts = [
    report.imported > 0 ? t("zdx.text.system.importDone", { imported: report.imported }) : "",
    report.skipped > 0 ? t("zdx.text.system.importSkipped", { skipped: report.skipped }) : "",
    report.unmatched > 0 ? t("zdx.text.system.importUnmatched", { unmatched: report.unmatched }) : "",
    report.dropped > 0 ? t("zdx.text.system.importDropped", { dropped: report.dropped }) : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(t("zdx.text.system.activityJoin")) : t("zdx.text.system.importEmpty");
}

function importErrorText(t: TFunction, caught: unknown) {
  const error = caught instanceof Error && "code" in caught ? caught as DockerRequestError : toDockerError(caught);
  if (error.code === "invalid_input") return t("zdx.text.system.importInvalid");
  if (error.code === "too_large") return t("zdx.text.system.importTooLarge");
  return t("zdx.text.system.dataFailed");
}
