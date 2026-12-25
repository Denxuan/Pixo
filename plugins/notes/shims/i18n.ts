import { externals } from "./externals";

export const useTranslation = ((...args: unknown[]) => (externals().useTranslation as (...inner: unknown[]) => unknown)(...args)) as typeof import("react-i18next").useTranslation;
