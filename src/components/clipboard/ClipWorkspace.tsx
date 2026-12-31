import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  clipboardCopyProcessed,
  clipboardGet,
  clipboardGroups,
  clipboardImage,
  clipboardQueue,
  toClipboardError,
  type ClipGroup,
  type GroupChange,
  type QueueProgress,
} from "@/api/clipboard";
import { screenshotRecognizeText } from "@/api/screenshot";
import { clipboardErrorText } from "@/utils/clipboardMessage";
import { smartClip } from "@/utils/smartClip";
import { isDesktop } from "@/utils/desktop";
import type { ClipSummary } from "@/types/clipboard";

const colors = ["#3275e5", "#0c947c", "#8957d6", "#d58417", "#d84d78", "#758198"];
const blank = {
  id: undefined as number | undefined,
  name: "",
  color: 0,
  protected: false,
};
export default function ClipWorkspace({
  active,
  openQueue,
  queueDisabled,
  query,
  change,
  dialog,
}: {
  active?: ClipSummary | null;
  openQueue: () => void;
  queueDisabled: boolean;
  query: string;
  change: (q: string) => void;
  dialog: (v: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const { token } = antdTheme.useToken();
  const label = (key: string) => t("zdx.label.clipboard." + key);
  const [groups, setGroups] = useState<ClipGroup[]>([]);
  const [queue, setQueue] = useState<QueueProgress>();
  const [mode, setMode] = useState("");
  const [draft, setDraft] = useState(blank);
  const [target, setTarget] = useState<number>();
  const [info, setInfo] = useState<ReturnType<typeof smartClip>>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [compact, setCompact] = useState(false);
  const current = Number(query.match(/(?:^|\s)group:(\d+)\b/i)?.[1]);
  function filter(id?: number) {
    change(
      [query.replace(/(?:^|\s)group:\d+\b/gi, "").trim(), id && id !== current ? "group:" + id : ""]
        .filter(Boolean)
        .join(" "),
    );
  }
  const fail = (e: unknown) => setError(clipboardErrorText(t, toClipboardError(e)));
  useEffect(() => {
    if (!isDesktop()) return;
    let live = true,
      seq = 0;
    const reload = () => {
      const id = ++seq;
      void clipboardGroups()
        .then((g) => {
          if (live && seq === id) setGroups(g);
        })
        .catch(fail);
    };
    reload();
    void clipboardQueue()
      .then((q) => {
        if (live) setQueue(q);
      })
      .catch(fail);
    const stops = [
      listen("clipboard://changed", reload),
      listen<QueueProgress>("clipboard://queue", (e) => {
        if (live) setQueue(e.payload);
      }),
    ];
    return () => {
      live = false;
      stops.forEach((p) => void p.then((stop) => stop()).catch(() => {}));
    };
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        !mode &&
        !e.repeat &&
        !e.isComposing &&
        !document.querySelector('[role="dialog"]') &&
        e.altKey &&
        (e.ctrlKey || e.metaKey) &&
        /^Digit[1-9]$/.test(e.code)
      ) {
        const g = groups[Number(e.code.slice(-1)) - 1];
        if (g) {
          e.preventDefault();
          filter(g.id);
        }
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  async function update(action: GroupChange) {
    setError("");
    setBusy(true);
    try {
      setGroups(await clipboardGroups(action));
      if (action.action === "remove" && action.id === current) filter();
      if (action.action === "save" || action.action === "remove") setDraft(blank);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  function show(value: string) {
    dialog(Boolean(value));
    setMode(value);
    setDraft(blank);
    setError("");
    setTarget(active?.id);
    setCompact(false);
    setInfo(undefined);
  }
  async function inspect() {
    if (!active) return;
    show("smart");
    setBusy(true);
    try {
      if (active.kind === "image") {
        const bytes = await clipboardImage(active.id, false);
        let data = "";
        for (let i = 0; i < bytes.length; i += 8192) data += String.fromCharCode(...bytes.subarray(i, i + 8192));
        setInfo({
          kind: "ocr",
          value: (await screenshotRecognizeText(btoa(data))).text,
        });
      } else {
        const item = await clipboardGet(active.id);
        setInfo(
          item.text != null ? smartClip(item.text, i18n.language) : { kind: "files", value: item.files.join("\n") },
        );
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  const href = info?.href;
  const value = compact ? info?.compact : info?.value;
  const warning = error && (
    <Typography.Text type="danger" role="alert">
      {error}
    </Typography.Text>
  );
  return (
    <div className="flex shrink-0 flex-col gap-2 px-3 py-2">
      <div className="flex items-center gap-2">
        <Button size="small" type="text" icon={<FolderOpenOutlined />} onClick={() => show("groups")}>
          {label("groups")}
        </Button>
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {groups.map((g, i) => (
            <button
              key={g.id}
              type="button"
              className="flex shrink-0 cursor-pointer items-center gap-2 rounded-full border-none px-3 py-1 text-xs"
              style={{
                background: current === g.id ? token.colorPrimaryBg : token.colorFillQuaternary,
                color: current === g.id ? token.colorPrimary : token.colorText,
              }}
              aria-pressed={current === g.id}
              title={i < 9 ? g.name + " · Ctrl+Alt+" + (i + 1) : g.name}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes("application/x-pixo-id")) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                const clip = Number(e.dataTransfer.getData("application/x-pixo-id"));
                if (clip > 0) void update({ action: "toggle", id: g.id, clip, add: true });
              }}
              onClick={() => filter(g.id)}
            >
              <span className="h-2 w-2 rounded-full" style={{ background: colors[g.color] }} />
              {g.name}
              <span style={{ color: token.colorTextSecondary }}>{g.items.length}</span>
            </button>
          ))}
        </div>
        <Button size="small" disabled={!active} onClick={() => void inspect()}>
          {label(active?.kind === "image" ? "scanImage" : "smart")}
        </Button>
        <Dropdown trigger={["click"]} menu={{items:[{
          key:"queue",label:label("pasteQueue"),disabled:queueDisabled,onClick:openQueue
        }]}}>
          <Button type="text" size="small" aria-label={label("queueMenu")} icon={<EllipsisOutlined/>}/>
        </Dropdown>
      </div>
      {queue && Boolean(queue.total || queue.error) && (
        <div
          className="flex items-center justify-between rounded-lg px-3 py-1"
          style={{ background: token.colorPrimaryBg }}
          role="status"
        >
          {queue.error
            ? t("zdx.text.clipboard.queueFailed")
            : t("zdx.text.clipboard.queueProgress", {
                next: queue.next + 1,
                total: queue.total,
              })}
          <Button size="small" type="text" onClick={() => void clipboardQueue([]).then(setQueue).catch(fail)}>
            {label("cancel")}
          </Button>
        </div>
      )}
      {!mode && warning}
      <Modal open={!!mode} centered title={mode && label(mode)} onCancel={() => !busy && show("")} footer={null}>
        <div className="flex flex-col gap-3 pt-2">
          {mode === "groups" && (
            <>
              <Typography.Text type="secondary">{t("zdx.text.clipboard.groupsHint")}</Typography.Text>
              <div className="max-h-48 overflow-auto">
                {groups.map((g, i) => (
                  <div
                    key={g.id}
                    className="flex items-center gap-1 py-1"
                    style={{
                      borderBottom: "1px solid " + token.colorBorderSecondary,
                    }}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ background: colors[g.color] }} />
                    <div className="min-w-0 flex-1 truncate">{g.name}</div>
                    {target != null && (
                      <Switch
                        disabled={busy}
                        aria-label={t("zdx.label.clipboard.assign", {
                          name: g.name,
                        })}
                        checked={g.items.includes(target)}
                        onChange={(add) =>
                          void update({
                            action: "toggle",
                            id: g.id,
                            clip: target,
                            add,
                          })
                        }
                      />
                    )}
                    {[-1, 1].map((delta) => (
                      <Button
                        key={delta}
                        type="text"
                        disabled={busy || !groups[i + delta]}
                        onClick={() => void update({ action: "move", id: g.id, delta })}
                        aria-label={label(delta < 0 ? "moveUp" : "moveDown")}
                      >
                        {delta < 0 ? "↑" : "↓"}
                      </Button>
                    ))}
                    <Button
                      type="text"
                      icon={<EditOutlined />}
                      aria-label={label("editGroup")}
                      onClick={() =>
                        setDraft({
                          id: g.id,
                          name: g.name,
                          color: g.color,
                          protected: g.protected,
                        })
                      }
                    />
                    <Popconfirm
                      title={t("zdx.text.clipboard.removeGroup")}
                      onConfirm={() => update({ action: "remove", id: g.id })}
                    >
                      <Button type="text" danger icon={<DeleteOutlined />} aria-label={label("delete")} />
                    </Popconfirm>
                  </div>
                ))}
              </div>
              <div className="flex flex-col gap-3 rounded-xl p-4" style={{ background: token.colorFillQuaternary }}>
                <Input
                  placeholder={label("groupName")}
                  maxLength={32}
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
                <div className="flex items-center gap-3">
                  {colors.map((c, i) => (
                    <button
                      type="button"
                      key={c}
                      aria-label={t("zdx.label.clipboard.groupColor", {
                        n: i + 1,
                      })}
                      aria-pressed={draft.color === i}
                      className="h-5 w-5 cursor-pointer rounded-full border-none"
                      style={{
                        background: c,
                        outline: draft.color === i ? "2px solid " + c : "",
                        outlineOffset: 2,
                      }}
                      onClick={() => setDraft({ ...draft, color: i })}
                    />
                  ))}
                </div>
                <Checkbox
                  checked={draft.protected}
                  onChange={(e) => setDraft({ ...draft, protected: e.target.checked })}
                >
                  {label("protect")}
                </Checkbox>
                <div className="flex justify-end gap-2">
                  {draft.id && <Button onClick={() => setDraft(blank)}>{label("cancel")}</Button>}
                  <Button
                    type="primary"
                    loading={busy}
                    disabled={!draft.name.trim()}
                    onClick={() => void update({ action: "save", ...draft })}
                  >
                    {label(draft.id ? "editGroup" : "addGroup")}
                  </Button>
                </div>
              </div>
            </>
          )}
          {busy && mode === "smart" && <Spin />}
          {info && (
            <>
              <Typography.Text strong>{label("smart" + info.kind)}</Typography.Text>
              {info.color && <div className="h-12 rounded-lg" style={{ background: info.color }} />}
              {info.kind === "link" && new TextEncoder().encode(info.value).length < 1500 && (
                <QRCode className="mx-auto" value={info.value} />
              )}
              <Input.TextArea
                readOnly
                value={value}
                autoSize={{ minRows: 3, maxRows: 10 }}
                style={{ fontFamily: "monospace" }}
              />
              <div className="flex justify-end gap-2">
                {info.compact && (
                  <Button onClick={() => setCompact(!compact)}>
                    {label(info.kind === "time" ? (compact ? "localTime" : "isoTime") : compact ? "pretty" : "compact")}
                  </Button>
                )}
                {href && <Button onClick={() => void openUrl(href).catch(fail)}>{label("openOriginal")}</Button>}
                <Button
                  type="primary"
                  onClick={() =>
                    void clipboardCopyProcessed(value ?? "")
                      .then(() => show(""))
                      .catch(fail)
                  }
                >
                  {label("copy")}
                </Button>
              </div>
            </>
          )}
          {warning}
        </div>
      </Modal>
    </div>
  );
}
