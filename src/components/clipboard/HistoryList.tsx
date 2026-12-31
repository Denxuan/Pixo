import { clipboardGet, clipboardImage, clipboardSourceIcon } from "@/api/clipboard";
import { isApplePlatform } from "@/utils/shortcut";
import Kbd from "@/components/Kbd";
import type { ClipSummary } from "@/types/clipboard";
import { thumbCacheKey } from "@/utils/clipboardGesture";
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

function SourceApp({ source, showName }: { source: string; showName: boolean }) {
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
  return (
    <Tooltip title={t("zdx.text.clipboard.sourceApp", { app: name })}>
      <span role="img" aria-label={t("zdx.text.clipboard.sourceApp", { app: name })} className={showName?"inline-flex min-w-0 items-center gap-1":"inline-flex items-center justify-center w-5 h-5 shrink-0"}>
        {loaded?.url ? <img src={loaded.url} alt="" aria-hidden="true" width={16} height={16} style={{ borderRadius: 4 }} /> : <AppstoreOutlined aria-hidden="true" />}
        {showName && <span className="truncate">{name}</span>}
      </span>
    </Tooltip>
  );
}

function MetaChip({ icon, text, label, shrink = false }: { icon?: ReactNode; text?: string; label: string; shrink?: boolean }) {
  return (
    <Tooltip title={label}>
      <span aria-label={label} className={shrink ? "inline-flex min-w-0 items-center gap-1" : "inline-flex shrink-0 items-center gap-1 whitespace-nowrap"}>
        {icon}
        {text ? <span className={shrink ? "truncate" : undefined}>{text}</span> : null}
      </span>
    </Tooltip>
  );
}

function fromControl(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest("button, a, input, textarea, [data-row-control], .ant-dropdown, .ant-select"));
}

function kindIcon(kind: string) {
  if (kind === "image") return <FileImageOutlined />;
  if (kind === "files") return <FileOutlined />;
  if (kind === "url") return <LinkOutlined />;
  return <FontSizeOutlined />;
}

const thumbCache = new Map<string, string>();
const thumbWait = new Map<string, Promise<string>>();

function loadThumb(id: number, createdAt: number): Promise<string> {
  const key = thumbCacheKey(id, createdAt);
  const cached = thumbCache.get(key);
  if (cached) return Promise.resolve(cached);
  const pending = thumbWait.get(key);
  if (pending) return pending;
  const next = clipboardImage(id, true).then((bytes) => {
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const url = URL.createObjectURL(new Blob([buffer], { type: "image/png" }));
    thumbCache.set(key, url);
    thumbWait.delete(key);
    return url;
  }).catch(() => {
    thumbWait.delete(key);
    return "";
  });
  thumbWait.set(key, next);
  return next;
}

function ClipAvatar({ id, createdAt }: { id: number; createdAt: number }) {
  const { t } = useTranslation();
  const host = useRef<HTMLSpanElement | null>(null);
  const cacheKey = thumbCacheKey(id, createdAt);
  const [url, setUrl] = useState(() => thumbCache.get(cacheKey) ?? "");
  const [visible, setVisible] = useState(() => thumbCache.has(cacheKey));

  useEffect(() => {
    if (visible) return;
    const node = host.current;
    if (!node || typeof IntersectionObserver !== "function") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
    }, { rootMargin: "120px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);

  useEffect(() => {
    setUrl(thumbCache.get(cacheKey) ?? "");
    setVisible(thumbCache.has(cacheKey));
  }, [cacheKey]);

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    void loadThumb(id, createdAt).then((next) => {
      if (alive) setUrl(next);
    });
    return () => {
      alive = false;
    };
  }, [cacheKey, createdAt, id, visible]);

  return (
    <span ref={host} className="inline-flex">
      <KindBadge kind="image" src={url} label={t("zdx.label.clipboard.image")} />
    </span>
  );
}

function KindBadge({ kind, src, label }: { kind: string; src?: string; label?: string }) {
  const { token } = antdTheme.useToken();
  return (
    <Avatar
      shape="square"
      size={34}
      src={src || undefined}
      icon={kindIcon(kind)}
      aria-label={label}
      style={{borderRadius:10, background:src?token.colorFillQuaternary:kind==="files"?token.colorWarningBg:kind==="url"?token.colorSuccessBg:token.colorInfoBg,
        color:kind==="files"?token.colorWarningText:kind==="url"?token.colorSuccessText:token.colorInfoText,fontSize:16}}
    />
  );
}

