export type PixoExternals = {
  react: typeof import("react");
  jsx: typeof import("react/jsx-runtime");
  antd: typeof import("antd");
  icons: typeof import("@ant-design/icons");
  useTranslation: typeof import("react-i18next").useTranslation;
  useLocation: typeof import("react-router").useLocation;
  useNavigate: typeof import("react-router").useNavigate;
  Page: typeof import("@/components/Page").default;
  ToolState: typeof import("@/components/ToolState").default;
  SettingGroup: typeof import("@/components/SettingGroup").SettingGroup;
  SettingRow: typeof import("@/components/SettingGroup").SettingRow;
  HostSplit: typeof import("@/components/ssh/HostSplit").default;
  HostForm: typeof import("@/components/ssh/HostForm").default;
  SessionPrompt: typeof import("@/components/ssh/SessionPrompt").default;
  SshRequestError: typeof import("@/api/ssh").SshRequestError;
  invoke: <T>(command: string, payload?: Record<string, unknown>) => Promise<T>;
  listen: (event: string, handler: (payload: unknown) => void) => Promise<() => void>;
  openUrl: (url: string) => Promise<void>;
  revealItemInDir: (path: string) => Promise<void>;
  useSettingsStore: typeof import("@/stores/settings").useSettingsStore;
  useSshAppearanceStore: typeof import("@/stores/sshAppearance").useSshAppearanceStore;
  isDarkTheme: typeof import("@/utils/theme").isDarkTheme;
  inkFrameStyle: typeof import("@/utils/theme").inkFrameStyle;
  resolvePalette: typeof import("@/utils/sshAppearance").resolvePalette;
  toTerminalTheme: typeof import("@/utils/sshAppearance").toTerminalTheme;
  terminalFontFamily: typeof import("@/utils/sshAppearance").terminalFontFamily;
  terminalBytes: typeof import("@/utils/sshMessage").terminalBytes;
};

export function externals(): PixoExternals {
  const value = (globalThis as { __PIXO_EXTERNALS__?: PixoExternals }).__PIXO_EXTERNALS__;
  if (!value) throw new Error("missing host");
  return value;
}
