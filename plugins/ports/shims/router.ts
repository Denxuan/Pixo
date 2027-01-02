import { externals } from "./externals";

export const useLocation = ((...args: unknown[]) => (externals().useLocation as (...inner: unknown[]) => unknown)(...args)) as typeof import("react-router").useLocation;
export const useNavigate = ((...args: unknown[]) => (externals().useNavigate as (...inner: unknown[]) => unknown)(...args)) as typeof import("react-router").useNavigate;
