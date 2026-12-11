import { revealItemInDir } from "@tauri-apps/plugin-opener";

import { exportBundle, importBundle, type BundleReport } from "@/api/system";
import { SettingRow } from "@/components/SettingGroup";
import { Button } from "@/components/ui/button";
import { isDesktop } from "@/utils/desktop";

type ToolData = { id: string; dbPath: string; linkCount: number };

type Notice = (message: string) => void;

export function dockerActivity(profile: { tools: ToolData[] } | null, t: (key: string, options?: Record<string, unknown>) => string) {
  const tool = profile?.tools.find((item) => item.id === "docker");
  return tool && tool.linkCount > 0 ? t("zdx.text.system.activityDocker", { count: tool.linkCount }) : "";
}

export function DockerDataSection({
  slot,
  profile,
  onNotice,
  onError,
}: {
  slot: "place" | "export";
  profile: { tools: ToolData[] } | null;
  onNotice: Notice;
  onError: Notice;
}) {
  const { t } = useTranslation();
  const desktop = isDesktop();
  const tool = profile?.tools.find((item) => item.id === "docker");
  const [busy, setBusy] = useState<"" | "out" | "in">("");

  async function reveal(path: string) {
    onNotice("");
    onError("");
    try {
      await revealItemInDir(path);
    } catch {
      onError(t("zdx.text.system.dataFailed"));
    }
  }

  async function exportConnections() {
    setBusy("out");
    onNotice("");
    onError("");
    try {
      const saved = await exportBundle("endpoints", t("zdx.label.system.exportEndpoints"));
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
      const report = await importBundle("endpoints", t("zdx.label.system.importEndpoints"));
      if (report) onNotice(importNotice(t, report));
    } catch (caught) {
      onError(importErrorText(t, caught));
    } finally {
      setBusy("");
    }
  }

  if (slot === "place") {
    return (
      <SettingRow label={t("zdx.label.system.dataDocker")} description={tool?.dbPath}>
        {tool && <Button variant="outline" onClick={() => void reveal(tool.dbPath)}>{t("zdx.label.system.reveal")}</Button>}
      </SettingRow>
    );
  }

  return (
    <SettingRow label={t("zdx.label.system.exportEndpoints")} description={t("zdx.text.system.exportEndpoints")}>
      <div className="flex gap-2">
        <Button variant="outline" onClick={() => void exportConnections()} loading={busy === "out"} disabled={!desktop || busy === "in"}>{t("zdx.label.system.exportEndpoints")}</Button>
        <Button variant="outline" onClick={() => void importConnections()} loading={busy === "in"} disabled={!desktop || busy === "out"}>{t("zdx.label.system.importEndpoints")}</Button>
      </div>
    </SettingRow>
  );
}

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
