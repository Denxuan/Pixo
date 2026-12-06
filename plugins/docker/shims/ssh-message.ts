import { externals } from "./externals";

export const terminalBytes = ((...args: unknown[]) => (externals().terminalBytes as (...inner: unknown[]) => unknown)(...args)) as typeof import("@/utils/sshMessage").terminalBytes;
