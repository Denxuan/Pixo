import ClipPreview from "@/components/clipboard/ClipPreview";
import ClipWorkspace from "@/components/clipboard/ClipWorkspace";
import SearchOptions from "@/components/clipboard/SearchOptions";
import PasteQueue from "@/components/clipboard/PasteQueue";
import { ClipboardRequestError, clipboardSaveText, clipboardSetEnabled } from "@/api/clipboard";
import { confirmClipboardClear, ClipboardUseHints } from "@/components/clipboard/HistoryActions";
import HistoryList from "@/components/clipboard/HistoryList";
import NoticeBar from "@/components/NoticeBar";
import Page from "@/components/Page";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import { StatusDot } from "@/components/ToolState";
import ClipboardSettingsPage from "@/pages/ClipboardSettings";
import { useClipItemActions } from "@/hooks/useClipItemActions";
import { useClipboardHistory } from "@/hooks/useClipboard";
import { CLIP_FILTERS, isClipFilter } from "@/types/clipboard";
import { clipCopyProblem, clipboardErrorText, clipboardReasonText, clipboardRevealLabel, clipboardStatusText } from "@/utils/clipboardMessage";
import { historyStep, isTextEditingTarget, pageClipGesture, pageFieldAllowsShortcut, type ClipGesture } from "@/utils/clipboardGesture";
import { isDesktop } from "@/utils/desktop";
import { DEFAULT_DELETE_SHORTCUT, DEFAULT_PIN_SHORTCUT, eventMatchesShortcut } from "@/utils/shortcut";
import { confirmToolChange } from "@/utils/toolToggle";

