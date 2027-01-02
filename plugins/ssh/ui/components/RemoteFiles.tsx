import type { TFunction } from "i18next";
import type { MenuProps } from "antd";
import { SshRequestError, sshCreateFile, sshEditFile, sshListDir, sshMakeDir, sshRemove, sshRename, sshSetMode } from "@plugins/ssh/ui/api";
import type { SshRemoteEntry, SshRemoteListing } from "@plugins/ssh/ui/types";
import { formatBytes } from "@plugins/ssh/ui/lib/sshTransfer";
import { sshErrorText } from "@plugins/ssh/ui/lib/sshMessage";
import { AimOutlined, CloseOutlined, EditOutlined, FileAddOutlined, FolderAddOutlined, ReloadOutlined } from "@ant-design/icons";

function validName(name: string) {
  const trimmed = name.trim();
  return trimmed.length > 0 && trimmed.length <= 255 && trimmed !== "." && trimmed !== ".." && !/[\0/\\]/.test(trimmed);
}

function validMode(mode: string) {
  return /^[0-7]{3,4}$/.test(mode.trim());
}

function fileMenuItems(entry: SshRemoteEntry | null, selected: string[], hasParent: boolean, t: TFunction): NonNullable<MenuProps["items"]> {
  const linked = entry?.kind === "link" || entry?.kind === "other";
  const bulk = entry && selected.includes(entry.path) ? selected : entry && !linked ? [entry.path] : [];
  const items: NonNullable<MenuProps["items"]> = [];
  if (entry?.kind === "dir") items.push({ key: "open", label: t("zdx.label.ssh.openEntry") });
  if (entry?.kind === "file") items.push({ key: "edit", label: t("zdx.label.ssh.editFile") });
  if (entry && !linked) items.push({ key: "download", label: t("zdx.label.ssh.download"), disabled: bulk.length === 0 });
  if (items.length > 0) items.push({ key: "after-open", type: "divider" });
  items.push({ key: "copyPath", label: entry ? t("zdx.label.ssh.copyEntryPath") : t("zdx.label.ssh.copyPath") });
  if (entry) items.push({ key: "copyName", label: t("zdx.label.ssh.copyName") });
  items.push({ key: "insert", label: t("zdx.label.ssh.insertPath") });
  if (entry && !linked) {
    items.push({ key: "before-edit", type: "divider" });
    items.push({ key: "rename", label: t("zdx.label.ssh.rename") });
    if (entry.kind === "file" || entry.kind === "dir") items.push({ key: "chmod", label: t("zdx.label.ssh.chmod") });
    items.push({ key: "delete", label: t("zdx.label.ssh.deletePath"), danger: true, disabled: bulk.length === 0 });
  }
  items.push({ key: "before-create", type: "divider" });
  items.push({ key: "file", label: t("zdx.label.ssh.newFile") });
  items.push({ key: "mkdir", label: t("zdx.label.ssh.mkdir") });
  items.push({ key: "refresh", label: t("zdx.label.ssh.refreshFiles") });
  items.push({ key: "parent", label: t("zdx.label.ssh.parentDir"), disabled: !hasParent });
  return items;
}

function joinRemote(dir: string, name: string) {
  if (!dir || dir === "/") return `/${name}`;
  return `${dir.replace(/\/$/, "")}/${name}`;
}

function entryDetail(entry: SshRemoteEntry, language: string, kind: string) {
  const who = entry.owner && entry.group ? `${entry.owner}:${entry.group}` : entry.owner || entry.group;
  const when = entry.mtime
    ? new Intl.DateTimeFormat(language, { dateStyle: "short", timeStyle: "short" }).format(entry.mtime * 1000)
    : "";
  return [entry.mode, who, when, kind].filter(Boolean).join(" · ");
}

type Naming = { mode: "mkdir" | "rename" | "file" | "chmod"; value: string; from?: string };

