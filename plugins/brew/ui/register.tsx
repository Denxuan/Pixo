import css from "virtual:uno.css?inline";
import en from "@plugins/brew/ui/lang/en.json";
import zhCN from "@plugins/brew/ui/lang/zh-CN.json";
import { setBrewCaller } from "@plugins/brew/ui/api";
import BrewPage from "@plugins/brew/ui/pages/Brew";

type HostI18n = {
  addResourceBundle: (language: string, namespace: string, resources: object, deep?: boolean, overwrite?: boolean) => void;
};

export type BrewUiHost = {
  call: <T = unknown>(command: string, payload?: unknown) => Promise<T>;
  i18n: HostI18n;
};

export function register(host: BrewUiHost) {
  if (typeof document !== "undefined" && !document.querySelector("style[data-pixo-brew]")) {
    const style = document.createElement("style");
    style.dataset.pixoBrew = "";
    style.textContent = css;
    document.head.appendChild(style);
  }
  setBrewCaller((command, payload) => host.call(command, payload));
  host.i18n.addResourceBundle("zh-CN", "translation", zhCN, true, true);
  host.i18n.addResourceBundle("en", "translation", en, true, true);
  return { Page: BrewPage };
}
