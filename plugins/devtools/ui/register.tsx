import type { PluginUiHost } from "@pixo/plugin-sdk";
import css from "virtual:uno.css?inline";
import en from "@plugins/devtools/ui/lang/en.json";
import zhCN from "@plugins/devtools/ui/lang/zh-CN.json";
import { setDevtoolsCaller } from "@plugins/devtools/ui/api";
import DevtoolsPage from "@plugins/devtools/ui/pages/Devtools";


export type DevtoolsUiHost = PluginUiHost;

export function register(host: PluginUiHost) {
  host.addStyle(css);
  setDevtoolsCaller((command, payload) => host.call(command, payload));
  host.i18n.addResourceBundle("zh-CN", "translation", zhCN, true, true);
  host.i18n.addResourceBundle("en", "translation", en, true, true);
  return { Page: DevtoolsPage };
}
