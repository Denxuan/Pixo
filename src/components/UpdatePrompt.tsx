import { useUpdateStore } from "@/stores/update";
import { isDesktop } from "@/utils/desktop";

export default function UpdatePrompt() {
  const { t } = useTranslation();
  const currentVersion = useUpdateStore((state) => state.currentVersion);
  const update = useUpdateStore((state) => state.update);
  const promptOpen = useUpdateStore((state) => state.promptOpen);
  const installing = useUpdateStore((state) => state.installing);
  const installError = useUpdateStore((state) => state.installError);
  const progress = useUpdateStore((state) => state.progress);
  const check = useUpdateStore((state) => state.check);
  const install = useUpdateStore((state) => state.install);
  const closePrompt = useUpdateStore((state) => state.closePrompt);
  const percent = progress?.total ? Math.round((progress.received / progress.total) * 100) : null;

  useEffect(() => {
    if (!isDesktop()) return;
    void check();
  }, [check]);

  return (
    <Modal
      open={promptOpen && Boolean(update?.updateAvailable)}
      title={t("zdx.text.system.updateTitle")}
      okText={installing ? (percent === null ? t("zdx.text.system.updatingUnknown") : t("zdx.text.system.updating", { percent })) : t("zdx.label.system.install")}
      cancelText={t("zdx.label.system.later")}
      confirmLoading={installing}
      cancelButtonProps={{ disabled: installing }}
      onOk={() => install()}
      onCancel={closePrompt}
    >
      <Typography.Paragraph style={{ marginBottom: 0 }}>
        {t("zdx.text.system.updatePrompt", { current: currentVersion, latest: update?.latest ?? "" })}
      </Typography.Paragraph>
      {installError && <Typography.Paragraph type="danger" style={{ marginBottom: 0, marginTop: 12 }}>{t("zdx.text.system.updateInstallError")}</Typography.Paragraph>}
    </Modal>
  );
}
