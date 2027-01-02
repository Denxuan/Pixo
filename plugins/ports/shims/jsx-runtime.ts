import { externals } from "./externals";

export const jsx = ((...args: unknown[]) => (externals().jsx.jsx as (...inner: unknown[]) => unknown)(...args)) as typeof import("react/jsx-runtime").jsx;
export const jsxs = ((...args: unknown[]) => (externals().jsx.jsxs as (...inner: unknown[]) => unknown)(...args)) as typeof import("react/jsx-runtime").jsxs;
export const Fragment = externals().jsx.Fragment;
