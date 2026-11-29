import { invoke } from "@tauri-apps/api/core";

import type { BrewSearchHit, BrewStatus, BrewView } from "@/types/brew";
import { isDesktop } from "@/utils/desktop";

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
  if (!isDesktop()) throw new BrewRequestError("desktop_only");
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
    return await invoke<T>(command, args);
  } catch (error) {
    throw toBrewError(error);
  }
}

export const brewStatus = () => call<BrewStatus>("brew_status");
export const brewSetEnabled = (enabled: boolean) => call<BrewStatus>("brew_set_enabled", { enabled });
export const brewSnapshot = () => call<BrewView>("brew_snapshot");
export const brewCached = () => call<BrewView>("brew_cached");
export const brewCheckUpdates = () => call<BrewView>("brew_check_updates");
export const brewSearch = (query: string) => call<BrewSearchHit[]>("brew_search", { query });
export const brewInstall = (kind: string, name: string, prompt: string) => call<BrewView>("brew_install", { kind, name, prompt });
export const brewUpgrade = (kind: string, name: string, prompt: string) => call<BrewView>("brew_upgrade", { kind, name, prompt });
export const brewUpgradeAll = (prompt: string) => call<BrewView>("brew_upgrade_all", { prompt });
export const brewUninstall = (kind: string, name: string, prompt: string) => call<BrewView>("brew_uninstall", { kind, name, prompt });
export const brewPin = (kind: string, name: string, pinned: boolean) => call<BrewView>("brew_pin", { kind, name, pinned });
export const brewOpen = (kind: string, name: string) => call<void>("brew_open", { kind, name });
