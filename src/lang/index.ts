import { invoke } from "@tauri-apps/api/core";

import zhCN from "./zh-CN.json";
import en from "./en.json";
import { plugins } from "@/plugins/registry";
import { useSettingsStore } from "@/stores/settings";
import { isDesktop } from "@/utils/desktop";

function mergeMessages(base: Record<string, unknown>, extra: Record<string, unknown>) {
  for (const [key, value] of Object.entries(extra)) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const current = base[key];
      const next = current && typeof current === "object" && !Array.isArray(current) ? current as Record<string, unknown> : {};
      base[key] = next;
      mergeMessages(next, value as Record<string, unknown>);
    } else {
      base[key] = value;
    }
  }
}

const zhMessages = structuredClone(zhCN) as Record<string, unknown>;
const enMessages = structuredClone(en) as Record<string, unknown>;
for (const plugin of plugins) {
  mergeMessages(zhMessages, plugin.messages["zh-CN"]);
  mergeMessages(enMessages, plugin.messages.en);
}

function pushTrayLabels() {
  if (!isDesktop()) return;
  const pluginLabels: Record<string, Record<string, string>> = {};
  for (const plugin of plugins) pluginLabels[plugin.id] = plugin.trayLabels((key) => i18n.t(key));
  void invoke("clipboard_set_tray_labels", {
    labels: {
      pause: i18n.t("zdx.label.clipboard.pause"),
      resume: i18n.t("zdx.label.clipboard.resume"),
      enable: i18n.t("zdx.label.clipboard.enable"),
      ignoreNext: i18n.t("zdx.label.clipboard.ignoreNext"),
      ignoreNextArmed: i18n.t("zdx.label.clipboard.ignoreNextArmed"),
      screenshot: i18n.t("zdx.label.screenshot.tray"),
      recordScreen: i18n.t("zdx.label.screenshot.record"),
      scroll: i18n.t("zdx.label.screenshot.scroll"),
      ocr: i18n.t("zdx.label.screenshot.ocr"),
      recentShots: i18n.t("zdx.label.clipboard.quickShots"),
      openShots: i18n.t("zdx.label.screenshot.trayAll"),
      noShots: i18n.t("zdx.text.screenshot.trayEmpty"),
      language: i18n.language,
      history: i18n.t("zdx.label.clipboard.openHistory"),
      settings: i18n.t("zdx.label.clipboard.settings"),
      quit: i18n.t("zdx.label.clipboard.quit"),
      show: i18n.t("zdx.label.clipboard.showPanel"),
      tooltipRecording: i18n.t("zdx.text.clipboard.trayRecording"),
      tooltipPaused: i18n.t("zdx.text.clipboard.trayPaused"),
      tooltipDisabled: i18n.t("zdx.text.clipboard.trayDisabled"),
      tooltipCapture: i18n.t("zdx.text.clipboard.trayCapture"),
      plugins: pluginLabels,
    },
  });
}

i18n.on("languageChanged", (language) => {
  document.documentElement.lang = language;
  pushTrayLabels();
});

void i18n.use(initReactI18next).init({
  resources: {
    "zh-CN": { translation: zhMessages },
    en: { translation: enMessages },
  },
  lng: useSettingsStore.getState().language,
  fallbackLng: "en",
  supportedLngs: ["zh-CN", "en"],
  interpolation: { escapeValue: false },
});

useSettingsStore.subscribe((state, previous) => {
  if (state.language !== previous.language) void i18n.changeLanguage(state.language);
});

export default i18n;
