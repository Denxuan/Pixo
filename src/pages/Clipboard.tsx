import { ClipboardRequestError, clipboardSetEnabled, clipboardSetLabel } from "@/api/clipboard";
import { ScreenshotRequestError, screenshotPinClipboard } from "@/api/screenshot";
import { ClearHistoryButton, ClipboardUseHints, DeleteUndo } from "@/components/clipboard/HistoryActions";
import HistoryList from "@/components/clipboard/HistoryList";
import Page from "@/components/Page";
import { useClipboardHistory } from "@/hooks/useClipboard";
import { CLIP_FILTERS, isClipFilter } from "@/types/clipboard";
import { clipboardErrorText, clipboardReasonText, clipboardStatusText } from "@/utils/clipboardMessage";
import { clipGesture, isTextEditingTarget, type ClipGesture } from "@/utils/clipboardGesture";
import { isDesktop } from "@/utils/desktop";
import { screenshotErrorText } from "@/utils/screenshotMessage";
import { DEFAULT_DELETE_SHORTCUT, DEFAULT_PIN_SHORTCUT, eventMatchesShortcut } from "@/utils/shortcut";
import { confirmToolChange } from "@/utils/toolToggle";

export default function ClipboardPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const history = useClipboardHistory();
  const [activeId, setActiveId] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [noticeTone, setNoticeTone] = useState<"success" | "warning">("success");
  const [stickingId, setStickingId] = useState<number | null>(null);
  const askedEnable = useRef(false);
  const [labelDraft, setLabelDraft] = useState("");
  const desktop = isDesktop();
  const active = history.items.find((item) => item.id === activeId) ?? null;

  useEffect(() => {
    const state = location.state as { enable?: boolean } | null;
    if (!state?.enable || askedEnable.current) return;
    askedEnable.current = true;
    navigate("/clipboard", { replace: true, state: null });
    confirmToolChange(t, "clipboard", true, async () => { await clipboardSetEnabled(true); });
  }, [location.state, navigate, t]);

  useEffect(() => {
    setLabelDraft(active?.label ?? "");
  }, [active?.id, active?.label]);

  useEffect(() => {
    if (history.items.length === 0) {
      setActiveId(null);
      return;
    }
    if (!history.items.some((item) => item.id === activeId)) setActiveId(history.items[0].id);
  }, [history.items, activeId]);

  async function saveLabel() {
    if (!active?.pinned) return;
    const next = labelDraft.trim();
    if (next === (active.label ?? "")) return;
    try {
      await clipboardSetLabel(active.id, next);
      await history.reload();
    } catch (error) {
      if (error instanceof ClipboardRequestError) {
        setNoticeTone("warning");
        setNotice(clipboardErrorText(t, error));
      }
    }
  }

  async function applyClip(id: number, gesture: ClipGesture) {
    try {
      const result = await history.copyItem(id, { plain: gesture === "plain", paste: gesture !== "copy" });
      if (result.missing.length > 0) {
        setNoticeTone("warning");
        setNotice(t("zdx.text.clipboard.fileMissing", { count: result.missing.length }));
        return;
      }
      if (result.pasteError) {
        setNoticeTone("warning");
        setNotice(t(result.pasteError === "permission_denied" ? "zdx.text.clipboard.pasteNeedsAccess" : "zdx.text.clipboard.pasteUnsupported"));
        return;
      }
      setNoticeTone("success");
      setNotice(t(gesture === "copy" ? "zdx.text.clipboard.copied" : "zdx.text.clipboard.pasted"));
    } catch (error) {
      if (error instanceof ClipboardRequestError) {
        setNoticeTone("warning");
        setNotice(clipboardErrorText(t, error));
      }
    }
  }

  function choose(id: number, pointer?: { altKey: boolean; shiftKey: boolean }) {
    setActiveId(id);
    void applyClip(id, clipGesture(pasteAutomatically, pointer));
  }

  async function stick(id: number) {
    if (stickingId !== null) return;
    setStickingId(id);
    setNotice("");
    try {
      await screenshotPinClipboard(id);
      setNoticeTone("success");
      setNotice(t("zdx.text.clipboard.stuck"));
    } catch (error) {
      setNoticeTone("warning");
      setNotice(error instanceof ScreenshotRequestError ? screenshotErrorText(t, error) : t("zdx.text.screenshot.error.unknown"));
    } finally {
      setStickingId(null);
    }
  }

  const pinShortcut = history.settings?.pinShortcut || DEFAULT_PIN_SHORTCUT;
  const deleteShortcut = history.settings?.deleteShortcut || DEFAULT_DELETE_SHORTCUT;
  const pasteAutomatically = history.settings?.pasteAutomatically !== false;

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.nativeEvent.isComposing || isTextEditingTarget(event.target)) return;
    if (event.target instanceof Element && event.target.closest("button, a, .ant-dropdown, .ant-select")) return;
    const item = history.items.find((entry) => entry.id === activeId);
    if (!item) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void applyClip(item.id, clipGesture(pasteAutomatically, { altKey: event.altKey, shiftKey: event.shiftKey }));
    } else if (eventMatchesShortcut(event, pinShortcut)) {
      event.preventDefault();
      void history.pinItem(item.id, !item.pinned);
    } else if (eventMatchesShortcut(event, deleteShortcut)) {
      event.preventDefault();
      void history.deleteItem(item.id);
    }
  }

  const status = history.status;
  const reason = clipboardReasonText(t, status?.reason ?? null);
  const details = status ? [
    reason,
    !status.canGlobalShortcut && status.platform.includes("wayland") ? t("zdx.text.clipboard.waylandShortcut") : "",
    status.skippedSensitive > 0 ? t("zdx.text.clipboard.skippedSensitive", { count: status.skippedSensitive }) : "",
    status.skippedTooLarge > 0 ? t("zdx.text.clipboard.skippedTooLarge", { count: status.skippedTooLarge }) : "",
    status.skippedExcluded > 0 ? t("zdx.text.clipboard.skippedExcluded", { count: status.skippedExcluded }) : "",
    status.skippedIgnored > 0 ? t("zdx.text.clipboard.skippedIgnored", { count: status.skippedIgnored }) : "",
  ].filter((line) => line.length > 0) : [];
  const emptyText = status?.enabled ? (history.query ? t("zdx.text.clipboard.noResults") : t("zdx.text.clipboard.empty")) : t("zdx.text.clipboard.disabled");

  return (
    <Page
      fill
      title={t("zdx.label.clipboard.title")}
      description={t("zdx.text.clipboard.description")}
      extra={desktop && (
        <>
          {status?.enabled === false && <Button type="primary" onClick={() => confirmToolChange(t, "clipboard", true, async () => { await clipboardSetEnabled(true); })}>{t("zdx.label.clipboard.enable")}</Button>}
          {status?.enabled && <Button onClick={() => confirmToolChange(t, "clipboard", false, async () => { await clipboardSetEnabled(false); })}>{t("zdx.label.clipboard.disable")}</Button>}
          {status?.enabled && !status.paused && <Button icon={<PauseOutlined />} onClick={() => void history.setPaused(true)}>{t("zdx.label.clipboard.pause")}</Button>}
          {status?.enabled && status.paused && <Button icon={<PlayCircleOutlined />} onClick={() => void history.setPaused(false)}>{t("zdx.label.clipboard.resume")}</Button>}
          <Tooltip title={t("zdx.label.clipboard.readNow")}>
            <Button icon={<ImportOutlined />} aria-label={t("zdx.label.clipboard.readNow")} onClick={() => void history.readNow()} />
          </Tooltip>
          <Tooltip title={t("zdx.label.clipboard.settings")}>
            <Button icon={<SettingOutlined />} aria-label={t("zdx.label.clipboard.settings")} onClick={() => navigate("/settings/clipboard")} />
          </Tooltip>
          <ClearHistoryButton onClear={(all) => history.clearHistory(!all).then(() => { setNoticeTone("success"); setNotice(t(all ? "zdx.text.clipboard.clearedAll" : "zdx.text.clipboard.cleared")); })} />
        </>
      )}
    >
      <Flex vertical gap={16} className="min-h-0 flex-1 overflow-hidden" onKeyDown={onKeyDown}>
        {!desktop && <Alert type="info" showIcon message={t("zdx.text.clipboard.error.desktop_only")} />}

        {desktop && status && (
          <Alert
            type={status.enabled && !status.paused ? "success" : "info"}
            showIcon
            message={clipboardStatusText(t, status.state)}
            description={details.length > 0 ? <Flex vertical gap={4}>{details.map((line) => <span key={line}>{line}</span>)}</Flex> : undefined}
          />
        )}

        {desktop && (
          <>
            {notice && <Alert type={noticeTone} showIcon closable message={notice} onClose={() => setNotice("")} />}
            <DeleteUndo open={history.pendingDeleteId != null} onUndo={() => history.undoDelete()} />
            <Flex gap={12} wrap align="center" justify="space-between">
              <Input
                allowClear
                prefix={<SearchOutlined />}
                value={history.query}
                onChange={(event) => history.setQuery(event.target.value)}
                placeholder={t("zdx.placeholder.clipboard.search")}
                aria-label={t("zdx.label.clipboard.search")}
                className="min-w-[200px] flex-[1_1_240px]"
                style={{ maxWidth: 360 }}
              />
              <Segmented
                value={history.filter}
                options={CLIP_FILTERS.map((item) => ({ label: t(item.label), value: item.id }))}
                onChange={(value) => {
                  if (isClipFilter(value)) history.setFilter(value);
                }}
              />
            </Flex>
            <div className="-mr-2 min-h-0 flex-1 overflow-auto pr-2">
              {history.loading && history.items.length === 0 && (
                <Flex align="center" gap={8}>
                  <Spin size="small" />
                  <Typography.Text type="secondary">{t("zdx.text.clipboard.loading")}</Typography.Text>
                </Flex>
              )}
              {!history.loading && history.items.length === 0 && <Empty className="py-12" image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />}
              {history.items.length > 0 && (
                <>
                  <HistoryList items={history.items} activeId={activeId} onActive={choose} onSelect={setActiveId} onCopy={(id) => { setActiveId(id); void applyClip(id, "copy"); }} onPlain={(id) => { setActiveId(id); void applyClip(id, "plain"); }} onPin={(id, pinned) => void history.pinItem(id, pinned)} onStick={(id) => void stick(id)} stickingId={stickingId} onDelete={(id) => void history.deleteItem(id)} />
                  {history.nextCursor && <Flex justify="center" className="py-2"><Button type="text" onClick={() => void history.loadMore()}>{t("zdx.label.clipboard.loadMore")}</Button></Flex>}
                </>
              )}
            </div>
          </>
        )}

        <div className="mt-auto flex shrink-0 flex-col gap-3">
          {desktop && active?.pinned && (
            <Input
              id="clipboard-pin-title"
              aria-label={t("zdx.label.clipboard.pinTitle")}
              placeholder={t("zdx.placeholder.clipboard.pinTitle")}
              value={labelDraft}
              onChange={(event) => setLabelDraft(event.target.value)}
              onBlur={() => void saveLabel()}
              onPressEnter={() => void saveLabel()}
              style={{ maxWidth: 360 }}
            />
          )}
          {desktop && <ClipboardUseHints pasteAutomatically={pasteAutomatically} />}
          {desktop && history.error && history.error.code !== "desktop_only" && <Alert type="error" showIcon message={clipboardErrorText(t, history.error)} />}
          <Typography.Text type="secondary" className="text-xs">{t("zdx.text.clipboard.privacy")}</Typography.Text>
        </div>
      </Flex>
    </Page>
  );
}
