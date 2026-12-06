import { createElement } from "react";

import { externals } from "./externals";

export default function HostForm(props: Record<string, unknown>) {
  return createElement(externals().HostForm, props as never);
}
