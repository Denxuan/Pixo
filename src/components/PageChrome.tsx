import { createContext, useContext, type ReactNode } from "react";

export type PageChromeValue = {
  title: ReactNode;
  description?: ReactNode;
};

type PageChromeContextValue = {
  setChrome: (value: PageChromeValue | null) => void;
  extraHost: HTMLElement | null;
};

export const PageChromeContext = createContext<PageChromeContextValue | null>(null);
export const PageActiveContext = createContext(true);

export function usePageChrome() {
  return useContext(PageChromeContext);
}

export function usePageActive() {
  return useContext(PageActiveContext);
}
