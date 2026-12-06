import { externals } from "./externals";

const react = new Proxy({} as typeof import("react"), {
  get(_target, key) {
    return Reflect.get(externals().react, key);
  },
});

function call<K extends keyof typeof import("react")>(key: K) {
  return ((...args: unknown[]) => (externals().react[key] as (...inner: unknown[]) => unknown)(...args)) as (typeof import("react"))[K];
}

function read<K extends keyof typeof import("react")>(key: K) {
  return externals().react[key];
}

export default react;
export const Fragment = read("Fragment");
export const Children = read("Children");
export const Component = read("Component");
export const PureComponent = read("PureComponent");
export const StrictMode = read("StrictMode");
export const Suspense = read("Suspense");
export const Profiler = read("Profiler");
export const version = read("version");
export const act = call("act");
export const cache = call("cache");
export const cloneElement = call("cloneElement");
export const createContext = call("createContext");
export const createElement = call("createElement");
export const createRef = call("createRef");
export const forwardRef = call("forwardRef");
export const isValidElement = call("isValidElement");
export const lazy = call("lazy");
export const memo = call("memo");
export const startTransition = call("startTransition");
export const use = call("use");
export const useActionState = call("useActionState");
export const useCallback = call("useCallback");
export const useContext = call("useContext");
export const useDebugValue = call("useDebugValue");
export const useDeferredValue = call("useDeferredValue");
export const useEffect = call("useEffect");
export const useEffectEvent = call("useEffectEvent");
export const useId = call("useId");
export const useImperativeHandle = call("useImperativeHandle");
export const useInsertionEffect = call("useInsertionEffect");
export const useLayoutEffect = call("useLayoutEffect");
export const useMemo = call("useMemo");
export const useOptimistic = call("useOptimistic");
export const useReducer = call("useReducer");
export const useRef = call("useRef");
export const useState = call("useState");
export const useSyncExternalStore = call("useSyncExternalStore");
export const useTransition = call("useTransition");
