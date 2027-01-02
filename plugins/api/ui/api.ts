import { Channel, invoke } from "@tauri-apps/api/core";

import type { PluginUiHost } from "@pixo/plugin-sdk";
import type {
  ApiSettings,
  ApiStatus,
  Collection,
  Document,
  Draft,
  Environments,
  ExchangeEvent,
  Globals,
  ExchangeResult,
  HistoryItem,
  ProtoMethod,
  ProtoSet,
  SavedRequest,
  ScopeAuth,
} from "@plugins/api/ui/types";

type Caller = <T>(command: string, payload?: unknown) => Promise<T>;

let caller: Caller | null = null;
let startTask: PluginUiHost["startTask"] | undefined;

export function setApiCaller(next: Caller | null, start?: PluginUiHost["startTask"]) {
  startTask = start;
  caller = next;
}

export class ApiRequestError extends Error {
  readonly code: string;
  readonly params: Record<string, unknown>;

  constructor(code: string, params: Record<string, unknown> = {}) {
    super(code);
    this.name = "ApiRequestError";
    this.code = code;
    this.params = params;
  }
}

export function toApiError(error: unknown): ApiRequestError {
  if (error instanceof ApiRequestError) return error;
  if (typeof error === "string") {
    try {
      return toApiError(JSON.parse(error));
    } catch {
      return new ApiRequestError("unknown");
    }
  }
  if (error && typeof error === "object" && "code" in error) {
    const record = error as { code?: unknown; params?: unknown };
    const params = record.params && typeof record.params === "object" ? record.params as Record<string, unknown> : {};
    return new ApiRequestError(String(record.code), params);
  }
  return new ApiRequestError("unknown");
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!caller) throw new ApiRequestError("desktop_only");
  try {
    return await caller<T>(command, args);
  } catch (error) {
    throw toApiError(error);
  }
}

export const apiStatus = () => call<ApiStatus>("api.status");
export const apiSetEnabled = (enabled: boolean) => call<ApiStatus>("api.set_enabled", { enabled });
export const apiCollections = () => call<Collection[]>("api.collections");
export const apiCollectionSave = (id: number | null, name: string) => call<{ id: number; name: string }>("api.collection_save", { id, name });
export const apiCollectionDelete = (id: number) => call<void>("api.collection_delete", { id });
export const apiFolderSave = (id: number | null, collectionId: number, parentId: number | null, name: string) =>
  call<{ id: number }>("api.folder_save", { id, collectionId, parentId, name });
export const apiFolderDelete = (id: number) => call<void>("api.folder_delete", { id });
export const apiRequestGet = (id: number) => call<SavedRequest>("api.request_get", { id });
export const apiRequestSave = (draft: Draft) =>
  call<{ id: number }>("api.request_save", {
    id: draft.id,
    collectionId: draft.collectionId,
    folderId: draft.folderId,
    name: draft.name,
    document: draft.document,
    authSecret: draft.authSecret,
  });
export const apiRequestDelete = (id: number) => call<void>("api.request_delete", { id });
export const apiRequestDuplicate = (id: number, name: string) => call<{ id: number }>("api.request_duplicate", { id, name });
export const apiReorder = (kind: "collection" | "folder" | "request", collectionId: number | null, parentId: number | null, ids: number[]) =>
  call<void>("api.reorder", { kind, collectionId, parentId, ids });
export const apiEnvironments = () => call<Environments>("api.environments");
export const apiEnvironmentSave = (id: number | null, name: string, baseUrl = "") =>
  call<{ id: number }>("api.environment_save", { id, name, baseUrl });
export const apiEnvironmentDelete = (id: number) => call<void>("api.environment_delete", { id });
export const apiEnvironmentActivate = (id: number | null) => call<void>("api.environment_activate", { id });
export const apiGlobals = () => call<Globals>("api.globals_get");
export const apiGlobalsSave = (globals: Globals) => call<void>("api.globals_save", globals);
export const apiVariableSave = (scope: "collection" | "environment" | "global", ownerId: number, name: string, value: string, secret: boolean) =>
  call<void>("api.variable_save", { scope, ownerId, name, value, secret });
