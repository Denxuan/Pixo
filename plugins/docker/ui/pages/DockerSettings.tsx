import { dockerSetImageUpdates, dockerStatus } from "@plugins/docker/ui/api";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import { Alert } from "@/components/ui/alert";
import { Switch } from "@/components/ui/switch";
import { isDesktop } from "@/utils/desktop";

export default function DockerSettingsPage({ onImageUpdates }: { onImageUpdates?: (enabled: boolean) => void }) {
  const { t } = useTranslation();
  const desktop = isDesktop();
  const [imageUpdates, setImageUpdates] = useState<boolean | null>(desktop ? null : false);

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    void dockerStatus()
      .then((status) => {
        if (alive) setImageUpdates(status.imageUpdates);
      })
      .catch(() => {
        if (alive) setImageUpdates(false);
      });
    return () => {
      alive = false;
    };
  }, [desktop]);

  function changeImageUpdates(enabled: boolean) {
    const previous = imageUpdates;
    setImageUpdates(enabled);
    void dockerSetImageUpdates(enabled).then(() => onImageUpdates?.(enabled)).catch(() => setImageUpdates(previous));
  }

  return (
    <div className="flex flex-col gap-6">
      {!desktop && <Alert>{t("zdx.text.docker.desktopOnly")}</Alert>}
      <SettingGroup title={t("zdx.label.docker.kind")}>
        <SettingRow label={t("zdx.label.docker.kindLocal")} description={t("zdx.text.docker.kindLocalHelp")} />
        <SettingRow label={t("zdx.label.docker.kindSsh")} description={t("zdx.text.docker.kindSshHelp")} />
      </SettingGroup>
      <SettingGroup title={t("zdx.label.docker.images")}>
        <SettingRow label={t("zdx.label.docker.checkUpdates")} description={t("zdx.text.docker.imageUpdatesHelp")}>
          <Switch
            label={t("zdx.label.docker.checkUpdates")}
            checked={imageUpdates === true}
            disabled={!desktop || imageUpdates === null}
            onCheckedChange={changeImageUpdates}
          />
        </SettingRow>
      </SettingGroup>
      <SettingGroup title={t("zdx.label.docker.pull")}>
        <SettingRow label={t("zdx.label.docker.rememberRegistry")} description={t("zdx.text.docker.registryHint")} />
      </SettingGroup>
    </div>
  );
}
