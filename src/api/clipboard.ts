import { invoke } from "@tauri-apps/api/core";

import type {
  ClipDetail,
  ClipKind,
  ClipListPage,
  ClipboardSettings,
  ClipboardSettingsUpdate,
  ClipboardStatus,
  CopyResult,
  RevealResult,
  ClipSummary,
} from "@/types/clipboard";
import { isDesktop } from "@/utils/desktop";

export class ClipboardRequestError extends Error {
  readonly code: string;
  readonly params: Record<string, unknown>;

  constructor(code: string, params: Record<string, unknown> = {}) {
    super(code);
    this.name = "ClipboardRequestError";
    this.code = code;
    this.params = params;
  }
}

function assertDesktop() {
  if (!isDesktop()) throw new ClipboardRequestError("desktop_only");
}

export function toClipboardError(error: unknown): ClipboardRequestError {
  if (error instanceof ClipboardRequestError) return error;
  if (typeof error === "string") {
    try {
      return toClipboardError(JSON.parse(error));
    } catch {
      return new ClipboardRequestError("unknown");
    }
  }
  if (error && typeof error === "object" && "code" in error) {
    const record = error as { code?: unknown; params?: unknown };
    const params = record.params && typeof record.params === "object" ? record.params as Record<string, unknown> : {};
    return new ClipboardRequestError(String(record.code), params);
  }
  return new ClipboardRequestError("unknown");
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  assertDesktop();
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw toClipboardError(error);
  }
}

export function clipboardList(input: {
  query?: string;
  kind?: ClipKind;
  pinnedOnly?: boolean;
  cursor?: string;
  limit?: number;
}): Promise<ClipListPage> {
  return call("clipboard_list", input);
}

export function clipboardGet(id: number): Promise<ClipDetail> {
  return call("clipboard_get", { id });
}

function toBytes(value: unknown): Uint8Array {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Array.isArray(value) && value.every((item) => typeof item === "number")) {
    return Uint8Array.from(value);
  }
  throw new ClipboardRequestError("unknown");
}

export async function clipboardImage(id: number, thumb: boolean): Promise<Uint8Array> {
  return toBytes(await call<unknown>("clipboard_image", { id, thumb }));
}

export type InstalledApp = { id: string; name: string; iconPng: Uint8Array };

function readIcon(value: unknown): Uint8Array {
  if (value == null) return new Uint8Array();
  try {
    return toBytes(value);
  } catch {
    return new Uint8Array();
  }
}

export async function clipboardInstalledApps(): Promise<InstalledApp[]> {
  const value = await call<unknown>("clipboard_installed_apps");
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const record = item as { id?: unknown; name?: unknown; iconPng?: unknown };
    if (typeof record.id !== "string" || typeof record.name !== "string" || record.id.length === 0 || record.name.length === 0) return [];
    return [{ id: record.id, name: record.name, iconPng: readIcon(record.iconPng) }];
  });
}

export async function clipboardSourceIcon(source: string): Promise<{ name: string; iconPng: Uint8Array } | null> {
  const value = await call<{ name?: unknown; iconPng?: unknown } | null>("clipboard_source_icon", { source });
  if (!value || typeof value.name !== "string" || value.name.length === 0) return null;
  return { name: value.name, iconPng: toBytes(value.iconPng ?? []) };
}

export function clipboardCopy(id: number, options?: { plain?: boolean; paste?: boolean }): Promise<CopyResult> {
  return call("clipboard_copy", {
    id,
    plain: options?.plain ?? false,
    paste: options?.paste ?? false,
  });
}

export function clipboardReveal(id: number): Promise<RevealResult> {
  return call("clipboard_reveal", { id });
}

export function clipboardSetPinned(id: number, pinned: boolean): Promise<void> {
  return call("clipboard_set_pinned", { id, pinned });
}

export function clipboardDelete(ids: number[]): Promise<void> {
  return call("clipboard_delete", { ids });
}

export function clipboardClear(keepPinned: boolean): Promise<void> {
  return call("clipboard_clear", { keepPinned });
}

export function clipboardReadNow(): Promise<ClipSummary> {
  return call("clipboard_read_now");
}

export function clipboardStatus(): Promise<ClipboardStatus> {
  return call("clipboard_status");
}

export function clipboardSetPaused(paused: boolean, minutes?: number): Promise<ClipboardStatus> {
  return call("clipboard_set_paused", { paused, minutes });
}

export function clipboardSetEnabled(enabled: boolean): Promise<ClipboardStatus> {
  return call("clipboard_set_enabled", { enabled });
}

export function clipboardIgnoreNext() {
  if (!isDesktop()) return Promise.resolve();
  return invoke("clipboard_ignore_next");
}

export function clipboardGetSettings(): Promise<ClipboardSettings> {
  return call("clipboard_get_settings");
}

export function clipboardUpdateSettings(settings: ClipboardSettingsUpdate): Promise<ClipboardSettings> {
  return call("clipboard_update_settings", { settings });
}

export function clipboardSetLabel(id: number, label: string) {
  return call<void>("clipboard_set_label", { id, label });
}

export function clipboardSaveText(title: string, body: string): Promise<ClipSummary> {
  return call("clipboard_save_text", { title, body });
}

export function dismissClipboardPanel() {
  if (!isDesktop()) return;
  return invoke("clipboard_dismiss_panel");
}

export function takeClipboardMainRequest(): Promise<{ path: string; enable: boolean } | null> {
  if (!isDesktop()) return Promise.resolve(null);
  return invoke("clipboard_take_main_request");
}

export interface ClipGroup { id: number; name: string; color: number; protected: boolean; items: number[] }
export type GroupChange =
  | { action: "save"; id?: number; name: string; color: number; protected: boolean }
  | { action: "remove"; id: number }
  | { action: "toggle"; id: number; clip: number; add: boolean }
  | { action: "move"; id: number; delta: number };

export function clipboardGroups(change?: GroupChange) {
  return call<ClipGroup[]>("clipboard_groups", { change });
}

export interface QueueProgress { next: number; total: number; error: string | null }
export function clipboardQueue(ids?: number[]) {
  return call<QueueProgress>("clipboard_queue", { ids });
}

export function clipboardCopyProcessed(text:string){return call<void>("clipboard_copy_processed",{text})}
