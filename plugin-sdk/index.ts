// Public API shared by the desktop host, TypeScript and plugin tests.
export { default as Page } from "@/components/Page";
export { default as ToolState, StatusDot } from "@/components/ToolState";
export { default as PaneGrip, usePaneWidth } from "@/components/PaneGrip";
export { default as WorkspaceMenu } from "@/components/WorkspaceMenu";
export { SettingGroup, SettingRow } from "@/components/SettingGroup";
export { useHostOs } from "@/hooks/useHostOs";
export { useSettingsStore } from "@/plugins/settings";
export { isDesktop } from "@/utils/desktop";
export { inkFrameStyle, isDarkTheme } from "@/utils/theme";
export { eventMatchesShortcut, formatShortcut, isApplePlatform } from "@/utils/shortcut";
export { clipboardIgnoreNext } from "@/api/clipboard";
export { confirmToolChange, type ToolToggleCopy } from "@/utils/toolToggle";
export type { PixoPlugin } from "@/plugins/types";
export type { PluginUiHost, PluginLifecycle } from "@/api/plugins";
export type { PluginTask, TaskOptions } from "@/plugins/tasks";
