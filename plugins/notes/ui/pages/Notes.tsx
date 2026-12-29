import PaneGrip, { usePaneWidth } from "@/components/PaneGrip";
import { createSaveQueue } from "@plugins/notes/ui/saveQueue";
import {
  CaretRightOutlined,
  CheckOutlined,
  CloseOutlined,
  CodeOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownOutlined,
  EyeOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  LoadingOutlined,
  PlusOutlined,
  PoweroffOutlined,
  ScissorOutlined,
  SearchOutlined,
  SelectOutlined,
  SnippetsOutlined,
  UnorderedListOutlined,
  UpOutlined,
} from "@ant-design/icons";
import { listen } from "@tauri-apps/api/event";
import { Modal } from "antd";

import {
  notesCreateFile,
  notesDelete,
  notesExportPending,
  notesGet,
  notesImport,
  notesOpenFolder,
  notesOpenPath,
  notesSave,
  notesSaveImage,
  notesSetEnabled,
  notesStatus,
  notesWorkspace,
  toNotesError,
  type FileNode,
  type Note,
  type NotesStatus,
  type NotesWorkspace,
} from "@plugins/notes/ui/api";
import { normalizeNoteBody, noteCharCount, noteOutline, noteTitle } from "@plugins/notes/ui/body";
import { replaceNoteText, type EditorBridge } from "@plugins/notes/ui/find";
import { imageFiles, readFileBase64 } from "@plugins/notes/ui/image";
import LiveEditor from "@plugins/notes/ui/components/LiveEditor";
import SourceEditor from "@plugins/notes/ui/components/SourceEditor";
import Page from "@/components/Page";
import ToolState from "@/components/ToolState";

function errorText(t: (key: string) => string, code: string) {
  const key = `zdx.text.notes.error.${code}`;
  const translated = t(key);
  return translated === key ? t("zdx.text.notes.error.unknown") : translated;
}

function filterTree(nodes: FileNode[], query: string): FileNode[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return nodes;
  return nodes.flatMap((node) => {
    if (node.dir) {
      const children = filterTree(node.children, query);
      return children.length ? [{ ...node, children }] : [];
    }
    return node.name.toLocaleLowerCase().includes(needle) ? [node] : [];
  });
}

