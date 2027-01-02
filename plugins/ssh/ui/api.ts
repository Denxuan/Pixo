import { Channel, invoke } from "@tauri-apps/api/core";

import type { SshConfigPreview, SshForward, SshHost, SshHostDraft, SshRemoteListing, SshSavedForward, SshSessionEvent, SshSnippet, SshStatus, TrustedHost } from "@plugins/ssh/ui/types";
import type { SshTransferEvent } from "@plugins/ssh/ui/lib/sshTransfer";
import { isDesktop } from "@pixo/plugin-sdk";

export class SshRequestError extends Error {
  readonly code: string;
  readonly params: Record<string, unknown>;

  constructor(code: string, params: Record<string, unknown> = {}) {
    super(code);
    this.name = "SshRequestError";
    this.code = code;
    this.params = params;
  }
}

function assertDesktop() {
  if (!isDesktop()) throw new SshRequestError("desktop_only");
}

export function toSshError(error: unknown): SshRequestError {
  if (error instanceof SshRequestError) return error;
  if (typeof error === "string") {
    try {
      return toSshError(JSON.parse(error));
    } catch {
      return new SshRequestError("unknown");
    }
  }
  if (error && typeof error === "object" && "code" in error) {
    const record = error as { code?: unknown; params?: unknown };
    const params = record.params && typeof record.params === "object" ? record.params as Record<string, unknown> : {};
    return new SshRequestError(String(record.code), params);
  }
  return new SshRequestError("unknown");
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  assertDesktop();
  try {
    return await invoke<T>("plugin_call", { id: "ssh", command, payload: args ?? {} });
  } catch (error) {
    throw toSshError(error);
  }
}

async function openRaw(channel: Channel<unknown>) {
  return invoke<number>("plugin_open_stream", { id: "ssh", channel });
}

async function openJson<T>(channel: Channel<T>) {
  return invoke<number>("plugin_open_json", { id: "ssh", channel });
}

export const sshStatus = () => call<SshStatus>("ssh.status");
export const sshSetEnabled = (enabled: boolean) => call<SshStatus>("ssh.set_enabled", { enabled });
export const sshSetKeepalive = (seconds: number) => call<SshStatus>("ssh.set_keepalive", { seconds });
export const sshKnownHosts = () => call<TrustedHost[]>("ssh.known_hosts");
export const sshForgetKnownHost = (host: string, port: number) => call<void>("ssh.known_host_forget", { host, port });
export const sshHosts = () => call<SshHost[]>("ssh.hosts");
export const sshSaveHost = (host: SshHostDraft) => call<SshHost>("ssh.host_save", { host });
export const sshDeleteHost = (id: number, detach = false) => call<void>("ssh.host_delete", { id, detach });
export const sshConfigPreview = () => call<SshConfigPreview[]>("ssh.config_preview");
export const sshConfigImport = (indexes: number[]) => call<SshHost[]>("ssh.config_import", { indexes });
export const sshForgetKey = (id: number) => call<void>("ssh.host_forget_key", { id });
export const sshPickKey = (title: string) => call<string | null>("ssh.pick_key", { title });
export const sshGenerateKey = (title: string) => call<string | null>("ssh.generate_key", { title });
export const sshReorderHosts = (ids: number[]) => call<void>("ssh.host_reorder", { ids });
export const sshHostForwards = (hostId: number) => call<SshSavedForward[]>("ssh.host_forwards", { hostId });
export const sshHostForwardSave = (hostId: number, kind: string, listenPort: number, targetHost: string, targetPort: number) =>
  call<SshSavedForward>("ssh.host_forward_save", { hostId, kind, listenPort, targetHost, targetPort });
export const sshHostForwardDelete = (id: number) => call<void>("ssh.host_forward_delete", { id });

export async function sshConnect(
  hostId: number,
  cols: number,
  rows: number,
  output: Channel<unknown>,
  events: Channel<SshSessionEvent>,
) {
  const outputId = await openRaw(output);
  const eventsId = await openJson(events);
  return call<number>("ssh.connect", { hostId, cols, rows, output: outputId, events: eventsId });
}

export const sshHostKeyDecide = (sessionId: number, accept: boolean) =>
  call<void>("ssh.hostkey_decide", { sessionId, accept });

export const sshAnswer = (sessionId: number, promptId: number, secret: string, remember: boolean, cancel: boolean) =>
  call<void>("ssh.answer", { sessionId, promptId, secret, remember, cancel });

