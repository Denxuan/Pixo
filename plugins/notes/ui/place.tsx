import { revealItemInDir } from "@tauri-apps/plugin-opener";

import { notesStatus } from "@plugins/notes/ui/api";
import { SettingRow } from "@/components/SettingGroup";

export function NotesPlace({ onError }: { onNotice: (message: string) => void; onError: (message: string) => void }) {
  const { t } = useTranslation();
  const [path, setPath] = useState("");

  useEffect(() => {
    let alive = true;
    void notesStatus()
      .then((status) => {
        if (alive) setPath(status.dbPath);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  async function reveal() {
    onError("");
    try {
      await revealItemInDir(path);
    } catch {
      onError(t("zdx.text.system.dataFailed"));
    }
  }

  return (
    <SettingRow label={t("zdx.label.notes.data")} description={path}>
      {path && <Button onClick={() => void reveal()}>{t("zdx.label.system.reveal")}</Button>}
    </SettingRow>
  );
}
