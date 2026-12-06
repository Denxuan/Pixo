import { createElement, type ReactNode } from "react";

import { externals } from "./externals";

export function StatusDot(props: { tone: "ok" | "warn" | "off" | "busy"; label: string }) {
  return createElement(externals().StatusDot, props);
}

export default function ToolState(props: { description: string; action?: ReactNode; loading?: boolean }) {
  return createElement(externals().ToolState, props);
}
