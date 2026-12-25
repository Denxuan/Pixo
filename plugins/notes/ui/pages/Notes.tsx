import { DeleteOutlined, PlusOutlined, PoweroffOutlined } from "@ant-design/icons";
import { listen } from "@tauri-apps/api/event";
import { Modal } from "antd";

import {
  notesDelete,
  notesGet,
  notesList,
  notesSave,
  notesSetEnabled,
  notesStatus,
  toNotesError,
  type Note,
  type NoteSummary,
  type NotesStatus,
} from "@plugins/notes/ui/api";
import LiveEditor from "@plugins/notes/ui/components/LiveEditor";
import SourceEditor from "@plugins/notes/ui/components/SourceEditor";
import Page from "@/components/Page";
import ToolState from "@/components/ToolState";

function errorText(t: (key: string) => string, code: string) {
  const key = `zdx.text.notes.error.${code}`;
  const translated = t(key);
  return translated === key ? t("zdx.text.notes.error.unknown") : translated;
}

export default function NotesPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const rootRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<NotesStatus | null>(null);
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [current, setCurrent] = useState<Note | null>(null);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"live" | "source">("live");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const saveTimer = useRef<number>(0);
  const draftRef = useRef(draft);
  const currentRef = useRef(current);
  draftRef.current = draft;
  currentRef.current = current;

  async function refresh(selectId?: number) {
    const next = await notesList(query);
    setNotes(next);
    const wanted = selectId ?? currentRef.current?.id ?? next[0]?.id;
    if (!wanted) {
      setCurrent(null);
      setDraft("");
      return;
    }
    const note = await notesGet(wanted);
    setCurrent(note);
    setDraft(note.body);
    setMode("live");
  }

  async function persist(body = draftRef.current) {
    const note = currentRef.current;
    if (!note || body === note.body) return note;
    setSaving(true);
    try {
      const saved = await notesSave(body, note.id);
      setCurrent(saved);
      setNotes(await notesList(query));
      setError("");
      return saved;
    } catch (caught) {
      setError(errorText(t, toNotesError(caught).code));
      return note;
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    let alive = true;
    let stop = () => {};
    void notesStatus().then(async (next) => {
      if (!alive) return;
      setStatus(next);
      if (next.enabled) await refresh();
    }).catch((caught: unknown) => {
      if (alive) setError(errorText(t, toNotesError(caught).code));
    });
    void listen<boolean>("enabled", (event) => {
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
    if (!status?.enabled) return;
    const timer = window.setTimeout(() => {
      void notesList(query).then(setNotes).catch((caught: unknown) => {
        setError(errorText(t, toNotesError(caught).code));
      });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query, status?.enabled, t]);

  useEffect(() => {
    if (location.pathname !== "/notes") return;
    const focus = (location.state as { focus?: unknown } | null)?.focus;
    const id = typeof focus === "string" ? Number(focus) : NaN;
    if (!Number.isInteger(id) || id <= 0) return;
    void persist().then(() => notesGet(id)).then((note) => {
      setCurrent(note);
      setDraft(note.body);
      setMode("live");
    }).catch((caught: unknown) => {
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

  function toggle(enabled: boolean) {
    Modal.confirm({
      title: t(enabled ? "zdx.text.notes.enableTitle" : "zdx.text.notes.disableTitle"),
      content: t(enabled ? "zdx.text.notes.enableBody" : "zdx.text.notes.disableBody"),
      okText: t(enabled ? "zdx.label.notes.enable" : "zdx.label.notes.disable"),
      cancelText: t("zdx.label.notes.cancel"),
      okButtonProps: enabled ? undefined : { danger: true },
      onOk: async () => {
        try {
          if (!enabled) await persist();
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
    setDraft(next);
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void persist(next);
    }, 400);
  }

  async function createNote() {
    window.clearTimeout(saveTimer.current);
    await persist();
    try {
      const saved = await notesSave("");
      await refresh(saved.id);
    } catch (caught) {
      setError(errorText(t, toNotesError(caught).code));
    }
  }

  async function openNote(id: number) {
    window.clearTimeout(saveTimer.current);
    await persist();
    try {
      const note = await notesGet(id);
      setCurrent(note);
      setDraft(note.body);
      setMode("live");
      setError("");
    } catch (caught) {
      setError(errorText(t, toNotesError(caught).code));
    }
  }

  async function changeMode(next: "live" | "source") {
    window.clearTimeout(saveTimer.current);
    await persist();
    setMode(next);
  }

  function removeNote() {
    if (!current) return;
    Modal.confirm({
      title: t("zdx.text.notes.deleteTitle"),
      content: t("zdx.text.notes.deleteBody"),
      okText: t("zdx.label.notes.delete"),
      cancelText: t("zdx.label.notes.cancel"),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await notesDelete(current.id);
          setCurrent(null);
          await refresh();
        } catch (caught) {
          setError(errorText(t, toNotesError(caught).code));
        }
      },
    });
  }

  return (
    <Page
      fill
      title={t("zdx.label.notes.title")}
      description={t("zdx.text.notes.description")}
      extra={status?.enabled ? (
        <Button icon={<PoweroffOutlined />} onClick={() => toggle(false)}>{t("zdx.label.notes.disable")}</Button>
      ) : undefined}
    >
      <div ref={rootRef} className="flex min-h-0 flex-1 flex-col">
        {error && status ? <Alert type="error" showIcon message={error} /> : null}
        {!status && !error && <ToolState loading description={t("zdx.text.notes.opening")} />}
        {!status && error ? <Alert type="error" showIcon message={error} /> : null}
        {status && !status.enabled && (
          <ToolState
            description={t("zdx.text.notes.disabled")}
            action={<Button type="primary" onClick={() => toggle(true)}>{t("zdx.label.notes.enable")}</Button>}
          />
        )}
        {status?.enabled && (
          <div className="flex min-h-0 flex-1 gap-4">
            <div className="flex w-64 shrink-0 flex-col gap-2">
              <Input
                aria-label={t("zdx.label.notes.search")}
                placeholder={t("zdx.placeholder.notes.search")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <Button icon={<PlusOutlined />} onClick={() => void createNote()}>{t("zdx.label.notes.new")}</Button>
              <div className="min-h-0 flex-1 overflow-auto">
                {notes.length === 0 && <Empty description={t("zdx.text.notes.empty")} />}
                {notes.map((note) => (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => void openNote(note.id)}
                    className="mb-1 flex w-full cursor-pointer flex-col items-start gap-0.5 bg-transparent px-2 py-2 text-left"
                    aria-current={current?.id === note.id ? "true" : undefined}
                  >
                    <Typography.Text strong ellipsis>{note.title || t("zdx.text.notes.untitled")}</Typography.Text>
                    <Typography.Text type="secondary" ellipsis>{note.preview}</Typography.Text>
                  </button>
                ))}
              </div>
            </div>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
              {current ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Segmented
                      value={mode}
                      onChange={(value) => void changeMode(value as "live" | "source")}
                      options={[
                        { value: "live", label: t("zdx.label.notes.live") },
                        { value: "source", label: t("zdx.label.notes.source") },
                      ]}
                    />
                    <Typography.Text type="secondary">{saving ? t("zdx.text.notes.saving") : t("zdx.text.notes.saved")}</Typography.Text>
                    <Button danger icon={<DeleteOutlined />} onClick={removeNote}>{t("zdx.label.notes.delete")}</Button>
                  </div>
                  <div className="min-h-0 flex-1">
                    {mode === "live" ? (
                      <LiveEditor
                        noteId={current.id}
                        value={draft}
                        label={t("zdx.label.notes.live")}
                        placeholder={t("zdx.placeholder.notes.body")}
                        onChange={scheduleSave}
                      />
                    ) : (
                      <SourceEditor
                        value={draft}
                        label={t("zdx.label.notes.source")}
                        onChange={scheduleSave}
                      />
                    )}
                  </div>
                </>
              ) : (
                <Empty description={t("zdx.text.notes.empty")} />
              )}
            </div>
          </div>
        )}
      </div>
    </Page>
  );
}
