// Resolved by plugin builds only. Never bundle host components or a second store.
type PublicApi = typeof import("./index");
const api = (globalThis as { __PIXO_EXTERNALS__?: { sdk?: PublicApi } }).__PIXO_EXTERNALS__?.sdk;
if (!api) throw new Error("missing_plugin_sdk");
export const {
  Page, ToolState, StatusDot, PaneGrip, usePaneWidth, WorkspaceMenu, SettingGroup, SettingRow,
  useHostOs, useSettingsStore, isDesktop, inkFrameStyle, isDarkTheme, eventMatchesShortcut,
  formatShortcut, isApplePlatform, clipboardIgnoreNext, confirmToolChange,
} = api;
