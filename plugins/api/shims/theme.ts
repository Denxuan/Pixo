import { externals } from "./externals";

export const isDarkTheme = ((...args: unknown[]) => (externals().isDarkTheme as (...inner: unknown[]) => unknown)(...args)) as typeof import("@/utils/theme").isDarkTheme;
export const inkFrameStyle = ((...args: unknown[]) => (externals().inkFrameStyle as (...inner: unknown[]) => unknown)(...args)) as typeof import("@/utils/theme").inkFrameStyle;
