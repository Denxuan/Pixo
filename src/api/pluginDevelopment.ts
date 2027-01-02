import { invoke } from "@tauri-apps/api/core";

export type DevelopmentRow = {
  id: string;
  revision: number;
  paused: boolean;
  state: "building" | "checking" | "failed" | "ready";
  version?: string;
  duration: number;
  loaded?: number;
  log?: string;
  error?: string;
};

export function development<T = void>(action: string, id = "", revision = 0) {
  return invoke<T>("plugin_development", { action, id, revision });
}
