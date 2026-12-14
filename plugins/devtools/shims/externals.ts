export type PixoExternals = {
  react: typeof import("react");
  jsx: typeof import("react/jsx-runtime");
  antd: typeof import("antd");
  icons: typeof import("@ant-design/icons");
  useTranslation: typeof import("react-i18next").useTranslation;
  useLocation: typeof import("react-router").useLocation;
  Page: typeof import("@/components/Page").default;
  ToolState: typeof import("@/components/ToolState").default;
  listen: (event: string, handler: (payload: unknown) => void) => Promise<() => void>;
};

export function externals(): PixoExternals {
  const value = (globalThis as { __PIXO_EXTERNALS__?: PixoExternals }).__PIXO_EXTERNALS__;
  if (!value) throw new Error("missing host");
  return value;
}
