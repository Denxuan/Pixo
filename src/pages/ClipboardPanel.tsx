import { getCurrentWindow } from "@tauri-apps/api/window";

import { ClipboardRequestError, clipboardReveal, clipboardSetLabel, dismissClipboardPanel } from "@/api/clipboard";
import { ScreenshotRequestError, screenshotPinClipboard } from "@/api/screenshot";
import { ClearHistoryButton, ClipboardUseHints, confirmClipboardClear } from "@/components/clipboard/HistoryActions";
import HistoryList from "@/components/clipboard/HistoryList";
import NoticeBar from "@/components/NoticeBar";
import { useClipboardHistory } from "@/hooks/useClipboard";
import { CLIP_FILTERS, isClipFilter } from "@/types/clipboard";
import { clipboardErrorText, clipboardRevealLabel } from "@/utils/clipboardMessage";
import { clipboardArrowAction, clipGesture, isTextEditingTarget } from "@/utils/clipboardGesture";
import { isDesktop } from "@/utils/desktop";
import { screenshotErrorText } from "@/utils/screenshotMessage";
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
  const [index, setIndex] = useState(0);
  const [message, setMessage] = useState("");
  const [stickingId, setStickingId] = useState<number | null>(null);
  const [revealingId, setRevealingId] = useState<number | null>(null);
  const [messageTone, setMessageTone] = useState<"success" | "warning">("success");
  const [clearOpen, setClearOpen] = useState(false);
  const [labelDraft, setLabelDraft] = useState("");
  const copyTimer = useRef(0);
  const copySeq = useRef(0);
  const selectedId = useRef<number | null>(null);
  const pendingClose = useRef<number | null>(null);
  const titleFocus = useRef<(() => void) | null>(null);
  const labelFocused = useRef(false);
  const focusTitle = useRef(false);
  const clearOpenRef = useRef(false);
  const composingRef = useRef(false);
  const moveRef = useRef<(delta: number) => void>(() => {});
  const lastMove = useRef(0);
  const sawDomArrow = useRef(0);
  const indexRef = useRef(0);
  const itemsRef = useRef(history.items);
  indexRef.current = index;
  itemsRef.current = history.items;
  clearOpenRef.current = clearOpen;
  const copyOnSelect = history.settings?.copyOnSelect !== false;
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
  const panelHelpKey = pasteAutomatically ? "zdx.text.clipboard.panelHelpPaste" : copyOnSelect ? "zdx.text.clipboard.panelHelpSelect" : "zdx.text.clipboard.panelHelp";
  const panelHelp = t(panelHelpKey, { ...shortcutHelp, plain: plainShortcut });
  const numberShortcuts = Array.from({ length: 9 }, (_, position) => {
    const number = String(position + 1);
    return {
      copy: formatShortcut(`CommandOrControl+${number}`, macos),
      paste: formatShortcut(`Alt+${number}`, macos),
    };
  });
  const active = history.items[index];

  useEffect(() => {
    void history.loadSettings();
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
      history.clearQuery();
      history.setFilter("all");
      selectedId.current = null;
      setIndex(0);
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
      sawDomArrow.current = performance.now();
      moveRef.current(delta);
    };
    const onMove = (event: Event) => {
      const delta = (event as CustomEvent<number>).detail;
      if (delta !== 1 && delta !== -1) return;
      if (performance.now() - sawDomArrow.current < 100) return;
      if (clipboardArrowAction(document.activeElement, { composing: composingRef.current, dialogOpen: clearOpenRef.current }) === "ignore") return;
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
    if (!isDesktop()) return;
    const unlisten = getCurrentWindow().onFocusChanged(({ payload }) => {
      if (payload) onFocus();
    });
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    if (document.hasFocus()) onFocus();
    return () => {
      void unlisten.then((stop) => stop());
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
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
    try {
      history.suppressChanged();
      const result = await history.copyItem(id, { plain: mode === "plain", paste: mode !== "copy", reorder: dismiss });
      if (seq !== copySeq.current) return;
      if (result.missing.length > 0) {
        pendingClose.current = null;
        setMessageTone("warning");
        setMessage(t("zdx.text.clipboard.fileMissing", { count: result.missing.length }));
        return;
      }
      if (result.pasteError) {
        pendingClose.current = null;
        setMessageTone("warning");
        setMessage(t(result.pasteError === "permission_denied" ? "zdx.text.clipboard.pasteNeedsAccess" : "zdx.text.clipboard.pasteUnsupported"));
        return;
      }
      if (dismiss) dismissClipboardPanel();
    } catch (error) {
      if (seq !== copySeq.current) return;
      pendingClose.current = null;
      setMessageTone("warning");
      if (error instanceof ClipboardRequestError) setMessage(clipboardErrorText(t, error));
    }
  }

  async function reveal(id: number) {
    if (revealingId !== null) return;
    setRevealingId(id);
    setMessage("");
    try {
      const result = await clipboardReveal(id);
      if (result.missing.length > 0) {
        setMessageTone("warning");
        setMessage(t("zdx.text.clipboard.revealMissing", { count: result.missing.length }));
      }
    } catch (error) {
      setMessageTone("warning");
      setMessage(error instanceof ClipboardRequestError ? clipboardErrorText(t, error) : t("zdx.text.clipboard.error.unknown"));
    } finally {
      setRevealingId(null);
    }
  }

  function queueCopy(id: number) {
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => void useItem(id, "copy", false), 120);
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
    pendingClose.current = id;
    window.clearTimeout(copyTimer.current);
    void useItem(id, clipGesture(pasteAutomatically, pointer), true);
  }

  function move(delta: number) {
    const now = performance.now();
    if (now - lastMove.current < 8) return;
    const current = indexRef.current;
    const items = itemsRef.current;
    const next = Math.min(Math.max(current + delta, 0), Math.max(items.length - 1, 0));
    const item = items[next];
    if (!item || next === current) return;
    lastMove.current = now;
    indexRef.current = next;
    selectedId.current = item.id;
    setIndex(next);
    if (copyOnSelect) queueCopy(item.id);
  }
  moveRef.current = move;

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
    if (!active?.pinned) return;
    const next = labelDraft.trim();
    if (next === (active.label ?? "")) return;
    try {
      await clipboardSetLabel(active.id, next);
      await history.reload();
    } catch (error) {
      if (error instanceof ClipboardRequestError) {
        setMessageTone("warning");
        setMessage(clipboardErrorText(t, error));
      }
    }
  }

  async function pinActive(pinned: boolean) {
    if (!active) return;
    if (pinned) focusTitle.current = true;
    await history.pinItem(active.id, pinned);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (clearOpen || event.nativeEvent.isComposing) return;
    if (isTextEditingTarget(event.target)) {
      const pinTitle = event.target instanceof Element && event.target.closest("#clipboard-pin-title");
      if (pinTitle) {
        if (event.key === "Escape") {
          event.preventDefault();
          if (pinTitle instanceof HTMLElement) pinTitle.blur();
        }
        return;
      }
      const digit = /^Digit([1-9])$/.exec(event.code) ?? /^Numpad([1-9])$/.exec(event.code);
      const position = digit ? Number(digit[1]) - 1 : null;
      const chord = position !== null && (((event.metaKey || event.ctrlKey) && !event.altKey) || (event.altKey && !event.metaKey && !event.ctrlKey));
      const clearChord = event.key === "Backspace" && event.altKey && (event.metaKey || event.ctrlKey);
      const navigate = event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === "Escape";
      if (!navigate && !chord && !clearChord) return;
    }
    if (event.key !== "Escape" && event.target instanceof Element && event.target.closest(".ant-select-open, .ant-select-dropdown")) return;
    const digit = /^Digit([1-9])$/.exec(event.code) ?? /^Numpad([1-9])$/.exec(event.code);
    const position = digit ? Number(digit[1]) - 1 : null;
    if (event.key === "Escape") {
      event.preventDefault();
      dismissClipboardPanel();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      move(-1);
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
      if (active) void useItem(active.id, clipGesture(pasteAutomatically, { altKey: event.altKey, shiftKey: event.shiftKey }), true);
    } else if (!event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat && history.query.length === 0 && event.key.length === 1) {
      const item = history.items.find((entry) => entry.pinKey === event.key.toLowerCase());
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
      className="h-full overflow-hidden"
      onKeyDownCapture={onKeyDown}
      aria-label={t("zdx.label.clipboard.title")}
      style={{
        background: token.colorBgContainer,
        color: token.colorText,
        border: `1px solid ${token.colorBorder}`,
        borderRadius: token.borderRadiusLG,
        boxShadow: "0 10px 28px rgba(20, 16, 12, 0.18)",
      }}
    >
      <div data-tauri-drag-region className="flex shrink-0 items-center gap-2 px-3 pb-3 pt-3" style={{ borderBottom: `1px solid ${token.colorBorder}` }}>
        <Input
          id="clipboard-panel-search"
          allowClear
          prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
          value={history.query}
          onChange={(event) => history.setQuery(event.target.value)}
          placeholder={t("zdx.placeholder.clipboard.search")}
          aria-label={t("zdx.label.clipboard.search")}
          className="min-w-0 flex-1"
        />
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
      <div className="relative min-h-0 flex-1">
        <div className="absolute inset-0 overflow-auto px-3 py-3">
          {history.items.length === 0 && <Empty className="py-10" image={Empty.PRESENTED_IMAGE_SIMPLE} description={history.query ? t("zdx.text.clipboard.noResults") : t("zdx.text.clipboard.empty")} />}
          {history.items.length > 0 && (
            <HistoryList
              items={history.items}
              activeId={active?.id ?? null}
              onActive={choose}
              onSelect={selectOnly}
              onCopy={(id) => {
                window.clearTimeout(copyTimer.current);
                void useItem(id, "copy", true);
              }}
              onPlain={(id) => {
                window.clearTimeout(copyTimer.current);
                void useItem(id, "plain", true);
              }}
              onPin={(id, pinned) => {
                if (pinned && active?.id === id) focusTitle.current = true;
                void history.pinItem(id, pinned);
              }}
              onStick={(id) => {
                setStickingId(id);
                setMessage("");
                void screenshotPinClipboard(id).then(() => {
                  setMessageTone("success");
                  setMessage(t("zdx.text.clipboard.stuck"));
                }).catch((error: unknown) => {
                  setMessageTone("warning");
                  setMessage(error instanceof ScreenshotRequestError ? screenshotErrorText(t, error) : t("zdx.text.screenshot.error.unknown"));
                }).finally(() => setStickingId(null));
              }}
              stickingId={stickingId}
              onReveal={(id) => {
                window.clearTimeout(copyTimer.current);
                void reveal(id);
              }}
              revealingId={revealingId}
              revealLabel={clipboardRevealLabel(t, history.status?.platform)}
              onDelete={(id) => void history.deleteItem(id)}
              numberShortcuts={numberShortcuts}
              labelFor={(item) => item.pinned && item.id === active?.id ? (
                <Input
                  id="clipboard-pin-title"
                  size="small"
                  aria-label={t("zdx.label.clipboard.pinTitle")}
                  placeholder={t("zdx.placeholder.clipboard.pinTitle")}
                  value={labelDraft}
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
      <div data-tauri-drag-region className="flex h-12 shrink-0 items-center gap-2 pl-3 pr-1.5" style={{ borderTop: `1px solid ${token.colorBorder}`, background: token.colorFillQuaternary }}>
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
