import { Copy, FileImage, FolderOpen, Pin, ScanText, SquarePen, Trash2, Video } from "lucide-react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";

import { ScreenshotRequestError, screenshotCopyText, screenshotLibrary, screenshotLibraryCopy, screenshotLibraryDelete, screenshotLibraryEdit, screenshotLibraryPath, screenshotLibraryPin, screenshotLibraryRecognize, screenshotLibraryThumb } from "@/api/screenshot";
import NoticeBar from "@/components/NoticeBar";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { Dialog } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import type { ShotFile } from "@/types/screenshot";
import { screenshotErrorText } from "@/utils/screenshotMessage";
import { formatBytes, formatRelativeTime } from "@/utils/time";

export default function ShotLibrary({ initialItems }: { initialItems: ShotFile[] }) {
  const { t, i18n } = useTranslation();
  const [items, setItems] = useState(initialItems);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [reading, setReading] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [recognized, setRecognized] = useState("");

  const load = useCallback(async () => {
    try {
      setItems(await screenshotLibrary());
    } catch (caught) {
      if (caught instanceof ScreenshotRequestError) setError(screenshotErrorText(t, caught));
    }
  }, [t]);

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

  async function remove(id: number) {
    setError("");
    try {
      await screenshotLibraryDelete(id);
      setNotice(t("zdx.text.screenshot.libraryRemoved"));
      await load();
    } catch (caught) {
      if (caught instanceof ScreenshotRequestError) setError(screenshotErrorText(t, caught));
    }
  }

  function askRemove(id: number) {
    confirm({
      title: t("zdx.label.screenshot.deleteShot"),
      okText: t("zdx.label.clipboard.confirm"),
      cancelText: t("zdx.label.clipboard.cancel"),
      okButtonProps: { danger: true },
      onOk: () => remove(id),
    });
  }

  return (
    <div className="relative flex flex-col gap-3">
      <h2 className="text-sm font-medium text-foreground">{t("zdx.label.screenshot.library")}</h2>
      {error && <Alert tone="error">{error}</Alert>}
      {notice && <NoticeBar sticky message={notice} tone="success" closeLabel={t("zdx.label.clipboard.close")} onClose={() => setNotice("")} />}
      {items.length === 0 && <p className="py-8 text-sm text-muted-foreground">{t("zdx.text.screenshot.libraryEmpty")}</p>}
      {items.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
          {items.map((item) => (
            <article key={item.id} className="flex flex-col overflow-hidden rounded-lg border border-border bg-card">
              <ShotPreview item={item} />
              <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
                <div className="truncate text-sm text-foreground" title={item.text?.trim() || item.name}>{item.text?.trim() || item.name}</div>
                <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                  <span>{item.kind === "video" ? t("zdx.label.screenshot.cardRecord") : t("zdx.label.screenshot.cardCapture")}</span>
                  <span>{formatBytes(item.bytes, i18n.language)}</span>
                  <span>{formatRelativeTime(item.createdAt, i18n.language)}</span>
                </div>
                <div className="mt-auto flex items-center justify-between gap-2">
                  <Button size="sm" variant="outline" aria-label={t("zdx.label.screenshot.copyShot")} onClick={() => void copy(item.id)}>
                    <Copy />
                    {t("zdx.label.screenshot.copyShot")}
                  </Button>
                  <div className="flex items-center">
                    {item.kind === "image" && <ShotAction label={t("zdx.label.screenshot.annotate")} loading={editing === item.id} disabled={editing !== null && editing !== item.id} onClick={() => void edit(item.id)}><SquarePen /></ShotAction>}
                    {item.kind === "image" && <ShotAction label={t("zdx.label.screenshot.libraryOcr")} loading={reading === item.id} disabled={reading !== null && reading !== item.id} onClick={() => void recognize(item.id)}><ScanText /></ShotAction>}
                    {item.kind === "image" && <ShotAction label={t("zdx.label.screenshot.pin")} onClick={() => void pin(item.id)}><Pin /></ShotAction>}
                    <ShotAction label={t("zdx.label.screenshot.reveal")} onClick={() => void reveal(item.id)}><FolderOpen /></ShotAction>
                    <ShotAction label={t("zdx.label.screenshot.deleteShot")} destructive onClick={() => askRemove(item.id)}><Trash2 /></ShotAction>
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
      <Dialog
        open={recognized.length > 0}
        onOpenChange={(next) => { if (!next) setRecognized(""); }}
        title={t("zdx.label.screenshot.ocrResult")}
        footer={(
          <>
            <Button variant="outline" onClick={() => setRecognized("")}>{t("zdx.label.screenshot.cancel")}</Button>
            <Button onClick={() => void copyRecognized()}>{t("zdx.label.screenshot.ocrCopy")}</Button>
          </>
        )}
      >
        <pre className="max-h-80 overflow-auto whitespace-pre-wrap font-sans text-sm">{recognized}</pre>
      </Dialog>
    </div>
  );
}

function ShotAction({ label, loading, disabled, destructive = false, onClick, children }: { label: string; loading?: boolean; disabled?: boolean; destructive?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip label={label}>
      <Button variant="ghost" size="icon-sm" className={destructive ? "text-destructive" : undefined} aria-label={label} disabled={disabled || loading} onClick={onClick}>
        {loading ? <Spinner /> : children}
      </Button>
    </Tooltip>
  );
}

function ShotPreview({ item }: { item: ShotFile }) {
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
    <div className="flex h-36 items-center justify-center overflow-hidden bg-muted text-muted-foreground">
      {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : item.kind === "video" ? <Video className="h-7 w-7" /> : <FileImage className="h-7 w-7" />}
    </div>
  );
}
