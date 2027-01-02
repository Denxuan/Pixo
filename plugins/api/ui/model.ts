import type { ApiSettings, Auth, Body, Document, Draft, Field, FolderNode, GrpcRequest, HttpRequest, Part, RequestNode } from "@plugins/api/ui/types";

export function blankField(): Field {
  return { enabled: true, name: "", value: "", description: "", required: false, type: "string" };
}

export function blankHttp(settings: Pick<ApiSettings, "timeoutSeconds" | "followRedirects">): HttpRequest {
  return {
    method: "GET",
    url: "",
    query: [],
    headers: [],
    path: [],
    cookies: [],
    body: { kind: "none" },
    auth: { kind: "none" },
    timeoutSeconds: settings.timeoutSeconds,
    followRedirects: settings.followRedirects,
    insecureTls: false,
    description: "",
    status: "developing",
    example: null,
    preScript: "",
    postScript: "",
  };
}

export function blankGrpc(settings: Pick<ApiSettings, "timeoutSeconds">): GrpcRequest {
  return {
    address: "",
    tls: true,
    insecureTls: false,
    protoSetId: 0,
    service: "",
    method: "",
    metadata: [],
    json: "{\n}\n",
    auth: { kind: "none" },
    timeoutSeconds: settings.timeoutSeconds,
  };
}

export function httpDocument(settings: Pick<ApiSettings, "timeoutSeconds" | "followRedirects">): Document {
  return { protocol: "http", http: blankHttp(settings) };
}

export function streamDocument(protocol: "sse" | "websocket" | "socketio", settings: Pick<ApiSettings, "timeoutSeconds" | "followRedirects">): Document {
  const http = blankHttp(settings);
  http.method = "GET";
  if (protocol === "websocket" || protocol === "socketio") http.followRedirects = false;
  return { protocol, http };
}

export function grpcDocument(settings: Pick<ApiSettings, "timeoutSeconds" | "followRedirects">): Document {
  return { protocol: "grpc", grpc: blankGrpc(settings), http: blankHttp(settings) };
}

export function draftKey(draft: Draft): string {
  return JSON.stringify(draft);
}

export function moveId(ids: number[], id: number, direction: -1 | 1): number[] | null {
  const index = ids.indexOf(id);
  const next = index + direction;
  if (index < 0 || next < 0 || next >= ids.length) return null;
  const copy = ids.slice();
  const [item] = copy.splice(index, 1);
  copy.splice(next, 0, item!);
  return copy;
}

export function siblingFolderIds(folders: FolderNode[], parentId: number | null): number[] {
  return folders
    .filter((folder) => folder.parentId === parentId)
    .slice()
    .sort(bySort)
    .map((folder) => folder.id);
}

export function siblingRequestIds(requests: RequestNode[], folderId: number | null): number[] {
  return requests
    .filter((request) => request.folderId === folderId)
    .slice()
    .sort(bySort)
    .map((request) => request.id);
}

export function folderPath(folders: FolderNode[], id: number): string {
  const names: string[] = [];
  let current = folders.find((folder) => folder.id === id) ?? null;
  const seen = new Set<number>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    names.unshift(current.name);
    current = current.parentId == null ? null : folders.find((folder) => folder.id === current!.parentId) ?? null;
  }
  return names.join(" / ");
}

export function normalizeDocument(value: unknown, settings: Pick<ApiSettings, "timeoutSeconds" | "followRedirects">): Document | null {
  const record = asRecord(value);
  if (!record) return null;
  const protocol = record.protocol === "grpc" || record.protocol === "http" || record.protocol === "sse" || record.protocol === "websocket" || record.protocol === "socketio" ? record.protocol : null;
  if (!protocol) return null;
  const http = normalizeHttp(record.http, settings);
  const grpc = normalizeGrpc(record.grpc, settings);
  if (protocol !== "grpc" && !http) return null;
  if (protocol === "grpc" && !grpc) return null;
  return { protocol, http: http ?? undefined, grpc: grpc ?? undefined };
}

