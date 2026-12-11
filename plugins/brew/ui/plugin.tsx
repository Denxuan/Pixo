import { Coffee } from "lucide-react";

import zhCN from "@plugins/brew/ui/lang/zh-CN.json";
import en from "@plugins/brew/ui/lang/en.json";
import { brewSetEnabled, brewStatus } from "@plugins/brew/ui/api";
import BrewPage from "@plugins/brew/ui/pages/Brew";
import { brewToggle } from "@plugins/brew/ui/toggle";
import type { PixoPlugin } from "@/plugins/types";

export const brewPlugin: PixoPlugin = {
  id: "brew",
  platforms: ["macos"],
  route: "/brew",
  order: 30,
  nav: { group: "more", labelKey: "zdx.label.nav.brew", icon: <Coffee className="h-4 w-4" /> },
  Page: BrewPage,
  status: () => brewStatus().catch(() => ({ enabled: false })),
  setEnabled: async (enabled) => {
    await brewSetEnabled(enabled);
  },
  enabledEvent: "brew://enabled",
  toggle: brewToggle,
  firstRun: { group: "more", titleKey: "zdx.label.intro.tool.brew", bodyKey: "zdx.text.intro.tool.brew" },
  messages: {
    "zh-CN": zhCN as PixoPlugin["messages"]["zh-CN"],
    en: en as PixoPlugin["messages"]["en"],
  },
  trayLabels: (t) => ({
    title: t("zdx.label.brew.title"),
    count: t("zdx.text.clipboard.trayBrew"),
    upgrade: t("zdx.text.clipboard.trayBrewUpgrade"),
    open: t("zdx.label.brew.trayOpen"),
    password: t("zdx.text.brew.passwordPrompt"),
    tooltip: t("zdx.text.clipboard.tooltipBrew"),
  }),
};
