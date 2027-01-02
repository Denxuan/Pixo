import type { PluginUiHost } from "@pixo/plugin-sdk";
import { startSchedule } from "@plugins/sdk/ui/schedule";
import css from "virtual:uno.css?inline";
import zh from "@plugins/sdk/ui/lang/zh-CN.json";
import en from "@plugins/sdk/ui/lang/en.json";
import Manager from "@plugins/sdk/ui/Manager";

export function register(host: PluginUiHost) {
  host.addStyle(css);
  host.i18n.addResourceBundle("zh-CN", "translation", zh, true, true);
  host.i18n.addResourceBundle("en", "translation", en, true, true);
  return {
    Page: () => <Manager call={host.call} />,
    activate() {
      host.onCommit(() => host.onDispose(startSchedule(host.call, host.t, host.navigate)));
    },
  };
}
