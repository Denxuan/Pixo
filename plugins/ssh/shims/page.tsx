import { createElement, type ReactNode } from "react";

import { externals } from "./externals";

export default function Page(props: { title: ReactNode; description?: ReactNode; extra?: ReactNode; fill?: boolean; children?: ReactNode }) {
  return createElement(externals().Page, props);
}
