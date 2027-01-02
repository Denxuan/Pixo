import type { TFunction } from "i18next";
import type { InputRef } from "antd";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal } from "@xterm/xterm";
import xtermCss from "@xterm/xterm/css/xterm.css?inline";

import { clipboardIgnoreNext } from "@pixo/plugin-sdk";
import { localGrant, SshRequestError, sshAck, sshConnect, sshDisconnect, sshInterrupt, sshPickDownloadDir, sshPickUpload, sshReleaseUpload, sshResize, sshTransferCancel, sshTransferDecide, sshTransferForget, sshTransferRetry, sshTransferStart, sshWrite } from "@plugins/ssh/ui/api";
import { openUrl } from "@tauri-apps/plugin-opener";
import LocalFiles, {type LocalFolder} from "@plugins/ssh/ui/components/LocalFiles";
import HostSplit from "./HostSplit";
import RemoteFiles from "./RemoteFiles";
import SessionExtras from "./SessionExtras";
import TerminalAppearance from "./TerminalAppearance";
import { Channel } from "@tauri-apps/api/core";
import type { SshHost, SshSessionEvent } from "@plugins/ssh/ui/types";
import { registerSshDropTarget } from "@plugins/ssh/ui/lib/sshDrop";
import { formatBytes, formatRate, formatRemaining, reduceTransfer, transferCanRetry, transferClosesItself, transferPace, transferPercent, type SshTransferEvent, type TransferRow } from "@plugins/ssh/ui/lib/sshTransfer";
import { useSshAppearanceStore } from "@plugins/ssh/ui/lib/sshAppearanceStore";
import { sshTerminalShortcut } from "@plugins/ssh/ui/lib/sshTerminalKey";
import { httpRanges, pathAtColumn } from "@plugins/ssh/ui/lib/sshLinks";
import { shellSingleQuote } from "@plugins/ssh/ui/lib/sshQuote";
import { isDarkTheme } from "@pixo/plugin-sdk";
import { isDesktop } from "@pixo/plugin-sdk";
import { useSettingsStore } from "@pixo/plugin-sdk";
import { resolvePalette, sshThemes, terminalFontFamily, toTerminalTheme, type SshThemeId } from "@plugins/ssh/ui/lib/sshAppearance";
import { sshErrorText, sshPhaseText, terminalBytes } from "@plugins/ssh/ui/lib/sshMessage";
import { createOutputAck } from "@plugins/ssh/ui/lib/sshOutput";
import { DEFAULT_FILES_PANE } from "@plugins/ssh/ui/lib/sshLayout";
import { sshEndpoint } from "@plugins/ssh/ui/lib/sshTabs";

function ensureXtermCss() {
  if (typeof document === "undefined" || document.querySelector("style[data-pixo-xterm]")) return;
  const style = document.createElement("style");
  style.dataset.pixoXterm = "";
  style.textContent = xtermCss;
  document.head.appendChild(style);
}

const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
const subscribeScheme = (onChange: () => void) => {
  colorScheme.addEventListener("change", onChange);
  return () => colorScheme.removeEventListener("change", onChange);
};

function fitWhenShown(element: HTMLElement | null, term: Terminal, fit: FitAddon) {
  if (!element || element.offsetWidth === 0 || element.offsetHeight === 0) return false;
  const proposed = fit.proposeDimensions();
  if (!proposed || proposed.cols < 2 || proposed.rows < 1) return false;
  if (proposed.cols === term.cols && proposed.rows === term.rows) return false;
  fit.fit();
  return true;
}

function pathUnderPointer(term: Terminal, event: MouseEvent) {
  const screen = term.element?.querySelector(".xterm-screen");
  if (!(screen instanceof HTMLElement)) return null;
  const rect = screen.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const col = Math.floor(((event.clientX - rect.left) / rect.width) * term.cols);
  const row = Math.floor(((event.clientY - rect.top) / rect.height) * term.rows);
  if (col < 0 || row < 0 || col >= term.cols || row >= term.rows) return null;
  const line = term.buffer.active.getLine(term.buffer.active.viewportY + row);
  if (!line) return null;
  const cells: string[] = [];
  for (let x = 0; x < term.cols; x += 1) cells.push(line.getCell(x)?.getChars() ?? "");
  return pathAtColumn(cells, col);
}