const PREVIEW_LIMIT = 8000;

const previewStyles = {
  root: { maxWidth: "min(308px, calc(100vw - 24px))" },
  container: { maxWidth: "min(308px, calc(100vw - 24px))", overflow: "hidden" },
};

const previewScroll = {
  maxHeight: "min(220px, calc(100vh - 96px))",
  overflow: "auto",
  overflowWrap: "anywhere" as const,
  whiteSpace: "pre-wrap" as const,
  overscrollBehavior: "contain" as const,
};

function ClipTitle({ item, inline }: { item: ClipSummary; inline:boolean }) {
  const { t } = useTranslation();
  const [full, setFull] = useState("");
  const [truncated, setTruncated] = useState(false);
  const [previewUrl, setPreviewUrl] = useState("");
  const content = item.kind === "files" ? item.fileNames.join(", ") : item.preview || t("zdx.label.clipboard.image");
  const named = item.label?.trim() ?? "";
  const title = named || content;

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function load() {
    if (item.kind === "image") {
      if (previewUrl) return;
      void clipboardImage(item.id, true).then((bytes) => {
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        setPreviewUrl(URL.createObjectURL(new Blob([buffer], { type: "image/png" })));
      }).catch(() => undefined);
      return;
    }
    if (full) return;
    void clipboardGet(item.id).then((detail) => {
      const text = detail.text ?? (detail.files.length > 0 ? detail.files.join("\n") : title);
      setTruncated(text.length > PREVIEW_LIMIT);
      setFull(text.slice(0, PREVIEW_LIMIT));
    }).catch(() => setFull(title));
  }

  if(inline) return <span className="block min-w-0 flex-1 truncate">
    {title}
    {named && <Typography.Text type="secondary" className="block truncate text-xs">{content}</Typography.Text>}
  </span>;
  const previewLabel = t("zdx.label.clipboard.preview");
  const preview = item.kind === "image" ? (
    <div>
      {previewUrl ? (
        <img src={previewUrl} alt={previewLabel} style={{ display: "block", maxWidth: "100%", maxHeight: 180, objectFit: "contain" }} />
      ) : (
        <span>{t("zdx.label.clipboard.image")}</span>
      )}
      {item.imageWidth && item.imageHeight ? (
        <div style={{ marginTop: 6 }}>{t("zdx.text.clipboard.imageSize", { width: item.imageWidth, height: item.imageHeight })}</div>
      ) : null}
    </div>
  ) : (
    <div>
      {full || title}
      {truncated ? <div style={{ marginTop: 6 }}>{t("zdx.text.clipboard.previewTruncated")}</div> : null}
    </div>
  );

  return (
    <Popover mouseEnterDelay={0.35} placement="topLeft" destroyOnHidden styles={previewStyles} content={<div role="region" aria-label={previewLabel} style={previewScroll}>{preview}</div>}>
      <span className="block min-w-0 flex-1 overflow-hidden" onMouseEnter={load}>
        <Typography.Text ellipsis style={{ display: "block", margin: 0, maxWidth: "100%" }}>{title}</Typography.Text>
        {named && <Typography.Text ellipsis type="secondary" style={{ display: "block", margin: 0, maxWidth: "100%", fontSize: 12 }}>{content}</Typography.Text>}
      </span>
    </Popover>
  );
}

