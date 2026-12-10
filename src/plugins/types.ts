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
