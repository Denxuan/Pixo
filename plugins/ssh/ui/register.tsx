import css from "virtual:uno.css?inline";
import en from "./lang/en.json";
import zhCN from "./lang/zh-CN.json";
import SshPage from "./pages/Ssh";
import { SshCapability, SshExport, SshPlace, SshSession, sshActivity } from "./settings";

type HostI18n = {
  addResourceBundle: (language: string, namespace: string, resources: object, deep?: boolean, overwrite?: boolean) => void;
};

export function register(host?: { i18n?: HostI18n }) {
  if (typeof document !== "undefined" && !document.querySelector("style[data-pixo-ssh]")) {
    const style = document.createElement("style");
    style.dataset.pixoSsh = "";
    style.textContent = css;
    document.head.appendChild(style);
  }
  host?.i18n?.addResourceBundle("zh-CN", "translation", zhCN, true, true);
  host?.i18n?.addResourceBundle("en", "translation", en, true, true);
  return {
    Page: SshPage,
    place: SshPlace,
    export: SshExport,
    session: SshSession,
    capability: SshCapability,
    activity: sshActivity,
  };
}
