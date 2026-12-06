import { externals } from "./externals";

export const useSshAppearanceStore = ((...args: unknown[]) => (externals().useSshAppearanceStore as (...inner: unknown[]) => unknown)(...args)) as typeof import("@/stores/sshAppearance").useSshAppearanceStore;
