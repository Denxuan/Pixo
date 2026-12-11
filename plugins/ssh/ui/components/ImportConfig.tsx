import { SshRequestError, sshConfigImport, sshConfigPreview } from "@/api/ssh";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { SshConfigPreview } from "@/types/ssh";
import { sshErrorText } from "@/utils/sshMessage";

export default function ImportConfig({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<SshConfigPreview[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setBusy(true);
    setError("");
    sshConfigPreview()
      .then((preview) => {
        if (cancelled) return;
        setRows(preview);
        setSelected(preview.filter((row) => row.selected).map((row) => row.index));
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setRows([]);
        setError(caught instanceof SshRequestError ? sshErrorText(t, caught) : t("zdx.text.ssh.error.unknown"));
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, t]);

  async function submit() {
    setBusy(true);
    setError("");
    try {
      await sshConfigImport(selected);
      onImported();
      onClose();
    } catch (caught) {
      setError(caught instanceof SshRequestError ? sshErrorText(t, caught) : t("zdx.text.ssh.error.unknown"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => { if (!next) onClose(); }}
      title={t("zdx.text.ssh.importTitle")}
      footer={(
        <>
          <Button variant="outline" onClick={onClose}>{t("zdx.label.ssh.cancel")}</Button>
          <Button loading={busy} disabled={selected.length === 0} onClick={() => void submit()}>{t("zdx.label.ssh.import")}</Button>
        </>
      )}
    >
      <div className="flex max-h-[60vh] flex-col gap-3 overflow-auto">
        <p className="text-sm text-muted-foreground">{t("zdx.text.ssh.importHint")}</p>
        {error && <Alert tone="error">{error}</Alert>}
        {busy && rows.length === 0 && !error && <Spinner />}
        {!busy && rows.length === 0 && !error && <p className="text-sm text-muted-foreground">{t("zdx.text.ssh.importEmpty")}</p>}
        {rows.map((row) => (
          <Checkbox
            key={row.index}
            checked={selected.includes(row.index)}
            onCheckedChange={(checked) => setSelected((current) => checked ? [...current, row.index] : current.filter((index) => index !== row.index))}
            label={(
              <span className="min-w-0">
                <span className="block font-medium">{row.name}</span>
                <span className="block text-xs text-muted-foreground">{row.username}@{row.host}:{row.port}</span>
                {row.jumpNames.length > 0 && <span className="block text-xs">{t("zdx.text.ssh.importJumps", { names: row.jumpNames.join(", ") })}</span>}
                {row.warnings.map((warning) => (
                  <span key={warning} className="block text-xs text-muted-foreground">{warningText(t, warning)}</span>
                ))}
              </span>
            )}
          />
        ))}
      </div>
    </Dialog>
  );
}

function warningText(t: (key: string, options?: Record<string, unknown>) => string, warning: string) {
  if (warning === "duplicate") return t("zdx.text.ssh.importDuplicate");
  if (warning === "jump_missing") return t("zdx.text.ssh.importJumpMissing");
  if (warning === "identity_missing") return t("zdx.text.ssh.importIdentityMissing");
  if (warning.startsWith("unsupported:")) return t("zdx.text.ssh.importUnsupported", { detail: warning.slice("unsupported:".length) });
  return warning;
}
