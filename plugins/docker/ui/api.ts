import { Channel, invoke } from "@tauri-apps/api/core";

import type {
  ContainerRow,
  DockerConnectEvent,
  DockerContextPreview,
  DockerEndpoint,
  DockerEndpointDraft,
  DockerHost,
  DockerHostDraft,
  DockerLogEvent,
  DockerPullEvent,
  DockerSocket,
  DockerStatus,
  EngineSummary,
  ContainerListing,
  HostDirListing,
  ImagePrune,
  ImageRow,
  UnusedImagePlan,
  NetworkRow,
  ComposePreview,
  ComposeProjectRequest,
  ComposeProject,
  ContainerRunRequest,
  ContainerForm,
  ImageRecreate,
  EndpointImportReport,
} from "@plugins/docker/ui/types";

type Caller = <T>(command: string, payload?: unknown) => Promise<T>;

let caller: Caller | null = null;

export function setDockerCaller(next: Caller | null) {
  caller = next;
}

export class DockerRequestError extends Error {
  readonly code: string;
  readonly params: Record<string, unknown>;

  constructor(code: string, params: Record<string, unknown> = {}) {
    super(code);
    this.name = "DockerRequestError";
    this.code = code;
    this.params = params;
  }
}

function commandId(command: string) {
  return command.startsWith("docker_") ? `docker.${command.slice("docker_".length)}` : command;
}

export function toDockerError(error: unknown): DockerRequestError {
  if (error instanceof DockerRequestError) return error;
  if (typeof error === "string") {
    try {
      return toDockerError(JSON.parse(error));
    } catch {
      return new DockerRequestError("unknown");
    }
  }
  if (error && typeof error === "object" && "code" in error) {
    const record = error as { code?: unknown; params?: unknown };
    const params = record.params && typeof record.params === "object" ? record.params as Record<string, unknown> : {};
    return new DockerRequestError(String(record.code), params);
  }
  return new DockerRequestError("unknown");
}

async function openRaw(channel: Channel<unknown>) {
  return invoke<number>("plugin_open_stream", { id: "docker", channel });
}

async function openJson<T>(channel: Channel<T>) {
  return invoke<number>("plugin_open_json", { id: "docker", channel });
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!caller) throw new DockerRequestError("desktop_only");
  try {
    return await caller<T>(commandId(command), args);
  } catch (error) {
    throw toDockerError(error);
  }
}

export const dockerStatus = () => call<DockerStatus>("docker_status");
export const dockerSetEnabled = (enabled: boolean) => call<DockerStatus>("docker_set_enabled", { enabled });
export const dockerSetImageUpdates = (enabled: boolean) => call<DockerStatus>("docker_set_image_updates", { enabled });
export const dockerHosts = () => call<DockerHost[]>("docker_hosts");
export const dockerSaveHost = (host: DockerHostDraft) => call<DockerHost>("docker_host_save", { host });
export const dockerDeleteHost = (id: number) => call<void>("docker_host_delete", { id });
export const dockerEndpoints = () => call<DockerEndpoint[]>("docker_endpoints_list");
export const dockerExportEndpoints = (title: string) => call<boolean>("docker.export_endpoints", { title });
export const dockerImportEndpoints = (title: string) => call<EndpointImportReport | null>("docker.import_endpoints", { title });
export const dockerSaveEndpoint = (endpoint: DockerEndpointDraft) => call<DockerEndpoint>("docker_endpoint_save", { endpoint });
export const dockerDeleteEndpoint = (id: number) => call<void>("docker_endpoint_delete", { id });
export const dockerSockets = () => call<DockerSocket[]>("docker_local_sockets");
export const dockerContextPreview = () => call<DockerContextPreview[]>("docker_contexts_preview");
export const dockerContextImport = (indexes: number[]) => call<DockerEndpoint[]>("docker_contexts_import", { indexes });
export const dockerPickFile = (title: string) => call<string | null>("docker_pick_file", { title });
export const dockerDisconnect = (endpointId: number) => call<void>("docker_disconnect", { endpointId });
export const dockerRenew = (endpointId: number) => call<void>("docker_renew", { endpointId });
export const dockerHostKeyDecide = (linkId: number, accept: boolean) => call<void>("docker_hostkey_decide", { linkId, accept });
export const dockerAnswer = (linkId: number, promptId: number, secret: string, remember: boolean, cancel: boolean) =>
  call<void>("docker_answer", { linkId, promptId, secret, remember, cancel });
