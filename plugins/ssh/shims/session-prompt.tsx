import { createElement } from "react";

import { externals } from "./externals";

export default function SessionPrompt(props: Record<string, unknown>) {
  return createElement(externals().SessionPrompt, props as never);
}
