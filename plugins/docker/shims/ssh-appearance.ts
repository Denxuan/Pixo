import { externals } from "./externals";

export const resolvePalette = ((...args: unknown[]) => (externals().resolvePalette as (...inner: unknown[]) => unknown)(...args)) as typeof import("@/utils/sshAppearance").resolvePalette;
export const toTerminalTheme = ((...args: unknown[]) => (externals().toTerminalTheme as (...inner: unknown[]) => unknown)(...args)) as typeof import("@/utils/sshAppearance").toTerminalTheme;
export const terminalFontFamily = ((...args: unknown[]) => (externals().terminalFontFamily as (...inner: unknown[]) => unknown)(...args)) as typeof import("@/utils/sshAppearance").terminalFontFamily;
