import type { ReactNode } from "react";

import type { ToolToggleCopy } from "@/utils/toolToggle";

export type PluginPlatform = "macos" | "windows" | "linux";

export type ToolData = {
  id: string;
  dbPath: string;
  linkCount: number;
};

export type PluginProfile = {
  tools: ToolData[];
} | null;

export type LauncherNavigate = (path: string, state?: object) => void;

export type PluginLauncherHit = {
  key: string;
  mark: string;
  group: string;
  title: string;
  detail: string;
  usedAt: number;
  icon: ReactNode;
  run: () => void;
};

export type PluginCommand = {
  id: string;
  titleKey: string;
  detailKey: string;
  run: () => void;
};

export type PixoPlugin = {
  id: string;
  platforms: PluginPlatform[];
  route: string;
  order: number;
  nav: { group: "daily" | "more"; labelKey: string; icon: ReactNode };
  Page: () => ReactNode;
  status: () => Promise<{ enabled: boolean }>;
  setEnabled: (enabled: boolean) => Promise<void>;
  enabledEvent: string;
  toggle: ToolToggleCopy;
  firstRun: { group: "daily" | "more"; titleKey: string; bodyKey: string };
  launcherCommands: (query: string, enabled: boolean, navigate: LauncherNavigate) => PluginCommand[];
  search: (query: string, navigate: LauncherNavigate, t: (key: string) => string) => Promise<PluginLauncherHit[]>;
  messages: { "zh-CN": Record<string, unknown>; en: Record<string, unknown> };
  trayLabels: (t: (key: string) => string) => Record<string, string>;
  DataSection?: (props: {
    slot: "place" | "export";
    profile: PluginProfile;
    onNotice: (message: string) => void;
    onError: (message: string) => void;
  }) => ReactNode;
  activity?: (profile: PluginProfile, t: (key: string, options?: Record<string, unknown>) => string) => string;
};
