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
  const { token } = antdTheme.useToken();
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
    <Modal
      open={container !== null}
      title={container ? t("zdx.label.docker.filesNamed", { name: container.name }) : t("zdx.label.docker.files")}
      width={640}
      centered
      onCancel={() => { if (!locked) onClose(); }}
      closable={!locked}
      maskClosable={!locked}
      destroyOnHidden
      styles={{ body: { maxHeight: "calc(100vh - 220px)", overflowY: "auto" } }}
      footer={(
        <Flex gap={8} wrap="wrap" justify="flex-end">
          <Button icon={<UploadOutlined />} loading={transfer === "file"} disabled={!listing || error !== "" || locked || loading} onClick={() => void upload("file")}>{t("zdx.label.docker.uploadFile")}</Button>
          <Button icon={<FolderOpenOutlined />} loading={transfer === "folder"} disabled={!listing || error !== "" || locked || loading} onClick={() => void upload("folder")}>{t("zdx.label.docker.uploadFolder")}</Button>
          <Button type="primary" icon={<CloudDownloadOutlined />} loading={transfer === "download"} disabled={selected.length === 0 || locked} onClick={() => void download()}>{t("zdx.label.docker.downloadFile")}</Button>
        </Flex>
      )}
    >
      <Flex vertical gap={12}>
        <Flex gap={8} align="center">
          <Button size="small" disabled={!listing?.parent || locked || loading} onClick={() => listing?.parent && openDir(listing.parent)}>{t("zdx.label.docker.parentDir")}</Button>
          <Typography.Text code className="min-w-0 flex-1 truncate">{path}</Typography.Text>
        </Flex>
        {error && <Alert type="error" showIcon message={error} />}
        {notice && <Alert type="success" showIcon message={notice} />}
        {loading && <Spin />}
        {!loading && !error && listing && listing.entries.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("zdx.text.docker.filesEmpty")} />}
        {!loading && listing?.entries.map((entry) => {
          const linked = entry.kind === "link" || entry.kind === "other";
          return (
            <Flex key={entry.path} align="center" gap={8}>
              <Checkbox
                aria-label={entry.name}
                disabled={linked || locked}
                checked={selected.includes(entry.path)}
                onChange={(event) => toggle(entry.path, event.target.checked)}
              />
              <Button
                type="text"
                className="min-w-0 flex-1 justify-start px-1"
                disabled={locked || linked}
                onClick={() => {
                  if (entry.kind === "dir") openDir(entry.path);
                  else if (!linked) toggle(entry.path, !selected.includes(entry.path));
                }}
              >
                <span className="truncate">{entry.name}</span>
              </Button>
              <span className="shrink-0 text-xs" style={{ color: token.colorTextSecondary }}>
                {entry.kind === "dir" ? t("zdx.label.docker.kindDir") : linked ? t("zdx.label.docker.kindLink") : formatBytes(entry.size)}
              </span>
            </Flex>
          );
        })}
      </Flex>
    </Modal>
  );
}
