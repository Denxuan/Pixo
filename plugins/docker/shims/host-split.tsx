import { createElement, type ReactNode } from "react";

import { externals } from "./externals";

export default function HostSplit(props: { start: ReactNode; end: ReactNode; storageKey?: string; labelKey?: string }) {
  return createElement(externals().HostSplit, props);
}
