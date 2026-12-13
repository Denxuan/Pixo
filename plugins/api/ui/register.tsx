import css from "virtual:uno.css?inline";
import en from "@plugins/api/ui/lang/en.json";
import zhCN from "@plugins/api/ui/lang/zh-CN.json";
import { setApiCaller } from "@plugins/api/ui/api";
import ApiPage, { ApiExport, ApiPlace } from "@plugins/api/ui/pages/Api";

type HostI18n = {
  addResourceBundle: (language: string, namespace: string, resources: object, deep?: boolean, overwrite?: boolean) => void;
};

export type ApiUiHost = {
  call: <T = unknown>(command: string, payload?: unknown) => Promise<T>;
  i18n: HostI18n;
};

export function register(host: ApiUiHost) {
  if (typeof document !== "undefined" && !document.querySelector("style[data-pixo-api]")) {
    const style = document.createElement("style");
    style.dataset.pixoApi = "";
    style.textContent = css;
    document.head.appendChild(style);
  }
  setApiCaller((command, payload) => host.call(command, payload));
  host.i18n.addResourceBundle("zh-CN", "translation", zhCN, true, true);
  host.i18n.addResourceBundle("en", "translation", en, true, true);
  return { Page: ApiPage, place: ApiPlace, export: ApiExport };
}
