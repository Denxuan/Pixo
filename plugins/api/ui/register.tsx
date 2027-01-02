import type { PluginUiHost } from "@pixo/plugin-sdk";
import css from "virtual:uno.css?inline";
import en from "@plugins/api/ui/lang/en.json";
import zhCN from "@plugins/api/ui/lang/zh-CN.json";
import { setApiCaller } from "@plugins/api/ui/api";
import ApiPage, { ApiExport, ApiPlace } from "@plugins/api/ui/pages/Api";


export type ApiUiHost = PluginUiHost;

export function register(host: PluginUiHost) {
  host.addStyle(css);
  setApiCaller((command, payload) => host.call(command, payload), host.startTask);
  host.i18n.addResourceBundle("zh-CN", "translation", zhCN, true, true);
  host.i18n.addResourceBundle("en", "translation", en, true, true);
  return { Page: ApiPage, place: ApiPlace, export: ApiExport };
}
