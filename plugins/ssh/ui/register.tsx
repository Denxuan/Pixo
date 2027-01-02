import type { PluginUiHost } from "@pixo/plugin-sdk";
import css from "virtual:uno.css?inline";
import en from "./lang/en.json";
import zhCN from "./lang/zh-CN.json";
import SshPage from "./pages/Ssh";
import { SshExport, SshPlace } from "./settings";


export function register(host: PluginUiHost) {
  host.addStyle(css);
  host?.i18n?.addResourceBundle("zh-CN", "translation", zhCN, true, true);
  host?.i18n?.addResourceBundle("en", "translation", en, true, true);
  return { Page: SshPage, place: SshPlace, export: SshExport };
}
