import { Ellipsis, Pause, Play, Plus, Search, X } from "lucide-react";

import { ClipboardRequestError, clipboardSaveText, clipboardSetEnabled, clipboardSetLabel } from "@/api/clipboard";
import { ScreenshotRequestError, screenshotPinClipboard } from "@/api/screenshot";
import { confirmClipboardClear, ClipboardUseHints } from "@/components/clipboard/HistoryActions";
import ClipPreview from "@/components/clipboard/ClipPreview";
import HistoryList from "@/components/clipboard/HistoryList";
import NoticeBar from "@/components/NoticeBar";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import { StatusDot } from "@/components/ToolState";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Sheet } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import ClipboardSettingsPage from "@/pages/ClipboardSettings";
import { useClipboardHistory } from "@/hooks/useClipboard";
import { CLIP_FILTERS } from "@/types/clipboard";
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
    if (event.target instanceof Element && event.target.closest("button, a, [data-menu], select")) return;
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

  function enableHistory() {
    confirmToolChange(t, "clipboard", true, async () => { await clipboardSetEnabled(true); });
  }

  return (
    <>
      <div className="flex min-h-0 flex-1 overflow-hidden" onKeyDown={onKeyDown}>
        <section className="flex w-[360px] shrink-0 flex-col border-r border-border bg-background">
          <header className="flex items-start justify-between gap-2 px-4 pb-3 pt-4">
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold tracking-tight text-foreground">{t("zdx.label.clipboard.title")}</h1>
              <p className="mt-0.5 text-xs text-muted-foreground">{t("zdx.text.clipboard.description")}</p>
            </div>
            {desktop && status ? <StatusDot tone={statusTone} label={clipboardStatusText(t, status.state)} /> : null}
          </header>
          <div className="flex flex-col gap-2 px-4 pb-3">
            {!desktop && <Alert>{t("zdx.text.clipboard.error.desktop_only")}</Alert>}
            {desktop && problem && <Alert tone="warning">{problem}</Alert>}
            {desktop && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" />
                <Input
                  value={history.query}
                  onChange={(event) => history.setQuery(event.target.value)}
                  placeholder={t("zdx.placeholder.clipboard.search")}
                  aria-label={t("zdx.label.clipboard.search")}
                  className="pl-8 pr-8"
                />
                {history.query ? (
                  <button type="button" aria-label={t("zdx.label.ui.clear")} className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent" onClick={() => history.setQuery("")}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
            )}
            {desktop && (
              <div className="flex flex-wrap gap-1" role="group" aria-label={t("zdx.label.clipboard.filterKind")}>
                {CLIP_FILTERS.map((item) => {
                  const selected = history.filter === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => history.setFilter(item.id)}
                      className={selected
                        ? "h-7 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground"
                        : "h-7 rounded-md px-2.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"}
                    >
                      {t(item.label)}
                    </button>
                  );
                })}
              </div>
            )}
            {desktop && status && (
              <div className="flex items-center gap-1.5">
                {turnedOff && <Button size="sm" onClick={enableHistory}>{t("zdx.label.clipboard.enable")}</Button>}
                {status.enabled && !status.paused && (
                  <Button variant="outline" size="sm" onClick={() => void history.setPaused(true)}>
                    <Pause />
                    {t("zdx.label.clipboard.pause")}
                  </Button>
                )}
                {status.enabled && status.paused && (
                  <Button variant="outline" size="sm" onClick={() => void history.setPaused(false)}>
                    <Play />
                    {t("zdx.label.clipboard.resume")}
                  </Button>
                )}
                {status.enabled && (
                  <Button variant="outline" size="sm" onClick={() => setSaveOpen(true)}>
                    <Plus />
                    {t("zdx.label.clipboard.saveText")}
                  </Button>
                )}
                {status.enabled && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label={t("zdx.label.nav.moreActions")}>
                        <Ellipsis />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      <DropdownMenuItem onSelect={() => void history.readNow()}>{t("zdx.label.clipboard.readNow")}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setSettingsOpen(true)}>{t("zdx.label.clipboard.settings")}</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => confirmClipboardClear(t, false, () => finishClear(false))}>{t("zdx.label.clipboard.clearUnpinned")}</DropdownMenuItem>
                      <DropdownMenuItem destructive onSelect={() => confirmClipboardClear(t, true, () => finishClear(true))}>{t("zdx.label.clipboard.clearPinned")}</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => {
                        setSettingsOpen(false);
                        confirmToolChange(t, "clipboard", false, async () => { await clipboardSetEnabled(false); });
                      }}>{t("zdx.label.clipboard.disable")}</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            )}
          </div>
          <div className="relative min-h-0 flex-1">
            <div className="h-full overflow-auto px-2 pb-3">
              {desktop && history.loading && history.items.length === 0 && (
                <div className="flex items-center gap-2 px-2 py-6 text-sm text-muted-foreground">
                  <Spinner />
                  {t("zdx.text.clipboard.loading")}
                </div>
              )}
              {desktop && !history.loading && history.items.length === 0 && (
                turnedOff && !history.query ? (
                  <div className="flex flex-col items-start gap-3 px-2 py-8">
                    <p className="text-sm text-foreground">{t("zdx.text.clipboard.disabled")}</p>
                    <Button size="sm" onClick={enableHistory}>{t("zdx.label.clipboard.enable")}</Button>
                  </div>
                ) : <p className="px-2 py-8 text-sm text-muted-foreground">{emptyText}</p>
              )}
              {history.items.length > 0 && (
                <HistoryList
                  quiet
                  items={history.items}
                  activeId={activeId}
                  onActive={choose}
                  onSelect={setActiveId}
                  onCopy={(id) => { setActiveId(id); void applyClip(id, "copy"); }}
                  onPlain={(id) => { setActiveId(id); void applyClip(id, "plain"); }}
                  onPin={(id, pinned) => void history.pinItem(id, pinned)}
                  onStick={(id) => void stick(id)}
                  stickingId={stickingId}
                  onDelete={(id) => void history.deleteItem(id)}
                />
              )}
              {history.nextCursor && (
                <div className="flex justify-center py-2">
                  <Button variant="ghost" size="sm" onClick={() => void history.loadMore()}>{t("zdx.label.clipboard.loadMore")}</Button>
                </div>
              )}
            </div>
            {toast && (
              <NoticeBar
                message={toast}
                tone={undoMessage ? "info" : noticeTone}
                closeLabel={t("zdx.label.clipboard.close")}
                onClose={undoMessage ? undefined : () => setNotice("")}
                action={undoMessage ? <Button size="sm" variant="outline" onClick={() => history.undoDelete()}>{t("zdx.label.clipboard.undo")}</Button> : undefined}
              />
            )}
          </div>
          <footer className="flex shrink-0 flex-col gap-2 border-t border-border px-4 py-3">
            {desktop && <ClipboardUseHints pasteAutomatically={pasteAutomatically} />}
            {desktop && history.error && history.error.code !== "desktop_only" && <Alert tone="error">{clipboardErrorText(t, history.error)}</Alert>}
            {desktop && skipped.length > 0 && <p className="text-xs text-muted-foreground">{skipped.join(" ")}</p>}
            <p className="text-xs text-muted-foreground">{t("zdx.text.clipboard.privacy")}</p>
          </footer>
        </section>
        <ClipPreview
          item={active}
          labelDraft={labelDraft}
          onLabelDraft={setLabelDraft}
          onLabelCommit={() => void saveLabel()}
          onCopy={() => { if (active) void applyClip(active.id, "copy"); }}
          onPlain={() => { if (active) void applyClip(active.id, "plain"); }}
          onPin={() => { if (active) void history.pinItem(active.id, !active.pinned); }}
          onStick={() => { if (active) void stick(active.id); }}
          onDelete={() => { if (active) void history.deleteItem(active.id); }}
          sticking={active != null && stickingId === active.id}
        />
      </div>
      <Dialog
        open={saveOpen}
        onOpenChange={(next) => { if (!next && !saving) closeSave(); }}
        title={t("zdx.label.clipboard.saveText")}
        footer={(
          <>
            <Button variant="outline" disabled={saving} onClick={closeSave}>{t("zdx.label.clipboard.cancel")}</Button>
            <Button disabled={saving || saveTitle.trim().length === 0 || saveBody.trim().length === 0} loading={saving} onClick={() => void saveText()}>{t("zdx.label.clipboard.confirm")}</Button>
          </>
        )}
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">{t("zdx.text.clipboard.saveTextHelp")}</p>
          {saveError && <Alert tone="error">{saveError}</Alert>}
          <label className="flex flex-col gap-1.5 text-sm">
            {t("zdx.label.clipboard.saveTextTitle")}
            <Input
              aria-label={t("zdx.label.clipboard.saveTextTitle")}
              placeholder={t("zdx.placeholder.clipboard.saveTextTitle")}
              value={saveTitle}
              maxLength={80}
              onChange={(event) => setSaveTitle(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm">
            {t("zdx.label.clipboard.saveTextBody")}
            <Textarea
              aria-label={t("zdx.label.clipboard.saveTextBody")}
              placeholder={t("zdx.placeholder.clipboard.saveTextBody")}
              value={saveBody}
              rows={5}
              onChange={(event) => setSaveBody(event.target.value)}
            />
          </label>
        </div>
      </Dialog>
      <Sheet open={settingsOpen} onOpenChange={setSettingsOpen} title={t("zdx.label.system.clipboard")}>
        <div className="flex flex-col gap-6">
          {status?.enabled && (
            <SettingGroup>
              <SettingRow label={t("zdx.label.system.clipboardFeature")} description={t("zdx.text.system.toolOn")}>
                <Switch label={t("zdx.label.system.clipboardFeature")} checked onCheckedChange={(value) => {
                  if (!value) {
                    setSettingsOpen(false);
                    confirmToolChange(t, "clipboard", false, async () => { await clipboardSetEnabled(false); });
                  }
                }} />
              </SettingRow>
            </SettingGroup>
          )}
          <ClipboardSettingsPage />
        </div>
      </Sheet>
    </>
  );
}
