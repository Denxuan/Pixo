import { SshRequestError, sshListDir, sshMakeDir, sshRemove, sshRename } from "@/api/ssh";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { confirm } from "@/components/ui/confirm";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { SshRemoteListing } from "@/types/ssh";
import { formatBytes } from "@/utils/sshTransfer";
import { sshErrorText } from "@/utils/sshMessage";

function validName(name: string) {
  const trimmed = name.trim();
  return trimmed.length > 0 && trimmed.length <= 255 && trimmed !== "." && trimmed !== ".." && !/[\0/\\]/.test(trimmed);
}

function joinRemote(dir: string, name: string) {
  if (!dir || dir === "/") return `/${name}`;
  return `${dir.replace(/\/$/, "")}/${name}`;
}

export default function RemoteFiles({
  open,
  sessionId,
  onClose,
  onDownload,
  onInsert,
}: {
  open: boolean;
  sessionId: number;
  onClose: () => void;
  onDownload: (paths: string[]) => void;
  onInsert: (path: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [path, setPath] = useState("");
  const [listing, setListing] = useState<SshRemoteListing | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [naming, setNaming] = useState<{ mode: "mkdir" | "rename"; value: string; from?: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setPath("");
    setSelected([]);
    setListing(null);
  }, [open]);

  useEffect(() => {
    if (!open || sessionId === 0) return;
    let cancelled = false;
    setBusy(true);
    setError("");
    sshListDir(sessionId, path)
      .then((next) => {
        if (!cancelled) setListing(next);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof SshRequestError ? sshErrorText(t, caught) : t("zdx.text.ssh.error.unknown"));
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, path, reload, sessionId, t]);

  function toggle(entryPath: string, checked: boolean) {
    setSelected((current) => checked ? [...current, entryPath] : current.filter((item) => item !== entryPath));
  }

  function refresh() {
    setSelected([]);
    setReload((current) => current + 1);
  }

  async function applyName() {
    if (!naming || !validName(naming.value)) return;
    const directory = listing?.path || path || "/";
    setBusy(true);
    setError("");
    try {
      if (naming.mode === "mkdir") {
        await sshMakeDir(sessionId, joinRemote(directory, naming.value.trim()));
      } else if (naming.from) {
        const parent = naming.from.slice(0, naming.from.lastIndexOf("/")) || "/";
        await sshRename(sessionId, naming.from, joinRemote(parent, naming.value.trim()));
      }
      setNaming(null);
      refresh();
    } catch (caught) {
      setError(caught instanceof SshRequestError ? sshErrorText(t, caught) : t("zdx.text.ssh.error.unknown"));
    } finally {
      setBusy(false);
    }
  }

  function removeSelected() {
    const paths = selected;
    confirm({
      title: t("zdx.text.ssh.deletePathTitle"),
      content: t("zdx.text.ssh.deletePathBody"),
      okText: t("zdx.label.ssh.deletePath"),
      cancelText: t("zdx.label.ssh.cancel"),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await sshRemove(sessionId, paths);
          refresh();
        } catch (caught) {
          setError(caught instanceof SshRequestError ? sshErrorText(t, caught) : t("zdx.text.ssh.error.unknown"));
        }
      },
    });
  }

  return (
    <>
    <Dialog
      open={open}
      onOpenChange={(next) => { if (!next) onClose(); }}
      title={t("zdx.text.ssh.filesTitle")}
      footer={(
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => setNaming({ mode: "mkdir", value: "" })}>{t("zdx.label.ssh.mkdir")}</Button>
          <Button
            variant="outline"
            disabled={selected.length !== 1}
            onClick={() => {
              const from = selected[0];
              const name = from.slice(from.lastIndexOf("/") + 1);
              setNaming({ mode: "rename", value: name, from });
            }}
          >
            {t("zdx.label.ssh.rename")}
          </Button>
          <Button variant="outline" className="text-destructive" disabled={selected.length === 0} onClick={removeSelected}>{t("zdx.label.ssh.deletePath")}</Button>
          <Button variant="outline" disabled={!listing?.path} onClick={() => listing && onInsert(listing.path)}>{t("zdx.label.ssh.insertPath")}</Button>
          <Button variant="outline" onClick={onClose}>{t("zdx.label.ssh.cancel")}</Button>
          <Button disabled={selected.length === 0} onClick={() => onDownload(selected)}>{t("zdx.label.ssh.download")}</Button>
        </div>
      )}
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={!listing?.parent} onClick={() => listing?.parent && setPath(listing.parent)}>{t("zdx.label.ssh.parentDir")}</Button>
          <code className="min-w-0 flex-1 truncate rounded bg-muted px-1.5 py-0.5 text-xs">{listing?.path || path || "/"}</code>
        </div>
        {error && <Alert tone="error">{error}</Alert>}
        {busy && <Spinner />}
        {!busy && listing && listing.entries.length === 0 && <p className="text-sm text-muted-foreground">{t("zdx.text.ssh.filesEmpty")}</p>}
        {listing?.entries.map((entry) => {
          const linked = entry.kind === "link" || entry.kind === "other";
          return (
            <div
              key={entry.path}
              className="flex items-center gap-2"
              onDoubleClick={() => {
                if (entry.kind === "dir") setPath(entry.path);
              }}
            >
              <Checkbox
                label={entry.name}
                disabled={linked}
                checked={selected.includes(entry.path)}
                onCheckedChange={(checked) => toggle(entry.path, checked)}
              />
              <span className="shrink-0 text-xs text-muted-foreground">
                {entry.kind === "dir" ? t("zdx.label.ssh.kindDir") : linked ? t("zdx.label.ssh.kindLink") : formatBytes(entry.size, i18n.language)}
              </span>
            </div>
          );
        })}
      </div>
    </Dialog>
    <Dialog
      open={naming !== null}
      onOpenChange={(next) => { if (!next) setNaming(null); }}
      title={t(naming?.mode === "rename" ? "zdx.text.ssh.renameTitle" : "zdx.text.ssh.mkdirTitle")}
      footer={(
        <>
          <Button variant="outline" onClick={() => setNaming(null)}>{t("zdx.label.ssh.cancel")}</Button>
          <Button loading={busy} disabled={!naming || !validName(naming.value)} onClick={() => void applyName()}>{t("zdx.label.ssh.confirm")}</Button>
        </>
      )}
    >
      <Input
        autoFocus
        aria-label={t(naming?.mode === "rename" ? "zdx.placeholder.ssh.newName" : "zdx.placeholder.ssh.dirName")}
        placeholder={t(naming?.mode === "rename" ? "zdx.placeholder.ssh.newName" : "zdx.placeholder.ssh.dirName")}
        value={naming?.value ?? ""}
        onChange={(event) => setNaming((current) => current ? { ...current, value: event.target.value } : current)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void applyName();
        }}
      />
    </Dialog>
    </>
  );
}
