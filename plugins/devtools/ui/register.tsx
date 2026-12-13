import css from "virtual:uno.css?inline";
import en from "@plugins/devtools/ui/lang/en.json";
import zhCN from "@plugins/devtools/ui/lang/zh-CN.json";
import { setDevtoolsCaller } from "@plugins/devtools/ui/api";
import DevtoolsPage from "@plugins/devtools/ui/pages/Devtools";

type HostI18n = {
  addResourceBundle: (language: string, namespace: string, resources: object, deep?: boolean, overwrite?: boolean) => void;
};

export type DevtoolsUiHost = {
  call: <T = unknown>(command: string, payload?: unknown) => Promise<T>;
  i18n: HostI18n;
};

export function register(host: DevtoolsUiHost) {
  if (typeof document !== "undefined" && !document.querySelector("style[data-pixo-devtools]")) {
    const style = document.createElement("style");
    style.dataset.pixoDevtools = "";
    style.textContent = css;
    document.head.appendChild(style);
  }
  setDevtoolsCaller((command, payload) => host.call(command, payload));
  host.i18n.addResourceBundle("zh-CN", "translation", zhCN, true, true);
  host.i18n.addResourceBundle("en", "translation", en, true, true);
  return { Page: DevtoolsPage };
}
