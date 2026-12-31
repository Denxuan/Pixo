import { startSchedule } from "@plugins/sdk/ui/schedule";
import css from "virtual:uno.css?inline";
import zh from "@plugins/sdk/ui/lang/zh-CN.json";
import en from "@plugins/sdk/ui/lang/en.json";
import Manager from "@plugins/sdk/ui/Manager";
import type { Caller } from "@plugins/sdk/ui/model";

export function register(host: {
  call: Caller;
  t: (key: string, params?: Record<string, unknown>) => string;
  navigate: (path: string) => void;
  i18n: {
    addResourceBundle: (locale: string, namespace: string, content: object, deep: boolean, overwrite: boolean) => void;
  };
}) {
  if (typeof document !== "undefined" && !document.querySelector("style[data-pixo-sdk]")) {
    const style = document.createElement("style");
    style.dataset.pixoSdk = "";
    style.textContent = css;
    document.head.appendChild(style);
  }
  host.i18n.addResourceBundle("zh-CN", "translation", zh, true, true);
  host.i18n.addResourceBundle("en", "translation", en, true, true);
  if (typeof window !== "undefined") startSchedule(host.call, host.t, host.navigate);
  return { Page: () => <Manager call={host.call} /> };
}