export function sshWrite(sessionId: number, data: Uint8Array) {
  return call<void>("ssh.write", { sessionId, data: Array.from(data) });
}

export const sshInterrupt = (sessionId: number) => call<void>("ssh.interrupt", { sessionId });

export const sshAck = (sessionId: number, bytes: number) => call<void>("ssh.ack", { sessionId, bytes });

export const sshResize = (sessionId: number, cols: number, rows: number) =>
  call<void>("ssh.resize", { sessionId, cols, rows });

export const sshDisconnect = (sessionId: number) => call<void>("ssh.disconnect", { sessionId });

export type SshUploadPick = { token: string; names: string[] };

export const sshPickUpload = (kind: "files" | "folder", title: string) =>
  call<SshUploadPick | null>("ssh.pick_upload", { kind, title });

export const sshReleaseUpload = (token: string) => call<void>("ssh.release_upload", { token });

export const sshListDir = (sessionId: number, path: string) =>
  call<SshRemoteListing>("ssh.list_dir", { sessionId, path });

export const sshMakeDir = (sessionId: number, path: string) => call<void>("ssh.make_dir", { sessionId, path });

export const sshRename = (sessionId: number, from: string, to: string) =>
  call<void>("ssh.rename", { sessionId, from, to });

export const sshRemove = (sessionId: number, paths: string[]) => call<void>("ssh.remove", { sessionId, paths });

export const sshCreateFile = (sessionId: number, path: string) => call<void>("ssh.create_file", { sessionId, path });

export const sshSetMode = (sessionId: number, path: string, mode: string) =>
  call<void>("ssh.set_mode", { sessionId, path, mode });

export const sshEditFile = (sessionId: number, path: string) => call<void>("ssh.edit_file", { sessionId, path });

export const sshPickDownloadDir = (title: string) => call<SshUploadPick | null>("ssh.pick_download_dir", { title });

export async function sshTransferStart(
  sessionId: number,
  token: string,
  progress: Channel<SshTransferEvent>,
  direction: "upload" | "download" = "upload",
  remotePaths?: string[],
  target?: string,
) {
  const progressId = await openJson(progress);
  return call<number>("ssh.transfer_start", { sessionId, token, progress: progressId, direction, remotePaths, target });
}

export const sshTransferDecide = (taskId: number, policy: "overwrite" | "rename" | "skip", applyAll: boolean) =>
  call<void>("ssh.transfer_decide", { taskId, policy, applyAll });

export const sshTransferCancel = (taskId: number) => call<void>("ssh.transfer_cancel", { taskId });

export async function sshTransferRetry(sessionId: number, taskId: number, progress: Channel<SshTransferEvent>) {
  const progressId = await openJson(progress);
  return call<number>("ssh.transfer_retry", { sessionId, taskId, progress: progressId });
}

export const sshTransferForget = (taskId: number) => call<void>("ssh.transfer_forget", { taskId });

export const sshForwards = (sessionId: number) => call<SshForward[]>("ssh.forward_list", { sessionId });

export const sshForwardOpen = (sessionId: number, kind: string, listenPort: number, targetHost: string, targetPort: number) =>
  call<SshForward>("ssh.forward_open", { sessionId, kind, listenPort, targetHost, targetPort });

export const sshForwardClose = (sessionId: number, id: number) =>
  call<void>("ssh.forward_close", { sessionId, id });

export const sshSnippets = () => call<SshSnippet[]>("ssh.snippets");

export const sshSaveSnippet = (snippet: { id?: number; title: string; body: string }) =>
  call<SshSnippet>("ssh.snippet_save", { snippet });

export const sshDeleteSnippet = (id: number) => call<void>("ssh.snippet_delete", { id });

export type HostImportReport = {
  imported: number;
  skipped: number;
  unmatched: number;
  dropped: number;
};

export const sshExportHosts = (title: string) => call<boolean>("ssh.export_hosts", { title });

export const sshImportHosts = (title: string) => call<HostImportReport | null>("ssh.import_hosts", { title });

export const sshProbe = (host: string, port: number) => call<boolean>("ssh.probe", {host,port});
export const localList = (token: string, parts: string[]) =>
  call<{name:string; dir:boolean}[]>("ssh.local_list", {token,parts});
export const localGrant = (token: string, parts: string[], names: string[]) =>
  call<SshUploadPick>("ssh.local_grant", {token,parts,names});
