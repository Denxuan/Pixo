import WorkspaceMenu from "@/components/WorkspaceMenu";
import type { TFunction } from "i18next";
import { Channel } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";

import {
  DockerRequestError,
  dockerContainerAction,
  dockerContainerForm,
  dockerContainerInspect,
  dockerComposeAction,
  dockerComposeCreate,
  dockerComposeDirectoryFile,
  dockerComposeFile,
  dockerComposeProjects,
  dockerComposeRemove,
  dockerComposeSave,
  dockerContainers,
  dockerContainerStats,
  dockerImageInspect,
  dockerImagePull,
  dockerImageRemove,
  dockerImagesPrune,
  dockerImagesUnused,
  dockerImageRecreate,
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
import ContainerDetails from "@plugins/docker/ui/components/ContainerDetails";
import DockerShell from "@plugins/docker/ui/components/DockerShell";
import HostFolder from "@plugins/docker/ui/components/HostFolder";
import LogsDialog from "@plugins/docker/ui/components/LogsDialog";
import MirrorDialog from "@plugins/docker/ui/components/MirrorDialog";
import NetworkDialog from "@plugins/docker/ui/components/NetworkDialog";
import RunDialog from "@plugins/docker/ui/components/RunDialog";
import YamlEditor from "@plugins/docker/ui/components/YamlEditor";
import type { ContainerUsage } from "@plugins/docker/ui/api";
import type { ComposeProject, ContainerForm, ContainerRow, DockerPullEvent, EngineSummary, ImageRow, NetworkRow } from "@plugins/docker/ui/types";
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
  endpointName,
  imageUpdates = false,
  note,
  onNoteClear,
  onMirrorsSaved,
  onRenewHold,
  onLost,
  onBack,
}: {
  endpointId: number;
  summary: EngineSummary;
  host: string;
  endpointName?: string;
  imageUpdates?: boolean;
  note?: string;
  onNoteClear?: () => void;
  onMirrorsSaved?: () => void;
  onRenewHold?: (held: boolean) => void;
  onLost?: () => void;
  onBack?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { token } = antdTheme.useToken();
  const [tab, setTab] = useState<TabKey>("overview");
  const [engine, setEngine] = useState(summary);
  const [tick, setTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState({ containers: "", images: "", networks: "", compose: "" });
  const [runningOnly, setRunningOnly] = useState(false);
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
  const [composeView, setComposeView] = useState<{ name: string; body: string; editable: boolean } | null>(null);
  const [composeDraft, setComposeDraft] = useState("");
  const [composeSaving, setComposeSaving] = useState(false);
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
  const [editing, setEditing] = useState<ContainerForm | null>(null);
  const [detail, setDetail] = useState<{ id: string; name: string } | null>(null);
  const [networkOpen, setNetworkOpen] = useState(false);
  const recreateAfter = useRef<Record<string, boolean>>({});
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
    recreateAfter.current = {};
    setPulls({});
    setPullDialog(null);
    setRunOpen(false);
    setEditing(null);
    setDetail(null);
    setNetworkOpen(false);
    setComposeView(null);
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
    Modal.confirm({
      title: t("zdx.text.docker.removeConfirm", { name }),
      content: detail,
      okText: t("zdx.label.docker.remove"),
      cancelText: t("zdx.label.docker.cancel"),
      okButtonProps: { danger: true },
      onOk: () => {
        if (!running) return action(false).then(() => setTick((value) => value + 1));
        return new Promise<void>((resolve) => {
          Modal.confirm({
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

  function beginPull(name: string, auth?: PullAuth, recreate = false) {
    const reference = name.trim();
    const key = pullKey(reference);
    if (!key || pullsRef.current[key]?.running) return;
    const token = (pullToken.current[key] ?? 0) + 1;
    pullToken.current[key] = token;
    recreateAfter.current[key] = recreate;
    const next: LivePull = { reference, percent: 0, progress: emptyPull(), error: "", needsAuth: false, running: true };
    pullsRef.current = { ...pullsRef.current, [key]: next };
    setPulls(pullsRef.current);
    const events = new Channel<DockerPullEvent>();
    events.onmessage = (event) => {
      if (pullToken.current[key] !== token) return;
      if (event.type === "closed") {
        delete pullTasks.current[key];
        if (event.code === "ok") {
          const rebuild = recreateAfter.current[key] === true;
          delete recreateAfter.current[key];
          const rest = { ...pullsRef.current };
          delete rest[key];
          pullsRef.current = rest;
          setPulls(rest);
          setUpdates((current) => ({ ...current, [reference]: "current" }));
          setTick((value) => value + 1);
          if (pullKey(pullDialogRef.current ?? "") === key) setPullDialog(null);
          if (rebuild) void rebuildImage(reference);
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
    delete recreateAfter.current[key];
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
      const separator = i18n.language.toLowerCase().startsWith("zh") ? "、" : ", ";
      Modal.confirm({
        title: t("zdx.text.docker.upgradeConfirm", { name: reference }),
        content: users.length > 0
          ? t("zdx.text.docker.upgradeRecreate", { containers: users.join(separator) })
          : t("zdx.text.docker.upgradeReady"),
        okText: t("zdx.label.docker.upgrade"),
        cancelText: t("zdx.label.docker.cancel"),
        onOk: () => {
          beginPull(reference, undefined, true);
          setPullDialog(reference);
        },
      });
    } catch (caught) {
      fail(caught);
    }
  }

  async function rebuildImage(reference: string) {
    try {
      const report = await dockerImageRecreate(endpointId, reference);
      if (report.failed.length > 0) {
        const separator = i18n.language.toLowerCase().startsWith("zh") ? "、" : ", ";
        Modal.warning({
          title: t("zdx.text.docker.upgradePartialTitle"),
          content: t("zdx.text.docker.upgradePartial", { names: report.failed.map((item) => item.name).join(separator) }),
          okText: t("zdx.label.docker.confirm"),
        });
      }
      setTick((value) => value + 1);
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

  function confirmCompose(row: ComposeProject, kind: "down" | "delete") {
    const file = composeFilePath(row.configPath);
    Modal.confirm({
      title: t(
        kind === "down"
          ? "zdx.text.docker.composeDownConfirm"
          : file
            ? "zdx.text.docker.composeDeleteConfirm"
            : "zdx.text.docker.composeForgetConfirm",
        { name: row.name },
      ),
      okText: t(kind === "down" ? "zdx.label.docker.composeDown" : "zdx.label.docker.forgetCompose"),
      cancelText: t("zdx.label.docker.cancel"),
      okButtonProps: { danger: kind === "delete" },
      onOk: () => kind === "down" ? runCompose(row.name, "down") : removeCompose(row, Boolean(file)),
    });
  }

  async function removeCompose(row: ComposeProject, down: boolean) {
    setActing(true);
    setError("");
    try {
      if (down) await dockerComposeAction(endpointId, row.name, "down");
      await dockerComposeRemove(endpointId, row.name);
      setTick((value) => value + 1);
    } catch (caught) {
      fail(caught);
    } finally {
      setActing(false);
    }
  }

  async function showComposeFile(row: ComposeProject) {
    setActing(true);
    setError("");
    try {
      const body = await dockerComposeFile(endpointId, row.name);
      setComposeView({ name: row.name, body, editable: Boolean(composeFilePath(row.configPath)) });
      setComposeDraft(body);
    } catch (caught) {
      fail(caught);
    } finally {
      setActing(false);
    }
  }

  async function saveCompose() {
    const view = composeView;
    if (!view?.editable || composeSaving || composeDraft === view.body) return;
    setComposeSaving(true);
    setError("");
    try {
      await dockerComposeSave(endpointId, view.name, composeDraft);
      setComposeView({ ...view, body: composeDraft });
      setNotice(t("zdx.text.docker.composeSaved"));
      setTick((value) => value + 1);
    } catch (caught) {
      fail(caught);
    } finally {
      setComposeSaving(false);
    }
  }

  async function openEdit(id: string) {
    setError("");
    try {
      const form = await dockerContainerForm(endpointId, id);
      setDetail(null);
      setRunImage(null);
      setNotice("");
      setEditing(form);
      setRunOpen(true);
    } catch (caught) {
      fail(caught);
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
      Modal.confirm({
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
    <WorkspaceMenu storageKey="docker" toggleLabel={t("zdx.label.docker.toggleSidebar")} label={t("zdx.label.docker.title")} items={
      (["overview","containers","images","networks","compose"] as const).map(id => ({
        id, label:t("zdx.label.docker."+id), selected:tab === id, select:() => setTab(id),
        count:id === "containers" ? engine.containers : id === "images" ? engine.images : undefined
      }))
    }>
      <div className="flex shrink-0 flex-wrap items-center gap-2 pb-3" style={{borderBottom:"1px solid "+token.colorBorderSecondary}}>
        <Space wrap>
          {onBack && <Button type="text" icon={<ArrowLeftOutlined />} onClick={onBack}>{t("zdx.label.docker.backToEndpoints")}</Button>}
          {endpointName && <span title={endpointName} className="block max-w-[240px] truncate text-sm font-medium">{endpointName}</span>}
          <ActionIcon label={t("zdx.label.docker.refresh")} icon={<ReloadOutlined spin={tab === "images" && imageStreaming} />} onClick={() => {
            if (tab === "overview") {
              void dockerSummary(endpointId).then(setEngine).catch(fail);
              return;
            }
            setTick((value) => value + 1);
          }} />
          <ActionIcon label={t("zdx.label.docker.mirrors")} icon={<SettingOutlined />} onClick={() => setMirrorOpen(true)} />
          {tab === "containers" && <ActionIcon label={t("zdx.label.docker.createContainer")} icon={<PlusOutlined />} onClick={() => { setNotice(""); setRunImage(null); setEditing(null); setRunOpen(true); }} />}
          {tab === "networks" && <ActionIcon label={t("zdx.label.docker.createNetwork")} icon={<PlusOutlined />} onClick={() => setNetworkOpen(true)} />}
          {tab === "images" && imageUpdates && <ActionIcon label={t("zdx.label.docker.checkUpdates")} icon={<SyncOutlined spin={checking} />} onClick={() => { if (!checking) void checkUpdates(); }} />}
          {tab === "images" && <ActionIcon label={t("zdx.label.docker.pull")} icon={<CloudDownloadOutlined />} onClick={() => setPullDialog("")} />}
          {tab === "images" && <ActionIcon label={t("zdx.label.docker.pruneImages")} danger loading={pruning} icon={<ClearOutlined />} onClick={() => void pruneImages()} />}
          {tab === "compose" && <ActionIcon label={t("zdx.label.docker.createCompose")} icon={<PlusOutlined />} onClick={openCreate} />}
        </Space>
        <span className="flex-1" />
        {tab === "containers" && <Checkbox checked={runningOnly} onChange={event => setRunningOnly(event.target.checked)}>{t("zdx.label.docker.runningOnly")}</Checkbox>}
        {tab !== "overview" && <Input allowClear style={{ width: 220 }} value={query} placeholder={t("zdx.placeholder.docker.filter")} aria-label={t("zdx.placeholder.docker.filter")} onChange={(event) => {
          const value = event.target.value;
          setFilters((current) => ({ ...current, [tab]: value }));
        }} />}
      </div>
      {error && <Alert type="error" showIcon message={error} />}
      {notice && <Alert type="success" showIcon closable message={notice} onClose={() => setNotice("")} />}
      {tab === "overview" && <Overview summary={engine} />}
      {tab === "containers" && (
        <TableFrame>
        <Table
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={runningOnly ? containerRows.filter(row => row.state === "running" || row.state === "restarting") : containerRows}
          pagination={false}
          locale={{ emptyText: t("zdx.text.docker.emptyContainers") }}
          scroll={{ x: "max-content" }}
          columns={[
            { title: t("zdx.label.docker.name"), dataIndex: "name", ellipsis: true, width: 180 },
            {
              title: t("zdx.label.docker.image"),
              dataIndex: "image",
              responsive: ["lg"],
              width: 220,
              ellipsis: { showTitle: false },
              onCell: () => ({ style: { maxWidth: 220 } }),
              render: (value: string) => {
                if (!value) return null;
                return (
                  <Tooltip title={value} placement="topLeft" styles={{ container: { maxWidth: 480 } }}>
                    <span className="block truncate">{value}</span>
                  </Tooltip>
                );
              },
            },
            {
              title: t("zdx.label.docker.status"),
              ellipsis: true,
              render: (_, row) => {
                const current = usage[row.id];
                const usageLabel = current ? usageText(t, current) : "";
                return (
                  <span className="inline-flex max-w-full items-center gap-2">
                    <Tag className="m-0" color={stateColor(row.state)}>{stateLabel(t, row.state)}</Tag>
                    <span className="truncate">{row.status}</span>
                    {usageLabel && <span className="truncate text-xs" style={{ color: token.colorTextSecondary }}>{usageLabel}</span>}
                  </span>
                );
              },
            },
            {
              title: t("zdx.label.docker.ports"),
              width: 160,
              ellipsis: { showTitle: false },
              onCell: () => ({ style: { maxWidth: 160 } }),
              render: (_, row) => {
                const labels = [...new Set(row.ports)];
                if (labels.length === 0) return null;
                return (
                  <Tooltip
                    title={(
                      <span className="block">
                        {labels.map((label) => <span key={label} className="block whitespace-nowrap">{label}</span>)}
                      </span>
                    )}
                    placement="topLeft"
                    styles={{ container: { maxWidth: 280 } }}
                  >
                    <span className="block truncate">{labels.join(", ")}</span>
                  </Tooltip>
                );
              },
            },
            actionsColumn<ContainerRow>(t, 148, (_, row) => {
              const active = row.state === "running" || row.state === "restarting";
              const sites = publishedTcp(row.ports);
              return (
                <>
                  {sites.length > 0 && (
                    <Dropdown
                      trigger={["click"]}
                      placement="bottomRight"
                      menu={{
                        items: sites.map((site) => ({
                          key: String(site.hostPort),
                          icon: <LinkOutlined />,
                          label: `${site.hostPort}:${site.containerPort}`,
                        })),
                        onClick: ({ key }) => openSite(Number(key)),
                      }}
                    >
                      <Button type="text" size="small" title={t("zdx.label.docker.openSite")} aria-label={t("zdx.label.docker.openSite")} icon={<LinkOutlined />} />
                    </Dropdown>
                  )}
                  <ActionIcon
                    label={t(active ? "zdx.label.docker.stop" : "zdx.label.docker.start")}
                    icon={<PoweroffOutlined />}
                    onClick={() => runContainer(row.id, active ? "stop" : "start")}
                  />
                  <Dropdown
                    trigger={["click"]}
                    placement="bottomRight"
                    menu={{
                      items: [
                        { key: "edit", icon: <EditOutlined />, label: t("zdx.label.docker.edit") },
                        { key: "restart", icon: <RedoOutlined />, label: t("zdx.label.docker.restart") },
                        { key: "details", icon: <InfoCircleOutlined />, label: t("zdx.label.docker.details") },
                        { key: "shell", icon: <CodeOutlined />, label: t("zdx.label.docker.shell"), disabled: !active },
                        { key: "logs", icon: <FileTextOutlined />, label: t("zdx.label.docker.runLogs") },
                        { key: "files", icon: <FolderOpenOutlined />, label: t("zdx.label.docker.files") },
                        { type: "divider" },
                        { key: "remove", icon: <DeleteOutlined />, label: t("zdx.label.docker.remove"), danger: true },
                      ],
                      onClick: ({ key }) => {
                        if (key === "edit") void openEdit(row.id);
                        if (key === "restart") runContainer(row.id, "restart");
                        if (key === "details") setDetail({ id: row.id, name: row.name });
                        if (key === "shell") setShell({ id: row.id, name: row.name });
                        if (key === "logs") setLogs({ name: row.name, containerId: row.id });
                        if (key === "files") setCopyTarget({ id: row.id, name: row.name });
                        if (key === "remove") confirmRemove(row.name, (force) => dockerContainerAction(endpointId, row.id, "remove", force).catch(fail), active, t("zdx.text.docker.containerRemoveBody"));
                      },
                    }}
                  >
                    <Button type="text" size="small" title={t("zdx.label.docker.more")} aria-label={t("zdx.label.docker.more")} icon={<EllipsisOutlined />} />
                  </Dropdown>
                </>
              );
            }),
          ]}
        />
        </TableFrame>
      )}
      {tab === "images" && (
        <TableFrame>
        <Table
          size="small"
          rowKey="id"
          dataSource={imageRows}
          pagination={false}
          locale={{ emptyText: imageStreaming ? <Spin size="small" /> : t("zdx.text.docker.emptyImages") }}
          scroll={{ x: "max-content" }}
          columns={[
            { title: t("zdx.label.docker.tags"), render: (_, row) => row.tags.length ? row.tags.join(", ") : row.id.slice(0, 12), ellipsis: true },
            { title: t("zdx.label.docker.size"), width: 110, render: (_, row) => formatBytes(row.size) },
            { title: t("zdx.label.docker.created"), responsive: ["lg"], width: 180, render: (_, row) => formatTime(row.created) },
            ...(imageUpdates ? [{
              title: t("zdx.label.docker.update"),
              width: 120,
              render: (_: unknown, row: ImageRow) => <UpdateMark tags={row.tags} updates={updates} checking={checking} />,
            }] : []),
            actionsColumn<ImageRow>(t, imageUpdates ? 188 : 148, (_, row) => {
              const name = row.tags[0] || row.id;
              const target = imageUpdates ? row.tags.find((tag) => updates[tag] === "update") : undefined;
              const pulling = activePullForTags(row.tags, Object.values(pulls));
              return (
                <>
                  {pulling ? (
                    <PullCircle
                      percent={pulling.percent}
                      label={t("zdx.text.docker.pullRunning", { name: pulling.reference, percent: pulling.percent })}
                      onClick={() => setPullDialog(pulling.reference)}
                    />
                  ) : target ? (
                    <ActionIcon label={t("zdx.label.docker.upgrade")} icon={<ArrowUpOutlined />} onClick={() => void upgrade(target)} />
                  ) : null}
                  <ActionIcon label={t("zdx.label.docker.run")} icon={<PlayCircleOutlined />} onClick={() => { setNotice(""); setEditing(null); setRunImage(row); setRunOpen(true); }} />
                  <ActionIcon label={t("zdx.label.docker.inspect")} icon={<EyeOutlined />} onClick={() => void showInspect(name, () => dockerImageInspect(endpointId, name))} />
                  <ActionIcon label={t("zdx.label.docker.remove")} danger icon={<DeleteOutlined />} onClick={() => confirmRemove(name, () => dockerImageRemove(endpointId, name).catch(fail))} />
                </>
              );
            }),
          ]}
        />
        </TableFrame>
      )}
      {tab === "networks" && (
        <TableFrame>
        <Table
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={networkRows}
          pagination={false}
          locale={{ emptyText: t("zdx.text.docker.emptyNetworks") }}
          scroll={{ x: "max-content" }}
          columns={[
            { title: t("zdx.label.docker.name"), dataIndex: "name", ellipsis: true },
            { title: t("zdx.label.docker.driver"), dataIndex: "driver", width: 120 },
            { title: t("zdx.label.docker.scope"), dataIndex: "scope", width: 120 },
            actionsColumn<NetworkRow>(t, 136, (_, row) => (
              <>
                <ActionIcon label={t("zdx.label.docker.inspect")} icon={<EyeOutlined />} onClick={() => void showInspect(row.name, () => dockerNetworkInspect(endpointId, row.name))} />
                <ActionIcon label={t("zdx.label.docker.remove")} danger icon={<DeleteOutlined />} onClick={() => confirmRemove(row.name, () => dockerNetworkRemove(endpointId, row.name).catch(fail))} />
              </>
            )),
          ]}
        />
        </TableFrame>
      )}
      {tab === "compose" && (
        <TableFrame>
        <Table
          size="small"
          rowKey={(row) => `${row.origin}-${row.id ?? row.name}-${row.configPath}`}
          loading={loading || acting}
          dataSource={projectRows}
          pagination={false}
          locale={{ emptyText: t("zdx.text.docker.emptyCompose") }}
          scroll={{ x: "max-content" }}
          columns={[
            { title: t("zdx.label.docker.name"), dataIndex: "name", ellipsis: true },
            { title: t("zdx.label.docker.services"), ellipsis: true, render: (_, row) => row.services.map((service) => service.image ? `${service.name} (${service.image})` : service.name).join(", ") },
            { title: t("zdx.label.docker.running"), width: 90, render: (_, row) => `${row.running}/${row.total}` },
            { title: t("zdx.label.docker.status"), width: 150, render: (_, row) => composeOrigin(t, row.origin) },
            { title: t("zdx.label.docker.configFile"), dataIndex: "configPath", ellipsis: true },
            actionsColumn<ComposeProject>(t, 56, (_, row) => (
              <Dropdown
                trigger={["click"]}
                placement="bottomRight"
                menu={{
                  items: [
                    { key: "build", icon: <CodeOutlined />, label: t("zdx.label.docker.composeBuild") },
                    { key: "up", icon: <PlayCircleOutlined />, label: t("zdx.label.docker.composeUp") },
                    { key: "down", icon: <ClearOutlined />, label: t("zdx.label.docker.composeDown") },
                    { key: "delete", icon: <DeleteOutlined />, label: t("zdx.label.docker.forgetCompose"), danger: true },
                    { key: "details", icon: <InfoCircleOutlined />, label: t("zdx.label.docker.details") },
                    { key: "logs", icon: <FileTextOutlined />, label: t("zdx.label.docker.showLogs") },
                  ],
                  onClick: ({ key }) => {
                    if (key === "build" || key === "up") void runCompose(row.name, key);
                    if (key === "down" || key === "delete") confirmCompose(row, key);
                    if (key === "details") void showComposeFile(row);
                    if (key === "logs") setLogs({ name: row.name });
                  },
                }}
              >
                <Button type="text" size="small" title={t("zdx.label.docker.more")} aria-label={t("zdx.label.docker.more")} icon={<EllipsisOutlined />} />
              </Dropdown>
            )),
          ]}
        />
        </TableFrame>
      )}
      <Modal
        title={t("zdx.text.docker.composeCreateTitle")}
        open={createOpen}
        centered
        width={source === "yaml" ? 720 : 560}
        okText={t("zdx.label.docker.confirm")}
        cancelText={t("zdx.label.docker.cancel")}
        confirmLoading={creating}
        onCancel={() => {
          setFolderOpen(false);
          setCreateOpen(false);
        }}
        onOk={() => void createCompose()}
        destroyOnHidden
        styles={{
          wrapper: { overflow: "hidden" },
          container: { display: "flex", flexDirection: "column", maxHeight: "calc(100vh - 48px)" },
          header: { flexShrink: 0 },
          body: {
            flex: "1 1 auto",
            minHeight: 0,
            overflowY: "auto",
            overscrollBehavior: "contain",
          },
          footer: { flexShrink: 0 },
        }}
      >
        <div className="flex flex-col gap-4">
          <label className="flex flex-col gap-2">
            <span>{t("zdx.label.docker.projectName")} <span style={{ color: token.colorError }}>*</span></span>
            <Input
              aria-label={t("zdx.label.docker.projectName")}
              placeholder={t("zdx.placeholder.docker.composeName")}
              value={draftName}
              onChange={(event) => setDraftName(event.target.value)}
            />
          </label>
          <div className="flex flex-col gap-2">
            <span>{t("zdx.label.docker.composePath")} <span style={{ color: token.colorError }}>*</span></span>
            <Space.Compact block>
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
              <Button
                disabled={creating}
                aria-label={t("zdx.label.docker.chooseFolder")}
                icon={<FolderOutlined />}
                onClick={() => setFolderOpen(true)}
              />
            </Space.Compact>
            <Typography.Text type="secondary">{t("zdx.text.docker.composeDirectoryHint")}</Typography.Text>
          </div>
          <div className="flex flex-col gap-2">
            <span>{t("zdx.label.docker.composeSource")}</span>
            <Radio.Group value={source} onChange={(event) => setSource(event.target.value as ComposeSource)}>
              <Radio value="file">{t("zdx.label.docker.uploadCompose")}</Radio>
              <Radio value="yaml">{t("zdx.label.docker.writeCompose")}</Radio>
            </Radio.Group>
            {source === "file" ? (
              <label className="flex flex-col gap-2">
                <span>{t("zdx.label.docker.uploadCompose")} <span style={{ color: token.colorError }}>*</span></span>
                <Input
                  readOnly
                  aria-label={t("zdx.label.docker.uploadCompose")}
                  placeholder={t("zdx.placeholder.docker.choose")}
                  value={composeFile}
                  onClick={() => void pickComposeFile()}
                  suffix={<Button type="text" size="small" aria-label={t("zdx.label.docker.chooseComposeFile")} icon={<RightOutlined />} onClick={(event) => { event.stopPropagation(); void pickComposeFile(); }} />}
                />
              </label>
            ) : (
              <label className="flex flex-col gap-2">
                <span>{t("zdx.label.docker.writeCompose")} <span style={{ color: token.colorError }}>*</span></span>
                <YamlEditor
                  label={t("zdx.label.docker.writeCompose")}
                  placeholder={t("zdx.placeholder.docker.composeYaml")}
                  value={yaml}
                  onChange={setYaml}
                />
              </label>
            )}
          </div>
          <Checkbox checked={startProject} onChange={(event) => setStartProject(event.target.checked)}>{t("zdx.label.docker.startCompose")}</Checkbox>
        </div>
      </Modal>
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
      <Drawer
        title={composeView?.name || t("zdx.label.docker.details")}
        open={composeView !== null}
        width={720}
        onClose={() => { if (!composeSaving) setComposeView(null); }}
        extra={composeView?.editable ? (
          <Button
            type="primary"
            loading={composeSaving}
            disabled={composeDraft === composeView.body}
            onClick={() => void saveCompose()}
          >
            {t("zdx.label.docker.save")}
          </Button>
        ) : null}
      >
        {composeView?.editable ? (
          <div className="flex h-full min-h-0 flex-col gap-3">
            <Typography.Text type="secondary">{t("zdx.text.docker.composeSaveHint")}</Typography.Text>
            <YamlEditor
              label={t("zdx.label.docker.configFile")}
              placeholder={t("zdx.placeholder.docker.composeYaml")}
              value={composeDraft}
              onChange={setComposeDraft}
            />
          </div>
        ) : (
          <pre className="m-0 overflow-auto whitespace-pre-wrap break-all font-mono text-xs">{composeView?.body}</pre>
        )}
      </Drawer>
      <ContainerDetails
        endpointId={endpointId}
        container={detail}
        onClose={() => setDetail(null)}
        onEdit={(form) => {
          setDetail(null);
          setRunImage(null);
          setNotice("");
          setEditing(form);
          setRunOpen(true);
        }}
        onRaw={() => {
          if (!detail) return;
          void showInspect(detail.name, () => dockerContainerInspect(endpointId, detail.id));
        }}
      />
      <NetworkDialog
        open={networkOpen}
        endpointId={endpointId}
        onClose={() => setNetworkOpen(false)}
        onDone={() => {
          setNetworkOpen(false);
          setNotice(t("zdx.text.docker.networkCreated"));
          setTick((value) => value + 1);
        }}
        onError={report}
      />
      <PullDialog
        open={pullDialog !== null}
        reference={pullDialog ?? ""}
        job={pullDialog ? pulls[pullKey(pullDialog)] : undefined}
        onStart={(name, auth) => {
          beginPull(name, auth, recreateAfter.current[pullKey(name)] === true);
          setPullDialog(name);
        }}
        onStop={(name) => {
          stopPull(name);
          setPullDialog(null);
        }}
        onClose={() => {
          if (pullDialog && !pullsRef.current[pullKey(pullDialog)]?.running) delete recreateAfter.current[pullKey(pullDialog)];
          setPullDialog(null);
        }}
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
        editing={editing}
        gpuAvailable={engine.gpu}
        onClose={() => { setRunOpen(false); setEditing(null); }}
        onDone={() => {
          const saved = editing !== null;
          setRunOpen(false);
          setRunImage(null);
          setEditing(null);
          setNotice(t(saved ? "zdx.text.docker.savedContainer" : "zdx.text.docker.ran"));
          setTab("containers");
          setTick((value) => value + 1);
        }}
        onError={report}
      />
    </WorkspaceMenu>
  );
}

function composeFilePath(path: string) {
  const value = path.trim();
  if (!value || value.startsWith("engine://")) return "";
  return value;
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
  const { token } = antdTheme.useToken();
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
    <dl className="m-0 grid overflow-auto" style={{ gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,320px),1fr))",gap:12 }}>
      {items.map(([label, value]) => (
        <div key={label} className="flex min-w-0 flex-col gap-1 px-4 py-3" style={{background:token.colorFillQuaternary,borderRadius:token.borderRadiusLG}}>
          <dt className="shrink-0" style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>{label}</dt>
          <dd className="m-0 min-w-0 break-all font-medium" style={{ color: token.colorText }}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function TableFrame({ children }: { children: ReactNode }) {
  return (
    <div
      className="min-h-0 overflow-hidden"
      style={{
        background: "var(--pixo-paper)",
        border: "1px solid var(--pixo-border)",
        borderRadius: "var(--pixo-radius-lg)",
      }}
    >
      {children}
    </div>
  );
}

function actionsColumn<T>(t: TFunction, width: number, render: (value: unknown, row: T, index: number) => ReactNode) {
  const cell = { whiteSpace: "nowrap" as const, minWidth: width };
  return {
    title: t("zdx.label.docker.actions"),
    width,
    minWidth: width,
    fixed: "right" as const,
    align: "right" as const,
    onCell: () => ({ style: cell }),
    onHeaderCell: () => ({ style: cell }),
    render: (value: unknown, row: T, index: number) => (
      <div style={{ display: "inline-flex", flexFlow: "row nowrap", alignItems: "center", justifyContent: "flex-end" }}>{render(value, row, index)}</div>
    ),
  };
}

function ActionIcon({ label, icon, danger, loading, onClick }: { label: string; icon: ReactNode; danger?: boolean; loading?: boolean; onClick: () => void }) {
  return (
    <Tooltip title={label}>
      <Button type="text" size="small" danger={danger} loading={loading} title={label} aria-label={label} icon={icon} style={{ flex: "none" }} onClick={onClick} />
    </Tooltip>
  );
}

function stateColor(state: string) {
  if (state === "running") return "success";
  if (state === "restarting" || state === "paused" || state === "removing") return "warning";
  if (state === "dead") return "error";
  return "default";
}

function stateLabel(t: TFunction, state: string) {
  const key = `zdx.text.docker.containerState.${state}`;
  const label = t(key);
  return label === key ? state : label;
}

function composeOrigin(t: TFunction, origin: string) {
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
    <Drawer title={value?.title || t("zdx.label.docker.inspect")} open={value !== null} placement="bottom" size="48vh" onClose={onClose} extra={
      <Button onClick={() => { if (value) void navigator.clipboard.writeText(value.body).catch(() => undefined); }}>{t("zdx.label.docker.copyJson")}</Button>
    }>
      <pre className="m-0 overflow-auto whitespace-pre-wrap break-all text-xs">{value?.body}</pre>
    </Drawer>
  );
}

function usageText(t: TFunction, usage: ContainerUsage) {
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
  if (tags.length === 0) return <span>{t("zdx.text.docker.updateNone")}</span>;
  const states = tags.map((tag) => updates[tag]).filter((state) => state !== undefined);
  if (checking && states.length < tags.length) return <Spin size="small" />;
  if (states.includes("update")) return <Tag color="warning">{t("zdx.text.docker.updateAvailable")}</Tag>;
  if (states.length === tags.length && states.every((state) => state === "current")) return <Tag>{t("zdx.text.docker.updateCurrent")}</Tag>;
  if (states.includes("unknown")) return <Tag>{t("zdx.text.docker.updateUnknown")}</Tag>;
  return <span>{t("zdx.text.docker.updateUnchecked")}</span>;
}

function pullStatusText(t: TFunction, status: string): string {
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
  const { token } = antdTheme.useToken();
  return (
    <div className="h-1 overflow-hidden rounded-full" style={{ background: token.colorFillSecondary }}>
      <div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, percent))}%`, background: token.colorPrimary }} />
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
      {progress.headline && <Typography.Text type="secondary">{progress.headline}</Typography.Text>}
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
  return (
    <Tooltip title={label}>
      <button type="button" className="inline-flex items-center justify-center border-0 bg-transparent p-1" aria-label={label} onClick={onClick}>
        <Progress type="circle" percent={percent} size={22} showInfo={false} />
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
  const { token } = antdTheme.useToken();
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
    Modal.confirm({
      title: t("zdx.text.docker.pullConfirm", { name }),
      okText: t("zdx.label.docker.pull"),
      cancelText: t("zdx.label.docker.cancel"),
      onOk: () => onStart(name, auth),
    });
  }

  return (
    <Modal
      title={t("zdx.text.docker.pullTitle")}
      open={open}
      okText={t("zdx.label.docker.pull")}
      cancelText={t("zdx.label.docker.cancel")}
      confirmLoading={false}
      onCancel={() => onClose()}
      onOk={() => { if (!running) start(); }}
      footer={running ? (
        <Flex justify="flex-end" gap={8}>
          <Button onClick={() => onStop(job?.reference || draft)}>{t("zdx.label.docker.pullStop")}</Button>
          <Button type="primary" onClick={() => onClose()}>{t("zdx.label.docker.pullBackground")}</Button>
        </Flex>
      ) : undefined}
      destroyOnHidden
    >
      <label className="flex flex-col gap-2">
        <span>{t("zdx.label.docker.reference")} <span style={{ color: token.colorError }}>*</span></span>
        <Input value={running ? job?.reference ?? draft : draft} disabled={running} placeholder={t("zdx.placeholder.docker.image")} aria-label={t("zdx.label.docker.reference")} onChange={(event) => setDraft(event.target.value)} />
      </label>
      {job?.needsAuth && (
        <Flex vertical gap={8} className="mt-3">
          <Typography.Text type="secondary">{t("zdx.text.docker.registryHint")}</Typography.Text>
          <Input value={username} disabled={running} autoComplete="off" aria-label={t("zdx.label.docker.registryUser")} placeholder={t("zdx.label.docker.registryUser")} onChange={(event) => setUsername(event.target.value)} />
          <Input.Password value={password} disabled={running} autoComplete="off" aria-label={t("zdx.label.docker.registryPassword")} placeholder={t("zdx.label.docker.registryPassword")} onChange={(event) => setPassword(event.target.value)} />
          <Checkbox checked={remember} disabled={running} onChange={(event) => setRemember(event.target.checked)}>{t("zdx.label.docker.rememberRegistry")}</Checkbox>
        </Flex>
      )}
      {running && <Typography.Text type="secondary" className="mt-3 block">{t("zdx.text.docker.pullBackgroundHint")}</Typography.Text>}
      {job?.error && <Alert className="mt-3" type="error" showIcon message={job.error} />}
      <PullProgressView progress={job?.progress ?? emptyPull()} running={running} />
    </Modal>
  );
}
