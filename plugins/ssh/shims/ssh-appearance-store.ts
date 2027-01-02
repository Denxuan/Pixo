import { externals } from "./externals";

type AppearanceStore = typeof import("@plugins/ssh/ui/lib/sshAppearanceStore").useSshAppearanceStore;

export const useSshAppearanceStore = new Proxy((() => undefined) as unknown as AppearanceStore, {
  apply(_target, thisArg, args: unknown[]) {
    return Reflect.apply(externals().useSshAppearanceStore, thisArg, args);
  },
  get(_target, prop, receiver) {
    const value = Reflect.get(externals().useSshAppearanceStore, prop, receiver);
    return typeof value === "function" ? value.bind(externals().useSshAppearanceStore) : value;
  },
});
