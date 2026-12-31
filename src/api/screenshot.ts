import { convertFileSrc, invoke } from "@tauri-apps/api/core";

import type { CopyResult, EditorDocument, SaveResult, SessionView, ShotFile, ShotSettings, ShotStatus } from "@/types/screenshot";
import { isDesktop } from "@/utils/desktop";

export class ScreenshotRequestError extends Error {
  readonly code: string;
  readonly params: Record<string, unknown>;

  constructor(code: string, params: Record<string, unknown> = {}) {
    super(code);
    this.name = "ScreenshotRequestError";
    this.code = code;
    this.params = params;
  }
}

function assertDesktop() {
  if (!isDesktop()) throw new ScreenshotRequestError("desktop_only");
}

export function toScreenshotError(error: unknown): ScreenshotRequestError {
  if (error instanceof ScreenshotRequestError) return error;
  if (typeof error === "string") {
    try {
      return toScreenshotError(JSON.parse(error));
    } catch {
      return new ScreenshotRequestError("unknown");
    }
  }
  if (error && typeof error === "object" && "code" in error) {
    const record = error as { code?: unknown; params?: unknown };
    const params = record.params && typeof record.params === "object" ? record.params as Record<string, unknown> : {};
    return new ScreenshotRequestError(String(record.code), params);
  }
  return new ScreenshotRequestError("unknown");
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  assertDesktop();
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw toScreenshotError(error);
  }
}

function toBytes(value: unknown): Uint8Array {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value) && value.every((item) => typeof item === "number")) return Uint8Array.from(value);
  throw new ScreenshotRequestError("unknown");
}

export function screenshotStatus() {
  return call<ShotStatus>("screenshot_status");
}

export function screenshotGetSettings() {
  return call<ShotSettings>("screenshot_get_settings");
}

export function screenshotUpdateSettings(settings: ShotSettings) {
  return call<ShotSettings>("screenshot_update_settings", { settings });
}

export function screenshotSetEnabled(enabled: boolean) {
  return call<ShotSettings>("screenshot_set_enabled", { enabled });
}

export function screenshotPickSaveDir(title: string) {
  return call<string | null>("screenshot_pick_save_dir", { title });
}

export function screenshotRequestAccess() {
  return call<ShotStatus>("screenshot_request_access");
}

export function screenshotStart(hideSelf?: boolean) {
  return call<SessionView>("screenshot_start", { mode: "capture", hideSelf });
}

export function screenshotEditClipboard(id: number) {
  return call<SessionView>("screenshot_edit_clipboard", { id });
}

export function screenshotStartMode(mode: "repeat" | "capture" | "record" | "scroll" | "ocr") {
  return call<SessionView>("screenshot_start", { mode });
}

export function screenshotLibrary(query?: string, category?: string) {
  return call<ShotFile[]>("screenshot_library_list", { query, category });
}

export function screenshotLibraryFavorite(item: ShotFile) {
  return call<void>("screenshot_library_favorite", { id: item.id, path: item.path, value: !item.favorite });
}

export function screenshotLibraryDelete(items: ShotFile[], deleteFile = false) {
  return call<void>("screenshot_library_delete", { targets: items.map(({ id, path }) => [id, path]), deleteFile });
}

export function screenshotLibraryCopy(id: number) {
  return call<void>("screenshot_library_copy", { id });
}

export function screenshotLibraryEdit(id: number) {
  return call<SessionView>("screenshot_library_edit", { id });
}

export function screenshotLibraryPin(id: number) {
  return call<number>("screenshot_library_pin", { id });
}

export function screenshotLibraryRecognize(id: number) {
  return call<{ text: string }>("screenshot_library_recognize", { id });
}

export function screenshotPinClipboard(id: number) {
  return call<number>("screenshot_pin_clipboard", { id });
}

export function screenshotLibraryPath(id: number) {
  return call<string>("screenshot_library_path", { id });
}

export async function screenshotLibraryThumb(id: number) {
  return toBytes(await call<unknown>("screenshot_library_thumb", { id }));
}

export function screenshotCurrent() {
  return call<SessionView>("screenshot_current");
}

export function screenshotOverlayReady(sessionId: number) {
  return call<void>("screenshot_overlay_ready", { sessionId });
}

export async function screenshotFrame(sessionId: number, index: number) {
  return toBytes(await call<unknown>("screenshot_frame", { sessionId, index }));
}

export function screenshotEditorCommit(sessionId: number, baseVersion: number, document: EditorDocument) {
  return call<SessionView>("screenshot_editor_commit", { sessionId, baseVersion, document });
}

export function screenshotEditorUndo(sessionId: number) {
  return call<SessionView>("screenshot_editor_undo", { sessionId });
}

export function screenshotEditorRedo(sessionId: number) {
  return call<SessionView>("screenshot_editor_redo", { sessionId });
}

export function screenshotCancel(sessionId: number) {
  return call<void>("screenshot_cancel", { sessionId });
}

export function screenshotDelayCancel() {
  return call<void>("screenshot_delay_cancel");
}

export function screenshotFinish(sessionId: number) {
  return call<void>("screenshot_finish", { sessionId });
}

export type AudioDevices = {
  speakers: string[];
  microphones: string[];
};

export function screenshotRecordStart(sessionId: number, monitorIndex: number, x: number, y: number, width: number, height: number, format: "gif" | "mp4", cursor: "off" | "highlight" | "click" | "both", speaker: boolean, microphone: boolean, speakerDevice: string, microphoneDevice: string) {
  return call<void>("screenshot_record_start", { sessionId, monitorIndex, x, y, width, height, format, cursor, speaker, microphone, speakerDevice, microphoneDevice });
}

