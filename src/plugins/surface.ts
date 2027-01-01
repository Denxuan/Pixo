import * as sdk from "@pixo/plugin-sdk";
import * as React from "react";
import * as JsxRuntime from "react/jsx-runtime";
import * as Antd from "antd";
import * as Icons from "@ant-design/icons";
import type { ComponentType } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";

import { createPluginScope } from "@/plugins/lifecycle";
import { type PluginLifecycle, pluginCall, pluginUiSource, type InstalledPlugin, type PluginUiHost } from "@/api/plugins";
import type { DataProfile } from "@/api/system";
import Page from "@/components/Page";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import ToolState, { StatusDot } from "@/components/ToolState";
import { useSettingsStore } from "@/stores/settings";
import { inkFrameStyle, isDarkTheme } from "@/utils/theme";

export type PluginDataSlot = {
  profile: DataProfile | null;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
};

export type PluginTranslate = (key: string, options?: Record<string, unknown>) => string;

export type PluginSurface = {
  id: string;
  order: number;
  Page?: ComponentType;
  place?: ComponentType<PluginDataSlot>;
  export?: ComponentType<PluginDataSlot>;
  session?: ComponentType;
  capability?: ComponentType<{ desktop: boolean }>;
  activity?: (profile: DataProfile | null, t: TFunction) => string | Promise<string>;
};

export type SurfaceResult = {
  status: "missing" | "failed" | "ready";
  surface?: PluginSurface;
};

const loaded = new Map<string, { revision?: number; scope: Scope; promise: Promise<SurfaceResult> }>();

export function invalidatePluginSurfaces(id?: string) {
  if (!id) {
    for (const key of loaded.keys()) invalidatePluginSurfaces(key);
    return;
  }
  void loaded.get(id)?.scope.dispose();
  loaded.delete(id);
  if (typeof document !== "undefined" && PLUGIN_ID.test(id)) {
    document.querySelector(`style[data-pixo-${id}]`)?.remove();
  }
}

const QUALIFIED_EVENT = /^[a-z][a-z0-9-]{0,31}:\/\/[a-z][a-z0-9_]{0,63}$/;
const LOCAL_EVENT = /^[a-z][a-z0-9_]{0,63}$/;
const PLUGIN_ID = /^[a-z][a-z0-9-]{0,31}$/;

export function pluginListenName(pluginId: string, event: string): string | null {
  if (QUALIFIED_EVENT.test(event)) return event;
  if (!PLUGIN_ID.test(pluginId) || !LOCAL_EVENT.test(event)) return null;
  return `${pluginId}://${event}`;
}

function hostListen(pluginId: string, event: string, handler: (payload: unknown) => void) {
  const name = pluginListenName(pluginId, event);
  if (!name) return Promise.reject(new Error("invalid event"));
  return listen(name, (message) => handler(message.payload));
}

export function installPluginExternals(plugin: Pick<InstalledPlugin, "id">) {
  // Older packages refer to these two as free globals.
  const compat = globalThis as { RightOutlined?: unknown; Navigate?: unknown };
  compat.RightOutlined = Icons.RightOutlined;
  compat.Navigate = Navigate;
  (globalThis as { __PIXO_EXTERNALS__?: object }).__PIXO_EXTERNALS__ = {
    sdk,
    react: React,
    jsx: JsxRuntime,
    antd: Antd,
    icons: Icons,
    useTranslation,
    useLocation,
    Page,
    ToolState,
    StatusDot,
    SettingGroup,
    SettingRow,
    invoke,
    useNavigate,
    useSettingsStore,
    isDarkTheme,
    inkFrameStyle,
    listen: (event: string, handler: (payload: unknown) => void) => hostListen(plugin.id, event, handler),
    openUrl: (target: string) => openUrl(target),
    revealItemInDir: (target: string) => revealItemInDir(target),
  };
}

export function readSurface(plugin: Pick<InstalledPlugin, "id" | "order">, rendered: unknown): PluginSurface {
  const record = rendered && typeof rendered === "object" ? rendered as Record<string, unknown> : {};
  const activity = record.activity;
  return {
    id: plugin.id,
    order: plugin.order,
    Page: asComponent(record.Page),
    place: asComponent(record.place),
    export: asComponent(record.export),
    session: asComponent(record.session),
    capability: asComponent(record.capability),
    activity: typeof activity === "function" ? activity as PluginSurface["activity"] : undefined,
  };
}

