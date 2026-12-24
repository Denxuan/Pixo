import css from "virtual:uno.css?inline";
import en from "@plugins/docker/ui/lang/en.json";
import zhCN from "@plugins/docker/ui/lang/zh-CN.json";
import { setDockerCaller } from "@plugins/docker/ui/api";
import { DockerExport, DockerPlace, dockerActivity } from "@plugins/docker/ui/DataSection";
import DockerPage from "@plugins/docker/ui/pages/Docker";
import { DockerSession } from "@plugins/docker/ui/session";

type HostI18n = {
  addResourceBundle: (language: string, namespace: string, resources: object, deep?: boolean, overwrite?: boolean) => void;
};

export type DockerUiHost = {
  call: <T = unknown>(command: string, payload?: unknown) => Promise<T>;
  i18n: HostI18n;
};

export function register(host: DockerUiHost) {
  if (typeof document !== "undefined" && !document.querySelector("style[data-pixo-docker]")) {
    const style = document.createElement("style");
    style.dataset.pixoDocker = "";
    style.textContent = css;
    document.head.appendChild(style);
  }
  setDockerCaller((command, payload) => host.call(command, payload));
  host.i18n.addResourceBundle("zh-CN", "translation", zhCN, true, true);
  host.i18n.addResourceBundle("en", "translation", en, true, true);
  return { Page: DockerPage, place: DockerPlace, export: DockerExport, session: DockerSession, activity: dockerActivity };
}
