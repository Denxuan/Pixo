import { FolderUp, Upload } from "lucide-react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { DockerRequestError, dockerContainerDownload, dockerContainerFiles, dockerContainerUpload } from "@plugins/docker/ui/api";
import type { ContainerListing } from "@plugins/docker/ui/types";
import { dockerErrorText, formatBytes } from "@plugins/docker/ui/message";

function parentOf(value: string) {
  if (!value.startsWith("/") || value === "/") return null;
  const index = value.lastIndexOf("/");
  return index <= 0 ? "/" : value.slice(0, index);
}

export default function ContainerCopy({
  endpointId,
  container,
  onClose,
  onDone,
}: {
  endpointId: number;
  container: { id: string; name: string } | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const { t } = useTranslation();
  const [path, setPath] = useState("/");
  const [listing, setListing] = useState<ContainerListing | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [transfer, setTransfer] = useState<"download" | "file" | "folder" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const locked = transfer !== null;

  useEffect(() => {
    setPath("/");
    setListing(null);
    setSelected([]);
    setError("");
    setNotice("");
  }, [container?.id]);

  useEffect(() => {
    if (!container) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    dockerContainerFiles(endpointId, container.id, path)
      .then((next) => {
        if (cancelled) return;
        setListing(next);
        setSelected([]);
        if (next.path !== path) setPath(next.path);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setError(caught instanceof DockerRequestError ? dockerErrorText(t, caught) : t("zdx.text.docker.error.unknown"));
        setListing({ path, parent: parentOf(path), entries: [] });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [container, endpointId, path, reload, t]);

  function toggle(entryPath: string, checked: boolean) {
    setSelected((current) => (checked ? [...current, entryPath] : current.filter((item) => item !== entryPath)));
  }

  function openDir(next: string) {
    if (locked) return;
    setNotice("");
    setPath(next);
  }

  async function download() {
    if (!container || selected.length === 0 || locked) return;
    const paths = listing?.entries.filter((entry) => (entry.kind === "file" || entry.kind === "dir") && selected.includes(entry.path)).map((entry) => entry.path) ?? [];
    if (paths.length === 0) return;
    setTransfer("download");
    setError("");
    setNotice("");
    try {
      const names = await dockerContainerDownload(endpointId, container.id, paths, t("zdx.label.docker.downloadFile"));
      if (!names || names.length === 0) return;
      const message = names.length === 1
        ? t("zdx.text.docker.copied", { name: names[0] })
        : t("zdx.text.docker.copiedMany", { count: names.length });
      setNotice(message);
      onDone(message);
      setSelected([]);
    } catch (caught) {
      setError(caught instanceof DockerRequestError ? dockerErrorText(t, caught) : t("zdx.text.docker.error.unknown"));
    } finally {
      setTransfer(null);
    }
  }

  async function upload(kind: "file" | "folder") {
    if (!container || !listing || locked) return;
    setTransfer(kind);
    setError("");
    setNotice("");
    try {
      const title = t(kind === "folder" ? "zdx.label.docker.uploadFolder" : "zdx.label.docker.uploadFile");
      const name = await dockerContainerUpload(endpointId, container.id, listing.path, kind, title);
      if (!name) return;
      const message = t("zdx.text.docker.uploaded", { name });
      setNotice(message);
      onDone(message);
      setReload((current) => current + 1);
    } catch (caught) {
      setError(caught instanceof DockerRequestError ? dockerErrorText(t, caught) : t("zdx.text.docker.error.unknown"));
    } finally {
      setTransfer(null);
    }
  }

  return (
    <Dialog
      wide
      open={container !== null}
      dismissable={!locked}
      onOpenChange={(next) => { if (!next && !locked) onClose(); }}
      title={container ? t("zdx.label.docker.filesNamed", { name: container.name }) : t("zdx.label.docker.files")}
      footer={(
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" loading={transfer === "file"} disabled={!listing || error !== "" || locked || loading} onClick={() => void upload("file")}><Upload />{t("zdx.label.docker.uploadFile")}</Button>
          <Button variant="outline" loading={transfer === "folder"} disabled={!listing || error !== "" || locked || loading} onClick={() => void upload("folder")}><FolderUp />{t("zdx.label.docker.uploadFolder")}</Button>
          <Button loading={transfer === "download"} disabled={selected.length === 0 || locked} onClick={() => void download()}>{t("zdx.label.docker.downloadFile")}</Button>
        </div>
      )}
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={!listing?.parent || locked || loading} onClick={() => listing?.parent && openDir(listing.parent)}>{t("zdx.label.docker.parentDir")}</Button>
          <code className="min-w-0 flex-1 truncate rounded bg-muted px-1.5 py-0.5 text-xs">{path}</code>
        </div>
        {error && <Alert tone="error">{error}</Alert>}
        {notice && <Alert tone="success">{notice}</Alert>}
        {loading && <Spinner />}
        {!loading && !error && listing && listing.entries.length === 0 && <p className="text-sm text-muted-foreground">{t("zdx.text.docker.filesEmpty")}</p>}
        {!loading && listing?.entries.map((entry) => {
          const linked = entry.kind === "link" || entry.kind === "other";
          return (
            <div key={entry.path} className="flex items-center gap-2">
              <Checkbox
                label={entry.name}
                disabled={linked || locked}
                checked={selected.includes(entry.path)}
                onCheckedChange={(checked) => toggle(entry.path, checked)}
              />
              {entry.kind === "dir" && (
                <Button variant="ghost" size="sm" disabled={locked} onClick={() => openDir(entry.path)}>{t("zdx.label.docker.kindDir")}</Button>
              )}
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                {entry.kind === "dir" ? t("zdx.label.docker.kindDir") : linked ? t("zdx.label.docker.kindLink") : formatBytes(entry.size)}
              </span>
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}
