import { createElement, type ReactNode } from "react";

import { externals } from "./externals";

export function SettingGroup(props: { title?: ReactNode; children: ReactNode }) {
  return createElement(externals().SettingGroup, props);
}

export function SettingRow(props: { label: ReactNode; description?: ReactNode; stacked?: boolean; children?: ReactNode }) {
  return createElement(externals().SettingRow, props);
}
