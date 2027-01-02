import { SettingRow } from "@pixo/plugin-sdk";

export function DockerSession() {
  const { t } = useTranslation();
  return <SettingRow label={t("zdx.label.system.docker")} description={t("zdx.text.docker.sessionNote")} />;
}