export default function NotesPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const rootRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<NotesStatus | null>(null);
  const [workspace, setWorkspace] = useState<NotesWorkspace>({ workspace: null, tree: [], recent: [], pending: [] });
  const [current, setCurrent] = useState<Note | null>(null);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"live" | "source">("live");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem("pixo-notes-collapsed") || "{}") as Record<string, boolean>;
    } catch {
      return {};
    }
  });
  const saveTimer = useRef<number>(0);
  const draftRef = useRef(draft);
  const currentRef = useRef(current);
  const modeRef = useRef(mode);
  const pendingAsked = useRef(false);
  draftRef.current = draft;
  currentRef.current = current;
  modeRef.current = mode;

  async function loadWorkspace() {
    const next = await notesWorkspace();
    setWorkspace(next);
    return next;
  }

  async function showNote(note: Note) {
    const body = normalizeNoteBody(note.body);
    setCurrent(note);
    setDraft(body);
    setError(note.missingFile ? t("zdx.text.notes.error.missing_file") : "");
  }

  async function refresh(selectId?: number) {
    const next = await loadWorkspace();
    const wanted = selectId ?? currentRef.current?.id;
    if (!wanted) {
      if (!next.pending.length) {
        setCurrent(null);
        setDraft("");
      }
      return next;
    }
    try {
      await showNote(await notesGet(wanted));
    } catch {
      setCurrent(null);
      setDraft("");
    }
    return next;
  }

  const [flush] = useState(() => createSaveQueue(
    () => ({ note: currentRef.current, draft: draftRef.current }),
    notesSave,
    saved => {
      currentRef.current = saved;
      setCurrent(saved);
    },
    normalizeNoteBody,
  ));
  const pendingWrites = useRef(0);

  async function persist() {
    window.clearTimeout(saveTimer.current);
    const before = currentRef.current;
    pendingWrites.current++;
    setSaving(true);
    try {
      const ready = await flush();
      if (before !== currentRef.current && ready) {
        await loadWorkspace();
        setError("");
      }
      return ready && (!currentRef.current || normalizeNoteBody(currentRef.current.body) === normalizeNoteBody(draftRef.current));
    } catch (caught) {
      setError(errorText(t, toNotesError(caught).code));
      return false;
    } finally {
      if (--pendingWrites.current === 0) setSaving(false);
    }
  }

  async function exportPending(notes: Note[]) {
    for (const note of notes) {
      const saved = await notesExportPending(note.id, t("zdx.label.notes.saveFile"));
      if (saved.cancelled || !saved.id) return;
      await showNote(saved);
    }
    await loadWorkspace();
  }

  useEffect(() => {
    let alive = true;
    let stop = () => {};
    void notesStatus().then(async (next) => {
      if (!alive) return;
      setStatus(next);
      if (!next.enabled) return;
      const space = await refresh();
      if (!alive || pendingAsked.current || !space.pending.length) return;
      pendingAsked.current = true;
      Modal.confirm({
        title: t("zdx.text.notes.pendingTitle"),
        content: t("zdx.text.notes.pendingBody"),
        okText: t("zdx.label.notes.saveFile"),
        cancelText: t("zdx.label.notes.cancel"),
        onOk: () => exportPending(space.pending),
      });
    }).catch((caught: unknown) => {
      if (alive) setError(errorText(t, toNotesError(caught).code));
    });
    void listen<boolean>("enabled", (event) => {
      if (event.payload) void loadWorkspace().catch(caught => setError(errorText(t, toNotesError(caught).code)));
      setStatus((currentStatus) => currentStatus ? { ...currentStatus, enabled: event.payload } : { enabled: event.payload, dbPath: "" });
    }).then((unlisten) => {
      if (alive) stop = unlisten;
      else unlisten();
    }).catch(() => undefined);
    return () => {
      alive = false;
      stop();
      window.clearTimeout(saveTimer.current);
    };
  }, [t]);

  useEffect(() => {
    if (location.pathname !== "/notes") return;
    const focus = (location.state as { focus?: unknown } | null)?.focus;
    const id = typeof focus === "string" ? Number(focus) : NaN;
    if (!Number.isInteger(id) || id <= 0) return;
    void persist().then(async ok => { if (ok) await showNote(await notesGet(id)); }).catch((caught: unknown) => {
      setError(errorText(t, toNotesError(caught).code));
    });
  }, [location.key, location.pathname, location.state, t]);

  useEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    const flushIfHidden = () => {
      if (node.closest("[hidden]")) void persist();
    };
    const observer = new MutationObserver(flushIfHidden);
    let parent: HTMLElement | null = node.parentElement;
    while (parent) {
      observer.observe(parent, { attributes: true, attributeFilter: ["hidden"] });
      parent = parent.parentElement;
    }
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    function guard(event: Event) {
      const note = currentRef.current;
      if (pendingWrites.current || (note && normalizeNoteBody(note.body) !== normalizeNoteBody(draftRef.current))) event.preventDefault();
    }
    window.addEventListener("pixo:before-disable:notes", guard);
    return () => window.removeEventListener("pixo:before-disable:notes", guard);
  }, []);

  function toggle(enabled: boolean) {
    Modal.confirm({
      title: t(enabled ? "zdx.text.notes.enableTitle" : "zdx.text.notes.disableTitle"),
      content: t(enabled ? "zdx.text.notes.enableBody" : "zdx.text.notes.disableBody"),
      okText: t(enabled ? "zdx.label.notes.enable" : "zdx.label.notes.disable"),
      cancelText: t("zdx.label.notes.cancel"),
      okButtonProps: enabled ? undefined : { danger: true },
      onOk: async () => {
        try {
          if (!enabled && !(await persist())) return;
          const next = await notesSetEnabled(enabled);
          setStatus(next);
          setError("");
          if (next.enabled) await refresh();
        } catch (caught) {
          setError(errorText(t, toNotesError(caught).code));
        }
      },
    });
  }

  function scheduleSave(next: string) {
    const body = normalizeNoteBody(next);
    draftRef.current = body;
    setDraft(body);
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void persist();
    }, 400);
  }

  async function createNote() {
    if (!(await persist())) return;
    try {
      const saved = await notesCreateFile(t("zdx.text.notes.untitledFile"), currentRef.current?.path);
      if (saved.cancelled || !saved.id) return;
      await refresh(saved.id);
    } catch (caught) {
      setError(errorText(t, toNotesError(caught).code));
    }
  }

  async function importNote() {
    if (!(await persist())) return;
    try {
      const saved = await notesImport(t("zdx.label.notes.openFile"));
      if (saved.cancelled || !saved.id) return;
      await refresh(saved.id);
    } catch (caught) {
      setError(errorText(t, toNotesError(caught).code));
    }
  }

  async function openFolder() {
    if (!(await persist())) return;
    try {
      const next = await notesOpenFolder(t("zdx.label.notes.openFolder"));
      if (next.cancelled) return;
      setWorkspace(next);
      setError("");
    } catch (caught) {
      setError(errorText(t, toNotesError(caught).code));
    }
  }

  async function openPath(path: string) {
    if (!(await persist())) return;
    try {
      const note = await notesOpenPath(path);
      await refresh(note.id);
    } catch (caught) {
      setError(errorText(t, toNotesError(caught).code));
    }
  }

  async function openNote(id: number) {
    if (!(await persist())) return;
    try {
      const note = await notesGet(id);
      if (!note.path) {
        const saved = await notesExportPending(id, t("zdx.label.notes.saveFile"));
        if (saved.cancelled || !saved.id) return;
        await refresh(saved.id);
        return;
      }
      await showNote(note);
    } catch (caught) {
      setError(errorText(t, toNotesError(caught).code));
    }
  }

  async function changeMode(next: "live" | "source") {
    if (!(await persist())) return;
    setMode(next);
  }

  const changeModeRef = useRef(changeMode);
  changeModeRef.current = changeMode;

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key !== "/" && event.code !== "Slash") return;
      const node = rootRef.current;
      if (!node || node.closest("[hidden]") || !currentRef.current) return;
      event.preventDefault();
      void changeModeRef.current(modeRef.current === "live" ? "source" : "live");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function removeNote(id = currentRef.current?.id) {
    if (!id) return;
    Modal.confirm({
      title: t("zdx.text.notes.deleteTitle"),
      content: t("zdx.text.notes.deleteBody"),
      okText: t("zdx.label.notes.delete"),
      cancelText: t("zdx.label.notes.cancel"),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          if (!(await persist())) return;
          await notesDelete(id);
          if (currentRef.current?.id === id) {
            setCurrent(null);
            setDraft("");
          }
          await refresh();
        } catch (caught) {
          setError(errorText(t, toNotesError(caught).code));
        }
      },
    });
  }

  async function copyNote(id: number) {
    try {
      const body = currentRef.current?.id === id ? draftRef.current : (await notesGet(id)).body;
      await navigator.clipboard.writeText(normalizeNoteBody(body));
      setError("");
    } catch (caught) {
      setError(errorText(t, toNotesError(caught).code));
    }
  }

  async function insertImages(files: File[]) {
    const note = currentRef.current;
    if (!note?.path || files.length === 0) return;
    try {
      let next = draftRef.current;
      for (const file of files) {
        const data = await readFileBase64(file);
        const saved = await notesSaveImage(note.id, file.name || "image.png", data);
        next = `${next}${next && !next.endsWith("\n") ? "\n" : ""}![](${saved.path})\n`;
      }
      scheduleSave(next);
    } catch (caught) {
      setError(errorText(t, toNotesError(caught).code));
    }
  }

  function toggleFolder(path: string) {
    setCollapsed((currentCollapsed) => {
      const next = { ...currentCollapsed, [path]: !currentCollapsed[path] };
      localStorage.setItem("pixo-notes-collapsed", JSON.stringify(next));
      return next;
    });
  }

  return (
    <Page
      fill
      padded={false}
      title={t("zdx.label.notes.title")}
      extra={status?.enabled ? (
        <Tooltip title={t("zdx.label.notes.disable")}>
          <Button icon={<PoweroffOutlined />} aria-label={t("zdx.label.notes.disable")} onClick={() => toggle(false)} />
        </Tooltip>
      ) : undefined}
    >
      <div ref={rootRef} className="flex min-h-0 flex-1 flex-col">
        {error && status ? <Alert type="error" showIcon message={error} /> : null}
        {!status && !error && <ToolState loading description={t("zdx.text.notes.opening")} />}
        {!status && error ? <Alert type="error" showIcon message={error} /> : null}
        {status && !status.enabled && (
          <ToolState
            description={t("zdx.text.notes.disabled")}
            action={<Button type="primary" icon={<PoweroffOutlined />} onClick={() => toggle(true)}>{t("zdx.label.notes.enable")}</Button>}
          />
        )}
        {status?.enabled && (
          <NotesSurface
            workspace={workspace}
            current={current}
            draft={draft}
            query={query}
            mode={mode}
            saving={saving}
            untitled={t("zdx.text.notes.untitled")}
            empty={workspace.workspace ? t("zdx.text.notes.folderEmpty") : t("zdx.text.notes.empty")}
            searchLabel={t("zdx.label.notes.search")}
            searchPlaceholder={t("zdx.placeholder.notes.search")}
            newLabel={t("zdx.label.notes.new")}
            blankLabel={t("zdx.label.notes.blank")}
            openFileLabel={t("zdx.label.notes.openFile")}
            openFolderLabel={t("zdx.label.notes.openFolder")}
            recentLabel={t("zdx.label.notes.recent")}
            pendingLabel={t("zdx.label.notes.pending")}
            liveLabel={t("zdx.label.notes.live")}
            sourceLabel={t("zdx.label.notes.source")}
            savedLabel={saving ? t("zdx.text.notes.saving") : current && normalizeNoteBody(current.body) !== draft ? t("zdx.text.notes.unsaved") : t("zdx.text.notes.saved")}
            deleteLabel={t("zdx.label.notes.delete")}
            copyLabel={t("zdx.label.notes.copy")}
            copySelectionLabel={t("zdx.label.notes.copySelection")}
            cutLabel={t("zdx.label.notes.cut")}
            pasteLabel={t("zdx.label.notes.paste")}
            selectAllLabel={t("zdx.label.notes.selectAll")}
            bodyPlaceholder={t("zdx.placeholder.notes.body")}
            collapsed={collapsed}
            onQuery={setQuery}
            onCreate={() => void createNote()}
            onImport={() => void importNote()}
            onOpenFolder={() => void openFolder()}
            onOpenPath={(path) => void openPath(path)}
            onOpen={(id) => void openNote(id)}
            onMode={(next) => void changeMode(next)}
            onDelete={(id) => removeNote(id)}
            onCopy={(id) => void copyNote(id)}
            onChange={scheduleSave}
            onToggleFolder={toggleFolder}
            onImages={(files) => void insertImages(files)}
          />
        )}
      </div>
    </Page>
  );
}

