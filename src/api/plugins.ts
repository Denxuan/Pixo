import type { PluginTask, TaskOptions } from "@/plugins/tasks";
import { invoke } from "@tauri-apps/api/core";

import { isDesktop } from "@/utils/desktop";

export type CatalogEntry = {
  id: string;
  version: string;
  order: number;
  name: string;
  description: string;
  permissions: string[];
  process: string[];
  categoryId: string;
  category: string;
  icon: string;
  url: string;
  sha256: string;
  verified: boolean;
  isolated: boolean;
};

export type PluginUpdate = {
  id: string;
  current: string;
  latest: string;
};

export type InstalledPlugin = {
  id: string;
  version: string;
  order: number;
  name: string;
  description: string;
  permissions: string[];
  process: string[];
  route: string;
  navGroup: string;
  categoryId: string;
  category: string;
  icon: string;
  uiPath: string;
  workspace?: boolean;
  isolated?: boolean;
  statusCommand?: string;
  toggleCommand?: string;
  enabledEvent?: string;
  workspaceRevision?: number;
  ready: boolean;
  searchCommand?: string;
};

export type PluginUiModule = {
  register?: (host: PluginUiHost) => unknown;
};

export type PluginLifecycle = {
  activate?: () => void | Promise<void>;
  deactivate?: () => void | Promise<void>;
  dispose?: () => void | Promise<void>;
};

export type PluginUiHost = {
  onCommit: (apply: () => void) => void;
  addStyle: (css: string) => void;
  onDispose: (cleanup: () => void | Promise<void>) => void;
  React: typeof import("react");
  call: <T = unknown>(command: string, payload?: unknown, timeoutMs?: number) => Promise<T>;
  startTask: <T = unknown, P = unknown>(command: string, payload: unknown, options: TaskOptions<P>) => PluginTask<T, P>;
  closeStream: (stream: number) => Promise<boolean>;
  listen: (event: string, handler: (payload: unknown) => void) => Promise<() => void>;
  t: (key: string, options?: Record<string, unknown>) => string;
  navigate: (path: string) => void;
  i18n: {
    addResourceBundle: (language: string, namespace: string, resources: object, deep?: boolean, overwrite?: boolean) => void;
  };
};

let installedRequest: { language: string; promise: Promise<InstalledPlugin[]> } | null = null;
let updateRequest = 0;
const updateListeners = new Set<(updates: PluginUpdate[]) => void>();

export function subscribePluginUpdates(listener: (updates: PluginUpdate[]) => void) {
  updateListeners.add(listener);
  return () => {
    updateListeners.delete(listener);
  };
}

function emitPluginUpdates(updates: PluginUpdate[]) {
  for (const listener of updateListeners) listener(updates);
}

export function invalidatePluginInstalled() {
  installedRequest = null;
}

export function pluginCatalog(language: string) {
  if (!isDesktop()) return Promise.resolve([] as CatalogEntry[]);
  return invoke<CatalogEntry[]>("plugin_catalog", { language });
}

export function pluginRefreshCatalog() {
  if (!isDesktop()) return Promise.resolve();
  return invoke<void>("plugin_refresh_catalog");
}

export function pluginUpdates(language: string) {
  if (!isDesktop()) return Promise.resolve([] as PluginUpdate[]);
  const current = ++updateRequest;
  return invoke<PluginUpdate[]>("plugin_updates", { language }).then((items) => {
    if (current === updateRequest) emitPluginUpdates(items);
    return items;
  }, (error: unknown) => {
    if (current === updateRequest) emitPluginUpdates([]);
    throw error;
  });
}

export function pluginInstalled(language: string) {
  if (!isDesktop()) return Promise.resolve([] as InstalledPlugin[]);
  if (installedRequest?.language === language) return installedRequest.promise;
  const promise = invoke<InstalledPlugin[]>("plugin_installed", { language }).catch((error: unknown) => {
    if (installedRequest?.promise === promise) installedRequest = null;
    throw error;
  });
  installedRequest = { language, promise };
  return promise;
}

export function pluginCall<T>(id: string, command: string, payload?: unknown, timeoutMs?: number) {
  return invoke<T>("plugin_call", { id, command, payload: payload ?? null, timeoutMs });
}

export function pluginUiSource(id: string, isolated = false) {
  return invoke<string | null>("plugin_ui", { id, isolated });
}

export function pluginInstall(entry: CatalogEntry, language: string) {
  const { id, version, permissions, process, sha256, verified } = entry;
  return invoke<InstalledPlugin>("plugin_install", {
    id, language, approval: { version, permissions, process, sha256, verified },
  });
}

export function pluginRemove(id: string, deleteData = false) {
  return invoke<void>("plugin_remove", { id, deleteData });
}
