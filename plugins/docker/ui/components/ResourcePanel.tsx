import { Channel } from "@tauri-apps/api/core";
import { ArrowUp, CloudDownload, Code2, Ellipsis, Eye, FileText, Folder, FolderOpen, Info, Link, Play, Plus, Power, RefreshCw, RotateCw, Settings, Terminal, Trash2, X } from "lucide-react";
import type { ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { confirm } from "@/components/ui/confirm";
import { Dialog } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Sheet } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";

import {
  DockerRequestError,
  dockerContainerAction,
  dockerContainerInspect,
  dockerComposeAction,
  dockerComposeCreate,
  dockerComposeDirectoryFile,
  dockerComposeFile,
  dockerComposeProjects,
  dockerComposeRemove,
  dockerContainers,
  dockerContainerStats,
  dockerImageInspect,
  dockerImagePull,
  dockerImageRemove,
  dockerImagesPrune,
  dockerImagesUnused,
  dockerImageUpdates,
  type DockerImageUpdateEvent,
  dockerImageUsers,
  dockerImagesWatch,
  type DockerImageListEvent,
  dockerPickFile,
  dockerSummary,
  dockerNetworkInspect,
  dockerNetworkRemove,
  dockerNetworks,
  dockerTaskStop,
} from "@plugins/docker/ui/api";
import ContainerCopy from "@plugins/docker/ui/components/ContainerCopy";
import DockerShell from "@plugins/docker/ui/components/DockerShell";
import HostFolder from "@plugins/docker/ui/components/HostFolder";
import LogsDialog from "@plugins/docker/ui/components/LogsDialog";
import MirrorDialog from "@plugins/docker/ui/components/MirrorDialog";
import RunDialog from "@plugins/docker/ui/components/RunDialog";
import YamlEditor from "@plugins/docker/ui/components/YamlEditor";
import type { ContainerUsage } from "@plugins/docker/ui/api";
import type { ComposeProject, ContainerRow, DockerPullEvent, EngineSummary, ImageRow, NetworkRow } from "@plugins/docker/ui/types";
import { acceptImage, keepSeenImages } from "@plugins/docker/ui/images";
import { activePullForTags, applyPullProgress, emptyPull, pullTotals, type PullLayer, type PullProgress } from "@plugins/docker/ui/pull";
import { dockerErrorText, formatBytes, formatTime } from "@plugins/docker/ui/message";

type TabKey = "overview" | "containers" | "images" | "networks" | "compose";

type LivePull = {
  reference: string;
  percent: number;
  progress: PullProgress;
  error: string;
  needsAuth: boolean;
  running: boolean;
};

type PullAuth = { username: string; password: string; remember: boolean };

type ComposeSource = "file" | "yaml";

