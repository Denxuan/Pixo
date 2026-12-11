import { Clock, Copy, File, History, Image as ImageIcon, LayoutGrid, Palette, Pin, Trash2, Type } from "lucide-react";

import { clipboardImage, clipboardSourceIcon } from "@/api/clipboard";
import Kbd from "@/components/Kbd";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import type { ClipSummary } from "@/types/clipboard";
import { formatBytes, formatRelativeTime } from "@/utils/time";

type LoadedSource = { name: string; url: string };

const sourceCache = new Map<string, Promise<LoadedSource | null>>();

function loadSource(source: string): Promise<LoadedSource | null> {
  const cached = sourceCache.get(source);
  if (cached) return cached;
  const pending = clipboardSourceIcon(source)
    .then((mark) => {
      if (!mark) return null;
      if (mark.iconPng.length === 0) return { name: mark.name, url: "" };
      const buffer = mark.iconPng.buffer.slice(mark.iconPng.byteOffset, mark.iconPng.byteOffset + mark.iconPng.byteLength) as ArrayBuffer;
      return { name: mark.name, url: URL.createObjectURL(new Blob([buffer], { type: "image/png" })) };
    })
    .catch(() => null);
  sourceCache.set(source, pending);
  return pending;
}

function SourceApp({ source }: { source: string }) {
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState<LoadedSource | null | undefined>(undefined);

  useEffect(() => {
    if (source === "screenshot" || source === "Pixo" || source === "saved") {
      const name = source === "screenshot"
        ? t("zdx.label.clipboard.sourceScreenshot")
        : source === "saved"
          ? t("zdx.label.clipboard.sourceSaved")
          : "Pixo";
      setLoaded({ name, url: "" });
      return;
    }
    let alive = true;
    void loadSource(source).then((mark) => {
      if (alive) setLoaded(mark);
    });
    return () => {
      alive = false;
    };
  }, [source, t]);

  if (loaded === undefined) return null;
  const name = loaded?.name || source;
  const label = t("zdx.text.clipboard.sourceApp", { app: name });
  return (
    <Tooltip label={label}>
      <span role="img" aria-label={label} className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
        {loaded?.url ? <img src={loaded.url} alt="" aria-hidden="true" width={16} height={16} className="rounded-sm" /> : <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />}
      </span>
    </Tooltip>
  );
}

function MetaChip({ icon, text, label }: { icon?: ReactNode; text?: string; label: string }) {
  return (
    <Tooltip label={label}>
      <span aria-label={label} className="inline-flex min-w-0 items-center gap-1">
        {icon}
        {text ? <span className="truncate">{text}</span> : null}
      </span>
    </Tooltip>
  );
}

function fromControl(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest("button, a, input, textarea, select, [data-row-control], [data-menu]"));
}

function KindMark({ kind, src, label }: { kind: string; src?: string; label?: string }) {
  return (
    <span aria-label={label} className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground">
      {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : kind === "image" ? <ImageIcon className="h-4 w-4" /> : kind === "files" ? <File className="h-4 w-4" /> : <Type className="h-4 w-4" />}
    </span>
  );
}