function NotesSurface({
  workspace,
  current,
  draft,
  query,
  mode,
  saving,
  untitled,
  empty,
  searchLabel,
  searchPlaceholder,
  newLabel,
  blankLabel,
  openFileLabel,
  openFolderLabel,
  recentLabel,
  pendingLabel,
  liveLabel,
  sourceLabel,
  savedLabel,
  deleteLabel,
  copyLabel,
  copySelectionLabel,
  cutLabel,
  pasteLabel,
  selectAllLabel,
  bodyPlaceholder,
  collapsed,
  onQuery,
  onCreate,
  onImport,
  onOpenFolder,
  onOpenPath,
  onOpen,
  onMode,
  onDelete,
  onCopy,
  onChange,
  onToggleFolder,
  onImages,
}: {
  workspace: NotesWorkspace;
  current: Note | null;
  draft: string;
  query: string;
  mode: "live" | "source";
  saving: boolean;
  untitled: string;
  empty: string;
  searchLabel: string;
  searchPlaceholder: string;
  newLabel: string;
  blankLabel: string;
  openFileLabel: string;
  openFolderLabel: string;
  recentLabel: string;
  pendingLabel: string;
  liveLabel: string;
  sourceLabel: string;
  savedLabel: string;
  deleteLabel: string;
  copyLabel: string;
  copySelectionLabel: string;
  cutLabel: string;
  pasteLabel: string;
  selectAllLabel: string;
  bodyPlaceholder: string;
  collapsed: Record<string, boolean>;
  onQuery: (value: string) => void;
  onCreate: () => void;
  onImport: () => void;
  onOpenFolder: () => void;
  onOpenPath: (path: string) => void;
  onOpen: (id: number) => void;
  onMode: (mode: "live" | "source") => void;
  onDelete: (id?: number) => void;
  onCopy: (id: number) => void;
  onChange: (value: string) => void;
  onToggleFolder: (path: string) => void;
  onImages: (files: File[]) => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const editorRef = useRef<EditorBridge | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [findCurrent, setFindCurrent] = useState(0);
  const [findTotal, setFindTotal] = useState(0);
  const [editorRevision, setEditorRevision] = useState(0);
  const files = usePaneWidth("notes-files", 208, 180, 320);
  const outlinePane = usePaneWidth("notes-outline", 192, 160, 280);
  const [outlineOpen, setOutlineOpen] = useState(false);
  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 999px)");
    const close = () => { if (narrow.matches) setOutlineOpen(false); };
    narrow.addEventListener("change", close);
    return () => narrow.removeEventListener("change", close);
  }, []);
  const outline = useMemo(() => noteOutline(draft), [draft]);
  const wordCount = noteCharCount(draft);
  const tree = useMemo(() => filterTree(workspace.tree, query), [workspace.tree, query]);
  const recent = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return workspace.recent;
    return workspace.recent.filter((note) => noteTitle(note.title, untitled).toLocaleLowerCase().includes(needle));
  }, [query, untitled, workspace.recent]);

  function runFind(direction: 1 | -1, reset: boolean) {
    const result = editorRef.current?.find(findQuery, direction, reset) ?? { current: 0, total: 0 };
    setFindCurrent(result.current);
    setFindTotal(result.total);
  }

  function runReplace(all: boolean) {
    const result = replaceNoteText(draft, findQuery, replaceQuery, all, findCurrent || 1);
    if (result.count === 0) return;
    onChange(result.body);
    setEditorRevision((value) => value + 1);
    window.setTimeout(() => runFind(1, true), 0);
  }

  useEffect(() => {
    if (!findOpen) return;
    runFind(1, true);
  }, [findOpen, findQuery, mode]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key !== "f" && event.key !== "F") return;
      if (!current) return;
      event.preventDefault();
      setFindOpen(true);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current]);

  function editSelection(action: "cut" | "copy" | "paste" | "selectAll") {
    const stage = document.querySelector(".pixo-notes-stage");
    const editor = stage?.querySelector<HTMLElement>(".ProseMirror, .cm-content");
    editor?.focus();
    if (action === "selectAll") {
      document.execCommand("selectAll");
      return;
    }
    if (action === "paste") {
      void navigator.clipboard.readText().then((text) => {
        document.execCommand("insertText", false, text);
      }).catch(() => undefined);
      return;
    }
    const selected = window.getSelection()?.toString() ?? "";
    if (action === "copy" || action === "cut") {
      if (selected) void navigator.clipboard.writeText(selected).catch(() => undefined);
      if (action === "cut" && selected) document.execCommand("delete");
    }
  }

  function takeImages(event: { clipboardData?: DataTransfer | null; dataTransfer?: DataTransfer | null; preventDefault: () => void }) {
    const files = imageFiles(event.clipboardData?.files ?? event.dataTransfer?.files);
    if (!files.length || mode !== "source") return;
    event.preventDefault();
    onImages(files);
  }

  return (
    <div
      className="pixo-notes"
      onContextMenu={(event) => event.preventDefault()}
      style={{
        ["--notes-paper" as string]: token.colorBgContainer,
        ["--notes-sidebar" as string]: token.colorBgLayout,
        ["--notes-search" as string]: token.colorFillTertiary,
        ["--notes-text" as string]: token.colorText,
        ["--notes-muted" as string]: token.colorTextSecondary,
        ["--notes-line" as string]: token.colorBorderSecondary,
        ["--notes-hover" as string]: token.colorFillTertiary,
        ["--notes-selected" as string]: token.colorFillSecondary,
      }}
    >
      <aside className="pixo-notes-sidebar" style={focusMode && current ? { display: "none" } : { width: files.width }}>
        <div className="pixo-notes-sidebar-head">
          <Input
            className="pixo-notes-search"
            aria-label={searchLabel}
            placeholder={searchPlaceholder}
            prefix={<SearchOutlined />}
            value={query}
            onChange={(event) => onQuery(event.target.value)}
          />
          <div className="pixo-notes-sidebar-actions">
            <strong className="min-w-0 flex-1 truncate pl-1 text-xs">{workspace.workspace?.split(/[/\\]/).pop() || (workspace.pending.length ? t("zdx.label.notes.title") : recentLabel)}</strong>
            <Tooltip title={openFolderLabel}>
              <Button type="text" icon={<FolderOpenOutlined />} aria-label={openFolderLabel} onClick={onOpenFolder} />
            </Tooltip>
            <Tooltip title={newLabel}>
              <Dropdown
                trigger={["click"]}
                menu={{
                  items: [
                    { key: "blank", icon: <PlusOutlined />, label: blankLabel, onClick: onCreate },
                    { key: "open", icon: <FileTextOutlined />, label: openFileLabel, onClick: onImport },
                  ],
                }}
              >
                <Button type="text" icon={<PlusOutlined />} aria-label={newLabel} />
              </Dropdown>
            </Tooltip>
          </div>
        </div>

        <div className="pixo-notes-list">
          {workspace.pending.length > 0 && (
            <section className="pixo-notes-group">
              <div className="pixo-notes-group-head"><span>{pendingLabel}</span></div>
              {workspace.pending.map((note) => (
                <button key={note.id} type="button" className="pixo-notes-item" aria-current={current?.id === note.id ? "true" : undefined} onClick={() => onOpen(note.id)}>
                  <span className="pixo-notes-item-title">{noteTitle(note.title, untitled)}</span>
                </button>
              ))}
            </section>
          )}
          {workspace.workspace ? (
            tree.length === 0 ? <div className="pixo-notes-empty">{empty}</div> : (
              <FileTree nodes={tree} currentPath={current?.path ?? null} collapsed={collapsed} untitled={untitled} onOpenPath={onOpenPath} onToggleFolder={onToggleFolder} />
            )
          ) : (
            <>
              {workspace.pending.length > 0 && <div className="pixo-notes-group-head"><span>{recentLabel}</span></div>}
              {recent.length === 0 && workspace.pending.length === 0 && <div className="pixo-notes-empty">{empty}</div>}
              {recent.map((note) => (
                <Dropdown
                  key={note.id}
                  trigger={["contextMenu"]}
                  menu={{
                    items: [
                      { key: "copy", icon: <CopyOutlined />, label: copyLabel, onClick: () => onCopy(note.id) },
                      { key: "delete", icon: <DeleteOutlined />, label: deleteLabel, danger: true, onClick: () => onDelete(note.id) },
                    ],
                  }}
                >
                  <button type="button" className="pixo-notes-item" aria-current={current?.id === note.id ? "true" : undefined} onClick={() => onOpen(note.id)}>
                    <span className="pixo-notes-item-title">{noteTitle(note.title, untitled)}</span>
                    <span className="pixo-notes-item-preview">{note.path?.split(/[/\\]/).pop()}</span>
                  </button>
                </Dropdown>
              ))}
            </>
          )}
        </div>
      </aside>
      {!(focusMode && current) && <PaneGrip pane={files} label={t("zdx.label.notes.showFiles")} />}
      <section className="pixo-notes-main">
        {current ? (
          <>
            <div className="pixo-notes-bar">
              <Tooltip title={t(focusMode ? "zdx.label.notes.showFiles" : "zdx.label.notes.hideFiles")}>
                <Button type="text" size="small" icon={<FolderOutlined />} aria-pressed={!focusMode}
                  aria-label={t(focusMode ? "zdx.label.notes.showFiles" : "zdx.label.notes.hideFiles")}
                  onClick={() => setFocusMode(value => !value)} />
              </Tooltip>
              <Typography.Text className="min-w-0 max-w-[32%]" ellipsis strong>{noteTitle(current.title, untitled)}</Typography.Text>
              <div className="pixo-notes-modes">
                <Tooltip title={liveLabel}>
                  <Button type="text" size="small" icon={<EyeOutlined />} aria-label={liveLabel} aria-pressed={mode === "live"} onClick={() => onMode("live")}>{t("zdx.label.notes.writing")}</Button>
                </Tooltip>
                <Tooltip title={sourceLabel}>
                  <Button type="text" size="small" icon={<CodeOutlined />} aria-label={sourceLabel} aria-pressed={mode === "source"} onClick={() => onMode("source")}>{t("zdx.label.notes.markdown")}</Button>
                </Tooltip>
              </div>
              <Tooltip title={t("zdx.label.notes.find")}>
                <Button type="text" size="small" icon={<SearchOutlined />} aria-label={t("zdx.label.notes.find")} aria-pressed={findOpen} onClick={() => setFindOpen((open) => !open)} />
              </Tooltip>
              <Tooltip title={t("zdx.label.notes.outline")}>
                <Button type="text" size="small" icon={<UnorderedListOutlined />} aria-label={t("zdx.label.notes.outline")} aria-pressed={outlineOpen} onClick={() => setOutlineOpen((open) => !open)} />
              </Tooltip>
              <Tooltip title={deleteLabel}>
                <Button className="pixo-notes-delete" type="text" size="small" danger icon={<DeleteOutlined />} aria-label={deleteLabel} onClick={() => onDelete()} />
              </Tooltip>
            </div>
            {findOpen && (
              <div className="pixo-notes-find">
                <Input
                  autoFocus
                  value={findQuery}
                  aria-label={t("zdx.label.notes.find")}
                  placeholder={t("zdx.placeholder.notes.find")}
                  onChange={(event) => setFindQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setFindOpen(false);
                    }
                    if (event.key === "Enter") {
                      event.preventDefault();
                      runFind(event.shiftKey ? -1 : 1, false);
                    }
                  }}
                />
                <span className="pixo-notes-find-count">{findQuery.trim() ? (findTotal ? t("zdx.text.notes.findCount", { current: findCurrent, total: findTotal }) : t("zdx.text.notes.findNone")) : ""}</span>
                <Tooltip title={t("zdx.label.notes.findPrev")}>
                  <Button type="text" size="small" icon={<UpOutlined />} aria-label={t("zdx.label.notes.findPrev")} onClick={() => runFind(-1, false)} />
                </Tooltip>
                <Tooltip title={t("zdx.label.notes.findNext")}>
                  <Button type="text" size="small" icon={<DownOutlined />} aria-label={t("zdx.label.notes.findNext")} onClick={() => runFind(1, false)} />
                </Tooltip>
                <Tooltip title={t("zdx.label.notes.closeFind")}>
                  <Button type="text" size="small" icon={<CloseOutlined />} aria-label={t("zdx.label.notes.closeFind")} onClick={() => setFindOpen(false)} />
                </Tooltip>
                <Input
                  value={replaceQuery}
                  aria-label={t("zdx.label.notes.replace")}
                  placeholder={t("zdx.placeholder.notes.replace")}
                  onChange={(event) => setReplaceQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setFindOpen(false);
                    }
                    if (event.key === "Enter") {
                      event.preventDefault();
                      runReplace(false);
                    }
                  }}
                />
                <Button type="text" size="small" onClick={() => runReplace(false)}>{t("zdx.label.notes.replace")}</Button>
                <Button type="text" size="small" onClick={() => runReplace(true)}>{t("zdx.label.notes.replaceAll")}</Button>
              </div>
            )}
            <div className="pixo-notes-body">
            <Dropdown
              trigger={["contextMenu"]}
              menu={{
                items: [
                  { key: "cut", icon: <ScissorOutlined />, label: cutLabel, onClick: () => editSelection("cut") },
                  { key: "copy", icon: <CopyOutlined />, label: copySelectionLabel, onClick: () => editSelection("copy") },
                  { key: "paste", icon: <SnippetsOutlined />, label: pasteLabel, onClick: () => editSelection("paste") },
                  { key: "all", icon: <SelectOutlined />, label: selectAllLabel, onClick: () => editSelection("selectAll") },
                ],
              }}
            >
              <div
                className="pixo-notes-stage"
                onPaste={(event) => takeImages(event)}
                onDragOver={(event) => {
                  if (mode === "source" && imageFiles(event.dataTransfer.files).length) event.preventDefault();
                }}
                onDrop={(event) => takeImages(event)}
              >
                {mode === "live" ? (
                  <LiveEditor
                    noteId={current.id}
                    revision={editorRevision}
                    value={draft}
                    label={liveLabel}
                    placeholder={bodyPlaceholder}
                    onChange={onChange}
                    onReady={(bridge) => {
                      editorRef.current = bridge;
                    }}
                  />
                ) : (
                  <SourceEditor
                    value={draft}
                    label={sourceLabel}
                    onChange={onChange}
                    onReady={(bridge) => {
                      editorRef.current = bridge;
                    }}
                  />
                )}
              </div>
            </Dropdown>
            {outlineOpen && (
              <><PaneGrip right pane={outlinePane} label={t("zdx.label.notes.outline")} />
              <nav style={{width:outlinePane.width}} className="pixo-notes-outline" aria-label={t("zdx.label.notes.outline")}>
                {outline.length === 0 && <div className="pixo-notes-empty">{t("zdx.text.notes.outlineEmpty")}</div>}
                {outline.map((heading, index) => (
                  <button
                    key={`${heading.level}:${index}:${heading.text}`}
                    type="button"
                    className="pixo-notes-outline-item"
                    style={{ paddingLeft: 8 + (heading.level - 1) * 10 }}
                    onClick={() => editorRef.current?.revealHeading(index)}
                  >
                    {heading.text}
                  </button>
                ))}
              </nav></>
            )}
            </div>
            <footer className="pixo-notes-status">
              <Tooltip title={savedLabel}>
                <span className="pixo-notes-save" role="status" title={savedLabel} aria-label={savedLabel}>{saving ? <LoadingOutlined spin /> : current && normalizeNoteBody(current.body) !== draft ? <span>{savedLabel}</span> : <CheckOutlined />}</span>
              </Tooltip>
              <span className="truncate" title={current.path || undefined}>{current.path || noteTitle(current.title,untitled)}</span>
              <span className="pixo-notes-count">{t("zdx.text.notes.wordCount", { count: wordCount })}</span>
            </footer>
          </>
        ) : (
          <div className="pixo-notes-start">
            <Typography.Title level={4} style={{margin:0}}>{t("zdx.label.notes.title")}</Typography.Title>
            <Button type="primary" icon={<PlusOutlined />} onClick={onCreate}>{blankLabel}</Button>
            <Button icon={<FileTextOutlined />} onClick={onImport}>{openFileLabel}</Button>
            <Button icon={<FolderOpenOutlined />} onClick={onOpenFolder}>{openFolderLabel}</Button>
          </div>
        )}
      </section>
    </div>
  );
}

