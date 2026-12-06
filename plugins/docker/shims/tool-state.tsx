import { createElement, type ReactNode } from "react";

import { externals } from "./externals";

export default function ToolState(props: { description: string; action?: ReactNode; loading?: boolean }) {
  return createElement(externals().ToolState, props);
}
