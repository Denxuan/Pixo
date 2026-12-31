import { invoke } from "@tauri-apps/api/core";

import { isDesktop } from "@/utils/desktop";

export const getAutostart = () => invoke<boolean>("system_autostart_enabled");
export const setAutostart = (enabled: boolean) => invoke<void>("system_set_autostart", { enabled });
export const setBackground = (enabled: boolean) => invoke<void>("system_set_background", { enabled });
export const setTrayIcon = (icon: string) => invoke<void>("clipboard_set_tray_icon", { icon });

export type UpdateStatus = {
  latest: string;
  url: string;
  updateAvailable: boolean;
};

export const checkForUpdate = () => invoke<UpdateStatus>("system_check_update");
export type InstallUpdate = { restarting: boolean };
export type UpdateProgress = { received: number; total: number | null };
export const installUpdate = () => invoke<InstallUpdate>("system_install_update");
export const logPath = () => invoke<string>("system_log_path");
export const logTail = () => invoke<string>("system_log_tail");
export const revealLog = () => invoke<void>("system_reveal_log");
export const systemHostOs = () => invoke<string>("system_host_os");
export type WindowMaterial = "liquidGlass" | "sidebar" | "mica" | "opaque";
export const systemWindowMaterial = () => invoke<WindowMaterial>("system_window_material");
export const setReducedTransparency = (enabled: boolean) => invoke<WindowMaterial>("system_set_reduced_transparency", { enabled });

export type ToolData = {
  id: string;
  dbPath: string;
  linkCount: number;
};

export type DataProfile = {
  appDataDir: string;
  clipboardDb: string;
  screenshotLibrary: string;
  screenshotSaveDir: string;
  tools: ToolData[];
  recording: boolean;
};

export function dataProfile() {
  if (!isDesktop()) return Promise.reject(new Error("desktop_only"));
  return invoke<DataProfile>("system_data_profile");
}

export function exportBundle(kind: "hosts" | "endpoints", title: string) {
  if (!isDesktop()) return Promise.resolve(false);
  return invoke<boolean>("system_export_bundle", { kind, title });
}

export type BundleReport = {
  imported: number;
  skipped: number;
  unmatched: number;
  dropped: number;
};

export function importBundle(kind: "hosts" | "endpoints", title: string) {
  if (!isDesktop()) return Promise.resolve(null);
  return invoke<BundleReport | null>("system_import_bundle", { kind, title });
}
export const setAppIcon = (dark: boolean) => invoke<void>("set_app_icon", { dark });
