import { ClipboardRequestError, clipboardReveal, clipboardSaveText, clipboardSetEnabled, clipboardSetLabel } from "@/api/clipboard";
import { ScreenshotRequestError, screenshotPinClipboard } from "@/api/screenshot";
import { confirmClipboardClear, ClipboardUseHints } from "@/components/clipboard/HistoryActions";
import HistoryList from "@/components/clipboard/HistoryList";
import NoticeBar from "@/components/NoticeBar";
import Page from "@/components/Page";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import { StatusDot } from "@/components/ToolState";
import ClipboardSettingsPage from "@/pages/ClipboardSettings";
import { useClipboardHistory } from "@/hooks/useClipboard";
import { CLIP_FILTERS, isClipFilter } from "@/types/clipboard";
import { clipboardErrorText, clipboardReasonText, clipboardRevealLabel, clipboardStatusText } from "@/utils/clipboardMessage";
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
  const [revealingId, setRevealingId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const askedEnable = useRef(false);
  const [labelDraft, setLabelDraft] = useState("");
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveTitle, setSaveTitle] = useState("");
  const [saveBody, setSaveBody] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const desktop = isDesktop();
  const active = history.items.find((item) => item.id === activeId) ?? null;

  useEffect(() => {
    const state = location.state as { enable?: boolean; openSettings?: boolean } | null;
    if (!state?.enable && !state?.openSettings) return;
    if (state.openSettings) setSettingsOpen(true);
    if (state.enable && !askedEnable.current) {
      askedEnable.current = true;
      confirmToolChange(t, "clipboard", true, async () => { await clipboardSetEnabled(true); });
    }
    navigate("/clipboard", { replace: true, state: null });
  }, [location.state, navigate, t]);

  useEffect(() => {
    if (!notice || noticeTone !== "success") return;
    const timer = window.setTimeout(() => setNotice(""), 2200);
    return () => window.clearTimeout(timer);
  }, [notice, noticeTone]);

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

  async function reveal(id: number) {
    if (revealingId !== null) return;
    setRevealingId(id);
    setNotice("");
    try {
      const result = await clipboardReveal(id);
      if (result.missing.length > 0) {
        setNoticeTone("warning");
        setNotice(t("zdx.text.clipboard.revealMissing", { count: result.missing.length }));
      }
    } catch (error) {
      setNoticeTone("warning");
      setNotice(error instanceof ClipboardRequestError ? clipboardErrorText(t, error) : t("zdx.text.clipboard.error.unknown"));
    } finally {
      setRevealingId(null);
    }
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
  const wayland = status && !status.canGlobalShortcut && status.platform.includes("wayland") ? t("zdx.text.clipboard.waylandShortcut") : "";
  const stateProblem = status && (status.state === "permission_denied" || status.state === "unsupported") ? clipboardStatusText(t, status.state) : "";
  const problem = [reason, wayland, stateProblem].find((line) => line.length > 0) ?? "";
  const skipped = status ? [
    status.skippedSensitive > 0 ? t("zdx.text.clipboard.skippedSensitive", { count: status.skippedSensitive }) : "",
    status.skippedTooLarge > 0 ? t("zdx.text.clipboard.skippedTooLarge", { count: status.skippedTooLarge }) : "",
    status.skippedExcluded > 0 ? t("zdx.text.clipboard.skippedExcluded", { count: status.skippedExcluded }) : "",
    status.skippedIgnored > 0 ? t("zdx.text.clipboard.skippedIgnored", { count: status.skippedIgnored }) : "",
  ].filter((line) => line.length > 0) : [];
  const emptyText = history.query ? t("zdx.text.clipboard.noResults") : t("zdx.text.clipboard.empty");
  const turnedOff = status?.enabled === false;
  const statusTone = !status || !status.enabled ? "off" : status.paused || status.state !== "running" ? "warn" : "ok";
  const undoMessage = history.pendingDeleteId != null ? t("zdx.text.clipboard.deletedUndo") : "";
  const toast = undoMessage || notice;

  function closeSave() {
    setSaveOpen(false);
    setSaveTitle("");
    setSaveBody("");
    setSaveError("");
  }

  async function saveText() {
    setSaving(true);
    setSaveError("");
    try {
      await clipboardSaveText(saveTitle, saveBody);
      setSaving(false);
      closeSave();
      setNoticeTone("success");
      setNotice(t("zdx.text.clipboard.saved"));
    } catch (error) {
      setSaving(false);
      if (error instanceof ClipboardRequestError) setSaveError(clipboardErrorText(t, error));
    }
  }

  function finishClear(all: boolean) {
    return history.clearHistory(!all).then(() => {
      setNoticeTone("success");
      setNotice(t(all ? "zdx.text.clipboard.clearedAll" : "zdx.text.clipboard.cleared"));
    });
  }

  return (
    <>
      <Page
        fill
        title={t("zdx.label.clipboard.title")}
        description={t("zdx.text.clipboard.description")}
        extra={desktop && status && (status.enabled || history.items.length > 0 || history.query) && (
          <>
            <StatusDot tone={statusTone} label={clipboardStatusText(t, status.state)} />
            {turnedOff && <Button type="primary" onClick={() => confirmToolChange(t, "clipboard", true, async () => { await clipboardSetEnabled(true); })}>{t("zdx.label.clipboard.enable")}</Button>}
            {status.enabled && !status.paused && <Button icon={<PauseOutlined />} onClick={() => void history.setPaused(true)}>{t("zdx.label.clipboard.pause")}</Button>}
            {status.enabled && status.paused && <Button icon={<PlayCircleOutlined />} onClick={() => void history.setPaused(false)}>{t("zdx.label.clipboard.resume")}</Button>}
            {status.enabled && (
              <Dropdown
                trigger={["click"]}
                menu={{
                  items: [
                    { key: "read", icon: <ImportOutlined />, label: t("zdx.label.clipboard.readNow") },
                    { key: "settings", icon: <SettingOutlined />, label: t("zdx.label.clipboard.settings") },
                    { type: "divider" },
                    { key: "clear", label: t("zdx.label.clipboard.clearUnpinned") },
                    { key: "clearAll", danger: true, label: t("zdx.label.clipboard.clearPinned") },
                    { type: "divider" },
                    { key: "disable", label: t("zdx.label.clipboard.disable") },
                  ],
                  onClick: ({ key }) => {
                    if (key === "read") void history.readNow();
                    if (key === "settings") setSettingsOpen(true);
                    if (key === "clear") confirmClipboardClear(t, false, () => finishClear(false));
                    if (key === "clearAll") confirmClipboardClear(t, true, () => finishClear(true));
                    if (key === "disable") {
                      setSettingsOpen(false);
                      confirmToolChange(t, "clipboard", false, async () => { await clipboardSetEnabled(false); });
                    }
                  },
                }}
              >
                <Button aria-label={t("zdx.label.nav.moreActions")} icon={<EllipsisOutlined />} />
              </Dropdown>
            )}
          </>
        )}
      >
        <Flex vertical gap={16} className="min-h-0 flex-1 overflow-hidden" onKeyDown={onKeyDown}>
          {!desktop && <Alert type="info" showIcon message={t("zdx.text.clipboard.error.desktop_only")} />}
          {desktop && problem && <Alert type="warning" showIcon message={problem} />}
          {desktop && skipped.length > 0 && <Typography.Text type="secondary" className="text-xs">{skipped.join(" ")}</Typography.Text>}
          {desktop && (
            <>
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
                {status?.enabled && (
                  <Button icon={<PlusOutlined />} onClick={() => setSaveOpen(true)}>{t("zdx.label.clipboard.saveText")}</Button>
                )}
              </Flex>
              <div className="relative -mr-2 min-h-0 flex-1">
                <div className="h-full overflow-auto pr-2">
                  {history.loading && history.items.length === 0 && (
                    <Flex align="center" gap={8}>
                      <Spin size="small" />
                      <Typography.Text type="secondary">{t("zdx.text.clipboard.loading")}</Typography.Text>
                    </Flex>
                  )}
                  {!history.loading && history.items.length === 0 && (
                    turnedOff && !history.query ? (
                      <div className="flex flex-wrap items-center gap-3 py-12">
                        <Typography.Text>{t("zdx.text.clipboard.disabled")}</Typography.Text>
                        <Button type="primary" onClick={() => confirmToolChange(t, "clipboard", true, async () => { await clipboardSetEnabled(true); })}>{t("zdx.label.clipboard.enable")}</Button>
                      </div>
                    ) : <Empty className="py-12" image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />
                  )}
                  {history.items.length > 0 && (
                    <>
                      <HistoryList
                        items={history.items}
                        activeId={activeId}
                        onActive={choose}
                        onSelect={setActiveId}
                        onCopy={(id) => { setActiveId(id); void applyClip(id, "copy"); }}
                        onPlain={(id) => { setActiveId(id); void applyClip(id, "plain"); }}
                        onPin={(id, pinned) => void history.pinItem(id, pinned)}
                        onStick={(id) => void stick(id)}
                        stickingId={stickingId}
                        onReveal={(id) => { setActiveId(id); void reveal(id); }}
                        revealingId={revealingId}
                        revealLabel={clipboardRevealLabel(t, status?.platform)}
                        onDelete={(id) => void history.deleteItem(id)}
                        labelFor={(item) => item.pinned ? (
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
                        ) : null}
                      />
                      {history.nextCursor && <Flex justify="center" className="py-2"><Button type="text" onClick={() => void history.loadMore()}>{t("zdx.label.clipboard.loadMore")}</Button></Flex>}
                    </>
                  )}
                </div>
                {toast && (
                  <NoticeBar
                    message={toast}
                    tone={undoMessage ? "info" : noticeTone}
                    closeLabel={t("zdx.label.clipboard.close")}
                    onClose={undoMessage ? undefined : () => setNotice("")}
                    action={undoMessage ? <Button size="small" onClick={() => history.undoDelete()}>{t("zdx.label.clipboard.undo")}</Button> : undefined}
                  />
                )}
              </div>
            </>
          )}
          <div className="mt-auto flex shrink-0 flex-col gap-3">
            {desktop && <ClipboardUseHints pasteAutomatically={pasteAutomatically} />}
            {desktop && history.error && history.error.code !== "desktop_only" && <Alert type="error" showIcon message={clipboardErrorText(t, history.error)} />}
            <Typography.Text type="secondary" className="text-xs">{t("zdx.text.clipboard.privacy")}</Typography.Text>
          </div>
        </Flex>
      </Page>
      <Modal
        title={t("zdx.label.clipboard.saveText")}
        open={saveOpen}
        okText={t("zdx.label.clipboard.confirm")}
        cancelText={t("zdx.label.clipboard.cancel")}
        confirmLoading={saving}
        okButtonProps={{ disabled: saveTitle.trim().length === 0 || saveBody.trim().length === 0 }}
        onCancel={() => { if (!saving) closeSave(); }}
        onOk={() => void saveText()}
        destroyOnHidden
      >
        <Flex vertical gap={12}>
          <Typography.Paragraph type="secondary" className="!mb-0">{t("zdx.text.clipboard.saveTextHelp")}</Typography.Paragraph>
          {saveError && <Alert type="error" showIcon message={saveError} />}
          <Flex vertical gap={4}>
            <span>{t("zdx.label.clipboard.saveTextTitle")}</span>
            <Input
              aria-label={t("zdx.label.clipboard.saveTextTitle")}
              placeholder={t("zdx.placeholder.clipboard.saveTextTitle")}
              value={saveTitle}
              maxLength={80}
              onChange={(event) => setSaveTitle(event.target.value)}
            />
          </Flex>
          <Flex vertical gap={4}>
            <span>{t("zdx.label.clipboard.saveTextBody")}</span>
            <Input.TextArea
              aria-label={t("zdx.label.clipboard.saveTextBody")}
              placeholder={t("zdx.placeholder.clipboard.saveTextBody")}
              value={saveBody}
              autoSize={{ minRows: 3, maxRows: 8 }}
              onChange={(event) => setSaveBody(event.target.value)}
            />
          </Flex>
        </Flex>
      </Modal>
      <Drawer title={t("zdx.label.system.clipboard")} open={settingsOpen} onClose={() => setSettingsOpen(false)} width={480} destroyOnHidden>
        <Flex vertical gap={24}>
          {status?.enabled && (
            <SettingGroup>
              <SettingRow label={t("zdx.label.system.clipboardFeature")} description={t("zdx.text.system.toolOn")}>
                <Switch aria-label={t("zdx.label.system.clipboardFeature")} checked onChange={(value) => {
                  if (!value) {
                    setSettingsOpen(false);
                    confirmToolChange(t, "clipboard", false, async () => { await clipboardSetEnabled(false); });
                  }
                }} />
              </SettingRow>
            </SettingGroup>
          )}
          <ClipboardSettingsPage />
        </Flex>
      </Drawer>
    </>
  );
}
