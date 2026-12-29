import { listen } from "@tauri-apps/api/event";
import { revealItemInDir } from "@tauri-apps/plugin-opener";

import { ScreenshotRequestError, screenshotCopyText, screenshotLibrary, screenshotLibraryCopy, screenshotLibraryDelete, screenshotLibraryEdit, screenshotLibraryPath, screenshotLibraryPin, screenshotLibraryRecognize, screenshotLibraryThumb } from "@/api/screenshot";
import type { ShotFile } from "@/types/screenshot";
import { screenshotErrorText } from "@/utils/screenshotMessage";
import NoticeBar from "@/components/NoticeBar";
import { inkFrameStyle } from "@/utils/theme";
import { formatBytes, formatRelativeTime } from "@/utils/time";

export default function ShotLibrary({ initialItems }: { initialItems: ShotFile[] }) {
  const { t, i18n } = useTranslation();
  const { token } = antdTheme.useToken();
  const [items, setItems] = useState(initialItems);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [reading, setReading] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState<ShotFile[]>([]);
  const [deleteFile, setDeleteFile] = useState(false);
  const [removing, setRemoving] = useState(false);
  const revision = useRef(0);
  const [recognized, setRecognized] = useState("");

  const load = useCallback(async () => {
    const request = ++revision.current;
    try {
      const next = await screenshotLibrary();
      if (request !== revision.current) return;
      setItems(next);
      setSelected(paths => paths.filter(path => next.some(item => item.path === path)));
    } catch (caught) {
      if (caught instanceof ScreenshotRequestError) setError(screenshotErrorText(t, caught));
    }
  }, [t]);

  useEffect(() => {
    const stop = listen("screenshot://library", () => void load());
    return () => {
      ++revision.current;
      void stop.then(unlisten => unlisten());
    };
  }, [load]);

  async function copy(id: number) {
    setError("");
    try {
      await screenshotLibraryCopy(id);
      setNotice(t("zdx.text.clipboard.copied"));
    } catch (caught) {
      if (caught instanceof ScreenshotRequestError) setError(screenshotErrorText(t, caught));
    }
  }

  async function edit(id: number) {
    setError("");
    setEditing(id);
    try {
      await screenshotLibraryEdit(id);
    } catch (caught) {
      if (caught instanceof ScreenshotRequestError) setError(screenshotErrorText(t, caught));
    } finally {
      setEditing(null);
    }
  }

  async function pin(id: number) {
    setError("");
    try {
      await screenshotLibraryPin(id);
      setNotice(t("zdx.text.screenshot.pinned"));
    } catch (caught) {
      if (caught instanceof ScreenshotRequestError) setError(screenshotErrorText(t, caught));
    }
  }

  async function recognize(id: number) {
    setError("");
    setReading(id);
    try {
      const result = await screenshotLibraryRecognize(id);
      setRecognized(result.text);
      setNotice(t("zdx.text.screenshot.ocrSaved"));
      await load();
    } catch (caught) {
      if (caught instanceof ScreenshotRequestError) setError(screenshotErrorText(t, caught));
    } finally {
      setReading(null);
    }
  }

  async function copyRecognized() {
    setError("");
    try {
      await screenshotCopyText(recognized);
      setNotice(t("zdx.text.screenshot.ocrCopied"));
    } catch (caught) {
      if (caught instanceof ScreenshotRequestError) setError(screenshotErrorText(t, caught));
    }
  }

  async function reveal(id: number) {
    setError("");
    try {
      await revealItemInDir(await screenshotLibraryPath(id));
    } catch (caught) {
      if (caught instanceof ScreenshotRequestError) setError(screenshotErrorText(t, caught));
      else setError(t("zdx.text.screenshot.error.storage"));
    }
  }

  function confirmRemoval(files: ShotFile[]) {
    setDeleteFile(false);
    setPending(files);
  }

  async function remove() {
    if (removing || !pending.length) return;
    setRemoving(true);
    setError("");
    try {
      await screenshotLibraryDelete(pending, deleteFile);
      setPending([]);
      setNotice(t(deleteFile ? "zdx.text.screenshot.fileDeleted" : "zdx.text.screenshot.libraryRemoved"));
      await load();
    } catch (caught) {
      if (caught instanceof ScreenshotRequestError) setError(screenshotErrorText(t, caught));
      setPending([]);
    } finally {
      setRemoving(false);
    }
  }

  return (
    <Flex vertical gap={12} className="relative">
      <Flex align="center" gap={12} wrap>
        <Typography.Text strong>{t("zdx.label.screenshot.library")}</Typography.Text>
        {items.length > 0 && <Checkbox checked={selected.length === items.length} indeterminate={selected.length > 0 && selected.length < items.length}
          onChange={event => setSelected(event.target.checked ? items.map(item => item.path) : [])}>{t("zdx.label.screenshot.selectAll")}</Checkbox>}
        {selected.length > 0 && <Button size="small" onClick={() => confirmRemoval(items.filter(item => selected.includes(item.path)))}>
          {t("zdx.label.screenshot.removeSelected", { total: selected.length })}
        </Button>}
      </Flex>
      <Modal open={pending.length > 0} title={t("zdx.label.screenshot.removeHistory")}
        okText={t(deleteFile ? "zdx.label.screenshot.deleteShot" : "zdx.label.screenshot.removeHistory")}
        okButtonProps={{ danger: deleteFile }} confirmLoading={removing}
        cancelText={t("zdx.label.screenshot.cancel")} onCancel={() => { if (!removing) setPending([]); }} onOk={remove}>
        <p className="break-all">{pending.length === 1 ? pending[0].path : t("zdx.label.screenshot.removeSelected", { total: pending.length })}</p>
        <p>{t("zdx.text.screenshot.keepOriginals")}</p>
        {pending.length === 1 && pending[0].canDeleteFile && <Checkbox checked={deleteFile} disabled={removing}
          onChange={event => setDeleteFile(event.target.checked)}>{t("zdx.text.screenshot.permanentDelete")}</Checkbox>}
      </Modal>
      {error && <Alert type="error" showIcon message={error} />}
      {notice && <NoticeBar sticky message={notice} tone="success" closeLabel={t("zdx.label.clipboard.close")} onClose={() => setNotice("")} />}
      {items.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("zdx.text.screenshot.libraryEmpty")} />}
      {items.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
          {items.map((item) => (
            <div key={item.path} className="flex flex-col overflow-hidden" style={{ background: token.colorBgContainer, ...inkFrameStyle(token, token.borderRadiusLG) }}>
              <ShotPreview item={item} />
              <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
                <Flex gap={8} align="center">
                  <Checkbox aria-label={t("zdx.label.screenshot.selectFile", { name: item.name })} checked={selected.includes(item.path)}
                    onChange={event => setSelected(paths => event.target.checked ? [...paths, item.path] : paths.filter(path => path !== item.path))} />
                  <Typography.Text className="min-w-0 truncate" title={item.text?.trim() || item.name}>{item.text?.trim() || item.name}</Typography.Text>
                </Flex>
                <div className="flex flex-col gap-0.5 text-xs" style={{ color: token.colorTextSecondary }}>
                  <span>{item.kind === "video" ? t("zdx.label.screenshot.cardRecord") : t("zdx.label.screenshot.cardCapture")}</span>
                  <span>{formatBytes(item.bytes, i18n.language)}</span>
                  <span>{formatRelativeTime(item.createdAt, i18n.language)}</span>
                </div>
                <div className="mt-auto flex items-center justify-between gap-2">
                  <Button size="small" icon={<CopyOutlined />} aria-label={t("zdx.label.screenshot.copyShot")} onClick={() => void copy(item.id)}>{t("zdx.label.screenshot.copyShot")}</Button>
                  <div className="flex items-center">
                  {item.kind === "image" && <ShotAction label={t("zdx.label.screenshot.annotate")} icon={<EditOutlined />} loading={editing === item.id} disabled={editing !== null && editing !== item.id} onClick={() => void edit(item.id)} />}
                  {item.kind === "image" && <ShotAction label={t("zdx.label.screenshot.libraryOcr")} icon={<ScanOutlined />} loading={reading === item.id} disabled={reading !== null && reading !== item.id} onClick={() => void recognize(item.id)} />}
                  {item.kind === "image" && <ShotAction label={t("zdx.label.screenshot.pin")} icon={<PushpinOutlined />} onClick={() => void pin(item.id)} />}
                  <ShotAction label={t("zdx.label.screenshot.reveal")} icon={<FolderOpenOutlined />} onClick={() => void reveal(item.id)} />
                  <ShotAction label={t("zdx.label.screenshot.removeHistory")} icon={<DeleteOutlined />} onClick={() => confirmRemoval([item])} />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <Modal
        title={t("zdx.label.screenshot.ocrResult")}
        open={recognized.length > 0}
        okText={t("zdx.label.screenshot.ocrCopy")}
        cancelText={t("zdx.label.screenshot.cancel")}
        onOk={() => void copyRecognized()}
        onCancel={() => setRecognized("")}
        destroyOnHidden
      >
        <Typography.Paragraph className="mb-0 max-h-80 overflow-auto whitespace-pre-wrap">{recognized}</Typography.Paragraph>
      </Modal>
    </Flex>
  );
}

function ShotAction({ label, icon, loading, disabled, onClick }: { label: string; icon: ReactNode; loading?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <Tooltip title={label}>
      <Button type="text" size="small" aria-label={label} icon={icon} loading={loading} disabled={disabled} onClick={onClick} />
    </Tooltip>
  );
}

function ShotPreview({ item }: { item: ShotFile }) {
  const { token } = antdTheme.useToken();
  const [url, setUrl] = useState("");

  useEffect(() => {
    if (item.kind === "video") return;
    let alive = true;
    let objectUrl = "";
    void screenshotLibraryThumb(item.id).then((bytes) => {
      if (!alive) return;
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      objectUrl = URL.createObjectURL(new Blob([buffer], { type: "image/jpeg" }));
      setUrl(objectUrl);
    }).catch(() => undefined);
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [item.id, item.kind]);

  return (
    <div className="flex h-36 items-center justify-center overflow-hidden" style={{ background: token.colorFillQuaternary }}>
      {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : item.kind === "video" ? <VideoCameraOutlined style={{ fontSize: 28, color: token.colorTextTertiary }} /> : <FileImageOutlined style={{ fontSize: 28, color: token.colorTextTertiary }} />}
    </div>
  );
}