export function screenshotAudioDevices() {
  return call<AudioDevices>("screenshot_audio_devices");
}

export function screenshotCameraOpen(monitorIndex: number, x: number, y: number, width: number, height: number, deviceId: string) {
  return call<boolean>("screenshot_camera_open", { monitorIndex, x, y, width, height, deviceId });
}

export function screenshotCameraClose() {
  return call<void>("screenshot_camera_close");
}

export function screenshotRecordStop(generation?: number) {
  return call<void>("screenshot_record_stop", { generation });
}

export function screenshotRecordPause(generation?: number) {
  return call<void>("screenshot_record_pause", { generation });
}

export function screenshotRecordResume(generation?: number) {
  return call<void>("screenshot_record_resume", { generation });
}

export async function screenshotRecordPreview(generation: number, format: "gif" | "mp4") {
  if (format === "mp4") return convertFileSrc(String(generation), "pixorecord");
  const bytes = await screenshotRecordGif(generation);
  return URL.createObjectURL(new Blob([bytes.slice()], { type: "image/gif" }));
}

async function screenshotRecordGif(generation: number) {
  return toBytes(await call<unknown>("screenshot_record_preview", { generation }));
}

export function screenshotRecordHeld() {
  return call<boolean>("screenshot_record_held");
}

export function screenshotRecordMeta() {
  return call<{ bytes: number; format: string; generation: number }>("screenshot_record_meta");
}

export function screenshotRecordDownload(generation?: number) {
  return call<SaveResult>("screenshot_record_download", { generation });
}

export function screenshotRecordCopy(generation?: number) {
  return call<void>("screenshot_record_copy", { generation });
}

export function screenshotRecordClose(generation?: number) {
  return call<void>("screenshot_record_close", { generation });
}

export function screenshotRecordDiscard() {
  return call<void>("screenshot_record_discard");
}

export function screenshotRecognizeText(pngBase64: string) {
  return call<{ text: string; lines:OcrLine[] }>("screenshot_recognize_text", { pngBase64 });
}

export function screenshotCopyText(text: string) {
  return call<void>("screenshot_copy_text", { text });
}

export function screenshotScroll(sessionId: number, monitorIndex: number, x: number, y: number, width: number, height: number) {
  return call<void>("screenshot_scroll", { sessionId, monitorIndex, x, y, width, height });
}

export function screenshotScrollStop() {
  return call<void>("screenshot_scroll_stop");
}

export function screenshotScrollSetAuto(enabled: boolean) {
  return call<ShotSettings>("screenshot_scroll_set_auto", { enabled });
}

export function screenshotScrollSetSpeed(speed: number) {
  return call<void>("screenshot_scroll_set_speed", { speed });
}

export function screenshotScrollRetry(sessionId: number) {
  return call<void>("screenshot_scroll_retry", { sessionId });
}

export function screenshotScrollCopy(sessionId: number) {
  return call<CopyResult>("screenshot_scroll_copy", { sessionId });
}

export function screenshotScrollSave(sessionId: number) {
  return call<SaveResult>("screenshot_scroll_save", { sessionId });
}

export function screenshotCopy(pngBase64: string, sessionId?: number) {
  return call<CopyResult>("screenshot_copy", { pngBase64, sessionId });
}

export function screenshotSave(sessionId: number, pngBase64: string, directory?: string, note?: string) {
  return call<SaveResult>("screenshot_save", { sessionId, pngBase64, directory, note });
}

export function screenshotRevealSaved(sessionId: number) {
  return call<void>("screenshot_reveal_saved", { sessionId });
}

export function screenshotAdoptPin(sessionId: number, x: number, y: number, width: number, height: number, scaleFactor: number, cropX: number, cropY: number, pageWidth: number, pageHeight: number) {
  return call<boolean>("screenshot_adopt_pin", { sessionId, x, y, width, height, scaleFactor, cropX, cropY, pageWidth, pageHeight });
}

export function screenshotOverlayOpacity(opacity: number) {
  return call<void>("screenshot_overlay_opacity", { opacity });
}

export function screenshotReleasePin() {
  return call<void>("screenshot_release_pin");
}

export function screenshotPin(pngBase64: string, x: number, y: number, width: number, height: number, scaleFactor: number) {
  return call<number>("screenshot_pin", { pngBase64, x, y, width, height, scaleFactor });
}

export function screenshotPinReady(slot: number) {
  return call<void>("screenshot_pin_ready", { slot });
}

export async function screenshotPinImage(slot: number) {
  return toBytes(await call<unknown>("screenshot_pin_image", { slot }));
}

export function screenshotPinCopy(slot: number) {
  return call<CopyResult>("screenshot_pin_copy", { slot });
}

export function screenshotPinClose(slot: number) {
  return call<void>("screenshot_pin_close", { slot });
}

export function screenshotPinRotate(slot: number) {
  return call<void>("screenshot_pin_rotate", { slot });
}

export function screenshotPinClickThrough(slot: number, enabled: boolean) {
  return call<void>("screenshot_pin_click_through", { slot, enabled });
}

export function openScreenRecordingSettings() {
  if (!isDesktop()) return Promise.resolve();
  return invoke("permissions_open", { id: "screenRecording" });
}

export interface OcrLine { text:string; top:number; bottom:number }
export async function studioImage(id:number){
 return toBytes(await call<unknown>("screenshot_studio_image",{id}));
}
export function studioSave(pngBase64:string){return call<string>("screenshot_studio_save",{pngBase64})}
export function splitImage(height:number,id?:number,sessionId?:number){return call<number>("screenshot_split",{height,id,sessionId})}
export function trimRecording(generation:number,start:number,end:number){return call<string>("screenshot_record_trim",{generation,start,end})}
