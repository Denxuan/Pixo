import type { PluginUiHost } from "@pixo/plugin-sdk";
import css from "virtual:uno.css?inline";
import en from "@plugins/brew/ui/lang/en.json";
import zhCN from "@plugins/brew/ui/lang/zh-CN.json";
import { setBrewCaller } from "@plugins/brew/ui/api";
import BrewPage from "@plugins/brew/ui/pages/Brew";


export type BrewUiHost = PluginUiHost;

export function register(host: PluginUiHost) {
  host.addStyle(css);
  setBrewCaller((command, payload) => host.call(command, payload));
  host.i18n.addResourceBundle("zh-CN", "translation", zhCN, true, true);
  host.i18n.addResourceBundle("en", "translation", en, true, true);
  return { Page: BrewPage };
}
