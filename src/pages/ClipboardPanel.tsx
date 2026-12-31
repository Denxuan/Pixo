import ClipWorkspace from "@/components/clipboard/ClipWorkspace";
import SearchOptions from "@/components/clipboard/SearchOptions";
import PasteQueue from "@/components/clipboard/PasteQueue";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { ClipboardRequestError, dismissClipboardPanel } from "@/api/clipboard";
import { ClearHistoryButton, ClipboardUseHints, confirmClipboardClear } from "@/components/clipboard/HistoryActions";
import HistoryList from "@/components/clipboard/HistoryList";
import NoticeBar from "@/components/NoticeBar";
import { useClipItemActions } from "@/hooks/useClipItemActions";
import { useClipboardHistory } from "@/hooks/useClipboard";
import { CLIP_FILTERS, isClipFilter } from "@/types/clipboard";
import { clipCopyProblem, clipboardErrorText, clipboardRevealLabel } from "@/utils/clipboardMessage";
import { clipboardArrowAction, clipGesture, isTextEditingTarget, panelFieldAllowsShortcut, panelPinKey, panelHelpKey, pasteAlreadyClosedPanel, takeArrowMove } from "@/utils/clipboardGesture";
import { isDesktop } from "@/utils/desktop";
import { DEFAULT_DELETE_SHORTCUT, DEFAULT_PIN_SHORTCUT, eventMatchesShortcut, formatShortcut, isApplePlatform } from "@/utils/shortcut";

function focusSearch(force = false) {
  const active = document.activeElement;
  if (!force && active instanceof HTMLElement && active.id === "clipboard-pin-title") return;
  const field = document.getElementById("clipboard-panel-search");
  const input = field instanceof HTMLInputElement ? field : field?.querySelector("input");
  if (!(input instanceof HTMLInputElement) || active === input) return;
  input.focus({ preventScroll: true });
  const end = input.value.length;
  input.setSelectionRange(end, end);
}