function ClipThumb({ id, label }: { id: number; label: string }) {
  const [url, setUrl] = useState("");

  useEffect(() => {
    let alive = true;
    let objectUrl = "";
    void clipboardImage(id, true).then((bytes) => {
      if (!alive) return;
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      objectUrl = URL.createObjectURL(new Blob([buffer], { type: "image/png" }));
      setUrl(objectUrl);
    }).catch(() => {
      if (alive) setUrl("");
    });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);

  return <KindMark kind="image" src={url || undefined} label={label} />;
}

export default function HistoryList({
  items,
  activeId,
  onActive,
  onSelect,
  onCopy,
  onPlain,
  onPin,
  onStick,
  stickingId,
  onDelete,
  numberShortcuts,
  labelFor,
  quiet = false,
}: {
  items: ClipSummary[];
  activeId: number | null;
  onActive: (id: number, pointer?: { altKey: boolean; shiftKey: boolean }) => void;
  onSelect?: (id: number) => void;
  onCopy: (id: number) => void;
  onPlain?: (id: number) => void;
  onPin: (id: number, pinned: boolean) => void;
  onStick?: (id: number) => void;
  stickingId?: number | null;
  onDelete: (id: number) => void;
  numberShortcuts?: Array<{ copy: string; paste: string }>;
  labelFor?: (item: ClipSummary) => ReactNode;
  quiet?: boolean;
}) {
  const { t, i18n } = useTranslation();

  return (
    <div role="list" aria-label={t("zdx.label.clipboard.list")} className="flex flex-col gap-1">
      {items.map((item, index) => {
        const active = item.id === activeId;
        const rowNumber = numberShortcuts?.[index];
        const copiedAt = formatRelativeTime(item.lastCopiedAt, i18n.language);
        const size = formatBytes(item.sizeBytes, i18n.language);
        const copied = t("zdx.text.clipboard.copiedTimes", { count: item.copyCount });
        const named = item.label?.trim() ?? "";
        const content = item.kind === "files" ? item.fileNames.join(", ") : item.preview || t("zdx.label.clipboard.image");
        const title = named || content;
        const editor = active && labelFor ? labelFor(item) : null;
        return (
          <div
            key={item.id}
            id={`clip-${item.id}`}
            role="listitem"
            aria-selected={active}
            tabIndex={0}
            onMouseDown={(event) => {
              if (!event.altKey || fromControl(event.target)) return;
              event.preventDefault();
              onActive(item.id, event);
            }}
            onClick={(event) => {
              if (event.altKey || fromControl(event.target)) return;
              onActive(item.id, event);
            }}
            onFocus={(event) => {
              if (!onSelect || fromControl(event.target)) return;
              onSelect(item.id);
            }}
            className={active
              ? "group cursor-pointer rounded-md bg-accent px-2 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
              : "group cursor-pointer rounded-md px-2 py-2 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"}
          >
            <div className="flex items-center gap-2.5">
              <div className="shrink-0">
                {item.kind === "image" ? <ClipThumb id={item.id} label={t("zdx.label.clipboard.image")} /> : <KindMark kind={item.kind} />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  {item.pinned ? <Pin className="h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" /> : null}
                  <span className="block min-w-0 flex-1 truncate text-sm text-foreground">{title}</span>
                </div>
                {named ? <span className="block truncate text-xs text-muted-foreground">{content}</span> : null}
                <div className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                  <MetaChip icon={<Clock className="h-3 w-3" />} text={copiedAt} label={copiedAt} />
                  <MetaChip text={size} label={size} />
                  <MetaChip icon={<History className="h-3 w-3" />} text={String(item.copyCount)} label={copied} />
                  {item.formatted ? <MetaChip icon={<Palette className="h-3 w-3" />} label={t("zdx.label.clipboard.formatted")} /> : null}
                  {item.sourceApp ? <SourceApp source={item.sourceApp} /> : null}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                {quiet ? null : (
                  <div className={active ? "flex items-center" : "flex items-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}>
                    <Tooltip label={item.pinned ? t("zdx.label.clipboard.unpin") : t("zdx.label.clipboard.pin")}>
                      <Button variant="ghost" size="icon-sm" aria-label={item.pinned ? t("zdx.label.clipboard.unpin") : t("zdx.label.clipboard.pin")} aria-pressed={item.pinned} onClick={(event) => { event.stopPropagation(); onPin(item.id, !item.pinned); }}>
                        <Pin className={item.pinned ? "text-amber-600 dark:text-amber-400" : undefined} />
                      </Button>
                    </Tooltip>
                    {item.kind === "image" && onStick ? (
                      <Tooltip label={t("zdx.label.clipboard.stick")}>
                        <Button variant="ghost" size="icon-sm" aria-label={t("zdx.label.clipboard.stick")} disabled={stickingId === item.id} onClick={(event) => { event.stopPropagation(); onStick(item.id); }}>
                          {stickingId === item.id ? <Spinner /> : <ImageIcon />}
                        </Button>
                      </Tooltip>
                    ) : null}
                    {item.kind === "text" && onPlain ? (
                      <Tooltip label={t("zdx.label.clipboard.pastePlain")}>
                        <Button variant="ghost" size="icon-sm" aria-label={t("zdx.label.clipboard.pastePlain")} onClick={(event) => { event.stopPropagation(); onPlain(item.id); }}>
                          <Type />
                        </Button>
                      </Tooltip>
                    ) : null}
                    <Tooltip label={t("zdx.label.clipboard.copy")}>
                      <Button variant="ghost" size="icon-sm" aria-label={t("zdx.label.clipboard.copy")} onClick={(event) => { event.stopPropagation(); onCopy(item.id); }}>
                        <Copy />
                      </Button>
                    </Tooltip>
                    <Tooltip label={t("zdx.label.clipboard.delete")}>
                      <Button variant="ghost" size="icon-sm" className="text-destructive" aria-label={t("zdx.label.clipboard.delete")} onClick={(event) => { event.stopPropagation(); onDelete(item.id); }}>
                        <Trash2 />
                      </Button>
                    </Tooltip>
                  </div>
                )}
                {item.pinKey ? <Kbd label={t("zdx.label.clipboard.pinKey", { key: item.pinKey })}>{item.pinKey.toUpperCase()}</Kbd> : null}
                {rowNumber ? (
                  <Tooltip label={t("zdx.text.clipboard.hintRow", rowNumber)}>
                    <span className="inline-flex"><Kbd label={t("zdx.text.clipboard.hintRow", rowNumber)}>{rowNumber.copy}</Kbd></span>
                  </Tooltip>
                ) : null}
              </div>
            </div>
            {editor ? (
              <div className="mt-2" data-row-control="true" onClick={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>
                {editor}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