export default function ClipboardPage() {
  const { t, i18n } = useTranslation();
  const { token } = antdTheme.useToken();
  const navigate = useNavigate();
  const location = useLocation();
  const history = useClipboardHistory();
  const surface = useRef<HTMLDivElement>(null);
  const [wide,setWide] = useState(false);
  const [preview,setPreview] = useState(true);
  useLayoutEffect(()=>{
    const node=surface.current;
    if(!node)return;
    const observer=new ResizeObserver(([entry])=>setWide(entry.contentRect.width>=700));
    observer.observe(node);
    return ()=>observer.disconnect();
  },[]);
  const [organizing,setOrganizing]=useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [noticeTone, setNoticeTone] = useState<"success" | "warning">("success");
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
  const split = wide && preview && !!active;
  const actions = useClipItemActions((tone, text) => {
    setNoticeTone(tone);
    setNotice(text);
  }, history.reload);

  useEffect(() => {
    if (location.pathname !== "/clipboard") return;
    const state = location.state as { enable?: boolean; openSettings?: boolean } | null;
    if (!state?.enable && !state?.openSettings) return;
    if (state.openSettings) setSettingsOpen(true);
    if (state.enable && !askedEnable.current) {
      askedEnable.current = true;
      confirmToolChange(t, "clipboard", true, async () => { await clipboardSetEnabled(true); });
    }
    navigate("/clipboard", { replace: true, state: null });
  }, [location.pathname, location.state, navigate, t]);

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
    if (!active) return;
    await actions.saveLabel(active.id, active.pinned, active.label, labelDraft);
  }

  async function applyClip(id: number, gesture: ClipGesture) {
    try {
      const result = await history.copyItem(id, { plain: gesture === "plain", paste: false });
      const problem = clipCopyProblem(t, result);
      if (problem) {
        setNoticeTone("warning");
        setNotice(problem);
        return;
      }
      setNoticeTone("success");
      setNotice(t("zdx.text.clipboard.copied"));
    } catch (error) {
      if (error instanceof ClipboardRequestError) {
        setNoticeTone("warning");
        setNotice(clipboardErrorText(t, error));
      }
    }
  }

  function choose(id: number, pointer?: { altKey: boolean; shiftKey: boolean }) {
    setActiveId(id);
    void applyClip(id, pageClipGesture(pointer));
  }

  const pinShortcut = history.settings?.pinShortcut || DEFAULT_PIN_SHORTCUT;
  const deleteShortcut = history.settings?.deleteShortcut || DEFAULT_DELETE_SHORTCUT;
  function onKeyDown(event: React.KeyboardEvent) {
    if (queueOpen || organizing) return;
    if (event.nativeEvent.isComposing) return;
    const target = event.target instanceof Element ? event.target : null;
    if(target?.closest("aside"))return;
    const search = target?.matches("input[data-clip-query]");
    const row = target?.matches('[id^="clip-"]');
    if ((search || row) && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
      && (event.key==="ArrowDown" || event.key==="ArrowUp")) {
      const id=historyStep(history.items.map(item=>item.id),activeId,event.key);
      if(id===null)return;
      event.preventDefault();
      setActiveId(id);
      const next=surface.current?.querySelector<HTMLElement>("#clip-"+id);
      if(row)next?.focus({preventScroll:true});
      next?.scrollIntoView({block:"nearest"});
      return;
    }
    if (isTextEditingTarget(event.target) && !(search && event.key==="Enter")) {
      const pinTitle = Boolean(event.target instanceof Element && event.target.closest("#clipboard-pin-title"));
      if (!pageFieldAllowsShortcut({
        pinTitle,
        pin: eventMatchesShortcut(event, pinShortcut),
        remove: eventMatchesShortcut(event, deleteShortcut),
      })) return;
    }
    if (event.target instanceof Element && event.target.closest("button, a, .ant-dropdown, .ant-select")) return;
    const item = history.items.find((entry) => entry.id === activeId);
    if (!item) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void applyClip(item.id, pageClipGesture({ altKey: event.altKey, shiftKey: event.shiftKey }));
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
        extra={desktop && status && (status.enabled || history.items.length > 0 || history.query) && (
          <>
            <StatusDot tone={statusTone} label={status.paused && status.pauseUntil != null
              ? status.pauseUntil === 0 ? t("zdx.label.clipboard.untilRestart") : t("zdx.text.clipboard.resumeAt", { time: new Date(status.pauseUntil).toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit" }) })
              : clipboardStatusText(t, status.state)} />
            {turnedOff && <Button type="primary" onClick={() => confirmToolChange(t, "clipboard", true, async () => { await clipboardSetEnabled(true); })}>{t("zdx.label.clipboard.enable")}</Button>}
            {status.enabled && !status.paused && <Dropdown trigger={["click"]} menu={{
              items: [
                ...[5,15,30,60].map(minutes => ({ key: String(minutes), label: t("zdx.label.clipboard.pauseMinutes", { minutes }) })),
                { key: "0", label: t("zdx.label.clipboard.untilRestart") },
                { key: "manual", label: t("zdx.label.clipboard.untilResume") },
              ],
              onClick: ({ key }) => void history.setPaused(true, key === "manual" ? undefined : Number(key)),
            }}><Button icon={<PauseOutlined />}>{t("zdx.label.clipboard.pause")}</Button></Dropdown>}
            {status.enabled && status.paused && <Button icon={<PlayCircleOutlined />} onClick={() => void history.setPaused(false)}>{t("zdx.label.clipboard.resume")}</Button>}
            {status.enabled && (
              <Dropdown
                trigger={["click"]}
                menu={{
                  items: [
                    { key: "read", icon: <ImportOutlined />, label: t("zdx.label.clipboard.readNow"), disabled: status.paused },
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
        <Flex ref={surface} vertical gap={10} className="mx-auto min-h-0 w-full max-w-[1200px] flex-1 overflow-hidden" onKeyDown={onKeyDown}>
          {!desktop && <Alert type="info" showIcon message={t("zdx.text.clipboard.error.desktop_only")} />}
          {desktop && problem && <Alert type="warning" showIcon message={problem} />}
          {desktop && skipped.length > 0 && <Typography.Text type="secondary" className="text-xs">{skipped.join(" ")}</Typography.Text>}
          {desktop && (
            <>
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl" style={{
                background:token.colorBgContainer,border:"1px solid "+token.colorBorderSecondary,boxShadow:"0 3px 14px rgba(0,0,0,.04)"}}>
              <Flex gap={10} align="center" className="shrink-0 px-3 pt-3">
                <Input
                  allowClear
                  data-clip-query="true" suffix={<SearchOptions query={history.query} change={history.setQuery} />}
                  prefix={<SearchOutlined />}
                  value={history.query}
                  onChange={(event) => history.setQuery(event.target.value)}
                  placeholder={t("zdx.placeholder.clipboard.search")}
                  aria-label={t("zdx.label.clipboard.search")}
                  variant="filled"
                  className="min-w-0 flex-1"
                  style={{height:38,borderRadius:10}}
                />
                {queueOpen && <PasteQueue items={history.items} close={()=>setQueueOpen(false)} />}
                {wide ? <Segmented
                  value={history.filter}
                  options={CLIP_FILTERS.map((item) => ({ label: t(item.label), value: item.id }))}
                  onChange={(value) => {
                    if (isClipFilter(value)) history.setFilter(value);
                  }}
                /> : <Select aria-label={t("zdx.label.clipboard.filterKind")} value={history.filter}
                  popupMatchSelectWidth={false} options={CLIP_FILTERS.map(item=>({label:t(item.label),value:item.id}))}
                  onChange={history.setFilter}/>}
                {wide && <Tooltip title={t(preview?"zdx.label.clipboard.hideDetails":"zdx.label.clipboard.showDetails")}>
                  <Button aria-label={t(preview?"zdx.label.clipboard.hideDetails":"zdx.label.clipboard.showDetails")}
                    aria-pressed={preview} type="text" style={{color:preview?token.colorPrimary:token.colorTextSecondary}}
                    icon={<EyeOutlined/>} onClick={()=>setPreview(!preview)}/>
                </Tooltip>}
                {status?.enabled && (
                  <Tooltip title={t("zdx.label.clipboard.saveText")}><Button type={split?"default":"primary"} icon={<PlusOutlined />} aria-label={t("zdx.label.clipboard.saveText")} onClick={() => setSaveOpen(true)}>{wide?t("zdx.label.clipboard.saveText"):null}</Button></Tooltip>
                )}
              </Flex>
              <ClipWorkspace queueDisabled={history.items.filter(item=>item.kind==="text").length<2}
                openQueue={()=>setQueueOpen(true)} active={active} query={history.query} change={history.setQuery} dialog={setOrganizing}/>
              <div className="relative flex min-h-0 flex-1 overflow-hidden" style={{borderTop:"1px solid "+token.colorBorderSecondary}}>
                <div className="min-w-0 flex-1 overflow-auto p-2">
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
                      <HistoryList split={split}
                        items={history.items}
                        activeId={activeId}
                        onActive={choose}
                        onSelect={setActiveId}
                        onCopy={(id) => { setActiveId(id); void applyClip(id, "copy"); }}
                        onPlain={(id) => { setActiveId(id); void applyClip(id, "plain"); }}
                        onPin={(id, pinned) => void history.pinItem(id, pinned)}
                        onEditImage={id => void actions.editImage(id)}
                        onStick={(id) => { setNotice(""); void actions.stick(id); }}
                        stickingId={actions.stickingId}
                        onReveal={(id) => { setActiveId(id); setNotice(""); void actions.reveal(id); }}
                        revealingId={actions.revealingId}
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
                {split && active && <ClipPreview item={active} key={active.id+"-"+active.createdAt}
                  copy={()=>void applyClip(active.id,"copy")} pin={()=>void history.pinItem(active.id,!active.pinned)}/>}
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
              <div className="flex shrink-0 items-center justify-between gap-2 px-4 py-2" style={{borderTop:"1px solid "+token.colorBorderSecondary}}>
                <ClipboardUseHints pasteAutomatically={false} paste={false}/>
                <Tooltip title={t("zdx.text.clipboard.privacy")}>
                  <Button type="text" size="small" icon={<InfoCircleOutlined/>} aria-label={t("zdx.label.clipboard.privacyInfo")}/>
                </Tooltip>
              </div>
              </div>
            </>
          )}
          {desktop && history.error && history.error.code !== "desktop_only" && <Alert type="error" showIcon message={clipboardErrorText(t, history.error)} />}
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