export const dockerSummary = (endpointId: number) => call<EngineSummary>("docker_summary", { endpointId });
export const dockerMirrors = (endpointId: number) => call<string[]>("docker_mirrors", { endpointId });
export const dockerSetMirrors = (endpointId: number, mirrors: string[]) => call<void>("docker_set_mirrors", { endpointId, mirrors });
export const dockerContainers = (endpointId: number) => call<ContainerRow[]>("docker_containers", { endpointId });
export const dockerContainerAction = (endpointId: number, id: string, action: string, force = false) =>
  call<void>("docker_container_action", { endpointId, id, action, force });
export const dockerContainerInspect = (endpointId: number, id: string) => call<unknown>("docker_container_inspect", { endpointId, id });
export const dockerContainerForm = (endpointId: number, id: string) => call<ContainerForm>("docker_container_form", { endpointId, id });
export const dockerContainerUpdate = (endpointId: number, id: string, request: ContainerRunRequest) =>
  call<string>("docker_container_update", { endpointId, id, request });
export const dockerContainerFiles = (endpointId: number, containerId: string, path: string) =>
  call<ContainerListing>("docker_container_files", { endpointId, containerId, path });
export const dockerContainerDownload = (endpointId: number, containerId: string, paths: string[], title: string) =>
  call<string[] | null>("docker_container_download", { endpointId, containerId, paths, title });
export const dockerContainerUpload = (endpointId: number, containerId: string, path: string, kind: "file" | "folder", title: string) =>
  call<string | null>("docker_container_upload", { endpointId, containerId, path, kind, title });
export const dockerImages = (endpointId: number) => call<ImageRow[]>("docker_images", { endpointId });

export type DockerImageListEvent =
  | { type: "image"; image: ImageRow }
  | { type: "closed"; code: string; params?: Record<string, unknown> };

export async function dockerImagesWatch(endpointId: number, events: Channel<DockerImageListEvent>) {
  const eventsId = await openJson(events);
  return call<void>("docker_images_watch", { endpointId, events: eventsId });
}
export const dockerImageInspect = (endpointId: number, name: string) => call<unknown>("docker_image_inspect", { endpointId, name });
export const dockerImageRemove = (endpointId: number, name: string) => call<void>("docker_image_remove", { endpointId, name });
export const dockerImagesUnused = (endpointId: number) => call<UnusedImagePlan>("docker_images_unused", { endpointId });
export const dockerImagesPrune = (endpointId: number) => call<ImagePrune>("docker_images_prune", { endpointId });
export const dockerNetworks = (endpointId: number) => call<NetworkRow[]>("docker_networks", { endpointId });
export const dockerNetworkCreate = (endpointId: number, network: { name: string; subnet: string; gateway: string }) =>
  call<void>("docker_network_create", { endpointId, network });
export const dockerNetworkInspect = (endpointId: number, name: string) => call<unknown>("docker_network_inspect", { endpointId, name });
export const dockerNetworkRemove = (endpointId: number, name: string) => call<void>("docker_network_remove", { endpointId, name });
export const dockerListDirs = (endpointId: number, path: string) =>
  call<HostDirListing>("docker_list_dirs", { endpointId, path });
export const dockerComposeProjects = (endpointId: number) => call<ComposeProject[]>("docker_compose_projects", { endpointId });
export const dockerComposePreview = (path: string) => call<ComposePreview>("docker_compose_preview", { path });
export const dockerComposeDirectoryFile = (endpointId: number, directory: string) =>
  call<{ path: string; text: string } | null>("docker_compose_directory_file", { endpointId, directory });
