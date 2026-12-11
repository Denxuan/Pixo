import { openUrl } from "@tauri-apps/plugin-opener";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useUpdateStore } from "@/stores/update";
import { isDesktop } from "@/utils/desktop";

export default function UpdatePrompt() {
  const { t } = useTranslation();
  const currentVersion = useUpdateStore((state) => state.currentVersion);
  const update = useUpdateStore((state) => state.update);
  const promptOpen = useUpdateStore((state) => state.promptOpen);
  const check = useUpdateStore((state) => state.check);
  const closePrompt = useUpdateStore((state) => state.closePrompt);

  useEffect(() => {
    if (!isDesktop()) return;
    void check();
  }, [check]);

  return (
    <Dialog
      open={promptOpen && Boolean(update?.updateAvailable)}
      onOpenChange={(next) => { if (!next) closePrompt(); }}
      title={t("zdx.text.system.updateTitle")}
      footer={(
        <>
          <Button variant="outline" onClick={closePrompt}>{t("zdx.label.system.later")}</Button>
          <Button onClick={() => {
            if (!update?.url) return;
            void openUrl(update.url).then(() => closePrompt());
          }}>{t("zdx.label.system.install")}</Button>
        </>
      )}
    >
      <p className="text-sm text-muted-foreground">
        {t("zdx.text.system.updatePrompt", { current: currentVersion, latest: update?.latest ?? "" })}
      </p>
    </Dialog>
  );
}