export default function RemoteFiles({
  sessionId,
  followPath,
  refreshKey,
  onPath,
  onHide,
  onDownload,
  onInsert,
}: {
  sessionId: number;
  followPath: string;
  refreshKey: number;
  onPath: (path:string) => void;
  onHide: () => void;
  onDownload: (paths: string[]) => void;
  onInsert: (path: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { token } = antdTheme.useToken();
  const [path, setPath] = useState("");
  const [following, setFollowing] = useState(true);
  const [listing, setListing] = useState<SshRemoteListing | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [naming, setNaming] = useState<Naming | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; entry: SshRemoteEntry | null } | null>(null);
  useEffect(() => {
    onPath(busy || error ? "" : listing?.path || "");
    return () => onPath("");
  },[listing,busy,error,onPath]);
  const adopted = useRef(false);

  useEffect(() => {
    if (sessionId !== 0) return;
    setListing(null);
    setPath("");
    setSelected([]);
  }, [sessionId]);

  useEffect(() => {
    if (!following || !followPath || followPath === path) return;
    setSelected([]);
    setPath(followPath);
  }, [following, followPath, path]);

  useEffect(() => {
    if (sessionId === 0) return;
    if (adopted.current) {
      adopted.current = false;
      return;
    }
    let cancelled = false;
    setBusy(true);
    setError("");
    sshListDir(sessionId, path)
      .then((next) => {
        if (cancelled) return;
        setListing(next);
        if (!path && next.path) {
          adopted.current = true;
          setPath(next.path);
        }
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof SshRequestError ? sshErrorText(t, caught) : t("zdx.text.ssh.error.unknown"));
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, reload, refreshKey, sessionId, t]);

  function toggle(entryPath: string, checked: boolean) {
    setSelected((current) => checked ? [...current, entryPath] : current.filter((item) => item !== entryPath));
  }

  function refresh() {
    setSelected([]);
    setReload((current) => current + 1);
  }

  function openDir(next: string) {
    setFollowing(false);
    setSelected([]);
    setPath(next);
  }

  const directory = listing?.path || path || "/";
  const chosen = listing?.entries.find((entry) => selected.length === 1 && entry.path === selected[0]);
  const canEdit = chosen?.kind === "file";
  const canMode = chosen?.kind === "file" || chosen?.kind === "dir";

  async function applyName() {
    if (!naming || (naming.mode === "chmod" ? !validMode(naming.value) : !validName(naming.value))) return;
    setBusy(true);
    setError("");
    setNote("");
    try {
      if (naming.mode === "mkdir") {
        await sshMakeDir(sessionId, joinRemote(directory, naming.value.trim()));
      } else if (naming.mode === "file") {
        await sshCreateFile(sessionId, joinRemote(directory, naming.value.trim()));
      } else if (naming.mode === "chmod" && naming.from) {
        await sshSetMode(sessionId, naming.from, naming.value.trim());
      } else if (naming.from) {
        const parent = naming.from.slice(0, naming.from.lastIndexOf("/")) || "/";
        await sshRename(sessionId, naming.from, joinRemote(parent, naming.value.trim()));
      }
      setNaming(null);
      refresh();
    } catch (caught) {
      setError(caught instanceof SshRequestError ? sshErrorText(t, caught) : t("zdx.text.ssh.error.unknown"));
    } finally {
      setBusy(false);
    }
  }

  async function edit(target: string) {
    setBusy(true);
    setError("");
    setNote("");
    try {
      await sshEditFile(sessionId, target);
      setNote(t("zdx.text.ssh.editOpened"));
    } catch (caught) {
      setError(caught instanceof SshRequestError ? sshErrorText(t, caught) : t("zdx.text.ssh.error.unknown"));
    } finally {
      setBusy(false);
    }
  }

  function removePaths(paths: string[]) {
    if (paths.length === 0) return;
    Modal.confirm({
      title: t("zdx.text.ssh.deletePathTitle"),
      content: t("zdx.text.ssh.deletePathBody"),
      okText: t("zdx.label.ssh.deletePath"),
      cancelText: t("zdx.label.ssh.cancel"),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await sshRemove(sessionId, paths);
          refresh();
        } catch (caught) {
          setError(caught instanceof SshRequestError ? sshErrorText(t, caught) : t("zdx.text.ssh.error.unknown"));
        }
      },
    });
  }

  function showMenu(event: { preventDefault: () => void; stopPropagation: () => void; clientX: number; clientY: number }, entry: SshRemoteEntry | null) {
    event.preventDefault();
    event.stopPropagation();
    if (sessionId === 0) return;
    const linked = entry?.kind === "link" || entry?.kind === "other";
    if (entry && !linked && !selected.includes(entry.path)) setSelected([entry.path]);
    setMenu({ x: event.clientX, y: event.clientY, entry });
  }

  function runFileMenu(key: string) {
    const entry = menu?.entry ?? null;
    const linked = entry?.kind === "link" || entry?.kind === "other";
    const bulk = entry && selected.includes(entry.path) ? selected : entry && !linked ? [entry.path] : [];
    setMenu(null);
    if (key === "open" && entry?.kind === "dir") openDir(entry.path);
    if (key === "edit" && entry?.kind === "file") void edit(entry.path);
    if (key === "download" && bulk.length > 0) onDownload(bulk);
    if (key === "copyPath") {
      const text = bulk.length > 0 ? bulk.join("\n") : entry?.path || directory;
      void navigator.clipboard.writeText(text).catch(() => undefined);
    }
    if (key === "copyName" && entry) void navigator.clipboard.writeText(entry.name).catch(() => undefined);
    if (key === "insert") onInsert(entry?.path || directory);
    if (key === "rename" && entry && !linked) setNaming({ mode: "rename", value: entry.name, from: entry.path });
    if (key === "chmod" && entry && !linked && (entry.kind === "file" || entry.kind === "dir")) {
      const current = entry.mode.split(" ")[0] ?? "";
      setNaming({ mode: "chmod", value: validMode(current) ? current : "", from: entry.path });
    }
    if (key === "delete") removePaths(bulk);
    if (key === "mkdir") setNaming({ mode: "mkdir", value: "" });
    if (key === "file") setNaming({ mode: "file", value: "" });
    if (key === "refresh") refresh();
    if (key === "parent" && listing?.parent) openDir(listing.parent);
  }

  const namingTitle = naming?.mode === "rename"
    ? "zdx.text.ssh.renameTitle"
    : naming?.mode === "file"
      ? "zdx.text.ssh.newFileTitle"
      : naming?.mode === "chmod"
        ? "zdx.text.ssh.modeTitle"
        : "zdx.text.ssh.mkdirTitle";
  const namingPlaceholder = naming?.mode === "rename"
    ? "zdx.placeholder.ssh.newName"
    : naming?.mode === "file"
      ? "zdx.placeholder.ssh.fileName"
      : naming?.mode === "chmod"
        ? "zdx.placeholder.ssh.mode"
        : "zdx.placeholder.ssh.dirName";
  const insertPath = selected.length === 1 ? selected[0] : listing?.path;

  return (
    <aside className="flex min-h-0 w-full flex-1 flex-col" style={{ background: token.colorBgContainer }} aria-label={t("zdx.label.ssh.files")}>
      <div className="flex shrink-0 items-center gap-1 px-3 py-2.5">
        <div className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap text-xs" title={listing?.path || directory}>
          <Button size="small" type="text" onClick={() => openDir("/")}>/</Button>
          {(listing?.path || directory).split("/").filter(Boolean).map((part,i,parts) =>
            <Button key={i} size="small" type="text" onClick={() => openDir("/"+parts.slice(0,i+1).join("/"))}>{part} /</Button>)}
        </div>
        <Tooltip title={t("zdx.label.ssh.followDir")}>
          <Button
            size="small"
            type={following ? "primary" : "default"}
            aria-pressed={following}
            aria-label={t("zdx.label.ssh.followDir")}
            icon={<AimOutlined />}
            onClick={() => setFollowing(true)}
          />
        </Tooltip>
        <Tooltip title={t("zdx.label.ssh.refreshFiles")}>
          <Button size="small" aria-label={t("zdx.label.ssh.refreshFiles")} icon={<ReloadOutlined />} onClick={refresh} />
        </Tooltip>
        <Tooltip title={t("zdx.label.ssh.hideFiles")}>
          <Button size="small" aria-label={t("zdx.label.ssh.hideFiles")} icon={<CloseOutlined />} onClick={onHide} />
        </Tooltip>
      </div>
      <div className="flex shrink-0 flex-wrap gap-1 px-3 pb-2">
        <Button size="small" disabled={!listing?.parent} onClick={() => listing?.parent && openDir(listing.parent)}>{t("zdx.label.ssh.parentDir")}</Button>
        <Button size="small" icon={<FolderAddOutlined />} onClick={() => setNaming({ mode: "mkdir", value: "" })}>{t("zdx.label.ssh.mkdir")}</Button>
        <Button size="small" icon={<FileAddOutlined />} onClick={() => setNaming({ mode: "file", value: "" })}>{t("zdx.label.ssh.newFile")}</Button>
        {selected.length > 0 && <>
        <Button size="small" icon={<EditOutlined />} disabled={!canEdit} onClick={() => chosen && void edit(chosen.path)}>{t("zdx.label.ssh.editFile")}</Button>
        <Button size="small" disabled={!canMode} onClick={() => {
          if (!chosen) return;
          const current = chosen.mode.split(" ")[0] ?? "";
          setNaming({ mode: "chmod", value: validMode(current) ? current : "", from: chosen.path });
        }}>{t("zdx.label.ssh.chmod")}</Button>
        <Button size="small" disabled={selected.length !== 1} onClick={() => {
          const from = selected[0];
          setNaming({ mode: "rename", value: from.slice(from.lastIndexOf("/") + 1), from });
        }}>{t("zdx.label.ssh.rename")}</Button>
        <Button size="small" danger disabled={selected.length === 0} onClick={() => removePaths(selected)}>{t("zdx.label.ssh.deletePath")}</Button>
        </>}
        <Button size="small" disabled={!insertPath} onClick={() => insertPath && onInsert(insertPath)}>{t("zdx.label.ssh.insertPath")}</Button>
        <Button size="small" type="primary" disabled={selected.length === 0} onClick={() => onDownload(selected)}>{t("zdx.label.ssh.download")}</Button>
      </div>
      <div
        className="min-h-0 flex-1 overflow-auto px-3 pb-3"
        onContextMenu={(event) => {
          if (event.target instanceof Element && event.target.closest("[data-ssh-entry]")) return;
          showMenu(event, null);
        }}
      >
        {sessionId === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("zdx.text.ssh.filesNeedSession")} />}
        {error && <Alert className="mb-2" type="error" showIcon message={error} />}
        {note && <Alert className="mb-2" type="info" showIcon message={note} />}
        {busy && !listing && <Spin />}
        {!busy && sessionId !== 0 && listing && listing.entries.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("zdx.text.ssh.filesEmpty")} />}
        {listing?.entries.map((entry) => {
          const linked = entry.kind === "link" || entry.kind === "other";
          const kind = entry.kind === "dir"
            ? t("zdx.label.ssh.kindDir")
            : linked
              ? t("zdx.label.ssh.kindLink")
              : formatBytes(entry.size, i18n.language);
          return (
            <div key={entry.path} data-ssh-entry="" draggable={!linked}
              onDragStart={event => event.dataTransfer.setData("application/x-pixo-remote-"+sessionId,entry.path)} className="flex items-center gap-1 py-1" onContextMenu={(event) => showMenu(event, entry)}>
              <Checkbox
                aria-label={entry.name}
                disabled={linked}
                checked={selected.includes(entry.path)}
                onChange={(event) => toggle(entry.path, event.target.checked)}
              />
              <Button
                type="text"
                className="h-auto min-w-0 flex-1 justify-start px-1 py-0"
                disabled={linked}
                onClick={() => {
                  if (entry.kind === "dir") openDir(entry.path);
                }}
                onDoubleClick={() => {
                  if (entry.kind === "file") void edit(entry.path);
                }}
              >
                <span className="flex min-w-0 flex-col items-start text-left">
                  <span className="max-w-full truncate">{entry.name}</span>
                  <span className="max-w-full truncate text-xs" style={{ color: token.colorTextSecondary }}>
                    {entryDetail(entry, i18n.language, kind)}
                  </span>
                </span>
              </Button>
            </div>
          );
        })}
      </div>
      {menu && (
        <Dropdown
          open
          trigger={["click"]}
          getPopupContainer={() => document.body}
          onOpenChange={(open) => { if (!open) setMenu(null); }}
          menu={{
            items: fileMenuItems(menu.entry, selected, Boolean(listing?.parent), t),
            onClick: ({ key }) => runFileMenu(key),
          }}
        >
          <span className="fixed z-30 h-px w-px" style={{ left: menu.x, top: menu.y }} />
        </Dropdown>
      )}
      <Modal
        title={t(namingTitle)}
        open={naming !== null}
        okText={t("zdx.label.ssh.confirm")}
        cancelText={t("zdx.label.ssh.cancel")}
        confirmLoading={busy}
        okButtonProps={{ disabled: !naming || (naming.mode === "chmod" ? !validMode(naming.value) : !validName(naming.value)) }}
        onCancel={() => setNaming(null)}
        onOk={() => void applyName()}
      >
        {naming?.mode === "chmod" && <p className="mb-2">{t("zdx.text.ssh.modeHint")}</p>}
        <Input
          autoFocus
          aria-label={t(namingPlaceholder)}
          placeholder={t(namingPlaceholder)}
          value={naming?.value ?? ""}
          onChange={(event) => setNaming((current) => current ? { ...current, value: event.target.value } : current)}
          onPressEnter={() => void applyName()}
        />
      </Modal>
    </aside>
  );
}
