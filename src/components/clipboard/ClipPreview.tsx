import { Copy, Image as ImageIcon, Pin, Trash2, Type } from "lucide-react";

import { clipboardGet, clipboardImage } from "@/api/clipboard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { ClipDetail, ClipSummary } from "@/types/clipboard";
import { formatBytes, formatRelativeTime } from "@/utils/time";

export default function ClipPreview({
  item,
  labelDraft,
  onLabelDraft,
  onLabelCommit,
  onCopy,
  onPlain,
  onPin,
  onStick,
  onDelete,
  sticking,
}: {
  item: ClipSummary | null;
  labelDraft: string;
  onLabelDraft: (value: string) => void;
  onLabelCommit: () => void;
  onCopy: () => void;
  onPlain: () => void;
  onPin: () => void;
  onStick: () => void;
  onDelete: () => void;
  sticking: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [detail, setDetail] = useState<ClipDetail | null>(null);
  const [imageUrl, setImageUrl] = useState("");

  const itemId = item?.id ?? null;
  const itemKind = item?.kind;
  useEffect(() => {
    if (itemId == null) {
      setDetail(null);
      setImageUrl("");
      return;
    }
    let alive = true;
    let objectUrl = "";
    setDetail(null);
    setImageUrl("");
    void clipboardGet(itemId).then((next) => {
      if (alive) setDetail(next);
    }).catch(() => undefined);
    if (itemKind === "image") {
      void clipboardImage(itemId, false).then((bytes) => {
        if (!alive) return;
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        objectUrl = URL.createObjectURL(new Blob([buffer], { type: "image/png" }));
        setImageUrl(objectUrl);
      }).catch(() => undefined);
    }
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [itemId, itemKind]);

  if (!item) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-8">
        <p className="max-w-sm text-center text-sm text-muted-foreground">{t("zdx.text.clipboard.detailEmpty")}</p>
      </div>
    );
  }

  const named = item.label?.trim() ?? "";
  const fallback = item.kind === "files" ? item.fileNames.join(", ") : item.preview || t("zdx.label.clipboard.image");
  const title = named || fallback;
  const body = detail?.text ?? (detail?.files.length ? detail.files.join("\n") : item.kind === "files" ? item.fileNames.join("\n") : item.preview);
  const copiedAt = formatRelativeTime(item.lastCopiedAt, i18n.language);

  return (
    <section aria-label={t("zdx.label.clipboard.preview")} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-border px-6 py-4">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold tracking-tight text-foreground">{title}</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {copiedAt}
            <span className="px-1.5">·</span>
            {formatBytes(item.sizeBytes, i18n.language)}
            <span className="px-1.5">·</span>
            {t("zdx.text.clipboard.copiedTimes", { count: item.copyCount })}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button size="sm" onClick={onCopy}>
            <Copy />
            {t("zdx.label.clipboard.copy")}
          </Button>
          {item.kind === "text" ? (
            <Button variant="outline" size="sm" onClick={onPlain}>
              <Type />
              {t("zdx.label.clipboard.pastePlain")}
            </Button>
          ) : null}
          <Button variant="outline" size="sm" aria-pressed={item.pinned} onClick={onPin}>
            <Pin />
            {item.pinned ? t("zdx.label.clipboard.unpin") : t("zdx.label.clipboard.pin")}
          </Button>
          {item.kind === "image" ? (
            <Button variant="outline" size="sm" disabled={sticking} onClick={onStick}>
              {sticking ? <Spinner /> : <ImageIcon />}
              {t("zdx.label.clipboard.stick")}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" className="text-destructive" onClick={onDelete}>
            <Trash2 />
            {t("zdx.label.clipboard.delete")}
          </Button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        {item.pinned ? (
          <label className="mb-4 flex max-w-md flex-col gap-1.5 text-sm text-foreground">
            {t("zdx.label.clipboard.pinTitle")}
            <Input
              id="clipboard-pin-title"
              aria-label={t("zdx.label.clipboard.pinTitle")}
              placeholder={t("zdx.placeholder.clipboard.pinTitle")}
              value={labelDraft}
              onChange={(event) => onLabelDraft(event.target.value)}
              onBlur={onLabelCommit}
              onKeyDown={(event) => {
                if (event.key === "Enter") onLabelCommit();
              }}
            />
          </label>
        ) : null}
        {item.kind === "image" ? (
          <div className="flex min-h-48 items-center justify-center rounded-lg border border-border bg-muted p-4">
            {imageUrl ? (
              <img src={imageUrl} alt={t("zdx.label.clipboard.preview")} className="max-h-[480px] max-w-full object-contain" />
            ) : (
              <Spinner />
            )}
          </div>
        ) : (
          <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-6 text-foreground">{body}</pre>
        )}
        {item.kind === "image" && item.imageWidth && item.imageHeight ? (
          <p className="mt-3 text-xs text-muted-foreground">{t("zdx.text.clipboard.imageSize", { width: item.imageWidth, height: item.imageHeight })}</p>
        ) : null}
      </div>
    </section>
  );
}
