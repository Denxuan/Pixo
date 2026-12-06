import { SettingRow } from "@/components/SettingGroup";

export function DockerSession() {
  const { t } = useTranslation();
  return <SettingRow label={t("zdx.label.system.docker")} description={t("zdx.text.docker.sessionNote")} />;
}
