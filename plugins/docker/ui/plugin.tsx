import zhCN from "@plugins/docker/ui/lang/zh-CN.json";
import en from "@plugins/docker/ui/lang/en.json";
import { dockerSetEnabled, dockerStatus } from "@plugins/docker/ui/api";
import { DockerDataSection, dockerActivity } from "@plugins/docker/ui/DataSection";
import { dockerSearchHits } from "@plugins/docker/ui/launcher";
import DockerPage from "@plugins/docker/ui/pages/Docker";
import { dockerToggle } from "@plugins/docker/ui/toggle";
import type { PixoPlugin } from "@/plugins/types";

export const dockerPlugin: PixoPlugin = {
  id: "docker",
  platforms: ["macos", "windows", "linux"],
  route: "/docker",
  order: 20,
  nav: { group: "more", labelKey: "zdx.label.nav.docker", icon: <DockerOutlined /> },
  Page: DockerPage,
  status: () => dockerStatus(),
  setEnabled: async (enabled) => {
    await dockerSetEnabled(enabled);
  },
  enabledEvent: "docker://enabled",
  toggle: dockerToggle,
  firstRun: { group: "more", titleKey: "zdx.label.intro.tool.docker", bodyKey: "zdx.text.intro.tool.docker" },
  launcherCommands: () => [],
  search: async (query, navigate, t) => {
    const hits = await dockerSearchHits(query);
    return hits.map((hit) => ({
      key: hit.key,
      mark: hit.mark,
      group: t(hit.groupKey),
      title: hit.title,
      detail: hit.detail,
      usedAt: hit.usedAt,
      icon: <DockerOutlined />,
      run: () => navigate("/docker", { state: { hostId: hit.hostId } }),
    }));
  },
  messages: {
    "zh-CN": zhCN as PixoPlugin["messages"]["zh-CN"],
    en: en as PixoPlugin["messages"]["en"],
  },
  trayLabels: (t) => ({
    title: t("zdx.label.docker.title"),
    open: t("zdx.label.docker.trayAll"),
    empty: t("zdx.text.docker.trayEmpty"),
    tooltip: t("zdx.text.clipboard.trayDocker"),
  }),
  DataSection: DockerDataSection,
  activity: dockerActivity,
};
