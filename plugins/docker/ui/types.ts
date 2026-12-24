export type DockerKind = "local" | "ssh";

export type DockerHostAuth = "password" | "key" | "agent";

export type DockerHost = {
  id: number;
  name: string;
  groupName: string | null;
  host: string;
  port: number;
  username: string;
  auth: DockerHostAuth;
  keyPath: string | null;
  remember: boolean;
  startDir: string | null;
  term: string;
  sortOrder: number;
  jumps: number[];
  agentForward: boolean;
  lastUsedAt: number;
  loginCommand?: string | null;
  x11Forward?: boolean;
  compression?: boolean;
  encoding?: string | null;
  remoteCommand?: string | null;
  proxyCommand?: string | null;
  note?: string | null;
  icon?: string | null;
};

export type DockerHostDraft = {
  id?: number;
  name: string;
  groupName?: string | null;
  host: string;
  port: number;
  username: string;
  auth: DockerHostAuth;
  keyPath?: string | null;
  remember?: boolean;
  startDir?: string | null;
  term?: string | null;
  jumps?: number[];
  agentForward?: boolean;
  loginCommand?: string | null;
  x11Forward?: boolean;
  compression?: boolean;
  encoding?: string | null;
  remoteCommand?: string | null;
  proxyCommand?: string | null;
  note?: string | null;
  icon?: string | null;
};

export type DockerStatus = {
  enabled: boolean;
  imageUpdates: boolean;
  dbPath: string;
  linkCount: number;
};

export type EndpointImportReport = {
  imported: number;
  skipped: number;
  unmatched: number;
  dropped: number;
};

export type DockerEndpoint = {
  id: number;
  name: string;
  kind: DockerKind;
  socketPath: string | null;
  sshHostId: number | null;
  remoteSocket: string | null;
  host: string | null;
  port: number | null;
  source: string;
  sortOrder: number;
  lastUsedAt: number;
};

export type DockerEndpointDraft = {
  id?: number;
  name: string;
  kind: DockerKind;
  socketPath?: string;
  sshHostId?: number;
  remoteSocket?: string;
  host?: string;
  port?: number;
};

export type DockerSocket = {
  path: string;
  hint: string;
};

export type DockerContextPreview = {
  index: number;
  name: string;
  kind: string;
  detail: string;
  warning: string | null;
  importable: boolean;
  current: boolean;
};

export type EngineSummary = {
  name: string;
  hostname: string;
  version: string;
  os: string;
  arch: string;
  cpus: number;
  memory: number;
  containers: number;
  images: number;
  gpu: boolean;
  socket: string | null;
};

export type ContainerRow = {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string[];
  created: number;
};

export type ContainerRunRequest = {
  image: string;
  name: string;
  restart: string;
  network: string;
  ports: string;
  mounts: { kind: "bind" | "volume"; source: string; target: string; readOnly: boolean }[];
  env: { key: string; value: string }[];
  command: string;
  workdir: string;
  memoryMb: number;
  cpu: string;
  privileged: boolean;
  gpu: boolean;
};

export type ContainerForm = {
  id: string;
  name: string;
  image: string;
  running: boolean;
  restart: string;
  network: string;
  ports: string[];
  mounts: ContainerRunRequest["mounts"];
  env: ContainerRunRequest["env"];
  command: string;
  workdir: string;
  memoryMb: number;
  cpu: string;
  privileged: boolean;
  gpu: boolean;
};

export type ImageRecreate = {
  recreated: string[];
  failed: { name: string; code: string }[];
};

export type ImageRow = {
  id: string;
  tags: string[];
  size: number;
  created: number;
};

export type UnusedImagePlan = {
  count: number;
  names: string[];
};

export type ImagePrune = {
  removed: number;
  skipped: number;
};

export type NetworkRow = {
  id: string;
  name: string;
  driver: string;
  scope: string;
  subnet: string;
  gateway: string;
  ipv6: boolean;
};

export type ComposeService = {
  name: string;
  image: string;
  ports: string[];
};

export type ComposeProjectRequest = {
  name: string;
  directory: string;
  source: "file" | "yaml";
  filePath?: string;
  yaml?: string;
  start?: boolean;
};

export type ComposePreview = {
  name: string;
  configPath: string;
  workingDir: string;
  services: ComposeService[];
};

export type ComposeProject = ComposePreview & {
  id: number | null;
  running: number;
  total: number;
  imported: boolean;
  origin: "engine" | "file" | "both";
};

export type HostDirEntry = {
  name: string;
  path: string;
};

export type HostDirListing = {
  path: string;
  parent: string | null;
  entries: HostDirEntry[];
};

export type ContainerFile = {
  name: string;
  path: string;
  kind: string;
  size: number;
};

export type ContainerListing = {
  path: string;
  parent: string | null;
  entries: ContainerFile[];
};

export type DockerHostKeyEvent = {
  type: "hostkey";
  status: "unknown" | "changed";
  algorithm: string;
  fingerprint: string;
  previous?: string;
  source?: string;
  revoked?: boolean;
};

export type DockerPromptEvent = {
  type: "prompt";
  promptId: number;
  kind: "password" | "passphrase" | "keyboard";
  canRemember?: boolean;
  remember?: boolean;
  hostName?: string;
  title?: string;
  instructions?: string;
  label?: string;
  echo?: boolean;
};

export type DockerConnectEvent =
  | { type: "state"; state: "connecting" | "verifying" | "authenticating" | "ready" }
  | DockerHostKeyEvent
  | DockerPromptEvent
  | { type: "notice"; code: string; params?: Record<string, unknown> }
  | { type: "ready"; summary: EngineSummary }
  | { type: "closed"; code: string; params?: Record<string, unknown> };

export type DockerLogEvent =
  | { type: "data"; stream: "stdout" | "stderr"; text: string }
  | { type: "closed"; code: string; params?: Record<string, unknown> };

export type DockerPullEvent =
  | { type: "progress"; status: string; id: string; current: number; total: number }
  | { type: "closed"; code: string; params?: Record<string, unknown> };