function normalizeHttp(value: unknown, settings: Pick<ApiSettings, "timeoutSeconds" | "followRedirects">): HttpRequest | null {
  const record = asRecord(value);
  if (!record) return null;
  const fallback = blankHttp(settings);
  return {
    extractions: Array.isArray(record.extractions) ? record.extractions.flatMap(item => {
      const rule = asRecord(item);
      if (!rule || (rule.scope !== "environment" && rule.scope !== "collection")) return [];
      return [{ name: text(rule.name, ""), path: text(rule.path, ""), scope: rule.scope }];
    }) : undefined,
    method: text(record.method, fallback.method),
    url: text(record.url, ""),
    query: fields(record.query),
    headers: fields(record.headers),
    path: fields(record.path),
    cookies: fields(record.cookies),
    body: body(record.body),
    auth: auth(record.auth),
    timeoutSeconds: numberIn(record.timeoutSeconds, 1, 600, fallback.timeoutSeconds),
    followRedirects: record.followRedirects !== false,
    insecureTls: record.insecureTls === true,
    description: text(record.description, ""),
    status: record.status === "done" || record.status === "deprecated" ? record.status : "developing",
    example: example(record.example),
    preScript: text(record.preScript, ""),
    postScript: text(record.postScript, ""),
  };
}

function normalizeGrpc(value: unknown, settings: Pick<ApiSettings, "timeoutSeconds">): GrpcRequest | null {
  const record = asRecord(value);
  if (!record) return null;
  const fallback = blankGrpc(settings);
  return {
    address: text(record.address, ""),
    tls: record.tls !== false,
    insecureTls: record.insecureTls === true,
    protoSetId: numberIn(record.protoSetId, 0, Number.MAX_SAFE_INTEGER, 0),
    service: text(record.service, ""),
    method: text(record.method, ""),
    metadata: fields(record.metadata),
    json: text(record.json, fallback.json),
    auth: auth(record.auth),
    timeoutSeconds: numberIn(record.timeoutSeconds, 1, 600, fallback.timeoutSeconds),
  };
}

function body(value: unknown): Body {
  const record = asRecord(value);
  const kind = record?.kind;
  if (kind === "json") return { kind: "json", text: text(record?.text, "") };
  if (kind === "text") return { kind: "text", contentType: text(record?.contentType, "text/plain"), text: text(record?.text, "") };
  if (kind === "form") return { kind: "form", fields: fields(record?.fields) };
  if (kind === "multipart") return { kind: "multipart", fields: parts(record?.fields) };
  if (kind === "file") return { kind: "file", path: text(record?.path, ""), contentType: text(record?.contentType, "") };
  return { kind: "none" };
}

function auth(value: unknown): Auth {
  const record = asRecord(value);
  const kind = record?.kind;
  if (kind === "inherit" || kind === "disabled") return { kind };
  if (kind === "basic") return { kind: "basic", username: text(record?.username, "") };
  if (kind === "bearer") return { kind: "bearer" };
  if (kind === "apikey") {
    return {
      kind: "apikey",
      in: record?.in === "query" ? "query" : "header",
      name: text(record?.name, ""),
    };
  }
  return { kind: "none" };
}

function fields(value: unknown): Field[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    const record = asRecord(item);
    return {
      enabled: record?.enabled !== false,
      name: text(record?.name, ""),
      value: text(record?.value, ""),
      description: text(record?.description, ""),
      required: record?.required === true,
      type: fieldType(record?.type),
    };
  });
}

function parts(value: unknown): Part[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    const record = asRecord(item);
    if (record?.kind === "file") {
      return { kind: "file", enabled: record.enabled !== false, name: text(record.name, ""), path: text(record.path, "") };
    }
    return { kind: "text", enabled: record?.enabled !== false, name: text(record?.name, ""), value: text(record?.value, "") };
  });
}

function example(value: unknown): HttpRequest["example"] {
  const record = asRecord(value);
  if (!record) return null;
  const body = text(record.body, "").slice(0, 65536);
  if (!body && typeof record.status !== "number") return null;
  return {
    status: numberIn(record.status, 0, 999, 0),
    contentType: text(record.contentType, ""),
    body,
  };
}

function fieldType(value: unknown): string {
  return value === "integer" || value === "number" || value === "boolean" || value === "array" || value === "object" ? value : "string";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function text(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function numberIn(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

function bySort(left: { sort: number; id: number }, right: { sort: number; id: number }) {
  return left.sort - right.sort || left.id - right.id;
}