type Environment = { navigate: (path: string) => void; i18n: PluginUiHost["i18n"]; t: PluginTranslate };
type Scope = ReturnType<typeof createPluginScope>;
type Candidate = { id: string; scope: Scope; surface: PluginSurface; commit: () => void };
const candidates = new Map<number, Candidate>();
const preparing = new Map<number, Scope>();

export function discardCandidate(revision: number) {
  void preparing.get(revision)?.dispose();
  preparing.delete(revision);
  const candidate = candidates.get(revision);
  candidates.delete(revision);
  void candidate?.scope.dispose();
}

export async function prepareCandidate(id: string, revision: number, source: string, env: Environment) {
  const scope = createPluginScope();
  preparing.set(revision, scope);
  try {
    const candidate = await registerSource(id, source, env, scope);
    if (scope.disposed) throw new Error("stale");
    candidates.set(revision, candidate);
  } catch (error) {
    await scope.dispose();
    throw error;
  } finally {
    preparing.delete(revision);
  }
}

export function loadPluginSurface(plugin: InstalledPlugin, env: Environment): Promise<SurfaceResult> {
  const cached = loaded.get(plugin.id);
  if (cached && cached.revision === plugin.workspaceRevision) return cached.promise;
  if (cached) invalidatePluginSurfaces(plugin.id);
  const revision = plugin.workspaceRevision;
  const candidate = revision ? candidates.get(revision) : undefined;
  const staged = candidate?.id === plugin.id ? candidate : undefined;
  if (staged && revision) candidates.delete(revision);
  const scope = staged?.scope ?? createPluginScope();
  const promise = (async (): Promise<SurfaceResult> => {
    try {
      const source = staged ? null : await pluginUiSource(plugin.id);
      if (!staged && !source) return { status: "missing" };
      const item = staged ?? await registerSource(plugin.id, source ?? "", env, scope);
      if (scope.disposed) return { status: "failed" };
      item.commit();
      return { status: "ready", surface: { ...item.surface, order: plugin.order } };
    } catch (error) {
      await scope.dispose();
      console.error("Plugin UI failed", plugin.id, error);
      return { status: "failed" };
    }
  })();
  loaded.set(plugin.id, { revision, promise, scope });
  return promise;
}

async function registerSource(id: string, source: string, env: Environment, scope: Scope): Promise<Candidate> {
  const deferred: Array<() => void> = [];
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  try {
    installPluginExternals({ id });
    const mod = await import(/* @vite-ignore */ url) as { register?: (host: PluginUiHost) => unknown };
    if (scope.disposed || typeof mod.register !== "function") throw new Error("invalid_register");
    let committed = false;
    const onCommit = (apply: () => void) => {
      if (scope.disposed) return;
      if (committed) apply();
      else deferred.push(apply);
    };
    const host: PluginUiHost = {
      React,
      call: (command, payload) => pluginCall(id, command, payload),
      listen: async (event, handler) => scope.track(await hostListen(id, event, payload => {
        if (committed && !scope.disposed) handler(payload);
      })),
      onDispose: scope.track,
      onCommit,
      addStyle: css => onCommit(() => {
        const style = document.createElement("style");
        style.dataset.pixoPlugin = id;
        style.textContent = css;
        document.head.appendChild(style);
        scope.track(() => style.remove());
      }),
      t: env.t,
      navigate: env.navigate,
      i18n: { addResourceBundle: (...args) => onCommit(() => env.i18n.addResourceBundle(...args)) },
    };
    const result = await mod.register(host);
    const surface = readSurface({ id, order: 0 }, result);
    const lifecycle = result as PluginLifecycle | undefined;
    if (lifecycle?.dispose) scope.track(() => lifecycle.dispose?.());
    if (!(surface.Page || surface.place || surface.export || surface.session || surface.capability || surface.activity)) {
      throw new Error("empty_surface");
    }
    if (scope.disposed) throw new Error("stale");
    if (lifecycle?.deactivate) scope.track(() => lifecycle.deactivate?.());
    await lifecycle?.activate?.();
    return { id, scope, surface, commit() {
      committed = true;
      for (const apply of deferred.splice(0)) apply();
    } };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function asComponent<T>(value: unknown): ComponentType<T> | undefined {
  return typeof value === "function" ? value as ComponentType<T> : undefined;
}
