import { Container } from "lucide-react";

import zhCN from "@plugins/docker/ui/lang/zh-CN.json";
import en from "@plugins/docker/ui/lang/en.json";
import { dockerSetEnabled, dockerStatus } from "@plugins/docker/ui/api";
import { DockerDataSection, dockerActivity } from "@plugins/docker/ui/DataSection";
import DockerPage from "@plugins/docker/ui/pages/Docker";
import { dockerToggle } from "@plugins/docker/ui/toggle";
import type { PixoPlugin } from "@/plugins/types";

export const dockerPlugin: PixoPlugin = {
  id: "docker",
  platforms: ["macos", "windows", "linux"],
  route: "/docker",
  order: 20,
  nav: { group: "more", labelKey: "zdx.label.nav.docker", icon: <Container className="h-4 w-4" /> },
  Page: DockerPage,
  status: () => dockerStatus(),
  setEnabled: async (enabled) => {
    await dockerSetEnabled(enabled);
  },
  enabledEvent: "docker://enabled",
  toggle: dockerToggle,
  firstRun: { group: "more", titleKey: "zdx.label.intro.tool.docker", bodyKey: "zdx.text.intro.tool.docker" },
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
