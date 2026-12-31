import ImageStudio from "@/components/screenshot/ImageStudio";
import { listen } from "@tauri-apps/api/event";
import { revealItemInDir } from "@tauri-apps/plugin-opener";

import {
  ScreenshotRequestError,
  screenshotCopyText,
  screenshotLibrary,
  screenshotLibraryCopy,
  screenshotLibraryDelete,
  screenshotLibraryEdit,
  screenshotLibraryFavorite,
  screenshotLibraryPath,
  screenshotLibraryPin,
  screenshotLibraryRecognize,
  screenshotLibraryThumb,
  toScreenshotError,
} from "@/api/screenshot";
import type { ShotFile } from "@/types/screenshot";
import { screenshotErrorText } from "@/utils/screenshotMessage";
import NoticeBar from "@/components/NoticeBar";

import { formatBytes, formatRelativeTime } from "@/utils/time";

export default function ShotLibrary({ initialItems }: { initialItems: ShotFile[] }) {
  const { t, i18n } = useTranslation();
  const { token } = antdTheme.useToken();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [items, setItems] = useState(initialItems);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [reading, setReading] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [studio, setStudio] = useState<number[]>();
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState<ShotFile[]>([]);
  const [deleteFile, setDeleteFile] = useState(false);
  const [removing, setRemoving] = useState(false);
  const revision = useRef(0);
  const [recognized, setRecognized] = useState("");

  const load = useCallback(async () => {
    const request = ++revision.current;
    try {
      const next = await screenshotLibrary(query.trim(), category);
      if (request !== revision.current) return;
      setItems(next);
      setSelected((paths) => paths.filter((path) => next.some((item) => item.path === path)));
    } catch (caught) {
      if (caught instanceof ScreenshotRequestError) setError(screenshotErrorText(t, caught));
    }
  }, [t, query, category]);

  useEffect(() => {
    ++revision.current;
    setSelected([]);
    const timer = window.setTimeout(() => void load(), 180);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    const stop = listen("screenshot://library", () => void load());
    return () => {
      ++revision.current;
      void stop.then((unlisten) => unlisten());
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

  const pair = selected.flatMap((path) => items.filter((i) => i.path === path && i.kind === "image").map((i) => i.id));
  return (
    <Flex vertical gap={12} className="relative">
      {studio && <ImageStudio sources={studio} close={() => setStudio(undefined)} />}
      <Flex align="center" gap={12} wrap>
        <Typography.Text strong>{t("zdx.label.screenshot.library")}</Typography.Text>
        <Input
          allowClear
          className="min-w-36 flex-1"
          style={{ maxWidth: 340 }}
          prefix={<SearchOutlined />}
          value={query}
          maxLength={200}
          aria-label={t("zdx.label.screenshot.search")}
          placeholder={t("zdx.placeholder.screenshot.search")}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Select
          value={category}
          onChange={setCategory}
          aria-label={t("zdx.label.screenshot.category")}
          popupMatchSelectWidth={false}
          options={["all", "favorite", "image", "scroll", "mp4", "gif", "ocr"].map((value) => ({
            value,
            label: t(`zdx.label.screenshot.categories.${value}`),
          }))}
        />
        {items.length > 0 && (
          <Checkbox
            checked={selected.length === items.length}
            indeterminate={selected.length > 0 && selected.length < items.length}
            onChange={(event) => setSelected(event.target.checked ? items.map((item) => item.path) : [])}
          >
            {t("zdx.label.screenshot.selectAll")}
          </Checkbox>
        )}
        {selected.length === 2 && pair.length === 2 && (
          <Button type="primary" size="small" onClick={() => setStudio(pair)}>
            {t("zdx.label.screenshot.compareImages")}
          </Button>
        )}
        {selected.length > 0 && (
          <Button size="small" onClick={() => confirmRemoval(items.filter((item) => selected.includes(item.path)))}>
            {t("zdx.label.screenshot.removeSelected", { total: selected.length })}
          </Button>
        )}
      </Flex>
      <Modal
        open={pending.length > 0}
        title={t("zdx.label.screenshot.removeHistory")}
        okText={t(deleteFile ? "zdx.label.screenshot.deleteShot" : "zdx.label.screenshot.removeHistory")}
        okButtonProps={{ danger: deleteFile }}
        confirmLoading={removing}
        cancelText={t("zdx.label.screenshot.cancel")}
        onCancel={() => {
          if (!removing) setPending([]);
        }}
        onOk={remove}
      >
        <p className="break-all">
          {pending.length === 1 ? pending[0].path : t("zdx.label.screenshot.removeSelected", { total: pending.length })}
        </p>
        <p>{t("zdx.text.screenshot.keepOriginals")}</p>
        {pending.length === 1 && pending[0].canDeleteFile && (
          <Checkbox checked={deleteFile} disabled={removing} onChange={(event) => setDeleteFile(event.target.checked)}>
            {t("zdx.text.screenshot.permanentDelete")}
          </Checkbox>
        )}
      </Modal>
      {error && <Alert type="error" showIcon message={error} />}
      {notice && (
        <NoticeBar
          sticky
          message={notice}
          tone="success"
          closeLabel={t("zdx.label.clipboard.close")}
          onClose={() => setNotice("")}
        />
      )}
      {items.length === 0 && (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t(
            query || category !== "all" ? "zdx.text.screenshot.noMatches" : "zdx.text.screenshot.libraryEmpty",
          )}
        />
      )}
      {items.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,250px),1fr))] gap-3">
          {items.map((item) => (
            <div
              key={item.path}
              className="flex flex-col overflow-hidden rounded-xl transition-shadow hover:shadow-md"
              style={{
                background: token.colorBgContainer,
                border: "1px solid " + (selected.includes(item.path) ? token.colorPrimary : token.colorBorderSecondary),
                boxShadow: selected.includes(item.path) ? "0 0 0 2px " + token.colorPrimaryBg : undefined,
              }}
            >
              {item.kind === "image" ? (
                <button
                  type="button"
                  className="group cursor-pointer border-none bg-transparent p-0"
                  aria-label={t("zdx.label.screenshot.studio") + " · " + item.name}
                  onClick={() => setStudio([item.id])}
                >
                  <ShotPreview item={item} />
                </button>
              ) : (
                <ShotPreview item={item} />
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
                <Flex gap={8} align="center">
                  <Checkbox
                    aria-label={t("zdx.label.screenshot.selectFile", { name: item.name })}
                    checked={selected.includes(item.path)}
                    onChange={(event) =>
                      setSelected((paths) =>
                        event.target.checked ? [...paths, item.path] : paths.filter((path) => path !== item.path),
                      )
                    }
                  />
                  <Typography.Text className="min-w-0 flex-1 truncate" title={item.text?.trim() || item.name}>
                    {item.text?.trim() || item.name}
                  </Typography.Text>
                  <Button
                    type="text"
                    size="small"
                    aria-pressed={Boolean(item.favorite)}
                    aria-label={t(item.favorite ? "zdx.label.screenshot.unfavorite" : "zdx.label.screenshot.favorite")}
                    onClick={() =>
                      void screenshotLibraryFavorite(item).catch((error) =>
                        setError(screenshotErrorText(t, toScreenshotError(error))),
                      )
                    }
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        d="M12 2l3 6.5 7 .9-5.2 5 1.4 7L12 18l-6.2 3.4 1.4-7L2 9.4l7-.9Z"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        fill={item.favorite ? token.colorWarning : "none"}
                      />
                    </svg>
                  </Button>
                </Flex>
                <div
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
                  style={{ color: token.colorTextSecondary }}
                >
                  <span>
                    {item.scrolling
                      ? t("zdx.label.screenshot.scroll")
                      : item.kind === "video"
                        ? t("zdx.label.screenshot.cardRecord")
                        : t("zdx.label.screenshot.cardCapture")}
                  </span>
                  <span>{formatBytes(item.bytes, i18n.language)}</span>
                  <span>{formatRelativeTime(item.createdAt, i18n.language)}</span>
                </div>
                <div
                  className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-t-solid pt-2"
                  style={{ borderColor: token.colorBorderSecondary }}
                >
                  <Button
                    size="small"
                    icon={<CopyOutlined />}
                    aria-label={t("zdx.label.screenshot.copyShot")}
                    onClick={() => void copy(item.id)}
                  >
                    {t("zdx.label.screenshot.copyShot")}
                  </Button>
                  <div className="flex items-center">
                    {item.kind === "image" && (
                      <ShotAction
                        label={t("zdx.label.screenshot.studio")}
                        icon={<AppstoreOutlined />}
                        onClick={() => setStudio([item.id])}
                      />
                    )}
                    {item.kind === "image" && (
                      <ShotAction
                        label={t("zdx.label.screenshot.annotate")}
                        icon={<EditOutlined />}
                        loading={editing === item.id}
                        disabled={editing !== null && editing !== item.id}
                        onClick={() => void edit(item.id)}
                      />
                    )}
                    <Dropdown
                      trigger={["click"]}
                      placement="bottomRight"
                      menu={{
                        items: [
                          ...(item.kind === "image"
                            ? [
                                {
                                  key: "ocr",
                                  label: t("zdx.label.screenshot.libraryOcr"),
                                  icon: <ScanOutlined />,
                                  disabled: reading !== null,
                                  onClick: () => void recognize(item.id),
                                },
                                {
                                  key: "pin",
                                  label: t("zdx.label.screenshot.pin"),
                                  icon: <PushpinOutlined />,
                                  onClick: () => void pin(item.id),
                                },
                              ]
                            : []),
                          {
                            key: "reveal",
                            label: t("zdx.label.screenshot.reveal"),
                            icon: <FolderOpenOutlined />,
                            onClick: () => void reveal(item.id),
                          },
                          { type: "divider" },
                          {
                            key: "remove",
                            danger: true,
                            label: t("zdx.label.screenshot.removeHistory"),
                            icon: <DeleteOutlined />,
                            onClick: () => confirmRemoval([item]),
                          },
                        ],
                      }}
                    >
                      <Button
                        type="text"
                        size="small"
                        aria-label={t("zdx.label.screenshot.moreActions")}
                        icon={<EllipsisOutlined />}
                      />
                    </Dropdown>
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
        <Typography.Paragraph className="mb-0 max-h-80 overflow-auto whitespace-pre-wrap">
          {recognized}
        </Typography.Paragraph>
      </Modal>
    </Flex>
  );
}

function ShotAction({
  label,
  icon,
  loading,
  disabled,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  loading?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip title={label}>
      <Button
        type="text"
        size="small"
        aria-label={label}
        icon={icon}
        loading={loading}
        disabled={disabled}
        onClick={onClick}
      />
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
    void screenshotLibraryThumb(item.id)
      .then((bytes) => {
        if (!alive) return;
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        objectUrl = URL.createObjectURL(new Blob([buffer], { type: "image/jpeg" }));
        setUrl(objectUrl);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [item.id, item.kind]);

  return (
    <div
      className="flex h-36 items-center justify-center overflow-hidden"
      style={{ background: token.colorFillQuaternary }}
    >
      {url ? (
        <img src={url} alt="" className="h-full w-full object-contain transition-transform group-hover:scale-105" />
      ) : item.kind === "video" ? (
        <VideoCameraOutlined style={{ fontSize: 28, color: token.colorTextTertiary }} />
      ) : (
        <FileImageOutlined style={{ fontSize: 28, color: token.colorTextTertiary }} />
      )}
    </div>
  );
}
