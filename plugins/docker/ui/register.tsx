import type { PluginUiHost } from "@pixo/plugin-sdk";
import css from "virtual:uno.css?inline";
import en from "@plugins/docker/ui/lang/en.json";
import zhCN from "@plugins/docker/ui/lang/zh-CN.json";
import { setDockerCaller } from "@plugins/docker/ui/api";
import { DockerExport, DockerPlace, dockerActivity } from "@plugins/docker/ui/DataSection";
import DockerPage from "@plugins/docker/ui/pages/Docker";
import { DockerSession } from "@plugins/docker/ui/session";


export type DockerUiHost = PluginUiHost;

export function register(host: PluginUiHost) {
  host.addStyle(css);
  setDockerCaller((command, payload) => host.call(command, payload));
  host.i18n.addResourceBundle("zh-CN", "translation", zhCN, true, true);
  host.i18n.addResourceBundle("en", "translation", en, true, true);
  return { Page: DockerPage, place: DockerPlace, export: DockerExport, session: DockerSession, activity: dockerActivity };
}
