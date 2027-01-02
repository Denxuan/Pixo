import { externals } from "./externals";

const react = new Proxy({} as typeof import("react"), {
  get(_target, key) {
    return Reflect.get(externals().react, key);
  },
});

export default react;
export const useState = ((...args: unknown[]) => (externals().react.useState as (...inner: unknown[]) => unknown)(...args)) as typeof import("react").useState;
export const useEffect = ((...args: unknown[]) => (externals().react.useEffect as (...inner: unknown[]) => unknown)(...args)) as typeof import("react").useEffect;
export const useRef = ((...args: unknown[]) => (externals().react.useRef as (...inner: unknown[]) => unknown)(...args)) as typeof import("react").useRef;
export const useLayoutEffect = ((...args: unknown[]) => (externals().react.useLayoutEffect as (...inner: unknown[]) => unknown)(...args)) as typeof import("react").useLayoutEffect;
export const useMemo = ((...args: unknown[]) => (externals().react.useMemo as (...inner: unknown[]) => unknown)(...args)) as typeof import("react").useMemo;
export const useCallback = ((...args: unknown[]) => (externals().react.useCallback as (...inner: unknown[]) => unknown)(...args)) as typeof import("react").useCallback;
export const createElement = ((...args: unknown[]) => (externals().react.createElement as (...inner: unknown[]) => unknown)(...args)) as typeof import("react").createElement;
