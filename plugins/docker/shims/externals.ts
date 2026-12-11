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
  invoke: <T>(command: string, payload?: Record<string, unknown>) => Promise<T>;
  listen: (event: string, handler: (payload: unknown) => void) => Promise<() => void>;
  openUrl: (url: string) => Promise<void>;
  revealItemInDir: (path: string) => Promise<void>;
  useSettingsStore: typeof import("@/stores/settings").useSettingsStore;
  isDarkTheme: typeof import("@/utils/theme").isDarkTheme;
  inkFrameStyle: typeof import("@/utils/theme").inkFrameStyle;
};

export function externals(): PixoExternals {
  const value = (globalThis as { __PIXO_EXTERNALS__?: PixoExternals }).__PIXO_EXTERNALS__;
  if (!value) throw new Error("missing host");
  return value;
}
