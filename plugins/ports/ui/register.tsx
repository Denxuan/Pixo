import type { PluginUiHost } from "@pixo/plugin-sdk";
import css from "virtual:uno.css?inline";
import en from "@plugins/ports/ui/lang/en.json";
import zhCN from "@plugins/ports/ui/lang/zh-CN.json";
import { setPortsCaller } from "@plugins/ports/ui/api";
import PortsPage from "@plugins/ports/ui/Ports";


export type PortsUiHost = PluginUiHost;

export function register(host: PluginUiHost) {
  host.addStyle(css);
  setPortsCaller((command, payload) => host.call(command, payload));
  host.i18n.addResourceBundle("zh-CN", "translation", zhCN, true, true);
  host.i18n.addResourceBundle("en", "translation", en, true, true);
  return { Page: PortsPage };
}