export const apiVariableDelete = (scope: "collection" | "environment" | "global", ownerId: number, name: string) =>
  call<void>("api.variable_delete", { scope, ownerId, name });
export const apiScopeAuth = (collectionId: number, folderId: number | null, config: ScopeAuth) =>
  call<void>("api.scope_auth", { collectionId, folderId, config });
export const apiSpecRead = (url: string, title: string) => call<string | null>("api.spec_read", { url, title });
export const apiSpecImport = (collectionId: number | null, name: string, items: {name: string; folder: string; document: Document}[]) =>
  call<{id: number; added: number; updated: number}>("api.spec_import", { collectionId, name, items });
export const apiHistoryBody = (id: number) => call<{text: string; truncated: boolean} | null>("api.history_body", {id});
export const apiHistory = () => call<HistoryItem[]>("api.history");
export const apiHistoryDelete = (id: number) => call<void>("api.history_delete", { id });
export const apiHistoryClear = () => call<void>("api.history_clear");
export const apiProtoSets = () => call<ProtoSet[]>("api.proto_sets");
export const apiProtoDelete = (id: number) => call<void>("api.proto_delete", { id });
export const apiProtoMethods = (protoSetId: number) => call<ProtoMethod[]>("api.proto_methods", { protoSetId });
export const apiProtoImport = (title: string) => call<{ id?: number; path: string | null }>("api.proto_import", { title });
export const apiExportCollection = (collectionId: number, title: string, fileName: string) =>
  call<{ path: string | null }>("api.export_collection", { collectionId, title, fileName });
export const apiImportCollection = (title: string) => call<{ id?: number; path: string | null }>("api.import_collection", { title });
export const apiPickFile = (title: string) => call<{ path: string | null }>("api.pick_file", { title });
export const apiSaveBody = (historyId: number, title: string, fileName: string) =>
  call<{ path: string | null }>("api.save_body", { historyId, title, fileName });
export const apiSettingsGet = () => call<ApiSettings>("api.settings_get");
export const apiSettingsSet = (payload: { timeoutSeconds?: number; followRedirects?: boolean; ca?: "pick" | "clear" | null; title?: string }) =>
  call<ApiSettings>("api.settings_set", payload);
export const apiExchangeCancel = (exchangeId: number) => call<void>("api.exchange_cancel", { exchangeId });
export const apiExchangeFrame = (exchangeId: number, text: string) => call<void>("api.exchange_frame", { exchangeId, text });

export async function apiExchangeSend(
  draft: Draft,
  title: string,
  onEvent: (event: ExchangeEvent) => void,
  onChunk: (bytes: Uint8Array) => void,
): Promise<ExchangeResult> {
  let exchangeId: number | undefined;
  const events = new Channel<ExchangeEvent>(event => {
    if (event.kind === "started") exchangeId = event.exchangeId;
    onEvent(event);
  });
  const output = new Channel<unknown>((chunk) => onChunk(asBytes(chunk)));
  const eventsId = await invoke<number>("plugin_open_json", { id: "api", channel: events });
  const outputId = await invoke<number>("plugin_open_stream", { id: "api", channel: output });
  const payload = {
    events: eventsId,
    output: outputId,
    requestId: draft.id,
    collectionId: draft.collectionId,
    document: draft.document satisfies Document,
    secrets: { auth: draft.authSecret, variables: {} },
    title,
  };
  if (!startTask) return call<ExchangeResult>("api.exchange_send", payload);
  try {
    return await startTask<ExchangeResult>("api.exchange_send", payload, {
      cancel: async () => {
        if (exchangeId != null) await apiExchangeCancel(exchangeId);
      },
    }).result;
  } catch (error) {
    throw toApiError(error);
  }
}

function asBytes(chunk: unknown): Uint8Array {
  if (chunk instanceof Uint8Array) return chunk;
  if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk);
  if (Array.isArray(chunk) && chunk.every((item) => typeof item === "number")) return Uint8Array.from(chunk);
  return new Uint8Array();
}