export default function ResourcePanel({
  endpointId,
  summary,
  host,
  imageUpdates = false,
  note,
  onNoteClear,
  onMirrorsSaved,
  onRenewHold,
  onLost,
}: {
  endpointId: number;
  summary: EngineSummary;
  host: string;
  imageUpdates?: boolean;
  note?: string;
  onNoteClear?: () => void;
  onMirrorsSaved?: () => void;
  onRenewHold?: (held: boolean) => void;
  onLost?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState<TabKey>("overview");
  const [engine, setEngine] = useState(summary);
  const [tick, setTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState({ containers: "", images: "", networks: "", compose: "" });
  const [containers, setContainers] = useState<ContainerRow[]>([]);
  const [images, setImages] = useState<ImageRow[]>([]);
  const [imageStreaming, setImageStreaming] = useState(false);
  const imageEndpoint = useRef<number | null>(null);
  const imageWatch = useRef(0);
  const [networks, setNetworks] = useState<NetworkRow[]>([]);
  const [shell, setShell] = useState<{ id: string; name: string } | null>(null);
  const [projects, setProjects] = useState<ComposeProject[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [directory, setDirectory] = useState("");
  const [folderOpen, setFolderOpen] = useState(false);
  const [source, setSource] = useState<ComposeSource>("file");
  const [composeFile, setComposeFile] = useState("");
  const [yaml, setYaml] = useState("");
  const directoryCompose = useRef(0);
  const loadedDirectory = useRef("");
  const [startProject, setStartProject] = useState(false);
  const [inspect, setInspect] = useState<{ title: string; body: string } | null>(null);
  const [composeView, setComposeView] = useState<{ name: string; body: string } | null>(null);
  const [logs, setLogs] = useState<{ name: string; containerId?: string } | null>(null);
  const [copyTarget, setCopyTarget] = useState<{ id: string; name: string } | null>(null);
  const [acting, setActing] = useState(false);
  const [pullDialog, setPullDialog] = useState<string | null>(null);
  const [pulls, setPulls] = useState<Record<string, LivePull>>({});
  const pullTasks = useRef<Record<string, number>>({});
  const pullToken = useRef<Record<string, number>>({});
  const pullsRef = useRef(pulls);
  const pullDialogRef = useRef(pullDialog);
  pullsRef.current = pulls;
  pullDialogRef.current = pullDialog;
  const [updates, setUpdates] = useState<Record<string, "update" | "current" | "unknown">>({});
  const [checking, setChecking] = useState(false);
  const [mirrorOpen, setMirrorOpen] = useState(false);
  const [runOpen, setRunOpen] = useState(false);
  const [runImage, setRunImage] = useState<ImageRow | null>(null);
  const [notice, setNotice] = useState("");
  const [usage, setUsage] = useState<Record<string, ContainerUsage>>({});
  const [pruning, setPruning] = useState(false);
  const lostRef = useRef(onLost);
  lostRef.current = onLost;

  const clearNoteRef = useRef(onNoteClear);
  clearNoteRef.current = onNoteClear;

  useEffect(() => {
    setEngine(summary);
  }, [summary]);

  useEffect(() => {
    setUpdates({});
    pullToken.current = {};
    for (const id of Object.values(pullTasks.current)) {
      if (id) void dockerTaskStop(id).catch(() => undefined);
    }
    pullTasks.current = {};
    pullsRef.current = {};
    setPulls({});
    setPullDialog(null);
  }, [endpointId]);

  useEffect(() => {
    if (!note) return;
    setNotice(note);
    clearNoteRef.current?.();
  }, [note]);

  useEffect(() => {
    if (tab === "overview" || tab === "images") return;
    let alive = true;
    setLoading(true);
    setError("");
    const load = tab === "containers"
      ? dockerContainers(endpointId).then((rows) => { if (alive) setContainers(rows); })
      : tab === "networks"
        ? dockerNetworks(endpointId).then((rows) => { if (alive) setNetworks(rows); })
        : dockerComposeProjects(endpointId).then((rows) => { if (alive) setProjects(rows); });
    void load.catch((caught: unknown) => {
      if (alive) report(caught);
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [endpointId, tab, tick, t]);

  useEffect(() => {
    if (tab !== "images") return;
    const generation = ++imageWatch.current;
    let alive = true;
    if (imageEndpoint.current !== endpointId) {
      imageEndpoint.current = endpointId;
      setImages([]);
    }
    setImageStreaming(true);
    setError("");
    const seen = new Set<string>();
    const pending: ImageRow[] = [];
    let frame = 0;
    let closed = false;
    const finish = () => {
      if (!alive || generation !== imageWatch.current) return;
      setImages((current) => keepSeenImages(current, seen));
      setImageStreaming(false);
    };
    const pump = () => {
      frame = 0;
      if (!alive || generation !== imageWatch.current) return;
      const image = pending.shift();
      if (!image) {
        if (closed) finish();
        return;
      }
      seen.add(image.id);
      setImages((current) => acceptImage(current, image));
      frame = requestAnimationFrame(pump);
    };
    const events = new Channel<DockerImageListEvent>();
    events.onmessage = (event) => {
      if (!alive || generation !== imageWatch.current) return;
      if (event.type === "image") {
        pending.push(event.image);
        if (!frame) frame = requestAnimationFrame(pump);
        return;
      }
      closed = true;
      if (event.code !== "ok") report(new DockerRequestError(event.code, event.params ?? {}));
      if (pending.length === 0 && !frame) finish();
    };
    void dockerImagesWatch(endpointId, events).catch((caught: unknown) => {
      if (!alive || generation !== imageWatch.current) return;
      report(caught);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      setImageStreaming(false);
    });
    return () => {
      alive = false;
      if (frame) cancelAnimationFrame(frame);
    };
  }, [endpointId, tab, tick, t]);

  useEffect(() => {
    if (tab !== "containers") return;
    const running = containers.filter((row) => row.state === "running" || row.state === "restarting");
    if (running.length === 0) {
      setUsage({});
      return;
    }
    let alive = true;
    void (async () => {
      const next: Record<string, ContainerUsage> = {};
      for (let index = 0; index < running.length; index += 4) {
        const slice = running.slice(index, index + 4);
        await Promise.all(slice.map(async (row) => {
          try {
            next[row.id] = await dockerContainerStats(endpointId, row.id);
          } catch {
            return;
          }
        }));
        if (!alive) return;
        setUsage({ ...next });
      }
    })();
    return () => { alive = false; };
  }, [containers, endpointId, tab]);

  async function showInspect(title: string, load: () => Promise<unknown>) {
    setError("");
    try {
      const value = await load();
      setInspect({ title, body: JSON.stringify(value, null, 2) });
    } catch (caught) {
      report(caught);
    }
  }

  function confirmRemove(name: string, action: (force: boolean) => Promise<void>, running = false, detail?: string) {
    confirm({
      title: t("zdx.text.docker.removeConfirm", { name }),
      content: detail,
      okText: t("zdx.label.docker.remove"),
      cancelText: t("zdx.label.docker.cancel"),
      okButtonProps: { danger: true },
      onOk: () => {
        if (!running) return action(false).then(() => setTick((value) => value + 1));
        return new Promise<void>((resolve) => {
          confirm({
            title: t("zdx.text.docker.forceConfirm", { name }),
            okText: t("zdx.label.docker.forceRemove"),
            cancelText: t("zdx.label.docker.cancel"),
            okButtonProps: { danger: true },
            onOk: () => action(true).then(() => setTick((value) => value + 1)),
            onCancel: () => resolve(),
            afterClose: () => resolve(),
          });
        });
      },
    });
  }

  function report(caught: unknown) {
    if (!(caught instanceof DockerRequestError)) return;
    setError(dockerErrorText(t, caught));
    if (caught.code === "disconnected" || caught.code === "unreachable" || caught.code === "timeout") lostRef.current?.();
  }

  function fail(caught: unknown) {
    report(caught);
  }

  const updateCheck = useRef(0);

  async function checkUpdates(quiet = false) {
    const generation = ++updateCheck.current;
    setChecking(true);
    setError("");
    setUpdates({});
    if (quiet) setNotice("");
    else setNotice(t("zdx.text.docker.checkingUpdates"));
    const events = new Channel<DockerImageUpdateEvent>();
    events.onmessage = (event) => {
      if (generation !== updateCheck.current || event.type !== "update") return;
      setUpdates((current) => ({ ...current, [event.reference]: event.state }));
    };
    try {
      await dockerImageUpdates(endpointId, events);
      if (generation === updateCheck.current) setNotice("");
    } catch (caught) {
      if (generation !== updateCheck.current) return;
      setNotice("");
      fail(caught);
    } finally {
      if (generation === updateCheck.current) setChecking(false);
    }
  }

  const checkUpdatesRef = useRef(checkUpdates);
  checkUpdatesRef.current = checkUpdates;
  const updateChecked = useRef<number | null>(null);

  useEffect(() => {
    if (!imageUpdates) {
      updateChecked.current = null;
      return;
    }
    if (updateChecked.current === endpointId) return;
    updateChecked.current = endpointId;
    void checkUpdatesRef.current(true);
  }, [endpointId, imageUpdates]);

  function pullKey(reference: string) {
    return reference.trim().toLowerCase();
  }

  function beginPull(name: string, auth?: PullAuth) {
    const reference = name.trim();
    const key = pullKey(reference);
    if (!key || pullsRef.current[key]?.running) return;
    const token = (pullToken.current[key] ?? 0) + 1;
    pullToken.current[key] = token;
    const next: LivePull = { reference, percent: 0, progress: emptyPull(), error: "", needsAuth: false, running: true };
    pullsRef.current = { ...pullsRef.current, [key]: next };
    setPulls(pullsRef.current);
    const events = new Channel<DockerPullEvent>();
    events.onmessage = (event) => {
      if (pullToken.current[key] !== token) return;
      if (event.type === "closed") {
        delete pullTasks.current[key];
        if (event.code === "ok") {
          const rest = { ...pullsRef.current };
          delete rest[key];
          pullsRef.current = rest;
          setPulls(rest);
          setUpdates((current) => ({ ...current, [reference]: "current" }));
          setTick((value) => value + 1);
          if (pullKey(pullDialogRef.current ?? "") === key) setPullDialog(null);
          return;
        }
        const message = dockerErrorText(t, { code: event.code, params: event.params ?? {} });
        const failed: LivePull = {
          reference,
          percent: pullsRef.current[key]?.percent ?? 0,
          progress: pullsRef.current[key]?.progress ?? emptyPull(),
          error: message,
          needsAuth: event.code === "registry_auth",
          running: false,
        };
        pullsRef.current = { ...pullsRef.current, [key]: failed };
        setPulls(pullsRef.current);
        if (pullKey(pullDialogRef.current ?? "") !== key) fail(new DockerRequestError(event.code, event.params ?? {}));
        return;
      }
      const progress = applyPullProgress(pullsRef.current[key]?.progress ?? emptyPull(), event);
      const updated: LivePull = {
        reference,
        percent: pullTotals(progress.layers).percent,
        progress,
        error: "",
        needsAuth: false,
        running: true,
      };
      pullsRef.current = { ...pullsRef.current, [key]: updated };
      setPulls(pullsRef.current);
    };
    void dockerImagePull(endpointId, reference, events, auth).then((id) => {
      if (pullToken.current[key] !== token) {
        void dockerTaskStop(id).catch(() => undefined);
        return;
      }
      pullTasks.current[key] = id;
    }).catch((caught: unknown) => {
      if (pullToken.current[key] !== token) return;
      const message = caught instanceof DockerRequestError ? dockerErrorText(t, caught) : "";
      const failed: LivePull = {
        reference,
        percent: 0,
        progress: emptyPull(),
        error: message,
        needsAuth: caught instanceof DockerRequestError && caught.code === "registry_auth",
        running: false,
      };
      pullsRef.current = { ...pullsRef.current, [key]: failed };
      setPulls(pullsRef.current);
      if (pullKey(pullDialogRef.current ?? "") !== key) fail(caught);
    });
  }

  function stopPull(name: string) {
    const key = pullKey(name);
    if (!key) return;
    pullToken.current[key] = (pullToken.current[key] ?? 0) + 1;
    const id = pullTasks.current[key];
    delete pullTasks.current[key];
    if (id) void dockerTaskStop(id).catch(() => undefined);
    const rest = { ...pullsRef.current };
    delete rest[key];
    pullsRef.current = rest;
    setPulls(rest);
  }

  async function upgrade(reference: string) {
    const existing = pullsRef.current[pullKey(reference)];
    if (existing?.running || existing?.error) {
      setPullDialog(existing.reference);
      return;
    }
    try {
      const users = await dockerImageUsers(endpointId, reference);
      if (users.length > 0) {
        const separator = i18n.language.toLowerCase().startsWith("zh") ? "、" : ", ";
        confirm({
          warning: true,
          title: t("zdx.text.docker.upgradeBlocked", { name: reference }),
          content: t("zdx.text.docker.upgradeBlockedBody", { containers: users.join(separator) }),
          okText: t("zdx.label.docker.confirm"),
        });
        return;
      }
      confirm({
        title: t("zdx.text.docker.upgradeConfirm", { name: reference }),
        content: t("zdx.text.docker.upgradeReady"),
        okText: t("zdx.label.docker.upgrade"),
        cancelText: t("zdx.label.docker.cancel"),
        onOk: () => {
          beginPull(reference);
          setPullDialog(reference);
        },
      });
    } catch (caught) {
      fail(caught);
    }
  }

  function runContainer(id: string, action: "start" | "stop" | "restart") {
    void dockerContainerAction(endpointId, id, action).then(() => setTick((value) => value + 1)).catch(fail);
  }

  function openSite(port: number) {
    if (!host) {
      setError(t("zdx.text.docker.openFailed"));
      return;
    }
    const scheme = port === 443 || port === 8443 ? "https" : "http";
    const target = host.includes(":") ? `[${host}]` : host;
    void openUrl(`${scheme}://${target}:${port}`).catch(() => setError(t("zdx.text.docker.openFailed")));
  }

  const query = tab === "overview" ? "" : filters[tab];
  const needle = query.trim().toLowerCase();
  const containerRows = containers.filter((row) => matches(needle, row.name, row.image, row.id, row.status));
  const imageRows = images.filter((row) => matches(needle, row.id, row.tags.join(" ")));
  const networkRows = networks.filter((row) => matches(needle, row.name, row.driver, row.id));
  const projectRows = projects.filter((row) => matches(needle, row.name, row.configPath, row.services.map((service) => service.name).join(" ")));

  async function runCompose(name: string, action: "build" | "up" | "down") {
    setActing(true);
    setError("");
    try {
      await dockerComposeAction(endpointId, name, action);
      setTick((value) => value + 1);
    } catch (caught) {
      fail(caught);
    } finally {
      setActing(false);
    }
  }

  function confirmCompose(name: string, kind: "down" | "delete") {
    confirm({
      title: t(kind === "down" ? "zdx.text.docker.composeDownConfirm" : "zdx.text.docker.composeDeleteConfirm", { name }),
      okText: t(kind === "down" ? "zdx.label.docker.composeDown" : "zdx.label.docker.forgetCompose"),
      cancelText: t("zdx.label.docker.cancel"),
      okButtonProps: { danger: kind === "delete" },
      onOk: () => kind === "down" ? runCompose(name, "down") : dockerComposeRemove(endpointId, name).then(() => setTick((value) => value + 1)).catch(fail),
    });
  }

  async function showComposeFile(name: string) {
    setActing(true);
    setError("");
    try {
      setComposeView({ name, body: await dockerComposeFile(endpointId, name) });
    } catch (caught) {
      fail(caught);
    } finally {
      setActing(false);
    }
  }

  function openCreate() {
    setDraftName("");
    setDirectory("");
    setFolderOpen(false);
    setSource("file");
    setComposeFile("");
    setYaml("");
    loadedDirectory.current = "";
    setStartProject(false);
    setCreateOpen(true);
  }

  async function applyDirectory(path: string) {
    const directoryPath = path.trim();
    setDirectory(directoryPath);
    if (!directoryPath || directoryPath === loadedDirectory.current) return;
    const generation = ++directoryCompose.current;
    try {
      const found = await dockerComposeDirectoryFile(endpointId, directoryPath);
      if (generation !== directoryCompose.current) return;
      loadedDirectory.current = directoryPath;
      if (!found) return;
      setSource("yaml");
      setYaml(found.text);
      setDraftName((current) => {
        if (current.trim()) return current;
        const base = directoryPath.split(/[/\\]/).filter(Boolean).pop() ?? "";
        return base;
      });
    } catch (caught) {
      if (generation === directoryCompose.current) fail(caught);
    }
  }

  async function pickComposeFile() {
    try {
      const path = await dockerPickFile(t("zdx.label.docker.uploadCompose"));
      if (path) setComposeFile(path);
    } catch (caught) {
      fail(caught);
    }
  }

  async function pruneImages() {
    if (pruning) return;
    setPruning(true);
    setError("");
    try {
      const plan = await dockerImagesUnused(endpointId);
      if (plan.count === 0) {
        setNotice(t("zdx.text.docker.pruneImagesEmpty"));
        setPruning(false);
        return;
      }
      const names = plan.names.join(t("zdx.text.system.activityJoin"));
      const listed = names && plan.count > plan.names.length ? `${names}…` : names;
      confirm({
        title: t("zdx.text.docker.pruneImagesConfirm", { count: plan.count }),
        content: listed || undefined,
        okText: t("zdx.label.docker.pruneImages"),
        cancelText: t("zdx.label.docker.cancel"),
        okButtonProps: { danger: true },
        onOk: async () => {
          try {
            const result = await dockerImagesPrune(endpointId);
            const parts = [t("zdx.text.docker.pruneImagesDone", { count: result.removed })];
            if (result.skipped > 0) parts.push(t("zdx.text.docker.pruneImagesSkipped", { count: result.skipped }));
            setNotice(parts.join(t("zdx.text.system.activityJoin")));
            setTick((value) => value + 1);
          } catch (caught) {
            fail(caught);
          }
        },
        afterClose: () => setPruning(false),
      });
    } catch (caught) {
      fail(caught);
      setPruning(false);
    }
  }

  async function createCompose() {
    if (!draftName.trim() || !directory.trim() || (source === "file" ? !composeFile : !yaml.trim())) {
      setError(t("zdx.text.docker.error.invalid_input"));
      return;
    }
    setCreating(true);
    setError("");
    try {
      await dockerComposeCreate(endpointId, {
        name: draftName.trim(),
        directory,
        source,
        filePath: source === "file" ? composeFile : "",
        yaml: source === "yaml" ? yaml : "",
        start: startProject,
      });
      setCreateOpen(false);
      setTick((value) => value + 1);
    } catch (caught) {
      fail(caught);
      setTick((value) => value + 1);
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <ActionIcon label={t("zdx.label.docker.refresh")} onClick={() => {
            if (tab === "overview") {
              void dockerSummary(endpointId).then(setEngine).catch(fail);
              return;
            }
            setTick((value) => value + 1);
          }}>
            <RefreshCw className={tab === "images" && imageStreaming ? "animate-spin" : "h-4 w-4"} />
          </ActionIcon>
          <ActionIcon label={t("zdx.label.docker.mirrors")} onClick={() => setMirrorOpen(true)}>
            <Settings />
          </ActionIcon>
          {tab === "containers" && (
            <ActionIcon label={t("zdx.label.docker.createContainer")} onClick={() => { setNotice(""); setRunImage(null); setRunOpen(true); }}>
              <Plus />
            </ActionIcon>
          )}
          {tab === "images" && imageUpdates && (
            <ActionIcon label={t("zdx.label.docker.checkUpdates")} onClick={() => { if (!checking) void checkUpdates(); }}>
              <RotateCw className={checking ? "animate-spin" : "h-4 w-4"} />
            </ActionIcon>
          )}
          {tab === "images" && (
            <ActionIcon label={t("zdx.label.docker.pull")} onClick={() => setPullDialog("")}>
              <CloudDownload />
            </ActionIcon>
          )}
          {tab === "images" && (
            <ActionIcon label={t("zdx.label.docker.pruneImages")} danger loading={pruning} onClick={() => void pruneImages()}>
              <Trash2 />
            </ActionIcon>
          )}
          {tab === "compose" && (
            <ActionIcon label={t("zdx.label.docker.createCompose")} onClick={openCreate}>
              <Plus />
            </ActionIcon>
          )}
        </div>
        {tab !== "overview" && (
          <div className="relative w-56">
            <Input
              className="pr-8"
              value={query}
              placeholder={t("zdx.placeholder.docker.filter")}
              aria-label={t("zdx.placeholder.docker.filter")}
              onChange={(event) => {
                const value = event.target.value;
                setFilters((current) => ({ ...current, [tab]: value }));
              }}
            />
            {query ? (
              <button
                type="button"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label={t("zdx.label.ui.clear")}
                onClick={() => setFilters((current) => ({ ...current, [tab]: "" }))}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        )}
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {notice ? (
        <Alert
          tone="success"
          action={<Button variant="ghost" size="icon-sm" aria-label={t("zdx.label.ui.close")} onClick={() => setNotice("")}><X /></Button>}
        >
          {notice}
        </Alert>
      ) : null}
      <div className="flex gap-1 border-b border-border" role="tablist" aria-label={t("zdx.label.docker.overview")}>
        {([
          ["overview", t("zdx.label.docker.overview")],
          ["containers", t("zdx.label.docker.containers")],
          ["images", t("zdx.label.docker.images")],
          ["networks", t("zdx.label.docker.networks")],
          ["compose", t("zdx.label.docker.compose")],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "border-b-2 border-foreground px-3 py-1.5 text-sm font-medium text-foreground" : "border-b-2 border-transparent px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground"}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "overview" && <Overview summary={engine} />}
      {tab === "containers" && (
        <DataTable
          rows={containerRows}
          rowKey={(row) => row.id}
          empty={t("zdx.text.docker.emptyContainers")}
          loading={loading}
          columns={[
            { key: "name", title: t("zdx.label.docker.name"), render: (row) => <span className="block truncate" title={row.name}>{row.name}</span> },
            {
              key: "image",
              title: t("zdx.label.docker.image"),
              cell: "max-w-[220px] px-3 py-2",
              render: (row) => row.image ? (
                <Tooltip label={row.image}>
                  <span className="block truncate">{row.image}</span>
                </Tooltip>
              ) : null,
            },
            {
              key: "status",
              title: t("zdx.label.docker.status"),
              render: (row) => {
                const current = usage[row.id];
                const usageLabel = current ? usageText(t, current) : "";
                return (
                  <span className="inline-flex max-w-full items-center gap-2">
                    <span className={stateBadge(row.state)}>{stateLabel(t, row.state)}</span>
                    <span className="truncate">{row.status}</span>
                    {usageLabel ? <span className="truncate text-xs text-muted-foreground">{usageLabel}</span> : null}
                  </span>
                );
              },
            },
            {
              key: "ports",
              title: t("zdx.label.docker.ports"),
              cell: "max-w-[160px] px-3 py-2",
              render: (row) => {
                const labels = [...new Set(row.ports)];
                if (labels.length === 0) return null;
                return (
                  <Tooltip label={<span className="block">{labels.map((label) => <span key={label} className="block whitespace-nowrap">{label}</span>)}</span>}>
                    <span className="block truncate">{labels.join(", ")}</span>
                  </Tooltip>
                );
              },
            },
            {
              key: "actions",
              title: t("zdx.label.docker.actions"),
              cell: "whitespace-nowrap px-3 py-2 text-right",
              render: (row) => {
                const active = row.state === "running" || row.state === "restarting";
                const sites = publishedTcp(row.ports);
                return (
                  <span className="inline-flex items-center justify-end">
                    {sites.length > 0 && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label={t("zdx.label.docker.openSite")}><Link /></Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                          {sites.map((site) => (
                            <DropdownMenuItem key={site.hostPort} onSelect={() => openSite(site.hostPort)}>
                              <Link />{site.hostPort}:{site.containerPort}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                    <ActionIcon
                      label={t(active ? "zdx.label.docker.stop" : "zdx.label.docker.start")}
                      onClick={() => runContainer(row.id, active ? "stop" : "start")}
                    >
                      <Power />
                    </ActionIcon>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label={t("zdx.label.docker.more")}><Ellipsis /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent>
                        <DropdownMenuItem onSelect={() => runContainer(row.id, "restart")}><RotateCw />{t("zdx.label.docker.restart")}</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => void showInspect(row.name, () => dockerContainerInspect(endpointId, row.id))}><Info />{t("zdx.label.docker.details")}</DropdownMenuItem>
                        <DropdownMenuItem disabled={!active} onSelect={() => setShell({ id: row.id, name: row.name })}><Terminal />{t("zdx.label.docker.shell")}</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setLogs({ name: row.name, containerId: row.id })}><FileText />{t("zdx.label.docker.runLogs")}</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setCopyTarget({ id: row.id, name: row.name })}><FolderOpen />{t("zdx.label.docker.files")}</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          destructive
                          onSelect={() => confirmRemove(row.name, (force) => dockerContainerAction(endpointId, row.id, "remove", force).catch(fail), active, t("zdx.text.docker.containerRemoveBody"))}
                        >
                          <Trash2 />{t("zdx.label.docker.remove")}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </span>
                );
              },
            },
          ]}
        />
      )}
      {tab === "images" && (
        <DataTable
          rows={imageRows}
          rowKey={(row) => row.id}
          empty={t("zdx.text.docker.emptyImages")}
          loading={imageStreaming}
          columns={[
            { key: "tags", title: t("zdx.label.docker.tags"), render: (row) => <span className="block truncate" title={row.tags.join(", ") || row.id}>{row.tags.length ? row.tags.join(", ") : row.id.slice(0, 12)}</span> },
            { key: "size", title: t("zdx.label.docker.size"), cell: "w-28 px-3 py-2", render: (row) => formatBytes(row.size) },
            { key: "created", title: t("zdx.label.docker.created"), cell: "w-44 px-3 py-2", render: (row) => formatTime(row.created) },
            ...(imageUpdates ? [{
              key: "update",
              title: t("zdx.label.docker.update"),
              cell: "w-32 px-3 py-2",
              render: (row: ImageRow) => <UpdateMark tags={row.tags} updates={updates} checking={checking} />,
            }] : []),
            {
              key: "actions",
              title: t("zdx.label.docker.actions"),
              cell: "whitespace-nowrap px-3 py-2 text-right",
              render: (row) => {
                const name = row.tags[0] || row.id;
                const target = imageUpdates ? row.tags.find((tag) => updates[tag] === "update") : undefined;
                const pulling = activePullForTags(row.tags, Object.values(pulls));
                return (
                  <span className="inline-flex items-center justify-end">
                    {pulling ? (
                      <PullCircle
                        percent={pulling.percent}
                        label={t("zdx.text.docker.pullRunning", { name: pulling.reference, percent: pulling.percent })}
                        onClick={() => setPullDialog(pulling.reference)}
                      />
                    ) : target ? (
                      <ActionIcon label={t("zdx.label.docker.upgrade")} onClick={() => void upgrade(target)}><ArrowUp /></ActionIcon>
                    ) : null}
                    <ActionIcon label={t("zdx.label.docker.run")} onClick={() => { setNotice(""); setRunImage(row); setRunOpen(true); }}><Play /></ActionIcon>
                    <ActionIcon label={t("zdx.label.docker.inspect")} onClick={() => void showInspect(name, () => dockerImageInspect(endpointId, name))}><Eye /></ActionIcon>
                    <ActionIcon label={t("zdx.label.docker.remove")} danger onClick={() => confirmRemove(name, () => dockerImageRemove(endpointId, name).catch(fail))}><Trash2 /></ActionIcon>
                  </span>
                );
              },
            },
          ]}
        />
      )}
      {tab === "networks" && (
        <DataTable
          rows={networkRows}
          rowKey={(row) => row.id}
          empty={t("zdx.text.docker.emptyNetworks")}
          loading={loading}
          columns={[
            { key: "name", title: t("zdx.label.docker.name"), render: (row) => <span className="block truncate" title={row.name}>{row.name}</span> },
            { key: "driver", title: t("zdx.label.docker.driver"), cell: "w-32 px-3 py-2", render: (row) => row.driver },
            { key: "scope", title: t("zdx.label.docker.scope"), cell: "w-32 px-3 py-2", render: (row) => row.scope },
            {
              key: "actions",
              title: t("zdx.label.docker.actions"),
              cell: "whitespace-nowrap px-3 py-2 text-right",
              render: (row) => (
                <span className="inline-flex items-center justify-end">
                  <ActionIcon label={t("zdx.label.docker.inspect")} onClick={() => void showInspect(row.name, () => dockerNetworkInspect(endpointId, row.name))}><Eye /></ActionIcon>
                  <ActionIcon label={t("zdx.label.docker.remove")} danger onClick={() => confirmRemove(row.name, () => dockerNetworkRemove(endpointId, row.name).catch(fail))}><Trash2 /></ActionIcon>
                </span>
              ),
            },
          ]}
        />
      )}
      {tab === "compose" && (
        <DataTable
          rows={projectRows}
          rowKey={(row) => `${row.origin}-${row.id ?? row.name}-${row.configPath}`}
          empty={t("zdx.text.docker.emptyCompose")}
          loading={loading || acting}
          columns={[
            { key: "name", title: t("zdx.label.docker.name"), render: (row) => <span className="block truncate" title={row.name}>{row.name}</span> },
            { key: "services", title: t("zdx.label.docker.services"), render: (row) => <span className="block truncate">{row.services.map((service) => service.image ? `${service.name} (${service.image})` : service.name).join(", ")}</span> },
            { key: "running", title: t("zdx.label.docker.running"), cell: "w-24 px-3 py-2", render: (row) => `${row.running}/${row.total}` },
            { key: "status", title: t("zdx.label.docker.status"), cell: "w-40 px-3 py-2", render: (row) => composeOrigin(t, row.origin) },
            { key: "config", title: t("zdx.label.docker.configFile"), render: (row) => <span className="block truncate" title={row.configPath}>{row.configPath}</span> },
            {
              key: "actions",
              title: t("zdx.label.docker.actions"),
              cell: "whitespace-nowrap px-3 py-2 text-right",
              render: (row) => (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label={t("zdx.label.docker.more")}><Ellipsis /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    <DropdownMenuItem onSelect={() => void runCompose(row.name, "build")}><Code2 />{t("zdx.label.docker.composeBuild")}</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void runCompose(row.name, "up")}><Play />{t("zdx.label.docker.composeUp")}</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => confirmCompose(row.name, "down")}><Trash2 />{t("zdx.label.docker.composeDown")}</DropdownMenuItem>
                    <DropdownMenuItem destructive onSelect={() => confirmCompose(row.name, "delete")}><Trash2 />{t("zdx.label.docker.forgetCompose")}</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void showComposeFile(row.name)}><Info />{t("zdx.label.docker.details")}</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setLogs({ name: row.name })}><FileText />{t("zdx.label.docker.showLogs")}</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ),
            },
          ]}
        />
      )}
      <Dialog
        open={createOpen}
        wide={source === "yaml"}
        dismissable={!creating}
        title={t("zdx.text.docker.composeCreateTitle")}
        onOpenChange={(next) => {
          if (next || creating) return;
          setFolderOpen(false);
          setCreateOpen(false);
        }}
        footer={(
          <>
            <Button variant="outline" disabled={creating} onClick={() => { setFolderOpen(false); setCreateOpen(false); }}>{t("zdx.label.docker.cancel")}</Button>
            <Button loading={creating} onClick={() => void createCompose()}>{t("zdx.label.docker.confirm")}</Button>
          </>
        )}
      >
        <div className="flex flex-col gap-4">
          <label className="flex flex-col gap-2">
            <span className="text-xs text-muted-foreground">{t("zdx.label.docker.projectName")} <span className="text-destructive">*</span></span>
            <Input
              aria-label={t("zdx.label.docker.projectName")}
              placeholder={t("zdx.placeholder.docker.composeName")}
              value={draftName}
              onChange={(event) => setDraftName(event.target.value)}
            />
          </label>
          <div className="flex flex-col gap-2">
            <span className="text-xs text-muted-foreground">{t("zdx.label.docker.composePath")} <span className="text-destructive">*</span></span>
            <div className="flex gap-2">
              <Input
                aria-label={t("zdx.label.docker.composePath")}
                placeholder={t("zdx.placeholder.docker.composeDirectory")}
                value={directory}
                disabled={creating}
                spellCheck={false}
                className="min-w-0 font-mono"
                onChange={(event) => setDirectory(event.target.value)}
                onBlur={(event) => void applyDirectory(event.currentTarget.value)}
              />
              <Button variant="outline" size="icon" disabled={creating} aria-label={t("zdx.label.docker.chooseFolder")} onClick={() => setFolderOpen(true)}>
                <Folder />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{t("zdx.text.docker.composeDirectoryHint")}</p>
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-xs text-muted-foreground">{t("zdx.label.docker.composeSource")}</span>
            <div className="inline-flex w-fit rounded-md border border-input p-0.5" role="radiogroup" aria-label={t("zdx.label.docker.composeSource")}>
              {(["file", "yaml"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={source === value}
                  className={source === value ? "h-7 rounded-sm bg-primary px-2.5 text-xs font-medium text-primary-foreground" : "h-7 rounded-sm px-2.5 text-xs text-muted-foreground hover:text-foreground"}
                  onClick={() => setSource(value)}
                >
                  {t(value === "file" ? "zdx.label.docker.uploadCompose" : "zdx.label.docker.writeCompose")}
                </button>
              ))}
            </div>
            {source === "file" ? (
              <label className="flex flex-col gap-2">
                <span className="text-xs text-muted-foreground">{t("zdx.label.docker.uploadCompose")} <span className="text-destructive">*</span></span>
                <div className="flex gap-2">
                  <Input
                    readOnly
                    aria-label={t("zdx.label.docker.uploadCompose")}
                    placeholder={t("zdx.placeholder.docker.choose")}
                    value={composeFile}
                    onClick={() => void pickComposeFile()}
                  />
                  <Button variant="outline" size="icon" aria-label={t("zdx.label.docker.chooseComposeFile")} onClick={() => void pickComposeFile()}>
                    <Folder />
                  </Button>
                </div>
              </label>
            ) : (
              <label className="flex flex-col gap-2">
                <span className="text-xs text-muted-foreground">{t("zdx.label.docker.writeCompose")} <span className="text-destructive">*</span></span>
                <YamlEditor
                  label={t("zdx.label.docker.writeCompose")}
                  placeholder={t("zdx.placeholder.docker.composeYaml")}
                  value={yaml}
                  onChange={setYaml}
                />
              </label>
            )}
          </div>
          <Checkbox checked={startProject} label={t("zdx.label.docker.startCompose")} onCheckedChange={setStartProject} />
        </div>
      </Dialog>
      <HostFolder
        open={folderOpen}
        endpointId={endpointId}
        initial={directory}
        onClose={() => setFolderOpen(false)}
        onPick={(path) => {
          setFolderOpen(false);
          void applyDirectory(path);
        }}
      />
      <InspectDrawer value={inspect} onClose={() => setInspect(null)} />
      <LogsDialog endpointId={endpointId} target={logs} onClose={() => setLogs(null)} />
      <ContainerCopy endpointId={endpointId} container={copyTarget} onClose={() => setCopyTarget(null)} onDone={setNotice} />
      <Sheet wide open={composeView !== null} title={composeView?.name || t("zdx.label.docker.details")} onOpenChange={(next) => { if (!next) setComposeView(null); }}>
        <pre className="m-0 overflow-auto whitespace-pre-wrap break-all font-mono text-xs">{composeView?.body}</pre>
      </Sheet>
      <PullDialog
        open={pullDialog !== null}
        reference={pullDialog ?? ""}
        job={pullDialog ? pulls[pullKey(pullDialog)] : undefined}
        onStart={(name, auth) => {
          beginPull(name, auth);
          setPullDialog(name);
        }}
        onStop={(name) => {
          stopPull(name);
          setPullDialog(null);
        }}
        onClose={() => setPullDialog(null)}
      />
      <DockerShell key={shell?.id ?? "shell"} endpointId={endpointId} container={shell} onClose={() => setShell(null)} />
      <MirrorDialog
        endpointId={endpointId}
        open={mirrorOpen}
        onClose={() => setMirrorOpen(false)}
        onSaved={() => {
          setMirrorOpen(false);
          onMirrorsSaved?.();
          onRenewHold?.(false);
          onLost?.();
        }}
        onBusy={onRenewHold}
      />
      <RunDialog
        endpointId={endpointId}
        open={runOpen}
        image={runImage}
        onClose={() => setRunOpen(false)}
        onDone={() => {
          setRunOpen(false);
          setRunImage(null);
          setNotice(t("zdx.text.docker.ran"));
          setTab("containers");
          setTick((value) => value + 1);
        }}
        onError={report}
      />
    </div>
  );
}

function publishedTcp(ports: string[]) {
  const seen = new Set<number>();
  const sites: { hostPort: number; containerPort: number }[] = [];
  for (const label of ports) {
    const match = /^(\d+)->(\d+)\/tcp$/.exec(label);
    if (!match) continue;
    const hostPort = Number(match[1]);
    const containerPort = Number(match[2]);
    if (!Number.isInteger(hostPort) || hostPort < 1 || hostPort > 65535 || seen.has(hostPort)) continue;
    seen.add(hostPort);
    sites.push({ hostPort, containerPort });
  }
  return sites;
}

function Overview({ summary }: { summary: EngineSummary }) {
  const { t } = useTranslation();
  const items = [
    [t("zdx.label.docker.engine"), summary.name],
    [t("zdx.label.docker.version"), summary.version],
    [t("zdx.label.docker.hostname"), summary.hostname],
    [t("zdx.label.docker.os"), summary.os],
    [t("zdx.label.docker.arch"), summary.arch],
    [t("zdx.label.docker.cpus"), String(summary.cpus)],
    [t("zdx.label.docker.memory"), formatBytes(summary.memory)],
    [t("zdx.label.docker.containers"), String(summary.containers)],
    [t("zdx.label.docker.images"), String(summary.images)],
    ...(summary.socket ? [[t("zdx.label.docker.socket"), summary.socket]] : []),
  ];
  return (
    <dl className="m-0 grid grid-cols-2 gap-3">
      {items.map(([label, value]) => (
        <div key={label} className="rounded-lg border border-border bg-muted px-3 py-2">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="m-0 mt-1 break-all text-sm text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function DataTable<T>({
  columns,
  rows,
  rowKey,
  empty,
  loading = false,
}: {
  columns: { key: string; title: string; cell?: string; render: (row: T) => ReactNode }[];
  rows: T[];
  rowKey: (row: T) => string;
  empty: string;
  loading?: boolean;
}) {
  if (loading && rows.length === 0) {
    return <div className="flex flex-1 items-center justify-center py-16"><Spinner /></div>;
  }
  if (rows.length === 0) {
    return <p className="py-16 text-center text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-border">
      <table className="w-full min-w-[720px] text-left text-sm">
        <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
          <tr>
            {columns.map((column) => <th key={column.key} className="px-3 py-2 font-medium">{column.title}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} className="border-t border-border">
              {columns.map((column) => <td key={column.key} className={column.cell ?? "px-3 py-2 align-middle"}>{column.render(row)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ActionIcon({ label, danger, loading, onClick, children }: { label: string; danger?: boolean; loading?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip label={label}>
      <Button variant="ghost" size="icon-sm" aria-label={label} loading={loading} className={danger ? "text-destructive" : undefined} onClick={onClick}>
        {children}
      </Button>
    </Tooltip>
  );
}

function stateBadge(state: string) {
  if (state === "running") return "inline-flex h-5 shrink-0 items-center rounded-md border border-border bg-muted px-1.5 text-xs text-green-600 dark:text-green-400";
  if (state === "restarting" || state === "paused" || state === "removing") return "inline-flex h-5 shrink-0 items-center rounded-md border border-border bg-muted px-1.5 text-xs text-amber-600 dark:text-amber-400";
  if (state === "dead") return "inline-flex h-5 shrink-0 items-center rounded-md border border-destructive bg-muted px-1.5 text-xs text-destructive";
  return "inline-flex h-5 shrink-0 items-center rounded-md border border-border bg-muted px-1.5 text-xs text-muted-foreground";
}

function stateLabel(t: (key: string) => string, state: string) {
  const key = `zdx.text.docker.containerState.${state}`;
  const label = t(key);
  return label === key ? state : label;
}

function composeOrigin(t: (key: string) => string, origin: string) {
  if (origin === "engine") return t("zdx.text.docker.composeEngine");
  if (origin === "both") return t("zdx.text.docker.composeBoth");
  return t("zdx.text.docker.composeFile");
}

function matches(needle: string, ...parts: string[]) {
  if (!needle) return true;
  return parts.join(" ").toLowerCase().includes(needle);
}

function InspectDrawer({ value, onClose }: { value: { title: string; body: string } | null; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Sheet wide open={value !== null} title={value?.title || t("zdx.label.docker.inspect")} onOpenChange={(next) => { if (!next) onClose(); }}>
      <div className="flex flex-col gap-3">
        <div className="flex justify-end">
          <Button variant="outline" size="sm" disabled={!value?.body} onClick={() => { if (value) void navigator.clipboard.writeText(value.body).catch(() => undefined); }}>
            {t("zdx.label.docker.copyJson")}
          </Button>
        </div>
        <pre className="m-0 overflow-auto whitespace-pre-wrap break-all text-xs">{value?.body}</pre>
      </div>
    </Sheet>
  );
}

function usageText(t: (key: string, options?: Record<string, unknown>) => string, usage: ContainerUsage) {
  if (usage.cpuPercent == null && usage.memoryBytes <= 0 && usage.memoryLimit == null) return "";
  const memory = formatBytes(usage.memoryBytes);
  const limit = usage.memoryLimit == null ? "" : formatBytes(usage.memoryLimit);
  const cpu = usage.cpuPercent == null ? "" : usage.cpuPercent.toFixed(1);
  if (cpu && limit) return t("zdx.text.docker.usageCpuMemoryLimit", { cpu, memory, limit });
  if (cpu) return t("zdx.text.docker.usageCpuMemory", { cpu, memory });
  if (limit) return t("zdx.text.docker.usageMemoryLimit", { memory, limit });
  return t("zdx.text.docker.usageMemory", { memory });
}

function UpdateMark({
  tags,
  updates,
  checking,
}: {
  tags: string[];
  updates: Record<string, "update" | "current" | "unknown">;
  checking: boolean;
}) {
  const { t } = useTranslation();
  if (tags.length === 0) return <span className="text-xs text-muted-foreground">{t("zdx.text.docker.updateNone")}</span>;
  const states = tags.map((tag) => updates[tag]).filter((state) => state !== undefined);
  if (checking && states.length < tags.length) return <Spinner />;
  if (states.includes("update")) return <span className="inline-flex h-5 items-center rounded-md border border-border bg-muted px-1.5 text-xs text-amber-600 dark:text-amber-400">{t("zdx.text.docker.updateAvailable")}</span>;
  if (states.length === tags.length && states.every((state) => state === "current")) return <span className="inline-flex h-5 items-center rounded-md border border-border bg-muted px-1.5 text-xs text-muted-foreground">{t("zdx.text.docker.updateCurrent")}</span>;
  if (states.includes("unknown")) return <span className="inline-flex h-5 items-center rounded-md border border-border bg-muted px-1.5 text-xs text-muted-foreground">{t("zdx.text.docker.updateUnknown")}</span>;
  return <span className="text-xs text-muted-foreground">{t("zdx.text.docker.updateUnchecked")}</span>;
}

function pullStatusText(t: (key: string) => string, status: string): string {
  const key = {
    "Pulling fs layer": "zdx.text.docker.pullLayer",
    "Waiting": "zdx.text.docker.pullWaiting",
    "Downloading": "zdx.text.docker.pullDownloading",
    "Verifying Checksum": "zdx.text.docker.pullVerifying",
    "Download complete": "zdx.text.docker.pullDownloaded",
    "Extracting": "zdx.text.docker.pullExtracting",
    "Pull complete": "zdx.text.docker.pullLayerDone",
    "Already exists": "zdx.text.docker.pullExists",
  }[status];
  return key ? t(key) : status;
}

function PullBar({ percent }: { percent: number }) {
  return (
    <div className="h-1 overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full bg-foreground" style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
    </div>
  );
}

function PullProgressView({ progress, running }: { progress: PullProgress; running: boolean }) {
  const { t } = useTranslation();
  const totals = pullTotals(progress.layers);
  if (!running && progress.layers.length === 0 && !progress.headline) return null;
  return (
    <div className="mt-3 flex flex-col gap-3">
      {totals.total > 0 ? (
        <div className="flex flex-col gap-1">
          <span className="text-sm">{t("zdx.text.docker.pullOverall", { current: formatBytes(totals.current), total: formatBytes(totals.total), percent: totals.percent })}</span>
          <PullBar percent={totals.percent} />
        </div>
      ) : running ? <span className="text-sm">{t("zdx.text.docker.pullProgress")}</span> : null}
      {progress.headline ? <p className="text-xs text-muted-foreground">{progress.headline}</p> : null}
      {progress.layers.length > 0 && (
        <div className="flex max-h-60 flex-col gap-2 overflow-auto">
          {progress.layers.map((layer) => (
            <PullLayerRow key={layer.id} layer={layer} />
          ))}
        </div>
      )}
    </div>
  );
}

function PullLayerRow({ layer }: { layer: PullLayer }) {
  const { t } = useTranslation();
  const percent = layer.total > 0 ? Math.round((layer.current / layer.total) * 100) : 0;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-3 text-xs">
        <span className="shrink-0 font-mono">{layer.id.slice(0, 12)}</span>
        <span className="min-w-0 flex-1 truncate">{pullStatusText(t, layer.status)}</span>
        {layer.total > 0 && <span className="shrink-0">{formatBytes(layer.current)} / {formatBytes(layer.total)}</span>}
      </div>
      {layer.total > 0 && <PullBar percent={percent} />}
    </div>
  );
}

function PullCircle({ percent, label, onClick }: { percent: number; label: string; onClick: () => void }) {
  const value = Math.max(0, Math.min(100, percent));
  const radius = 8;
  const circumference = 2 * Math.PI * radius;
  const dash = (value / 100) * circumference;
  return (
    <Tooltip label={label}>
      <button type="button" className="inline-flex h-7 w-7 items-center justify-center rounded-md text-foreground hover:bg-accent" aria-label={label} onClick={onClick}>
        <svg viewBox="0 0 22 22" className="h-4 w-4" aria-hidden="true">
          <circle cx="11" cy="11" r={radius} fill="none" stroke="currentColor" strokeWidth="2" className="opacity-25" />
          <circle cx="11" cy="11" r={radius} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray={`${dash} ${circumference}`} transform="rotate(-90 11 11)" />
        </svg>
      </button>
    </Tooltip>
  );
}

function PullDialog({
  open,
  reference,
  job,
  onStart,
  onStop,
  onClose,
}: {
  open: boolean;
  reference: string;
  job?: LivePull;
  onStart: (reference: string, auth?: PullAuth) => void;
  onStop: (reference: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(reference);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const running = job?.running ?? false;

  useEffect(() => {
    if (!open) return;
    setDraft(reference);
    setUsername("");
    setPassword("");
    setRemember(true);
  }, [open, reference]);

  function start() {
    const name = draft.trim();
    if (!name || running) return;
    const auth = job?.needsAuth && username.trim() && password ? { username: username.trim(), password, remember } : undefined;
    confirm({
      title: t("zdx.text.docker.pullConfirm", { name }),
      okText: t("zdx.label.docker.pull"),
      cancelText: t("zdx.label.docker.cancel"),
      onOk: () => onStart(name, auth),
    });
  }

  return (
    <Dialog
      open={open}
      dismissable={!running}
      title={t("zdx.text.docker.pullTitle")}
      onOpenChange={(next) => { if (!next) onClose(); }}
      footer={running ? (
        <>
          <Button variant="outline" onClick={() => onStop(job?.reference || draft)}>{t("zdx.label.docker.pullStop")}</Button>
          <Button onClick={() => onClose()}>{t("zdx.label.docker.pullBackground")}</Button>
        </>
      ) : (
        <>
          <Button variant="outline" onClick={() => onClose()}>{t("zdx.label.docker.cancel")}</Button>
          <Button disabled={!draft.trim()} onClick={start}>{t("zdx.label.docker.pull")}</Button>
        </>
      )}
    >
      <label className="flex flex-col gap-2">
        <span className="text-xs text-muted-foreground">{t("zdx.label.docker.reference")} <span className="text-destructive">*</span></span>
        <Input value={running ? job?.reference ?? draft : draft} disabled={running} placeholder={t("zdx.placeholder.docker.image")} aria-label={t("zdx.label.docker.reference")} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") start(); }} />
      </label>
      {job?.needsAuth && (
        <div className="mt-3 flex flex-col gap-2">
          <p className="text-xs text-muted-foreground">{t("zdx.text.docker.registryHint")}</p>
          <Input value={username} disabled={running} autoComplete="off" aria-label={t("zdx.label.docker.registryUser")} placeholder={t("zdx.label.docker.registryUser")} onChange={(event) => setUsername(event.target.value)} />
          <Input type="password" value={password} disabled={running} autoComplete="off" aria-label={t("zdx.label.docker.registryPassword")} placeholder={t("zdx.label.docker.registryPassword")} onChange={(event) => setPassword(event.target.value)} />
          <Checkbox checked={remember} disabled={running} label={t("zdx.label.docker.rememberRegistry")} onCheckedChange={setRemember} />
        </div>
      )}
      {running ? <p className="mt-3 text-xs text-muted-foreground">{t("zdx.text.docker.pullBackgroundHint")}</p> : null}
      {job?.error ? <Alert className="mt-3" tone="error">{job.error}</Alert> : null}
      <PullProgressView progress={job?.progress ?? emptyPull()} running={running} />
    </Dialog>
  );
}