function FileTree({
  nodes,
  currentPath,
  collapsed,
  untitled,
  onOpenPath,
  onToggleFolder,
  depth = 0,
}: {
  nodes: FileNode[];
  currentPath: string | null;
  collapsed: Record<string, boolean>;
  untitled: string;
  onOpenPath: (path: string) => void;
  onToggleFolder: (path: string) => void;
  depth?: number;
}) {
  return (
    <>
      {nodes.map((node) => {
        if (node.dir) {
          const folded = Boolean(collapsed[node.path]);
          return (
            <section key={node.path} className="pixo-notes-group">
              <button type="button" className="pixo-notes-group-name" style={{ paddingLeft: 8 + depth * 12 }} aria-expanded={!folded} onClick={() => onToggleFolder(node.path)}>
                <CaretRightOutlined className={folded ? "pixo-notes-group-caret" : "pixo-notes-group-caret pixo-notes-group-caret-open"} />
                <FolderOutlined />
                <span>{node.name}</span>
              </button>
              {!folded && (
                <FileTree nodes={node.children} currentPath={currentPath} collapsed={collapsed} untitled={untitled} onOpenPath={onOpenPath} onToggleFolder={onToggleFolder} depth={depth + 1} />
              )}
            </section>
          );
        }
        return (
          <button
            key={node.path}
            type="button"
            className="pixo-notes-item pixo-notes-file"
            style={{ paddingLeft: 10 + depth * 12 }}
            aria-current={currentPath === node.path ? "true" : undefined}
            onClick={() => onOpenPath(node.path)}
          >
            <FileTextOutlined />
            <span className="pixo-notes-item-title">{node.name.replace(/\.(md|markdown)$/i, "") || untitled}</span>
          </button>
        );
      })}
    </>
  );
}
