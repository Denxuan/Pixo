import * as React from "react";
import * as JsxRuntime from "react/jsx-runtime";
import * as Antd from "antd";
import * as Icons from "@ant-design/icons";
import type { ComponentType } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";

import { pluginCall, pluginUiSource, type InstalledPlugin, type PluginUiHost } from "@/api/plugins";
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
  activity?: (profile: DataProfile | null, t: PluginTranslate) => string | Promise<string>;
};

export type SurfaceResult = {
  status: "missing" | "failed" | "ready";
  surface?: PluginSurface;
};

const loaded = new Map<string, Promise<SurfaceResult>>();

export function invalidatePluginSurfaces() {
  loaded.clear();
}

export function installPluginExternals(plugin: InstalledPlugin) {
  // Older packages refer to these two as free globals.
  const compat = globalThis as { RightOutlined?: unknown; Navigate?: unknown };
  compat.RightOutlined = Icons.RightOutlined;
  compat.Navigate = Navigate;
  (globalThis as { __PIXO_EXTERNALS__?: object }).__PIXO_EXTERNALS__ = {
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
    listen: (event: string, handler: (payload: unknown) => void) => listen(`${plugin.id}://${event}`, (message) => handler(message.payload)),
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

export function loadPluginSurface(
  plugin: InstalledPlugin,
  env: { navigate: (path: string) => void; i18n: PluginUiHost["i18n"]; t: PluginTranslate },
): Promise<SurfaceResult> {
  const cached = loaded.get(plugin.id);
  if (cached) {
    installPluginExternals(plugin);
    return cached;
  }
  const promise = loadFresh(plugin, env);
  loaded.set(plugin.id, promise);
  return promise;
}

async function loadFresh(
  plugin: InstalledPlugin,
  env: { navigate: (path: string) => void; i18n: PluginUiHost["i18n"]; t: PluginTranslate },
): Promise<SurfaceResult> {
  try {
    const source = await pluginUiSource(plugin.id);
    if (!source) return { status: "missing" };
    installPluginExternals(plugin);
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    try {
      const mod = await import(/* @vite-ignore */ url) as { register?: (host: PluginUiHost) => unknown };
      if (typeof mod.register !== "function") return { status: "failed" };
      const host: PluginUiHost = {
        React,
        call: (command, payload) => pluginCall(plugin.id, command, payload),
        listen: async (event, handler) => listen(`${plugin.id}://${event}`, (message) => handler(message.payload)),
        t: env.t,
        navigate: env.navigate,
        i18n: env.i18n,
      };
      const surface = readSurface(plugin, mod.register(host));
      const contributed = surface.Page || surface.place || surface.export || surface.session || surface.capability || surface.activity;
      return contributed ? { status: "ready", surface } : { status: "failed" };
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return { status: "failed" };
  }
}

function asComponent<T>(value: unknown): ComponentType<T> | undefined {
  return typeof value === "function" ? value as ComponentType<T> : undefined;
}
