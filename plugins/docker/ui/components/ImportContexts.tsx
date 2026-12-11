import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { DockerRequestError, dockerContextImport, dockerContextPreview } from "@plugins/docker/ui/api";
import type { DockerContextPreview } from "@plugins/docker/ui/types";
import { dockerErrorText } from "@plugins/docker/ui/message";

export default function ImportContexts({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<DockerContextPreview[]>([]);
  const [picked, setPicked] = useState<number[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError("");
    setPicked([]);
    void dockerContextPreview()
      .then((items) => {
        setRows(items);
        setPicked(items.filter((item) => item.importable && item.current).map((item) => item.index));
      })
      .catch((caught: unknown) => {
        if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
      });
  }, [open, t]);

  async function submit() {
    setBusy(true);
    setError("");
    try {
      await dockerContextImport(picked);
      onImported();
    } catch (caught) {
      if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      wide
      open={open}
      onOpenChange={(next) => { if (!next) onClose(); }}
      title={t("zdx.label.docker.importContexts")}
      footer={(
        <>
          <Button variant="outline" onClick={onClose}>{t("zdx.label.docker.cancel")}</Button>
          <Button loading={busy} disabled={picked.length === 0} onClick={() => void submit()}>{t("zdx.label.docker.importSelected")}</Button>
        </>
      )}
    >
      <div className="flex flex-col gap-3">
        {error && <Alert tone="error">{error}</Alert>}
        {rows.length === 0 && !error && <p className="text-sm text-muted-foreground">{t("zdx.text.docker.noContexts")}</p>}
        {rows.length > 0 && (
          <div className="overflow-auto rounded-md border border-border">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium" />
                  <th className="px-3 py-2 font-medium">{t("zdx.label.docker.name")}</th>
                  <th className="px-3 py-2 font-medium">{t("zdx.label.docker.kind")}</th>
                  <th className="px-3 py-2 font-medium">{t("zdx.label.docker.host")}</th>
                  <th className="px-3 py-2 font-medium">{t("zdx.label.docker.status")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.index} className="border-t border-border">
                    <td className="px-3 py-2">
                      <Checkbox
                        label={row.name}
                        checked={picked.includes(row.index)}
                        disabled={!row.importable}
                        onCheckedChange={(checked) => setPicked((current) => checked ? [...current, row.index] : current.filter((index) => index !== row.index))}
                      />
                    </td>
                    <td className="px-3 py-2">{row.name}</td>
                    <td className="px-3 py-2">{kindLabel(t, row.kind)}</td>
                    <td className="max-w-40 truncate px-3 py-2">{row.detail}</td>
                    <td className="px-3 py-2 text-muted-foreground">{warningText(t, row)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function kindLabel(t: (key: string) => string, kind: string) {
  if (kind === "local") return t("zdx.label.docker.kindLocal");
  if (kind === "ssh") return t("zdx.label.docker.kindSsh");
  return kind;
}

function warningText(t: (key: string) => string, row: DockerContextPreview) {
  if (row.warning === "unsupported") return t("zdx.text.docker.contextSkipped");
  if (row.warning === "ssh_unmatched") return t("zdx.text.docker.contextSsh");
  if (row.current) return t("zdx.text.docker.contextCurrent");
  return "";
}