export default function TerminalView({
  host,
  connectKey,
  autoConnect = true,
  onSession,
  onEvent,
  onReconnect,
  onClose,
  broadcastIds = [],
}: {
  host: SshHost;
  connectKey: number;
  autoConnect?: boolean;
  onSession: (sessionId: number) => void;
  onEvent: (sessionId: number, event: SshSessionEvent) => void;
  onReconnect: () => void;
  onClose: () => void;
  broadcastIds?: number[];
}) {
  ensureXtermCss();
  const { t, i18n } = useTranslation();
  const mode = useSettingsStore((state) => state.mode);
  const systemDark = useSyncExternalStore(subscribeScheme, () => colorScheme.matches);
  const dark = isDarkTheme(mode, systemDark);
  const themeId = useSshAppearanceStore((state) => state.themeId);
  const setThemeId = useSshAppearanceStore((state) => state.setThemeId);
  const customPalette = useSshAppearanceStore((state) => state.custom);
  const fontId = useSshAppearanceStore((state) => state.fontId);
  const customFont = useSshAppearanceStore((state) => state.customFont);
  const fontSize = useSshAppearanceStore((state) => state.fontSize);
  const lineHeight = useSshAppearanceStore((state) => state.lineHeight);
  const letterSpacing = useSshAppearanceStore((state) => state.letterSpacing);
  const cursorStyle = useSshAppearanceStore((state) => state.cursorStyle);
  const cursorBlink = useSshAppearanceStore((state) => state.cursorBlink);
  const contrast = useSshAppearanceStore((state) => state.contrast);
  const scrollback = useSshAppearanceStore((state) => state.scrollback);
  const palette = resolvePalette(themeId, customPalette, dark);
  const padding = useSshAppearanceStore(state => state.padding);
  const fontFamily = terminalFontFamily(fontId, customFont);
  const rootRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<InputRef>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sessionRef = useRef(0);
  const broadcastRef = useRef(broadcastIds);
  broadcastRef.current = broadcastIds;
  const fanOutRef = useRef<(bytes: Uint8Array) => void>(() => undefined);
  fanOutRef.current = (bytes) => {
    const sessionId = sessionRef.current;
    if (!sessionId) return;
    void sshWrite(sessionId, bytes);
    for (const id of broadcastRef.current) {
      if (id !== sessionId) void sshWrite(id, bytes);
    }
  };
  const phaseRef = useRef(autoConnect ? "connecting" : "idle");
  const darkRef = useRef(dark);
  const onEventRef = useRef(onEvent);
  const onSessionRef = useRef(onSession);
  const translateRef = useRef(t);
  darkRef.current = dark;
  onEventRef.current = onEvent;
  onSessionRef.current = onSession;
  translateRef.current = t;
  const [phase, setPhase] = useState(autoConnect ? "connecting" : "idle");
  const [sessionLive, setSessionLive] = useState(0);
  const [closed, setClosed] = useState("");
  const [query, setQuery] = useState("");
  const [reader, setReader] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [filesTick, setFilesTick] = useState(0);
  const [dual,setDual] = useState(false);
  const [options,setOptions] = useState(false);
  const [finding,setFinding] = useState(false);
  const [folder,setFolder] = useState<LocalFolder|null>(null);
  const [target,setTarget] = useState("");
  const {token:colors} = antdTheme.useToken();
  function showSearch() {
    setFinding(true);
    requestAnimationFrame(() => searchInputRef.current?.focus());
  }
  function closeFiles() {
    setFilesOpen(false);
    setDual(false);
    setFolder(null);
  }
  const [cwd, setCwd] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [notice, setNotice] = useState("");
  const [tasks, setTasks] = useState<TransferRow[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const retiredTransfers = useRef(new Set<number>());
  const transferActive = tasks.some((task) => task.status === "active");
  const [conflicts, setConflicts] = useState<{ taskId: number; name: string }[]>([]);
  const [applyAll, setApplyAll] = useState(true);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; path: string | null } | null>(null);
  const uploadRef = useRef<(token: string) => void>(() => undefined);
  const dismissTimers = useRef(new Map<number, number>());
  const searchRef = useRef<SearchAddon | null>(null);

  useEffect(() => {
    phaseRef.current = phase;
    const term = termRef.current;
    if (term) term.options.disableStdin = phase !== "ready";
  }, [phase]);

  useEffect(() => {
    const term = termRef.current;
    const fit = fitRef.current;
    if (!term || !fit) return;
    term.options.theme = toTerminalTheme(resolvePalette(themeId, customPalette, dark));
    term.options.fontFamily = fontFamily;
    term.options.fontSize = fontSize;
    term.options.lineHeight = lineHeight;
    term.options.letterSpacing = letterSpacing;
    term.options.cursorStyle = cursorStyle;
    term.options.cursorBlink = cursorBlink;
    term.options.minimumContrastRatio = contrast ? 4.5 : 1;
    term.options.scrollback = scrollback;
    term.options.drawBoldTextInBrightColors = true;
    const element = containerRef.current;
    fitWhenShown(element, term, fit);
    const sessionId = sessionRef.current;
    if (element && element.offsetWidth > 0 && element.offsetHeight > 0 && sessionId) {
      void sshResize(sessionId, term.cols, term.rows).catch(() => undefined);
    }
  }, [contrast, cursorBlink, cursorStyle, customPalette, dark, fontFamily, fontSize, letterSpacing, lineHeight, scrollback, themeId]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    let cancelled = false;
    let sessionId = 0;
    setSessionLive(0);
    const current = useSshAppearanceStore.getState();
    const initialPalette = resolvePalette(current.themeId, current.custom, darkRef.current);
    const term = new Terminal({
      cursorBlink: current.cursorBlink,
      cursorStyle: current.cursorStyle,
      fontSize: current.fontSize,
      fontFamily: terminalFontFamily(current.fontId, current.customFont),
      lineHeight: current.lineHeight,
      letterSpacing: current.letterSpacing,
      minimumContrastRatio: current.contrast ? 4.5 : 1,
      drawBoldTextInBrightColors: true,
      scrollback: current.scrollback,
      theme: toTerminalTheme(initialPalette),
      allowProposedApi: true,
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    term.open(element);
    const fitNow = () => fitWhenShown(element, term, fit);
    fitNow();
    requestAnimationFrame(fitNow);
    termRef.current = term;
    fitRef.current = fit;
    searchRef.current = search;
    const outputAck = createOutputAck({
      sessionId: () => sessionId,
      send: (id, bytes) => sshAck(id, bytes),
    });
    const output = new Channel<unknown>((message) => {
      const bytes = terminalBytes(message);
      if (!bytes || bytes.byteLength === 0) return;
      const size = bytes.byteLength;
      try {
        term.write(bytes, () => outputAck.note(size));
      } catch {
        outputAck.note(size);
      }
    });
    const events = new Channel<SshSessionEvent>();
    const pending: SshSessionEvent[] = [];
    const handle = (id: number, event: SshSessionEvent) => {
      if (event.type === "cwd") setCwd(event.path);
      if (event.type === "filesChanged") setFilesTick((current) => current + 1);
      if (event.type === "state") {
        setPhase(event.state);
        if (event.state === "ready") setClosed("");
      }
      if (event.type === "closed") {
        setPhase("closed");
        setClosed(sshErrorText(translateRef.current, { code: event.code, params: event.params ?? {} }));
      }
      onEventRef.current(id, event);
    };
    events.onmessage = (event) => {
      if (cancelled) return;
      if (!sessionId) pending.push(event);
      else handle(sessionId, event);
    };
    term.onData((data) => {
      if (phaseRef.current !== "ready" || sessionId === 0) return;
      if (data === "\u0003") {
        void sshInterrupt(sessionId);
        for (const id of broadcastRef.current) {
          if (id !== sessionId) void sshInterrupt(id);
        }
        return;
      }
      fanOutRef.current(new TextEncoder().encode(data));
    });
    term.registerLinkProvider({
      provideLinks(y, callback) {
        const line = term.buffer.active.getLine(y);
        if (!line) {
          callback(undefined);
          return;
        }
        const ranges = httpRanges(line.translateToString(false));
        callback(ranges.length === 0 ? undefined : ranges.map((range) => ({
          range: { start: { x: range.start + 1, y }, end: { x: range.end, y } },
          text: range.text,
          activate(_event: MouseEvent, text: string) {
            if (/^https?:\/\//i.test(text)) void openUrl(text).catch(() => undefined);
          },
        })));
      },
    });
    term.onBinary((data) => {
      if (phaseRef.current !== "ready" || sessionId === 0) return;
      const bytes = Uint8Array.from(data, (char) => char.charCodeAt(0) & 255);
      void sshWrite(sessionId, bytes);
    });
    term.attachCustomKeyEventHandler((event) => {
      const action = sshTerminalShortcut(event);
      if (!action) return true;
      if (action === "paste") return true;
      event.preventDefault();
      if (action === "leave") term.blur();
      if (action === "copy") void copySelection(term);
      if (action === "find") showSearch();
      return false;
    });
    let copyTimer = 0;
    const selectionWatch = term.onSelectionChange(() => {
      window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(() => {
        if (term.getSelection()) void copySelection(term);
      }, 250);
    });
    const showMenu = (event: MouseEvent) => {
      event.preventDefault();
      setMenuAt({ x: event.clientX, y: event.clientY, path: pathUnderPointer(term, event) });
    };
    element.addEventListener("contextmenu", showMenu);
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const changed = fitWhenShown(element, term, fit);
        if (!changed || element.offsetWidth === 0 || element.offsetHeight === 0 || sessionId === 0) return;
        void sshResize(sessionId, term.cols, term.rows).catch(() => undefined);
      });
    });
    observer.observe(element);
    if (autoConnect) {
      setPhase("connecting");
      phaseRef.current = "connecting";
      setClosed("");
      void sshConnect(host.id, term.cols || 80, term.rows || 24, output, events).then((id) => {
        if (cancelled) {
          void sshDisconnect(id);
          return;
        }
        sessionId = id;
        sessionRef.current = id;
        setSessionLive(id);
        onSessionRef.current(id);
        for (const event of pending) handle(id, event);
        void sshResize(id, term.cols, term.rows).catch(() => undefined);
      }).catch((error) => {
        if (cancelled) return;
        setPhase("closed");
        onEventRef.current(0,{type:"closed",code:error instanceof SshRequestError ? error.code : "unknown"});
        setClosed(error instanceof SshRequestError ? sshErrorText(translateRef.current, error) : translateRef.current("zdx.text.ssh.error.unknown"));
      });
    } else {
      setPhase("idle");
      phaseRef.current = "idle";
      setClosed(translateRef.current("zdx.text.ssh.restored"));
    }
    return () => {
      cancelled = true;
      sessionRef.current = 0;
      outputAck.close();
      window.clearTimeout(copyTimer);
      selectionWatch.dispose();
      cancelAnimationFrame(frame);
      element.removeEventListener("contextmenu", showMenu);
      observer.disconnect();
      if (sessionId) void sshDisconnect(sessionId);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
    };
  }, [autoConnect, connectKey, host.id]);

  useEffect(() => {
    if (phase !== "ready") closeFiles();
  }, [phase]);

  useEffect(() => {
    if (!transferActive) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [transferActive]);

  function attachProgress(progress: Channel<SshTransferEvent>) {
    progress.onmessage = (event) => {
      if (retiredTransfers.current.has(event.taskId)) return;
      if (event.type === "conflict") {
        setConflicts((current) => current.some((item) => item.taskId === event.taskId && item.name === event.name)
          ? current
          : [...current, { taskId: event.taskId, name: event.name }]);
        return;
      }
      if (event.type === "finished") setFilesTick(tick => tick + 1);
      if (event.type === "finished" && event.failed === 0) void sshTransferForget(event.taskId);
      setTasks((current) => reduceTransfer(current, event));
    };
  }

  async function beginTransfer(token: string, direction: "upload" | "download" = "upload", remotePaths?: string[], destination?:string) {
    const sessionId = sessionRef.current;
    if (!sessionId || phaseRef.current !== "ready") {
      void sshReleaseUpload(token);
      setNotice(t("zdx.text.ssh.dropNotReady"));
      return;
    }
    setNotice("");
    const progress = new Channel<SshTransferEvent>();
    attachProgress(progress);
    try {
      await sshTransferStart(sessionId, token, progress, direction, remotePaths, destination);
    } catch (error) {
      setNotice(error instanceof SshRequestError ? sshErrorText(t, error) : t("zdx.text.ssh.error.unknown"));
    }
  }

  async function beginUpload(token: string) {
    if (filesOpen && !target) {
      void sshReleaseUpload(token);
      setNotice(t("zdx.text.ssh.dropNotReady"));
      return;
    }
    await beginTransfer(token,"upload",undefined,filesOpen ? target : undefined);
  }

  async function uploadLocal(names:string[]) {
    if (!folder || !target || !names.length) return;
    try {
      const picked = await localGrant(folder.pick.token,folder.parts,names);
      await beginUpload(picked.token);
    } catch (error) {
      setNotice(error instanceof SshRequestError ? sshErrorText(t,error) : t("zdx.text.ssh.error.unknown"));
    }
  }

  async function downloadPaths(paths: string[]) {
    try {
      const picked = dual && folder ? await localGrant(folder.pick.token,folder.parts,[]) : await sshPickDownloadDir(t("zdx.label.ssh.downloadTo"));
      if (!picked) return;
      await beginTransfer(picked.token, "download", paths);
    } catch (error) {
      setNotice(error instanceof SshRequestError ? sshErrorText(t, error) : t("zdx.text.ssh.error.unknown"));
    }
  }
  uploadRef.current = (token) => {
    void beginUpload(token);
  };

  function dismissTask(taskId: number) {
    void sshTransferForget(taskId);
    setTasks((current) => current.filter((item) => item.taskId !== taskId));
  }

  async function retryTransfer(taskId: number) {
    const sessionId = sessionRef.current;
    if (!sessionId || phaseRef.current !== "ready") {
      setNotice(t("zdx.text.ssh.retryNotReady"));
      return;
    }
    setNotice("");
    const progress = new Channel<SshTransferEvent>();
    attachProgress(progress);
    try {
      await sshTransferRetry(sessionId, taskId, progress);
      retiredTransfers.current.add(taskId);
      setTasks((current) => current.filter((item) => item.taskId !== taskId));
    } catch (error) {
      setNotice(error instanceof SshRequestError ? sshErrorText(t, error) : t("zdx.text.ssh.error.unknown"));
    }
  }

  useEffect(() => {
    for (const task of tasks) {
      if (!transferClosesItself(task) || dismissTimers.current.has(task.taskId)) continue;
      const taskId = task.taskId;
      dismissTimers.current.set(taskId, window.setTimeout(() => {
        dismissTimers.current.delete(taskId);
        setTasks((current) => current.filter((item) => item.taskId !== taskId));
      }, 1000));
    }
  }, [tasks]);

  useEffect(() => {
    const timers = dismissTimers.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  useEffect(() => {
    return registerSshDropTarget({
      rect: () => {
        const element = rootRef.current;
        if (!element) return null;
        const box = element.getBoundingClientRect();
        if (box.width <= 0 || box.height <= 0) return null;
        return box;
      },
      ready: () => phaseRef.current === "ready" && sessionRef.current !== 0,
      hover: setDragOver,
      upload: (token) => uploadRef.current(token),
      reject: () => setNotice(translateRef.current("zdx.text.ssh.dropNotReady")),
    });
  }, []);

  async function pickUpload(kind: "files" | "folder") {
    try {
      const picked = await sshPickUpload(kind, t(kind === "folder" ? "zdx.label.ssh.uploadFolder" : "zdx.label.ssh.uploadFiles"));
      if (picked) await beginUpload(picked.token);
    } catch (error) {
      setNotice(error instanceof SshRequestError ? sshErrorText(t, error) : t("zdx.text.ssh.error.unknown"));
    }
  }

  const conflict = conflicts[0];

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-1 px-2 py-1.5" style={{borderBottom:"1px solid "+colors.colorBorderSecondary}}>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="small" type="text" aria-label={t("zdx.label.ssh.searchOutput")} icon={<SearchOutlined />} onClick={() => finding ? setFinding(false) : showSearch()} />
          <Dropdown
            menu={{
              items: [
                { key: "files", label: t("zdx.label.ssh.uploadFiles"), disabled: phase !== "ready", onClick: () => void pickUpload("files") },
                { key: "folder", label: t("zdx.label.ssh.uploadFolder"), disabled: phase !== "ready", onClick: () => void pickUpload("folder") },
              ],
            }}
          >
            <Button size="small" aria-label={t("zdx.label.ssh.upload")} icon={<UploadOutlined />} disabled={phase !== "ready"} />
          </Dropdown>
          <Tooltip title={t("zdx.label.ssh.files")}>
            <Button size="small" type={filesOpen ? "primary" : "default"} aria-pressed={filesOpen} aria-label={t("zdx.label.ssh.files")} icon={<FileOutlined />} disabled={phase !== "ready"} onClick={() => filesOpen ? closeFiles() : setFilesOpen(true)}>{t("zdx.label.ssh.files")}</Button>
          </Tooltip>
          <Button size="small" type={dual ? "primary" : "text"} disabled={phase !== "ready"}
            onClick={() => {if (dual) closeFiles(); else {setDual(true);setFilesOpen(true);}}}>
            {t(dual ? "zdx.label.ssh.openTerminal" : "zdx.label.ssh.dualFiles")}
          </Button>
          <SessionExtras
            sessionId={sessionLive}
            ready={phase === "ready"}
            onSend={(body) => {
              if (!sessionRef.current) return;
              const text = body.endsWith("\n") ? body : `${body}\n`;
              fanOutRef.current(new TextEncoder().encode(text));
            }}
          />
          <span className="flex-1" />
          <Button size="small" type="text" aria-label={t("zdx.label.ssh.extraTools")} aria-pressed={options} icon={<SettingOutlined />} onClick={() => setOptions(!options)} />
          {options && <div className="flex basis-full flex-wrap items-center gap-2 py-1">
          <Select
            size="small"
            aria-label={t("zdx.label.ssh.theme")}
            className="w-40"
            popupMatchSelectWidth={false}
            value={themeId}
            onChange={(value) => setThemeId(value as SshThemeId)}
            options={sshThemes.map((theme) => ({ value: theme, label: t(`zdx.label.ssh.theme${theme[0].toUpperCase()}${theme.slice(1)}`) }))}
          />
          <Tooltip title={t("zdx.label.ssh.appearance")}>
            <Button size="small" aria-label={t("zdx.label.ssh.appearance")} icon={<FontColorsOutlined />} onClick={() => setAppearanceOpen(true)} />
          </Tooltip>
          <Tooltip title={t("zdx.label.ssh.screenReader")}>
            <Switch size="small" aria-label={t("zdx.label.ssh.screenReader")} checked={reader} onChange={(checked) => {
              setReader(checked);
              if (termRef.current) termRef.current.options.screenReaderMode = checked;
            }} />
          </Tooltip>
          <Tooltip title={t("zdx.text.ssh.leaveHint")}>
            <Button size="small" aria-label={t("zdx.label.ssh.leaveTerminal")} onClick={() => termRef.current?.blur()}>{t("zdx.label.ssh.leaveTerminal")}</Button>
          </Tooltip>
          <Tooltip title={t("zdx.label.ssh.reconnect")}>
            <Button size="small" aria-label={t("zdx.label.ssh.reconnect")} icon={<ReloadOutlined />} onClick={onReconnect} />
          </Tooltip>
          <Tooltip title={t("zdx.label.ssh.disconnect")}>
            <Button size="small" aria-label={t("zdx.label.ssh.disconnect")} icon={<DisconnectOutlined />} onClick={() => {
              if (sessionRef.current) void sshDisconnect(sessionRef.current);
            }} />
          </Tooltip>
          </div>}
        </div>
        {finding && <Input
          onKeyDown={event => {if(event.key === "Escape"){setFinding(false);termRef.current?.focus();}}}
          ref={searchInputRef}
          size="small"
          allowClear
          aria-label={t("zdx.label.ssh.searchOutput")}
          placeholder={t("zdx.placeholder.ssh.searchOutput")}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            if (event.target.value) searchRef.current?.findNext(event.target.value, { incremental: true });
          }}
          onPressEnter={() => {
            if (query) searchRef.current?.findNext(query);
          }}
        />}
      </div>
      {notice && <Alert className="mx-8" type="warning" showIcon closable message={notice} onClose={() => setNotice("")} />}
      <div className="flex min-h-0 flex-1">

        <HostSplit
          showStart={filesOpen}
          balanced={dual}
          storageKey={dual ? "pixo-ssh-file-manager" : "pixo-ssh-files-pane"}
          labelKey="zdx.label.ssh.resizeFiles"
          defaultWidth={DEFAULT_FILES_PANE}
          start={(
            <div className="flex h-full min-h-0 flex-col"
              onDragOver={event => {if (dual && event.dataTransfer.types.includes("application/x-pixo-local-"+sessionLive)) event.preventDefault();}}
              onDrop={event => {
                event.preventDefault();
                const name = event.dataTransfer.getData("application/x-pixo-local-"+sessionLive);
                if (dual && name) void uploadLocal([name]);
              }}>
            <strong className="px-3 pt-2 text-xs">{t("zdx.label.ssh.remoteSide")}</strong>
            <RemoteFiles
              sessionId={sessionLive}
              followPath={cwd}
              refreshKey={filesTick}
              onPath={setTarget}
              onHide={closeFiles}
              onDownload={(paths) => void downloadPaths(paths)}
              onInsert={(path) => {
                const quoted = shellSingleQuote(path);
                if (!quoted || sessionRef.current === 0) return;
                fanOutRef.current(new TextEncoder().encode(quoted));
              }}
            />
            </div>
          )}
          end={(
            <>
            {dual && <>
              <strong className="px-3 pt-2 text-xs">{t("zdx.label.ssh.localSide")}</strong>
              <LocalFiles sessionId={sessionLive} folder={folder} change={setFolder} ready={!!target} tick={filesTick}
                upload={names => void uploadLocal(names)} download={path => void downloadPaths([path])} />
            </>}
            <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden" style={{ display:dual ? "none" : "flex", background: palette.background }}>
              <div className="relative min-h-0 flex-1" style={{ background: palette.background }} title={t("zdx.text.ssh.pointerHint")}>
                <div ref={containerRef} className="h-full w-full overflow-hidden" style={{padding,boxSizing:"border-box"}} aria-label={t("zdx.label.ssh.terminal", { name: host.name })} />
                {menuAt && (
                  <Dropdown
                    open
                    trigger={["click"]}
                    getPopupContainer={() => document.body}
                    onOpenChange={(open) => { if (!open) setMenuAt(null); }}
                    menu={{
                      items: [
                        { key: "copy", label: t("zdx.label.ssh.copy"), disabled: !termRef.current?.getSelection() },
                        { key: "paste", label: t("zdx.label.ssh.paste") },
                        { key: "selectAll", label: t("zdx.label.ssh.selectAll") },
                        { type: "divider" },
                        { key: "clear", label: t("zdx.label.ssh.clearTerminal") },
                        { key: "search", label: t("zdx.label.ssh.searchOutput") },
                        { type: "divider" },
                        { key: "uploadFiles", label: t("zdx.label.ssh.uploadFiles"), disabled: phase !== "ready" },
                        { key: "uploadFolder", label: t("zdx.label.ssh.uploadFolder"), disabled: phase !== "ready" },
                        { type: "divider" },
                        { key: "copyConnection", label: t("zdx.label.ssh.copyConnection") },
                        { key: "copyPath", label: t("zdx.label.ssh.copyPath"), disabled: !cwd },
                        { key: "copyCursorPath", label: t("zdx.label.ssh.copyCursorPath"), disabled: !menuAt.path },
                        { type: "divider" },
                        { key: "reconnect", label: t("zdx.label.ssh.reconnect") },
                        { key: "disconnect", label: t("zdx.label.ssh.disconnect"), disabled: phase === "closed" || sessionLive === 0 },
                        { key: "close", label: t("zdx.label.ssh.closeSession") },
                      ],
                      onClick: ({ key }) => {
                        const term = termRef.current;
                        setMenuAt(null);
                        if (key === "copyConnection") void navigator.clipboard.writeText(sshEndpoint(host)).catch(() => undefined);
                        if (key === "copyPath" && cwd) void navigator.clipboard.writeText(cwd).catch(() => undefined);
                        if (key === "copyCursorPath" && menuAt?.path) void navigator.clipboard.writeText(menuAt.path).catch(() => undefined);
                        if (key === "reconnect") onReconnect();
                        if (key === "disconnect" && sessionRef.current) void sshDisconnect(sessionRef.current);
                        if (key === "close") onClose();
                        if (!term) return;
                        if (key === "copy") void copySelection(term);
                        if (key === "paste") pasteInto(term);
                        if (key === "selectAll") term.selectAll();
                        if (key === "clear") term.clear();
                        if (key === "search") showSearch();
                        if (key === "uploadFiles") void pickUpload("files");
                        if (key === "uploadFolder") void pickUpload("folder");
                      },
                    }}
                  >
                    <span className="fixed z-30 h-px w-px" style={{ left: menuAt.x, top: menuAt.y }} />
                  </Dropdown>
                )}
                {dragOver && (
                  <div className="pointer-events-none absolute inset-3 flex items-center justify-center border border-dashed" style={{ borderColor: palette.foreground }}>
                    <span className="px-3 py-1 text-sm" style={{ color: palette.foreground, background: palette.background }}>
                      {cwd ? t("zdx.text.ssh.dropHint", { path: cwd }) : t("zdx.text.ssh.dropPending")}
                    </span>
                  </div>
                )}
                {closed && (
                  <div className="absolute inset-x-6 top-4">
                    <Alert
                      type={phase === "idle" ? "info" : "warning"}
                      showIcon
                      message={closed}
                      action={<Button size="small" onClick={onReconnect}>{t("zdx.label.ssh.reconnect")}</Button>}
                    />
                  </div>
                )}
              </div>
            </div>
            </>
          )}
        />
      </div>
              {tasks.length > 0 && (
                <div className="max-h-28 shrink-0 overflow-auto px-3 py-2">
                  <strong className="text-xs">{t("zdx.label.ssh.queueTitle")} · {tasks.length}</strong>
                  {tasks.map((task) => {
                    const percent = transferPercent(task.done, task.total);
                    const text = transferText(t, i18n.language, task);
                    const pace = transferPace(task.samples, now, task.total);
                    const paceText = task.status === "active" && pace.rate > 0 ? t(pace.remaining == null ? "zdx.text.ssh.transferPace" : "zdx.text.ssh.transferEta", {
                      done: formatBytes(task.done, i18n.language),
                      total: formatBytes(task.total, i18n.language),
                      rate: formatRate(pace.rate, i18n.language),
                      time: pace.remaining == null ? "" : formatRemaining(pace.remaining, i18n.language),
                    }) : "";
                    return (
                      <div key={task.taskId} className="py-1">
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-xs">{text}</span>
                          {task.status === "active" ? (
                            <Button size="small" aria-label={t("zdx.label.ssh.cancelUpload")} onClick={() => void sshTransferCancel(task.taskId)}>{t("zdx.label.ssh.cancel")}</Button>
                          ) : transferClosesItself(task) ? null : (
                            <>
                              {transferCanRetry(task) && (
                                <Button size="small" aria-label={t("zdx.label.ssh.retryTransfer")} onClick={() => void retryTransfer(task.taskId)}>{t("zdx.label.ssh.retryTransfer")}</Button>
                              )}
                              <Button size="small" aria-label={t("zdx.label.ssh.dismissTransfer")} onClick={() => dismissTask(task.taskId)}>{t("zdx.label.ssh.dismissTransfer")}</Button>
                            </>
                          )}
                        </div>
                        {paceText && <div className="truncate text-xs" style={{ opacity: 0.7 }}>{paceText}</div>}
                        {task.status === "active" && (
                          <div className="mt-1 h-1.5 w-full" style={{ background: "rgba(127,127,127,0.28)" }} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={text}>
                            <div className="h-full" style={{ width: `${percent}%`, background: palette.foreground }} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
      <div className="flex h-[26px] shrink-0 items-center gap-3 px-3 text-xs" style={{background:colors.colorFillQuaternary,color:colors.colorTextSecondary}}>
        <span style={{color:phase === "ready" ? colors.colorSuccess : colors.colorTextSecondary}}>{sshPhaseText(t,phase)}</span>
        <span className="truncate font-mono">{sshEndpoint(host)}</span>
        <span className="min-w-0 flex-1 truncate" title={cwd}>{cwd}</span>
        <span className="truncate" style={{color:colors.colorWarning}}>{host.groupName}</span>
      </div>
      <Modal
        open={Boolean(conflict)}
        title={t(tasks.find((task) => task.taskId === conflict?.taskId)?.direction === "download" ? "zdx.text.ssh.downloadConflictTitle" : "zdx.text.ssh.conflictTitle")}
        onCancel={() => {
          if (!conflict) return;
          const taskId = conflict.taskId;
          setConflicts((current) => current.filter((item) => item.taskId !== taskId));
          void sshTransferCancel(taskId);
        }}
        footer={[
          <Button key="skip" onClick={() => void chooseConflict(conflict, "skip", applyAll, setConflicts)}>{t("zdx.label.ssh.skipUpload")}</Button>,
          <Button key="overwrite" onClick={() => void chooseConflict(conflict, "overwrite", applyAll, setConflicts)}>{t("zdx.label.ssh.overwrite")}</Button>,
          <Button key="rename" type="primary" onClick={() => void chooseConflict(conflict, "rename", applyAll, setConflicts)}>{t("zdx.label.ssh.renameUpload")}</Button>,
        ]}
      >
        <p>{t(tasks.find((task) => task.taskId === conflict?.taskId)?.direction === "download" ? "zdx.text.ssh.downloadConflictBody" : "zdx.text.ssh.conflictBody", { name: conflict?.name ?? "" })}</p>
        <Checkbox checked={applyAll} onChange={(event) => setApplyAll(event.target.checked)}>{t("zdx.label.ssh.conflictApplyAll")}</Checkbox>
      </Modal>
      <TerminalAppearance open={appearanceOpen} onClose={() => setAppearanceOpen(false)} />
    </div>
  );
}

function transferText(t: TFunction, language: string, task: TransferRow) {
  const downloading = task.direction === "download";
  if (task.status === "failed") return sshErrorText(t, { code: task.code || "transfer_failed", params: {} });
  if (task.status === "done") {
    if (task.uploaded > 0) return t(downloading ? "zdx.text.ssh.downloadDone" : "zdx.text.ssh.transferDone", { count: task.uploaded, path: task.target });
    return t(downloading ? "zdx.text.ssh.downloadNone" : "zdx.text.ssh.transferNone");
  }
  if (task.name) return t(downloading ? "zdx.text.ssh.downloadProgress" : "zdx.text.ssh.transferProgress", { name: task.name, percent: transferPercent(task.done, task.total), done: formatBytes(task.done, language), total: formatBytes(task.total, language) });
  if (task.target) return t(downloading ? "zdx.text.ssh.downloadTarget" : "zdx.text.ssh.uploadTarget", { path: task.target });
  return t(downloading ? "zdx.text.ssh.downloadTargetPending" : "zdx.text.ssh.uploadTargetPending");
}

function chooseConflict(
  conflict: { taskId: number; name: string } | undefined,
  policy: "overwrite" | "rename" | "skip",
  applyAll: boolean,
  setConflicts: (update: (current: { taskId: number; name: string }[]) => { taskId: number; name: string }[]) => void,
) {
  if (!conflict) return;
  setConflicts((current) => current.filter((item) => item.taskId !== conflict.taskId || item.name !== conflict.name));
  return sshTransferDecide(conflict.taskId, policy, applyAll);
}

async function copySelection(term: Terminal) {
  const selection = term.getSelection();
  if (!selection) return;
  if (useSshAppearanceStore.getState().copySkipsHistory && isDesktop()) {
    await clipboardIgnoreNext().catch(() => undefined);
  }
  await navigator.clipboard.writeText(selection);
}

function paste(term: Terminal, text: string) {
  if (!text) return;
  term.paste(text);
}

function pasteInto(term: Terminal) {
  term.focus();
  const area = term.textarea;
  if (area && document.queryCommandSupported("paste")) {
    area.focus();
    if (document.execCommand("paste")) return;
  }
  void navigator.clipboard.readText().then((text) => paste(term, text)).catch(() => undefined);
}