export const dockerPickFolder = (title: string) => call<string | null>("docker_pick_folder", { title });
export const dockerComposeCreate = (endpointId: number, draft: ComposeProjectRequest) => call<void>("docker_compose_create", { endpointId, draft });
export const dockerComposeImport = (endpointId: number, path: string) => call<void>("docker_compose_import", { endpointId, path });
export const dockerComposeImportEngine = (endpointId: number, name: string) => call<void>("docker_compose_import_engine", { endpointId, name });
export const dockerComposeForget = (endpointId: number, id: number) => call<void>("docker_compose_forget", { endpointId, id });
export const dockerComposeAction = (endpointId: number, name: string, action: "build" | "up" | "down") =>
  call<void>("docker_compose_action", { endpointId, name, action });
export const dockerComposeRemove = (endpointId: number, name: string) => call<void>("docker_compose_remove", { endpointId, name });
export const dockerComposeFile = (endpointId: number, name: string) => call<string>("docker_compose_file", { endpointId, name });
export const dockerComposeSave = (endpointId: number, name: string, text: string) =>
  call<void>("docker_compose_save", { endpointId, name, text });
export const dockerTaskStop = (taskId: number) => call<void>("docker_task_stop", { taskId });

export async function dockerConnect(endpointId: number, events: Channel<DockerConnectEvent>) {
  const eventsId = await openJson(events);
  return call<number>("docker_connect", { endpointId, events: eventsId });
}

export async function dockerContainerLogs(endpointId: number, id: string, events: Channel<DockerLogEvent>) {
  const eventsId = await openJson(events);
  return call<number>("docker_container_logs", { endpointId, id, events: eventsId });
}

export async function dockerComposeLogs(endpointId: number, name: string, events: Channel<DockerLogEvent>) {
  const eventsId = await openJson(events);
  return call<number>("docker_compose_logs", { endpointId, name, events: eventsId });
}

export type DockerImageUpdateEvent = {
  type: "update";
  reference: string;
  state: "update" | "current" | "unknown";
};

export async function dockerImageUpdates(endpointId: number, events: Channel<DockerImageUpdateEvent>) {
  const eventsId = await openJson(events);
  return call<void>("docker_image_updates", { endpointId, events: eventsId });
}
export const dockerImageUsers = (endpointId: number, reference: string) =>
  call<string[]>("docker_image_users", { endpointId, reference });
export const dockerImageRecreate = (endpointId: number, reference: string) =>
  call<ImageRecreate>("docker_image_recreate", { endpointId, reference });

export async function dockerImagePull(
  endpointId: number,
  reference: string,
  events: Channel<DockerPullEvent>,
  auth?: { username: string; password: string; remember: boolean },
) {
  const eventsId = await openJson(events);
  return call<number>("docker_image_pull", {
    endpointId,
    reference,
    events: eventsId,
    username: auth?.username ?? null,
    password: auth?.password ?? null,
    remember: auth?.remember ?? false,
  });
}

export type DockerExecEvent = { type: "state"; state: string } | { type: "closed"; code: string; params?: Record<string, unknown> };

export function dockerImageRun(endpointId: number, request: ContainerRunRequest) {
  return call<string>("docker_image_run", { endpointId, request });
}

export type ContainerUsage = {
  cpuPercent: number | null;
  memoryBytes: number;
  memoryLimit: number | null;
};

export function dockerContainerStats(endpointId: number, id: string) {
  return call<ContainerUsage>("docker_container_stats", { endpointId, id });
}

export async function dockerExecOpen(endpointId: number, containerId: string, cols: number, rows: number, command: string, output: Channel<unknown>, events: Channel<DockerExecEvent>) {
  const outputId = await openRaw(output);
  const eventsId = await openJson(events);
  return call<number>("docker_exec_open", { endpointId, containerId, cols, rows, command, output: outputId, events: eventsId });
}

export const dockerExecWrite = (id: number, data: number[]) => call<void>("docker_exec_write", { id, data });
export const dockerExecResize = (id: number, cols: number, rows: number) => call<void>("docker_exec_resize", { id, cols, rows });
export const dockerExecClose = (id: number) => call<void>("docker_exec_close", { id });
