export type PixoExternals = {
  react: typeof import("react");
  jsx: typeof import("react/jsx-runtime");
  antd: typeof import("antd");
  icons: typeof import("@ant-design/icons");
  useTranslation: typeof import("react-i18next").useTranslation;
  useLocation: typeof import("react-router").useLocation;
  useNavigate: typeof import("react-router").useNavigate;
  Page: typeof import("@pixo/plugin-sdk").Page;
  ToolState: typeof import("@pixo/plugin-sdk").ToolState;
  SettingGroup: typeof import("@pixo/plugin-sdk").SettingGroup;
  SettingRow: typeof import("@pixo/plugin-sdk").SettingRow;
  useSettingsStore: typeof import("@pixo/plugin-sdk").useSettingsStore;
  useSshAppearanceStore: typeof import("@plugins/ssh/ui/lib/sshAppearanceStore").useSshAppearanceStore;
};

export function externals(): PixoExternals {
  const value = (globalThis as { __PIXO_EXTERNALS__?: PixoExternals }).__PIXO_EXTERNALS__;
  if (!value) throw new Error("missing host");
  return value;
}
