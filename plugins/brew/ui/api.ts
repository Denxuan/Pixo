import type { BrewSearchHit, BrewStatus, BrewView } from "@plugins/brew/ui/types";

type Caller = <T>(command: string, payload?: unknown) => Promise<T>;

let caller: Caller | null = null;

export function setBrewCaller(next: Caller | null) {
  caller = next;
}

export class BrewRequestError extends Error {
  readonly code: string;
  readonly params: Record<string, unknown>;

  constructor(code: string, params: Record<string, unknown> = {}) {
    super(code);
    this.name = "BrewRequestError";
    this.code = code;
    this.params = params;
  }
}

function assertDesktop() {
  if (!caller) throw new BrewRequestError("desktop_only");
}

export function toBrewError(error: unknown): BrewRequestError {
  if (error instanceof BrewRequestError) return error;
  if (typeof error === "string") {
    try {
      return toBrewError(JSON.parse(error));
    } catch {
      return new BrewRequestError("unknown");
    }
  }
  if (error && typeof error === "object" && "code" in error) {
    const record = error as { code?: unknown; params?: unknown };
    const params = record.params && typeof record.params === "object" ? record.params as Record<string, unknown> : {};
    return new BrewRequestError(String(record.code), params);
  }
  return new BrewRequestError("unknown");
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  assertDesktop();
  try {
    return await caller!<T>(command, args);
  } catch (error) {
    throw toBrewError(error);
  }
}

export const brewStatus = () => call<BrewStatus>("brew.status");
export const brewSetEnabled = (enabled: boolean) => call<BrewStatus>("brew.set_enabled", { enabled });
export const brewSnapshot = () => call<BrewView>("brew.snapshot");
export const brewCached = () => call<BrewView>("brew.cached");
export const brewCheckUpdates = () => call<BrewView>("brew.check_updates");
export const brewSearch = (query: string) => call<BrewSearchHit[]>("brew.search", { query });
export const brewInstall = (kind: string, name: string, prompt: string) => call<BrewView>("brew.install", { kind, name, prompt });
export const brewUpgrade = (kind: string, name: string, prompt: string) => call<BrewView>("brew.upgrade", { kind, name, prompt });
export const brewUpgradeAll = (prompt: string) => call<BrewView>("brew.upgrade_all", { prompt });
export const brewUninstall = (kind: string, name: string, prompt: string) => call<BrewView>("brew.uninstall", { kind, name, prompt });
export const brewPin = (kind: string, name: string, pinned: boolean) => call<BrewView>("brew.pin", { kind, name, pinned });
export const brewOpen = (kind: string, name: string) => call<void>("brew.open", { kind, name });
