import { externals } from "./externals";

export const useLocation = ((...args: unknown[]) => (externals().useLocation as (...inner: unknown[]) => unknown)(...args)) as typeof import("react-router").useLocation;
