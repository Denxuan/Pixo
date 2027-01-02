export type Field = {
  enabled: boolean;
  name: string;
  value: string;
  description: string;
  required: boolean;
  type: string;
};

export type ResponseExample = { status: number; contentType: string; body: string };

export const API_STATUSES = ["developing", "done", "deprecated"] as const;
export const FIELD_TYPES = ["string", "integer", "number", "boolean", "array", "object"] as const;

export type Part =
  | { kind: "text"; enabled: boolean; name: string; value: string }
  | { kind: "file"; enabled: boolean; name: string; path: string };

export type Body =
  | { kind: "none" }
  | { kind: "json"; text: string }
  | { kind: "text"; contentType: string; text: string }
  | { kind: "form"; fields: Field[] }
  | { kind: "multipart"; fields: Part[] }
  | { kind: "file"; path: string; contentType: string };

export type Extraction = { path: string; name: string; scope: "environment" | "collection" };
export type ScopeAuth = { auth: Auth; variable: string };
export type Auth =
  | { kind: "inherit" }
  | { kind: "disabled" }
  | { kind: "none" }
  | { kind: "basic"; username: string }
  | { kind: "bearer" }
  | { kind: "apikey"; in: "header" | "query"; name: string };

export type HttpRequest = {
  extractions?: Extraction[];
  method: string;
  url: string;
  query: Field[];
  headers: Field[];
  path: Field[];
  cookies: Field[];
  body: Body;
  auth: Auth;
  timeoutSeconds: number;
  followRedirects: boolean;
  insecureTls: boolean;
  description: string;
  status: (typeof API_STATUSES)[number];
  example: ResponseExample | null;
  preScript: string;
  postScript: string;
};

export type GrpcRequest = {
  address: string;
  tls: boolean;
  insecureTls: boolean;
  protoSetId: number;
  service: string;
  method: string;
  metadata: Field[];
  json: string;
  auth: Auth;
  timeoutSeconds: number;
};

export type RequestProtocol = "http" | "sse" | "websocket" | "socketio" | "grpc";

export type Document = {
  protocol: RequestProtocol;
  http?: HttpRequest;
  grpc?: GrpcRequest;
};

export type Variable = { name: string; secret: boolean; value: string };

export type JarCookie = { enabled: boolean; name: string; value: string; domain: string; path: string };

export type Globals = {
  headers: Field[];
  query: Field[];
  body: Field[];
  cookies: Field[];
  auth: Auth;
  authSecret: string;
  preScript: string;
  postScript: string;
  jar: JarCookie[];
  variables: Variable[];
};

export type FolderNode = { id: number; parentId: number | null; name: string; sort: number };

export type RequestNode = { id: number; folderId: number | null; name: string; protocol: string; method: string; sort: number };

export type Collection = {
  scopeAuth?: Record<number, ScopeAuth>;
  id: number;
  name: string;
  sort: number;
  variables: Variable[];
  folders: FolderNode[];
  requests: RequestNode[];
};

export type Environment = { id: number; name: string; sort: number; baseUrl: string; variables: Variable[] };

export type Environments = { activeId: number | null; environments: Environment[] };

export type SavedRequest = {
  id: number;
  collectionId: number;
  folderId: number | null;
  name: string;
  document: Document;
  authSecret: string;
};

export type HistoryItem = {
  id: number;
  at: number;
  protocol: string;
  title: string;
  request: unknown;
  summary: Record<string, unknown>;
  error: string | null;
};

export type ProtoSet = { id: number; name: string };

export type ProtoMethod = { service: string; method: string; kind: string };

export type ApiStatus = { enabled: boolean; keychain: boolean };

export type ApiSettings = {
  globalVariableNames?: string[];
  timeoutSeconds: number;
  followRedirects: boolean;
  hasCa: boolean;
  dbPath: string;
};

export type Draft = {
  id: number | null;
  name: string;
  collectionId: number | null;
  folderId: number | null;
  document: Document;
  authSecret: string;
};

export type ExchangeResult = {
  protocol?: string;
  historyId?: number;
  status?: number;
  reason?: string;
  timeMs?: number;
  size?: number;
  finalUrl?: string;
  redirects?: number;
  truncated?: boolean;
  bodyKind?: string;
  contentType?: string;
  headers?: Field[];
  bodyPreview?: string;
  request?: unknown;
  grpcStatus?: number;
  grpcMessage?: string;
  messages?: number;
  preview?: unknown[];
};

export type ExchangeEvent = {
  kind: string;
  exchangeId?: number;
  status?: number;
  reason?: string;
  headers?: Field[];
  finalUrl?: string;
  json?: unknown;
  index?: number;
  grpcStatus?: number;
  grpcMessage?: string;
  timeMs?: number;
  size?: number;
  messages?: number;
  truncated?: boolean;
  bodyKind?: string;
  code?: string;
  params?: Record<string, unknown>;
  direction?: string;
  event?: string;
  data?: string;
  id?: string;
  binary?: boolean;
};

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