export default function ClipboardPanel() {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const history = useClipboardHistory();
  const [organizing,setOrganizing]=useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [message, setMessage] = useState("");
  const [messageTone, setMessageTone] = useState<"success" | "warning">("success");
  const [clearOpen, setClearOpen] = useState(false);
  const [labelDraft, setLabelDraft] = useState("");
  const copyTimer = useRef(0);
  const copySeq = useRef(0);
  const panelSession = useRef(0);
  const selectedId = useRef<number | null>(null);
  const pendingClose = useRef<number | null>(null);
  const titleFocus = useRef<(() => void) | null>(null);
  const labelFocused = useRef(false);
  const focusTitle = useRef(false);
  const clearOpenRef = useRef(false);
  const composingRef = useRef(false);
  const moveRef = useRef<(delta: number) => void>(() => {});
  const indexRef = useRef(0);
  const itemsRef = useRef(history.items);
  const copyOnSelectRef = useRef(true);
  const listScroll = useRef<HTMLDivElement | null>(null);
  const chooseRef = useRef<(id: number, pointer?: { altKey: boolean; shiftKey: boolean }) => void>(() => {});
  const selectOnlyRef = useRef<(id: number) => void>(() => {});
  const copyRowRef = useRef<(id: number) => void>(() => {});
  const plainRowRef = useRef<(id: number) => void>(() => {});
  const pinRowRef = useRef<(id: number, pinned: boolean) => void>(() => {});
  const stickRowRef = useRef<(id: number) => void>(() => {});
  const revealRowRef = useRef<(id: number) => void>(() => {});
  const deleteRowRef = useRef<(id: number) => void>(() => {});
  const onActive = useCallback((id: number, pointer?: { altKey: boolean; shiftKey: boolean }) => chooseRef.current(id, pointer), []);
  const onSelect = useCallback((id: number) => selectOnlyRef.current(id), []);
  const onCopy = useCallback((id: number) => copyRowRef.current(id), []);
  const onPlain = useCallback((id: number) => plainRowRef.current(id), []);
  const onPin = useCallback((id: number, pinned: boolean) => pinRowRef.current(id, pinned), []);
  const onStick = useCallback((id: number) => stickRowRef.current(id), []);
  const onReveal = useCallback((id: number) => revealRowRef.current(id), []);
  const onDelete = useCallback((id: number) => deleteRowRef.current(id), []);
  indexRef.current = index;
  itemsRef.current = history.items;
  clearOpenRef.current = clearOpen || queueOpen || organizing;
  const copyOnSelect = history.settings?.copyOnSelect !== false;
  copyOnSelectRef.current = copyOnSelect;
  const pasteAutomatically = history.settings?.pasteAutomatically !== false;
  const macos = isApplePlatform();
  const pinShortcut = history.settings?.pinShortcut || DEFAULT_PIN_SHORTCUT;
  const deleteShortcut = history.settings?.deleteShortcut || DEFAULT_DELETE_SHORTCUT;
  const shortcutHelp = {
    pin: formatShortcut(pinShortcut, macos),
    remove: formatShortcut(deleteShortcut, macos),
    option: macos ? "⌥" : "Alt",
    command: macos ? "⌘" : "Ctrl",
  };
  const plainShortcut = formatShortcut("Alt+Shift+Enter", macos);
  const panelHelp = t(panelHelpKey(pasteAutomatically, copyOnSelect), { ...shortcutHelp, plain: plainShortcut });
  const numberShortcuts = useMemo(() => Array.from({ length: 9 }, (_, position) => {
    const number = String(position + 1);
    return {
      copy: formatShortcut(`CommandOrControl+${number}`, macos),
      paste: formatShortcut(`Alt+${number}`, macos),
    };
  }), [macos]);
  const active = history.items[index];
  const actions = useClipItemActions((tone, text) => {
    setMessageTone(tone);
    setMessage(text);
  }, history.reload);

  useEffect(() => {
    if (history.error) {
      setMessageTone("warning");
      setMessage(clipboardErrorText(t, history.error));
    }
  }, [history.error, t]);

  useEffect(() => {
    return () => window.clearTimeout(copyTimer.current);
  }, []);

  useEffect(() => {
    const nodes = [document.documentElement, document.body, document.getElementById("root")].filter((node): node is HTMLElement => node instanceof HTMLElement);
    const previous = nodes.map((node) => node.style.background);
    for (const node of nodes) node.style.background = "transparent";
    return () => {
      nodes.forEach((node, position) => {
        node.style.background = previous[position] ?? "";
      });
    };
  }, []);

  useEffect(() => {
    let focusTimer = 0;
    const onShown = () => {
      setQueueOpen(false);
      panelSession.current += 1;
      copySeq.current += 1;
      window.clearTimeout(copyTimer.current);
      history.clearQuery();
      history.setFilter("all");
      selectedId.current = null;
      indexRef.current = 0;
      setIndex(0);
      listScroll.current?.scrollTo({ top: 0 });
      setMessage("");
      setMessageTone("success");
      const focus = () => focusSearch(true);
      focus();
      window.requestAnimationFrame(focus);
      window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(focus, 30);
    };
    window.addEventListener("clipboard-panel-shown", onShown);
    return () => {
      window.removeEventListener("clipboard-panel-shown", onShown);
      window.clearTimeout(focusTimer);
    };
  }, [history.clearQuery]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => focusSearch(true));
    const later = window.setTimeout(() => focusSearch(true), 50);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(later);
    };
  }, []);

  useEffect(() => {
    const onCompositionStart = () => {
      composingRef.current = true;
    };
    const onCompositionEnd = () => {
      composingRef.current = false;
    };
    const onKey = (event: KeyboardEvent) => {
      const delta = event.key === "ArrowDown" || event.code === "ArrowDown" || event.keyCode === 40 || event.keyCode === 125
        ? 1
        : event.key === "ArrowUp" || event.code === "ArrowUp" || event.keyCode === 38 || event.keyCode === 126
          ? -1
          : null;
      if (delta == null) return;
      if (clipboardArrowAction(event.target, { composing: event.isComposing || composingRef.current, dialogOpen: clearOpenRef.current }) === "ignore") return;
      event.preventDefault();
      event.stopPropagation();
      if (!takeArrowMove("dom", document.documentElement.hasAttribute("data-native-arrows"))) return;
      moveRef.current(delta);
    };
    const onMove = (event: Event) => {
      const delta = (event as CustomEvent<number>).detail;
      if (delta !== 1 && delta !== -1) return;
      if (clipboardArrowAction(document.activeElement, { composing: composingRef.current, dialogOpen: clearOpenRef.current }) === "ignore") return;
      if (!takeArrowMove("native", document.documentElement.hasAttribute("data-native-arrows"))) return;
      moveRef.current(delta);
    };
    window.addEventListener("compositionstart", onCompositionStart);
    window.addEventListener("compositionend", onCompositionEnd);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("clipboard-panel-move", onMove);
    return () => {
      window.removeEventListener("compositionstart", onCompositionStart);
      window.removeEventListener("compositionend", onCompositionEnd);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("clipboard-panel-move", onMove);
    };
  }, []);

  useEffect(() => {
    let hideTimer = 0;
    let armTimer = 0;
    let armed = false;
    const onFocus = () => {
      window.clearTimeout(hideTimer);
      window.clearTimeout(armTimer);
      armed = false;
      if (labelFocused.current || focusTitle.current) return;
      focusSearch();
      window.setTimeout(focusSearch, 30);
      armTimer = window.setTimeout(() => {
        armed = document.hasFocus();
      }, 600);
    };
    const onBlur = () => {
      window.clearTimeout(hideTimer);
      window.clearTimeout(armTimer);
      if (!armed) return;
      armed = false;
      hideTimer = window.setTimeout(() => {
        if (document.hasFocus()) return;
        dismissClipboardPanel();
      }, 200);
    };
    const onShown = () => {
      window.clearTimeout(hideTimer);
      window.clearTimeout(armTimer);
      armed = false;
      armTimer = window.setTimeout(() => {
        armed = document.hasFocus();
      }, 600);
    };
    if (!isDesktop()) return;
    const unlisten = getCurrentWindow().onFocusChanged(({ payload }) => {
      if (payload) onFocus();
    });
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    window.addEventListener("clipboard-panel-shown", onShown);
    if (document.hasFocus()) onFocus();
    return () => {
      void unlisten.then((stop) => stop());
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("clipboard-panel-shown", onShown);
      window.clearTimeout(hideTimer);
      window.clearTimeout(armTimer);
    };
  }, []);

  useEffect(() => {
    const id = selectedId.current;
    if (id != null) {
      const next = history.items.findIndex((item) => item.id === id);
      if (next >= 0) {
        if (next !== index) setIndex(next);
        return;
      }
    }
    const clamped = Math.min(index, Math.max(history.items.length - 1, 0));
    if (clamped !== index) setIndex(clamped);
    selectedId.current = history.items[clamped]?.id ?? null;
  }, [history.items, index]);

  useEffect(() => {
    if (!active) return;
    document.getElementById(`clip-${active.id}`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  useEffect(() => {
    if (labelFocused.current) return;
    setLabelDraft(active?.label ?? "");
  }, [active?.id, active?.label]);

  useEffect(() => {
    if (!active?.pinned || !focusTitle.current) return;
    focusTitle.current = false;
    const focus = titleFocus.current;
    const frame = window.requestAnimationFrame(() => focus?.());
    return () => window.cancelAnimationFrame(frame);
  }, [active?.id, active?.pinned]);

  async function useItem(id: number, mode: "copy" | "paste" | "plain", dismiss: boolean) {
    const seq = ++copySeq.current;
    const session = panelSession.current;
    try {
      const result = await history.copyItem(id, { plain: mode === "plain", paste: mode !== "copy", reorder: dismiss });
      if (seq !== copySeq.current || session !== panelSession.current) return;
      const problem = clipCopyProblem(t, result);
      if (problem) {
        pendingClose.current = null;
        setMessageTone("warning");
        setMessage(problem);
        return;
      }
      if (dismiss && !pasteAlreadyClosedPanel(mode)) dismissClipboardPanel();
    } catch (error) {
      if (seq !== copySeq.current || session !== panelSession.current) return;
      pendingClose.current = null;
      setMessageTone("warning");
      if (error instanceof ClipboardRequestError) setMessage(clipboardErrorText(t, error));
    }
  }

  function selectOnly(id: number) {
    const next = history.items.findIndex((item) => item.id === id);
    if (next < 0) return;
    selectedId.current = id;
    setIndex(next);
  }

  function choose(id: number, pointer?: { altKey: boolean; shiftKey: boolean }) {
    const next = history.items.findIndex((item) => item.id === id);
    if (next >= 0) {
      selectedId.current = id;
      setIndex(next);
    }
    const gesture = clipGesture(pasteAutomatically, pointer);
    const explicit = Boolean(pointer?.altKey);
    if (!explicit && !pasteAutomatically && !copyOnSelect) {
      selectOnly(id);
      return;
    }
    pendingClose.current = id;
    window.clearTimeout(copyTimer.current);
    void useItem(id, gesture, true);
  }

  function queueCopy(id: number) {
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => void useItem(id, "copy", false), 120);
  }

  function move(delta: number) {
    const current = indexRef.current;
    const items = itemsRef.current;
    if (delta > 0 && current >= items.length - 1 && history.nextCursor) {
      void history.loadMore();
      return;
    }
    const next = Math.min(Math.max(current + delta, 0), Math.max(items.length - 1, 0));
    const item = items[next];
    if (!item || next === current) return;
    indexRef.current = next;
    selectedId.current = item.id;
    setIndex(next);
    if (copyOnSelectRef.current) queueCopy(item.id);
  }
  moveRef.current = move;
  chooseRef.current = choose;
  selectOnlyRef.current = selectOnly;
  copyRowRef.current = (id) => {
    window.clearTimeout(copyTimer.current);
    void useItem(id, "copy", true);
  };
  plainRowRef.current = (id) => {
    window.clearTimeout(copyTimer.current);
    void useItem(id, "plain", true);
  };
  pinRowRef.current = (id, pinned) => {
    if (pinned && active?.id === id) focusTitle.current = true;
    void history.pinItem(id, pinned);
  };
  stickRowRef.current = (id) => {
    setMessage("");
    void actions.stick(id);
  };
  revealRowRef.current = (id) => {
    window.clearTimeout(copyTimer.current);
    setMessage("");
    void actions.reveal(id);
  };
  deleteRowRef.current = (id) => void history.deleteItem(id);

  function askClear(all: boolean) {
    window.clearTimeout(copyTimer.current);
    setClearOpen(true);
    confirmClipboardClear(t, all, () => history.clearHistory(!all).then(() => {
      setMessageTone("success");
      setMessage(t(all ? "zdx.text.clipboard.clearedAll" : "zdx.text.clipboard.cleared"));
    }).catch((error: unknown) => {
      if (error instanceof ClipboardRequestError) setMessage(clipboardErrorText(t, error));
    }), () => setClearOpen(false));
  }

  async function saveLabel() {
    if (!active) return;
    await actions.saveLabel(active.id, active.pinned, active.label, labelDraft);
  }

  async function pinActive(pinned: boolean) {
    if (!active) return;
    if (pinned) focusTitle.current = true;
    await history.pinItem(active.id, pinned);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (queueOpen || organizing) return;
    if (clearOpen || event.nativeEvent.isComposing || event.getModifierState("AltGraph")) return;
    if (isTextEditingTarget(event.target)) {
      const pinTitle = Boolean(event.target instanceof Element && event.target.closest("#clipboard-pin-title"));
      if (pinTitle && event.key === "Escape") {
        event.preventDefault();
        const field = event.target instanceof Element ? event.target.closest("#clipboard-pin-title") : null;
        if (field instanceof HTMLElement) field.blur();
        return;
      }
      const editingShortcut = !pinTitle && (eventMatchesShortcut(event, pinShortcut)
        || (!history.query && eventMatchesShortcut(event, deleteShortcut)));
      if (!editingShortcut && !panelFieldAllowsShortcut({
        pinTitle,
        query: history.query,
        key: event.key,
        code: event.code,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        repeat: event.repeat,
      })) return;
    }
    if (event.key !== "Escape" && event.target instanceof Element && event.target.closest(".ant-select-open, .ant-select-dropdown")) return;
    const pinKey = panelPinKey({ code: event.code, query: history.query, repeat: event.repeat, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey });
    const digit = /^Digit([1-9])$/.exec(event.code) ?? /^Numpad([1-9])$/.exec(event.code);
    const position = digit ? Number(digit[1]) - 1 : null;
    if (event.key === "Escape") {
      event.preventDefault();
      dismissClipboardPanel();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
    } else if (event.key === "Backspace" && event.altKey && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      askClear(event.shiftKey);
    } else if (position !== null && (event.metaKey || event.ctrlKey) && !event.altKey) {
      const item = history.items[position];
      if (!item) return;
      event.preventDefault();
      window.clearTimeout(copyTimer.current);
      void useItem(item.id, "copy", true);
    } else if (position !== null && event.altKey && !event.metaKey && !event.ctrlKey) {
      const item = history.items[position];
      if (!item) return;
      event.preventDefault();
      window.clearTimeout(copyTimer.current);
      void useItem(item.id, event.shiftKey ? "plain" : "paste", true);
    } else if (event.key === "Enter") {
      if (event.target instanceof Element && event.target.closest("button")) return;
      event.preventDefault();
      window.clearTimeout(copyTimer.current);
      const item = itemsRef.current[indexRef.current];
      if (item) choose(item.id, { altKey: event.altKey, shiftKey: event.shiftKey });
    } else if (pinKey) {
      const item = history.items.find((entry) => entry.pinKey === pinKey);
      if (!item) return;
      event.preventDefault();
      window.clearTimeout(copyTimer.current);
      void useItem(item.id, pasteAutomatically ? "paste" : "copy", true);
    } else if (eventMatchesShortcut(event, pinShortcut)) {
      event.preventDefault();
      if (active) void pinActive(!active.pinned);
    } else if (eventMatchesShortcut(event, deleteShortcut)) {
      event.preventDefault();
      window.clearTimeout(copyTimer.current);
      if (active) void history.deleteItem(active.id);
    }
  }

  const helpContent = (
    <Flex vertical gap={6} style={{ maxWidth: 320 }}>
      <span>{panelHelp}</span>
      {macos && <span>{t("zdx.text.clipboard.hintPasteAccess")}</span>}
    </Flex>
  );

  return (
    <div className="box-border h-full" style={{ padding: "8px 12px 12px 8px", background: "transparent" }}>
    <Flex
      vertical
      className="pixo-panel-card h-full overflow-hidden"
      onKeyDownCapture={onKeyDown}
      aria-label={t("zdx.label.clipboard.title")}
      style={{
        color: token.colorText,
        border: `1px solid ${token.colorBorder}`,
        borderRadius: 16,
        boxShadow: "0 10px 28px rgba(0, 0, 0, 0.18)",
      }}
    >
      <div data-tauri-drag-region className="flex shrink-0 items-center gap-2 px-3 pt-3">
        <Input
          id="clipboard-panel-search"
          variant="filled" style={{height:38,borderRadius:10}}
          allowClear
          data-clip-query="true" suffix={<SearchOptions query={history.query} change={history.setQuery} />}
                  prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
          value={history.query}
          onChange={(event) => history.setQuery(event.target.value)}
          placeholder={t("zdx.placeholder.clipboard.search")}
          aria-label={t("zdx.label.clipboard.search")}
          className="min-w-0 flex-1"
        />
        {queueOpen && <PasteQueue panel items={history.items} close={()=>setQueueOpen(false)} />}
        <Select
          value={history.filter}
          aria-label={t("zdx.label.clipboard.filterKind")}
          popupMatchSelectWidth={false}
          onChange={(value) => {
            if (isClipFilter(value)) history.setFilter(value);
          }}
          options={CLIP_FILTERS.map((item) => ({ value: item.id, label: t(item.label) }))}
        />
      </div>
      <ClipWorkspace queueDisabled={history.items.filter(item=>item.kind==="text").length<2} openQueue={()=>{window.clearTimeout(copyTimer.current);setQueueOpen(true)}} active={active} query={history.query} change={history.setQuery} dialog={v=>{window.clearTimeout(copyTimer.current);setOrganizing(v)}} />
      <div className="relative min-h-0 flex-1" style={{borderTop:"1px solid "+token.colorBorderSecondary}}>
        <div ref={listScroll} className="absolute inset-0 overflow-auto p-2">
          {history.items.length === 0 && <Empty className="py-10" image={Empty.PRESENTED_IMAGE_SIMPLE} description={history.query ? t("zdx.text.clipboard.noResults") : t("zdx.text.clipboard.empty")} />}
          {history.items.length > 0 && (
            <HistoryList
              items={history.items}
              activeId={active?.id ?? null}
              onActive={onActive}
              onSelect={onSelect}
              onCopy={onCopy}
              onPlain={onPlain}
              onPin={onPin}
              onEditImage={id => { window.clearTimeout(copyTimer.current); void actions.editImage(id).then(ok => { if (ok) dismissClipboardPanel(); }); }}
              onStick={onStick}
              stickingId={actions.stickingId}
              onReveal={onReveal}
              revealingId={actions.revealingId}
              revealLabel={clipboardRevealLabel(t, history.status?.platform)}
              onDelete={onDelete}
              numberShortcuts={numberShortcuts}
              labelFor={(item) => item.pinned && item.id === active?.id ? (
                <Input
                  id="clipboard-pin-title"
                  size="small"
                  aria-label={t("zdx.label.clipboard.pinTitle")}
                  placeholder={t("zdx.placeholder.clipboard.pinTitle")}
                  value={labelDraft}
                  onChange={(event) => setLabelDraft(event.target.value)}
                  ref={(node) => {
                    titleFocus.current = () => node?.focus();
                  }}
                  onFocus={() => { labelFocused.current = true; }}
                  onBlur={() => {
                    labelFocused.current = false;
                    void saveLabel();
                  }}
                  onPressEnter={() => void saveLabel()}
                />
              ) : null}
            />
          )}
          {history.nextCursor && (
            <Flex justify="center" className="py-2">
              <Button type="text" onClick={() => void history.loadMore()}>{t("zdx.label.clipboard.loadMore")}</Button>
            </Flex>
          )}
        </div>
        {(message || history.pendingDeleteId != null) && (
          <NoticeBar
            message={history.pendingDeleteId != null ? t("zdx.text.clipboard.deletedUndo") : message}
            tone={history.pendingDeleteId != null ? "info" : messageTone}
            action={history.pendingDeleteId != null ? <Button size="small" onClick={() => history.undoDelete()}>{t("zdx.label.clipboard.undo")}</Button> : undefined}
            closeLabel={t("zdx.label.clipboard.close")}
            onClose={history.pendingDeleteId != null ? undefined : () => setMessage("")}
          />
        )}
      </div>
      <div data-tauri-drag-region className="flex h-10 shrink-0 items-center gap-2 pl-3 pr-1.5" style={{ borderTop: `1px solid ${token.colorBorder}`, background: token.colorFillQuaternary }}>
        <div className="min-w-0 flex-1 overflow-hidden">
          <ClipboardUseHints pasteAutomatically={pasteAutomatically} />
        </div>
        <Flex align="center" className="shrink-0">
          <Tooltip
            title={helpContent}
            placement="topRight"
            styles={{
              root: { maxWidth: 320 },
              container: { maxWidth: 320, maxHeight: "min(240px, calc(100vh - 80px))", overflow: "auto" },
            }}
          >
            <Button type="text" size="small" aria-label={t("zdx.label.clipboard.help")} aria-description={panelHelp} icon={<InfoCircleOutlined />} style={{ color: token.colorTextSecondary }} />
          </Tooltip>
          <ClearHistoryButton compact onClear={(all) => {
            window.clearTimeout(copyTimer.current);
            return history.clearHistory(!all).then(() => {
              setMessageTone("success");
              setMessage(t(all ? "zdx.text.clipboard.clearedAll" : "zdx.text.clipboard.cleared"));
            }).catch((error: unknown) => {
              if (error instanceof ClipboardRequestError) setMessage(clipboardErrorText(t, error));
            });
          }} />
          <Button type="text" size="small" aria-label={t("zdx.label.clipboard.close")} icon={<CloseOutlined />} style={{ color: token.colorTextSecondary }} onClick={() => dismissClipboardPanel()} />
        </Flex>
      </div>
    </Flex>
    </div>
  );
}
