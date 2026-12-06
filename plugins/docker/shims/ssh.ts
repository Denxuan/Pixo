import { externals } from "./externals";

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

function toSshError(error: unknown): SshRequestError {
  if (error instanceof SshRequestError) return error;
  if (error && typeof error === "object" && "code" in error) {
    const record = error as { code?: unknown; params?: unknown };
    const params = record.params && typeof record.params === "object" ? record.params as Record<string, unknown> : {};
    return new SshRequestError(String(record.code), params);
  }
  return new SshRequestError("unknown");
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await externals().invoke<T>("plugin_call", { id: "ssh", command, payload: args ?? {} });
  } catch (error) {
    throw toSshError(error);
  }
}

export function sshStatus() {
  return call<import("@plugins/ssh/ui/types").SshStatus>("ssh.status");
}

export function sshHosts() {
  return call<import("@plugins/ssh/ui/types").SshHost[]>("ssh.hosts");
}

export function sshSaveHost(host: import("@plugins/ssh/ui/types").SshHostDraft) {
  return call<import("@plugins/ssh/ui/types").SshHost>("ssh.host_save", { host });
}

export function sshForgetKey(id: number) {
  return call<void>("ssh.host_forget_key", { id });
}

export function sshPickKey(title: string) {
  return call<string | null>("ssh.pick_key", { title });
}
