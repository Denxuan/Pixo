import { clipboardGet, clipboardImage } from "@/api/clipboard";
import type { ClipSummary } from "@/types/clipboard";
import { formatBytes } from "@/utils/time";

export default function ClipPreview({ item, copy, pin }: { item: ClipSummary; copy: () => void; pin: () => void }) {
  const { t, i18n } = useTranslation();
  const { token } = antdTheme.useToken();
  const [content, setContent] = useState("");
  const [failed, setFailed] = useState(false);
  const image = item.kind === "image";
  const files = item.kind === "files";

  useEffect(() => {
    let alive = true;
    let url = "";
    // Skip intermediate records when holding down an arrow key.
    const timer = window.setTimeout(async () => {
      try {
        if (image) {
          const bytes = await clipboardImage(item.id, item.sizeBytes > 16 * 1024 * 1024);
          if (!alive) return;
          url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "image/png" }));
          setContent(url);
        } else {
          const detail = await clipboardGet(item.id);
          if (alive) setContent(detail.text ?? detail.files.join("\n"));
        }
      } catch {
        if (alive) setFailed(true);
      }
    }, 100);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [item.id, image, item.sizeBytes]);

  const kind = t(
    image
      ? "zdx.label.clipboard.filter.image"
      : files
        ? "zdx.label.clipboard.filter.files"
        : "zdx.label.clipboard.filter.text",
  );
  const source =
    item.sourceApp === "screenshot"
      ? t("zdx.label.clipboard.sourceScreenshot")
      : item.sourceApp === "saved"
        ? t("zdx.label.clipboard.sourceSaved")
        : item.sourceApp;
  const details = [
    [t("zdx.label.clipboard.detailSource"), source],
    [
      t("zdx.label.clipboard.detailTime"),
      new Date(item.lastCopiedAt).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" }),
    ],
    [t("zdx.label.clipboard.detailSize"), formatBytes(item.sizeBytes, i18n.language)],
    [t("zdx.label.clipboard.detailUsage"), item.copyCount.toLocaleString(i18n.language)],
  ];
  return (
    <aside
      aria-label={t("zdx.label.clipboard.preview")}
      className="flex min-w-0 flex-col gap-4 overflow-auto p-5"
      style={{
        width: "45%",
        borderLeft: "1px solid " + token.colorBorderSecondary,
        background: token.colorFillQuaternary,
      }}
    >
      <div className="flex items-center gap-2">
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
          style={{ color: token.colorPrimary, background: token.colorPrimaryBg }}
        >
          {image ? <FileImageOutlined /> : files ? <FolderOutlined /> : <FileTextOutlined />}
        </span>
        <strong className="min-w-0 flex-1 truncate">{item.label || kind}</strong>
        <Tooltip title={t(item.pinned ? "zdx.label.clipboard.unpin" : "zdx.label.clipboard.pin")}>
          <Button
            type="text"
            aria-pressed={item.pinned}
            aria-label={t(item.pinned ? "zdx.label.clipboard.unpin" : "zdx.label.clipboard.pin")}
            icon={item.pinned ? <PushpinFilled style={{ color: token.colorWarning }} /> : <PushpinOutlined />}
            onClick={pin}
          />
        </Tooltip>
        <Button type="primary" icon={<CopyOutlined />} onClick={copy}>
          {t("zdx.label.clipboard.copy")}
        </Button>
      </div>
      <div
        className="min-h-28 flex-1 overflow-auto overscroll-contain rounded-xl p-4"
        tabIndex={0}
        style={{
          background: token.colorBgContainer,
          border: "1px solid " + token.colorBorderSecondary,
          userSelect: "text",
          cursor: "auto",
        }}
      >
        {failed && <Typography.Text type="secondary">{t("zdx.text.clipboard.detailFailed")}</Typography.Text>}
        {image ? (
          !failed &&
          (content ? (
            <img
              src={content}
              className="h-full w-full object-contain"
              alt={t("zdx.label.clipboard.preview")}
              onError={() => setFailed(true)}
            />
          ) : (
            <Spin size="small" />
          ))
        ) : (
          <div className="whitespace-pre-wrap text-sm leading-relaxed" style={{ overflowWrap: "anywhere" }} dir="auto">
            {content || (files ? item.fileNames.join("\n") : item.preview)}
          </div>
        )}
      </div>
      {image && item.imageWidth && item.imageHeight ? (
        <div className="text-center text-xs" style={{ color: token.colorTextSecondary }}>
          {t("zdx.text.clipboard.imageSize", { width: item.imageWidth, height: item.imageHeight })}
        </div>
      ) : null}
      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-xs tabular-nums">
        {details.map(
          ([key, value]) =>
            value && (
              <div className="contents" key={key}>
                <dt style={{ color: token.colorTextSecondary }}>{key}</dt>
                <dd className="m-0 truncate text-right" title={value}>
                  {value}
                </dd>
              </div>
            ),
        )}
      </dl>
    </aside>
  );
}