const ClipRow = memo(function ClipRow({
  item,
  active,
  rowNumber,
  editor,
  split = false,
  onActive,
  onSelect,
  onCopy,
  onPlain,
  onPin,
  onEditImage,
  onStick,
  sticking,
  onReveal,
  revealing,
  revealLabel,
  onDelete,
}: {
  item: ClipSummary;
  active: boolean;
  rowNumber?: { copy: string; paste: string };
  editor: ReactNode;
  split?: boolean;
  onActive: (id: number, pointer?: { altKey: boolean; shiftKey: boolean }) => void;
  onSelect?: (id: number) => void;
  onCopy: (id: number) => void;
  onPlain?: (id: number) => void;
  onPin: (id: number, pinned: boolean) => void;
  onEditImage?: (id: number) => void;
  onStick?: (id: number) => void;
  sticking: boolean;
  onReveal?: (id: number) => void;
  revealing: boolean;
  revealLabel?: string;
  onDelete: (id: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const { token } = antdTheme.useToken();
  const pinHint = item.pinKey ? (isApplePlatform() ? "⌘⌥" : "Ctrl+Alt+") + item.pinKey.toUpperCase() : "";
  const copiedAt = formatRelativeTime(item.lastCopiedAt, i18n.language);
  const size = formatBytes(item.sizeBytes, i18n.language);
  const copied = t("zdx.text.clipboard.copiedTimes", { count: item.copyCount });
  return (
    <List.Item
      draggable={!editor}
      onDragStart={event=>{event.dataTransfer.effectAllowed="copy";event.dataTransfer.setData("application/x-pixo-id",String(item.id))}}
      id={`clip-${item.id}`}
      tabIndex={onSelect ? 0 : undefined}
      aria-selected={active}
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
      className={active ? "group outline-none focus-visible:ring-2" : "group outline-none hover:bg-black/[0.035] focus-visible:ring-2 dark:hover:bg-white/[0.05]"}
      style={{
        display: "block",
        background: active ? token.colorPrimaryBg : undefined,
        boxShadow: active ? "inset 0 0 0 1px "+token.colorPrimaryBorder : undefined,
        border: "none",
        borderRadius: token.borderRadiusLG,
        marginBottom: 2,
        padding: "8px 10px",
        cursor: "pointer",
        contentVisibility: "auto",
        containIntrinsicSize: "auto 64px",
      }}
    >
      <div className="flex items-center gap-3">
        <div className="shrink-0">
          {item.kind === "image" ? <ClipAvatar id={item.id} createdAt={item.createdAt} /> : <KindBadge kind={item.kind==="text" && /^https?:\/\//i.test(item.preview)?"url":item.kind} />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            {item.pinned ? <PushpinFilled aria-hidden="true" style={{ color: token.colorWarning, fontSize: 12 }} /> : null}
            <ClipTitle item={item} inline={split} />
          </div>
          <div className="mt-0.5 flex min-w-0 items-center gap-2.5" style={{ color: token.colorTextTertiary, fontSize: token.fontSizeSM }}>
            <MetaChip shrink icon={<ClockCircleOutlined />} text={copiedAt} label={copiedAt} />
            {!split && <MetaChip text={size} label={size} />}
            {!split && item.copyCount>1 && <MetaChip icon={<HistoryOutlined />} text={String(item.copyCount)} label={copied} />}
            {item.formatted ? <MetaChip icon={<FontColorsOutlined />} label={t("zdx.label.clipboard.formatted")} /> : null}
            {item.sourceApp ? <SourceApp source={item.sourceApp} showName={split} /> : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <div className={active ? "flex items-center" : "hidden items-center group-hover:flex group-focus-within:flex"}>
            {split && !active && onSelect && <Tooltip title={t("zdx.label.clipboard.preview")}>
              <Button type="text" size="small" aria-label={t("zdx.label.clipboard.preview")} icon={<EyeOutlined/>}
                onClick={event=>{event.stopPropagation();onSelect(item.id);document.getElementById("clip-"+item.id)?.focus({preventScroll:true})}}/>
            </Tooltip>}
            {!split && <Button type="text" size="small" aria-label={item.pinned ? t("zdx.label.clipboard.unpin") : t("zdx.label.clipboard.pin")} aria-pressed={item.pinned} icon={item.pinned ? <PushpinFilled /> : <PushpinOutlined />} style={item.pinned ? { color: token.colorWarning } : { color: token.colorTextSecondary }} onClick={(event) => { event.stopPropagation(); onPin(item.id, !item.pinned); }} />}
            {item.kind === "image" && onEditImage && <Tooltip title={t("zdx.label.clipboard.editImage")}><Button type="text" size="small" icon={<EditOutlined />} aria-label={t("zdx.label.clipboard.editImage")} onClick={event => { event.stopPropagation(); onEditImage(item.id); }} /></Tooltip>}
            {item.kind === "image" && onStick && <Button type="text" size="small" loading={sticking} aria-label={t("zdx.label.clipboard.stick")} icon={<BorderOuterOutlined />} style={{ color: token.colorTextSecondary }} onClick={(event) => { event.stopPropagation(); onStick(item.id); }} />}
            {item.kind === "files" && onReveal && <Button type="text" size="small" loading={revealing} aria-label={revealLabel || t("zdx.label.clipboard.reveal")} icon={<FolderOpenOutlined />} style={{ color: token.colorTextSecondary }} onClick={(event) => { event.stopPropagation(); onReveal(item.id); }} />}
            {item.kind === "text" && onPlain && <Button type="text" size="small" aria-label={t("zdx.label.clipboard.pastePlain")} icon={<FontSizeOutlined />} style={{ color: token.colorTextSecondary }} onClick={(event) => { event.stopPropagation(); onPlain(item.id); }} />}
            {!(split && active) && <Button type="text" size="small" aria-label={t("zdx.label.clipboard.copy")} icon={<CopyOutlined />} style={{ color: token.colorTextSecondary }} onClick={(event) => { event.stopPropagation(); onCopy(item.id); }} />}
            <Button type="text" size="small" danger className="opacity-60 hover:opacity-100 focus-visible:opacity-100" aria-label={t("zdx.label.clipboard.delete")} icon={<DeleteOutlined />} onClick={(event) => { event.stopPropagation(); onDelete(item.id); }} />
          </div>
          <div className={active ? "hidden items-center gap-1 min-[520px]:flex" : "flex items-center gap-1 group-hover:hidden group-focus-within:hidden"}>
          {item.pinKey ? <Kbd label={t("zdx.label.clipboard.pinKey", { key: pinHint })}>{pinHint}</Kbd> : null}
          {rowNumber ? (
            <Tooltip title={t("zdx.text.clipboard.hintRow", rowNumber)}>
              <span className="inline-flex"><Kbd label={t("zdx.text.clipboard.hintRow", rowNumber)}>{rowNumber.copy}</Kbd></span>
            </Tooltip>
          ) : null}
          </div>
        </div>
      </div>
      {editor ? (
        <div className="mt-2" data-row-control="true" onClick={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>
          {editor}
        </div>
      ) : null}
    </List.Item>
  );
});

export default memo(function HistoryList({
  items,
  activeId,
  split = false,
  onActive,
  onSelect,
  onCopy,
  onPlain,
  onPin,
  onEditImage,
  onStick,
  stickingId,
  onReveal,
  revealingId,
  revealLabel,
  onDelete,
  numberShortcuts,
  labelFor,
}: {
  items: ClipSummary[];
  activeId: number | null;
  split?: boolean;
  onActive: (id: number, pointer?: { altKey: boolean; shiftKey: boolean }) => void;
  onSelect?: (id: number) => void;
  onCopy: (id: number) => void;
  onPlain?: (id: number) => void;
  onPin: (id: number, pinned: boolean) => void;
  onEditImage?: (id: number) => void;
  onStick?: (id: number) => void;
  stickingId?: number | null;
  onReveal?: (id: number) => void;
  revealingId?: number | null;
  revealLabel?: string;
  onDelete: (id: number) => void;
  numberShortcuts?: Array<{ copy: string; paste: string }>;
  labelFor?: (item: ClipSummary) => ReactNode;
}) {
  const { t } = useTranslation();

  return (
    <List
      split={false}
      dataSource={items}
      rowKey={(item) => thumbCacheKey(item.id, item.createdAt)}
      aria-label={t("zdx.label.clipboard.list")}
      renderItem={(item, index) => (
        <ClipRow split={split}
          item={item}
          active={item.id === activeId}
          rowNumber={numberShortcuts?.[index]}
          editor={item.id === activeId && labelFor ? labelFor(item) : null}
          onActive={onActive}
          onSelect={onSelect}
          onCopy={onCopy}
          onPlain={onPlain}
          onPin={onPin}
          onEditImage={onEditImage}
          onStick={onStick}
          sticking={stickingId === item.id}
          onReveal={onReveal}
          revealing={revealingId === item.id}
          revealLabel={revealLabel}
          onDelete={onDelete}
        />
      )}
    />
  );
});
