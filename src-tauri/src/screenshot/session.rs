use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{SyncSender, sync_channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use super::bytes::{decode_base64, decode_rgba_png, encode_jpeg};
use super::capture::{self, CapturedMonitor};
use super::clock::local_stamp;
use super::error::ScreenshotError;
use super::frame;
use super::library::{Library, LibraryItem};
use super::model::{Editor, EditorDocument, Rect, ShotSettings};
use super::snap::{Bounds, snap_windows};
use super::windows;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub index: u32,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapInfo {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    pub id: u64,
    pub monitors: Vec<MonitorInfo>,
    pub windows: Vec<SnapInfo>,
    pub document: EditorDocument,
    pub version: u64,
    pub can_undo: bool,
    pub can_redo: bool,
    pub truncated: bool,
    pub mode: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShotStatus {
    pub platform: String,
    pub can_capture: bool,
    pub can_snap: bool,
    pub can_scroll: bool,
    pub can_ocr: bool,
    pub can_record: bool,
    pub capture_reason: Option<String>,
    pub screen_recording: bool,
    pub session: String,
    pub save_dir: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyResult {
    pub history: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub path: String,
}

struct HiddenWindow {
    label: String,
    was_visible: bool,
}

struct LiveSession {
    saved_path: Option<PathBuf>,
    id: u64,
    frames: Vec<Vec<u8>>,
    monitors: Vec<MonitorInfo>,
    windows: Vec<SnapInfo>,
    editor: Editor,
    hidden: Vec<HiddenWindow>,
    previous_app: Option<String>,
    signature: Vec<(i32, i32, u32, u32)>,
    content: Vec<(u32, u32)>,
    truncated: bool,
    mode: String,
}

struct PinImage {
    png: Vec<u8>,
}

struct Inner {
    settings: Mutex<ShotSettings>,
    session: Mutex<Option<LiveSession>>,
    pins: Mutex<[Option<PinImage>; 8]>,
    pin_ready: Mutex<[Option<SyncSender<()>>; 8]>,
    shortcut: Mutex<Option<String>>,
    record_shortcut: Mutex<Option<String>>,
    library: Mutex<Option<Library>>,
    app: AppHandle,
    next_id: AtomicU64,
    last_region: Mutex<Option<(MonitorInfo, Rect)>>,
    starting: AtomicBool,
    last_scroll: Mutex<Option<(u64, u32, f64, f64, f64, f64)>>,
}

pub struct ScreenshotState {
    inner: Arc<Inner>,
}

impl Clone for ScreenshotState {
    fn clone(&self) -> Self {
        Self {
            inner: Arc::clone(&self.inner),
        }
    }
}

pub fn initialize(app: AppHandle) -> Result<ScreenshotState, ScreenshotError> {
    let settings = load_settings(&app)?;
    let library = open_library(&app, &settings.save_dir);
    let state = ScreenshotState {
        inner: Arc::new(Inner {
            settings: Mutex::new(settings),
            session: Mutex::new(None),
            pins: Mutex::new(std::array::from_fn(|_| None)),
            pin_ready: Mutex::new(std::array::from_fn(|_| None)),
            shortcut: Mutex::new(None),
            record_shortcut: Mutex::new(None),
            library: Mutex::new(library),
            app: app.clone(),
            next_id: AtomicU64::new(1),
            last_region: Mutex::new(None),
            starting: AtomicBool::new(false),
            last_scroll: Mutex::new(None),
        }),
    };
    if let Some(cache) = cache_root(&app) {
        let _ = fs::remove_dir_all(cache.join("session"));
    }
    state.register_current();
    warm_overlays(app);
    Ok(state)
}

impl ScreenshotState {
    pub fn status(&self) -> ShotStatus {
        let settings = self.lock_settings();
        let (can_capture, reason) = capture_capability();
        ShotStatus {
            platform: capture::session_kind().into(),
            can_capture,
            can_snap: can_capture,
            can_scroll: can_capture,
            can_ocr: super::ocr::available(),
            can_record: can_capture,
            capture_reason: reason,
            screen_recording: crate::permissions::screen_recording_granted(),
            session: if self
                .inner
                .session
                .lock()
                .ok()
                .is_some_and(|slot| slot.is_some())
            {
                "live".into()
            } else {
                "idle".into()
            },
            save_dir: settings.save_dir.clone(),
        }
    }

    pub fn settings(&self) -> ShotSettings {
        self.lock_settings()
    }

    pub fn bindings(&self) -> [String; 2] {
        let settings = self.lock_settings();
        [settings.shortcut.clone(), settings.record_shortcut.clone()]
    }

    pub fn update_settings(&self, incoming: ShotSettings) -> Result<ShotSettings, ScreenshotError> {
        incoming.validate()?;
        crate::shortcut::parse_shortcut(incoming.shortcut.trim())
            .map_err(|_| ScreenshotError::new("invalid_input"))?;
        crate::shortcut::parse_shortcut(incoming.record_shortcut.trim())
            .map_err(|_| ScreenshotError::new("invalid_input"))?;
        let mut next = incoming;
        next.shortcut = next.shortcut.trim().to_string();
        next.record_shortcut = next.record_shortcut.trim().to_string();
        next.save_dir = next.save_dir.trim().to_string();
        if conflicts_with_clipboard(&self.inner.app, &next.shortcut)
            || conflicts_with_clipboard(&self.inner.app, &next.record_shortcut)
        {
            return Err(ScreenshotError::new("shortcut_conflict"));
        }
        let current = self.lock_settings();
        save_settings(&self.inner.app, &next)?;
        let active = next.enabled && !capture::is_wayland();
        if let Err(error) = self.rebind_shortcuts(&next.shortcut, &next.record_shortcut, active) {
            let _ = save_settings(&self.inner.app, &current);
            let _ = self.rebind_shortcuts(
                &current.shortcut,
                &current.record_shortcut,
                current.enabled && !capture::is_wayland(),
            );
            return Err(error);
        }
        *self
            .inner
            .settings
            .lock()
            .unwrap_or_else(|error| error.into_inner()) = next.clone();
        super::scroll::set_auto(next.scroll_auto);
        Ok(next)
    }

    pub fn set_scroll_auto(&self, enabled: bool) -> Result<ShotSettings, ScreenshotError> {
        let current = self.lock_settings();
        if current.scroll_auto == enabled {
            super::scroll::set_auto(enabled);
            return Ok(current);
        }
        let mut next = current.clone();
        next.scroll_auto = enabled;
        save_settings(&self.inner.app, &next)?;
        *self
            .inner
            .settings
            .lock()
            .unwrap_or_else(|error| error.into_inner()) = next.clone();
        super::scroll::set_auto(enabled);
        Ok(next)
    }

    pub async fn pick_save_dir(
        &self,
        parent: &WebviewWindow,
        title: &str,
    ) -> Result<Option<String>, ScreenshotError> {
        let title = title.trim();
        if title.chars().count() > 80 {
            return Err(ScreenshotError::new("invalid_input"));
        }
        let fallback = default_save_dir(&self.inner.app);
        let start = folder_dialog_start(&self.settings().save_dir, Path::new(&fallback));
        let mut picker = self.inner.app.dialog().file().set_directory(&start);
        // macOS localizes the panel from the app bundle. A custom title would
        // stay in the in-app language instead of the system language.
        #[cfg(not(target_os = "macos"))]
        if !title.is_empty() {
            picker = picker.set_title(title);
        }
        // The caller is the settings window or the capture overlay. Parenting
        // to that window keeps the panel above the fullscreen selection.
        picker = picker.set_parent(parent);
        // The folder panel is delivered to the main run loop. Waiting for it
        // on that same thread leaves the panel unable to run.
        let (tx, mut rx) = tauri::async_runtime::channel(1);
        picker.pick_folder(move |picked| {
            let _ = tx.blocking_send(picked);
        });
        let Some(picked) = rx.recv().await.flatten() else {
            return Ok(None);
        };
        let path = picked.into_path().map_err(|error| {
            eprintln!("screenshot folder: {error}");
            ScreenshotError::new("invalid_input")
        })?;
        if !path.is_dir() {
            return Err(ScreenshotError::new("invalid_input"));
        }
        Ok(Some(path.to_string_lossy().into_owned()))
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<ShotSettings, ScreenshotError> {
        let current = self.lock_settings();
        if current.enabled == enabled {
            return Ok(current);
        }
        let mut next = current.clone();
        next.enabled = enabled;
        save_settings(&self.inner.app, &next)?;
        let active = enabled && !capture::is_wayland();
        if let Err(error) = self.rebind_shortcuts(&next.shortcut, &next.record_shortcut, active) {
            let _ = save_settings(&self.inner.app, &current);
            let _ = self.rebind_shortcuts(
                &current.shortcut,
                &current.record_shortcut,
                current.enabled && !capture::is_wayland(),
            );
            return Err(error);
        }
        *self
            .inner
            .settings
            .lock()
            .unwrap_or_else(|error| error.into_inner()) = next.clone();
        if !enabled {
            if super::record::is_active() {
                super::record::stop();
            } else {
                let _ = self.cancel();
            }
        }
        let _ = self.inner.app.emit("screenshot://enabled", enabled);
        Ok(next)
    }

    pub fn request_access(&self) -> ShotStatus {
        if !crate::permissions::screen_recording_granted() {
            let _ = crate::permissions::request_screen_recording();
        }
        self.status()
    }

    pub fn start(&self, mode: &str, hide_self: bool) -> Result<SessionView, ScreenshotError> {
        if super::record::is_active() {
            return Err(ScreenshotError::new("busy"));
        }
        if !self.lock_settings().enabled {
            return Err(ScreenshotError::new("unsupported"));
        }
        if mode != "repeat"
            && mode != "capture"
            && mode != "record"
            && mode != "scroll"
            && mode != "ocr"
        {
            return Err(ScreenshotError::new("invalid_input"));
        }
        if self.inner.starting.swap(true, Ordering::SeqCst) {
            return Err(ScreenshotError::new("busy"));
        }
        let replacing = self
            .inner
            .session
            .lock()
            .ok()
            .is_some_and(|slot| slot.is_some());
        let result = self
            .wait_capture_delay(mode)
            .and_then(|()| self.start_live(hide_self, mode));
        self.inner.starting.store(false, Ordering::SeqCst);
        if result.is_ok() && !replacing {
            super::ocr::clear_pending_cancel();
        }
        result
    }

    pub fn start_record(
        &self,
        session_id: u64,
        monitor_index: u32,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        format: &str,
        cursor: &str,
        speaker: bool,
        microphone: bool,
        speaker_device: &str,
        microphone_device: &str,
    ) -> Result<(), ScreenshotError> {
        let format = super::record::RecordFormat::parse(format)
            .ok_or_else(|| ScreenshotError::new("invalid_input"))?;
        let cursor = super::record::CursorMark::parse(cursor)
            .ok_or_else(|| ScreenshotError::new("invalid_input"))?;
        let speaker = speaker && format == super::record::RecordFormat::Mp4;
        let microphone = microphone && format == super::record::RecordFormat::Mp4;
        let speaker_device = bounded_device(speaker_device, 256)?;
        let microphone_device = bounded_device(microphone_device, 256)?;
        ensure_capture_allowed()?;
        if super::record::is_active() {
            return Err(ScreenshotError::new("busy"));
        }
        if super::record::has_held() {
            return Err(ScreenshotError::with_params(
                "busy",
                serde_json::json!({ "reason": "held" }),
            ));
        }
        if !x.is_finite()
            || !y.is_finite()
            || !width.is_finite()
            || !height.is_finite()
            || x < 0.0
            || y < 0.0
            || width < 8.0
            || height < 8.0
        {
            return Err(ScreenshotError::new("invalid_input"));
        }
        let quality = self.settings();
        let save_dir = quality.save_dir.clone();
        let session = self
            .inner
            .session
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let live = session
            .as_ref()
            .filter(|session| session.id == session_id)
            .ok_or_else(|| ScreenshotError::new("cancelled"))?;
        let monitor = live
            .monitors
            .get(monitor_index as usize)
            .ok_or_else(|| ScreenshotError::new("invalid_input"))?;
        if x + width > f64::from(monitor.width) + 1.0
            || y + height > f64::from(monitor.height) + 1.0
        {
            return Err(ScreenshotError::new("invalid_input"));
        }
        let plan = super::record::RecordPlan {
            max_edge: if format == super::record::RecordFormat::Gif {
                quality.gif_edge
            } else {
                quality.record_edge
            },
            fps: if format == super::record::RecordFormat::Gif {
                quality.gif_fps
            } else {
                quality.record_fps
            },
            session_id: live.id,
            monitor_index: monitor_index as usize,
            x: x.round().max(0.0) as u32,
            y: y.round().max(0.0) as u32,
            width: width.round().max(1.0) as u32,
            height: height.round().max(1.0) as u32,
            scale: monitor.scale_factor.max(1.0),
            monitor_x: monitor.x,
            monitor_y: monitor.y,
            monitor_width: monitor.width,
            monitor_height: monitor.height,
            save_dir,
            format,
            cursor,
            speaker,
            microphone,
            speaker_device,
            microphone_device,
        };
        drop(session);
        super::record::start(self.inner.app.clone(), plan)
    }

    pub fn open_camera_preview(
        &self,
        monitor_index: u32,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        device_id: &str,
    ) -> Result<bool, ScreenshotError> {
        if !x.is_finite()
            || !y.is_finite()
            || !width.is_finite()
            || !height.is_finite()
            || x < 0.0
            || y < 0.0
            || width < 8.0
            || height < 8.0
        {
            return Err(ScreenshotError::new("invalid_input"));
        }
        let device_id = bounded_device(device_id, 512)?;
        let session = self
            .inner
            .session
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let live = session
            .as_ref()
            .ok_or_else(|| ScreenshotError::new("cancelled"))?;
        let monitor = live
            .monitors
            .get(monitor_index as usize)
            .ok_or_else(|| ScreenshotError::new("invalid_input"))?;
        let Some((left, top, side, _)) = super::record::camera_bubble(
            monitor.x,
            monitor.y,
            monitor.width,
            monitor.height,
            x,
            y,
            width,
            height,
            monitor.scale_factor,
        ) else {
            return Ok(false);
        };
        let app = self.inner.app.clone();
        drop(session);
        windows::open_camera(&app, left, top, side, &device_id)?;
        Ok(true)
    }

    pub fn current(&self) -> Result<SessionView, ScreenshotError> {
        let session = self
            .inner
            .session
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        session
            .as_ref()
            .map(LiveSession::view)
            .ok_or_else(|| ScreenshotError::new("cancelled"))
    }

    pub fn frame(&self, session_id: u64, index: u32) -> Result<Vec<u8>, ScreenshotError> {
        let session = self
            .inner
            .session
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let session = session
            .as_ref()
            .filter(|session| session.id == session_id)
            .ok_or_else(|| ScreenshotError::new("cancelled"))?;
        session
            .frames
            .get(index as usize)
            .cloned()
            .ok_or_else(|| ScreenshotError::new("capture_failed"))
    }

    pub fn scroll_capture(
        &self,
        session_id: u64,
        monitor_index: u32,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    ) -> Result<(), ScreenshotError> {
        if capture::is_wayland() {
            return Err(ScreenshotError::with_params(
                "unsupported",
                serde_json::json!({ "reason": "wayland" }),
            ));
        }
        let area = scroll_area(x, y, width, height).ok_or_else(|| {
            ScreenshotError::with_params("invalid_input", serde_json::json!({ "reason": "scroll" }))
        })?;
        let (max_height, scroll_auto) = {
            let settings = self.lock_settings();
            (settings.scroll_max_height, settings.scroll_auto)
        };
        let monitor = {
            let session = self
                .inner
                .session
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            let session = session
                .as_ref()
                .filter(|session| session.id == session_id)
                .ok_or_else(|| ScreenshotError::new("cancelled"))?;
            let monitor = session
                .monitors
                .get(monitor_index as usize)
                .cloned()
                .ok_or_else(|| ScreenshotError::new("invalid_input"))?;
            if area.0.saturating_add(area.2) > monitor.width
                || area.1.saturating_add(area.3) > monitor.height
            {
                return Err(ScreenshotError::with_params(
                    "invalid_input",
                    serde_json::json!({ "reason": "scroll" }),
                ));
            }
            monitor
        };
        super::scroll::clear_stop();
        super::scroll::set_auto(scroll_auto);
        *self
            .inner
            .last_scroll
            .lock()
            .unwrap_or_else(|error| error.into_inner()) =
            Some((session_id, monitor_index, x, y, width, height));
        let app = &self.inner.app;
        let generation = super::scroll::next_generation();
        let _ = app.emit(
            "screenshot://scroll-begin",
            serde_json::json!({ "sessionId": session_id, "generation": generation }),
        );
        let parked = park_scroll_hud(app, &monitor, area);
        let mut restored = ScrollRestore {
            app,
            parked,
            retain: false,
        };
        if !parked {
            return Err(ScreenshotError::new("capture_failed"));
        }
        let cursor = scroll_cursor(&monitor, area);
        let app_handle = app.clone();
        let status_handle = app.clone();
        let captured = super::scroll::capture_strip(
            monitor_index as usize,
            area.0,
            area.1,
            area.2,
            area.3,
            max_height,
            cursor,
            move |rgba, width, height| {
                let preview = super::scroll::preview_png(rgba, width, height)
                    .map(|png| super::scroll::encode_base64(&png));
                let _ = app_handle.emit(
                    "screenshot://scroll",
                    serde_json::json!({
                        "sessionId": session_id, "generation": generation,
                        "height": height,
                        "preview": preview,
                    }),
                );
            },
            move |tick| {
                let _ = status_handle.emit(
                    "screenshot://scroll-status",
                    serde_json::json!({
                        "sessionId": session_id,
                        "generation": generation,
                        "auto": tick.auto,
                        "driving": tick.driving,
                        "permission": tick.permission,
                        "inputFailed": tick.input_failed,
                        "pointerOut": tick.pointer_out,
                        "matchLost": tick.match_lost,
                        "speed": tick.speed,
                    }),
                );
            },
        );
        let captured = captured?;
        let end = captured.end;
        let strip = captured.strip;
        let encoded = frame::encode(strip.width, strip.height, &strip.rgba)?;
        let mut slot = self
            .inner
            .session
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let session = slot
            .as_mut()
            .filter(|session| session.id == session_id)
            .ok_or_else(|| ScreenshotError::new("cancelled"))?;
        let index = monitor_index as usize;
        if index >= session.frames.len() || index >= session.content.len() {
            return Err(ScreenshotError::new("capture_failed"));
        }
        session.frames[index] = encoded;
        session.content[index] = (strip.width, strip.height);
        let document = EditorDocument {
            monitor_index,
            selection: Some(Rect {
                x: 0.0,
                y: 0.0,
                w: f64::from(strip.width),
                h: f64::from(strip.height),
            }),
            marks: Vec::new(),
            watermark: None,
        };
        let widths: Vec<u32> = session.content.iter().map(|(item, _)| *item).collect();
        let heights: Vec<u32> = session.content.iter().map(|(_, item)| *item).collect();
        session.editor.reset(document, &widths, &heights)?;
        let view = session.view();
        drop(slot);
        let _ = self.inner.app.emit(
            "screenshot://editor",
            serde_json::json!({ "version": view.version }),
        );
        let (left, top, width, height) = result_frame(&monitor, strip.width, strip.height);
        if !super::windows::present_scroll_result(app, left, top, width, height) {
            return Err(ScreenshotError::new("capture_failed"));
        }
        let preview =
            super::scroll::preview_png_within(&strip.rgba, strip.width, strip.height, 1400, 1400)
                .map(|png| super::scroll::encode_base64(&png));
        let _ = app.emit(
            "screenshot://scroll-result",
            serde_json::json!({
                "sessionId": session_id, "generation": generation,
                "preview": preview,
                "width": strip.width,
                "height": strip.height,
                "reason": end.as_str(),
            }),
        );
        restored.retain = true;
        Ok(())
    }

    pub fn scroll_retry(&self, session_id: u64) -> Result<(), ScreenshotError> {
        let job = self
            .inner
            .last_scroll
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
            .ok_or_else(|| ScreenshotError::new("not_found"))?;
        if job.0 != session_id {
            return Err(ScreenshotError::new("cancelled"));
        }
        self.scroll_capture(job.0, job.1, job.2, job.3, job.4, job.5)
    }

    pub fn commit(
        &self,
        session_id: u64,
        base_version: u64,
        document: EditorDocument,
    ) -> Result<SessionView, ScreenshotError> {
        let mut slot = self
            .inner
            .session
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let session = slot
            .as_mut()
            .filter(|session| session.id == session_id)
            .ok_or_else(|| ScreenshotError::new("cancelled"))?;
        if let Some(signature) = capture::monitor_signature() {
            if signature != session.signature {
                let hidden = std::mem::take(&mut session.hidden);
                let previous = session.previous_app.take();
                *slot = None;
                drop(slot);
                self.end_overlays(hidden, previous);
                self.emit_session("cancelled", Some("display_changed"));
                return Err(ScreenshotError::with_params(
                    "capture_failed",
                    serde_json::json!({ "reason": "display_changed" }),
                ));
            }
        }
        let widths: Vec<u32> = session.content.iter().map(|(width, _)| *width).collect();
        let heights: Vec<u32> = session.content.iter().map(|(_, height)| *height).collect();
        session
            .editor
            .commit(base_version, document, &widths, &heights)?;
        let view = session.view();
        drop(slot);
        let _ = self.inner.app.emit(
            "screenshot://editor",
            serde_json::json!({ "version": view.version }),
        );
        Ok(view)
    }

    pub fn undo(&self, session_id: u64) -> Result<SessionView, ScreenshotError> {
        self.step(session_id, true)
    }

    pub fn redo(&self, session_id: u64) -> Result<SessionView, ScreenshotError> {
        self.step(session_id, false)
    }

    pub fn cancel(&self) -> Result<(), ScreenshotError> {
        self.end_session(None, true)
    }

    fn wait_capture_delay(&self, mode: &str) -> Result<(), ScreenshotError> {
        let seconds = self.lock_settings().capture_delay;
        if mode == "record" || seconds == 0 {
            return Ok(());
        }
        DELAY_CANCEL.store(false, Ordering::SeqCst);
        DELAY_ACTIVE.store(true, Ordering::SeqCst);
        let waited = self.run_capture_delay(seconds);
        windows::close_delay(&self.inner.app);
        DELAY_ACTIVE.store(false, Ordering::SeqCst);
        waited
    }

    fn run_capture_delay(&self, seconds: u8) -> Result<(), ScreenshotError> {
        windows::show_delay(&self.inner.app)?;
        // The delay page may still be loading when the window first appears.
        std::thread::sleep(Duration::from_millis(180));
        for left in (1..=seconds).rev() {
            if DELAY_CANCEL.load(Ordering::SeqCst) {
                return Err(ScreenshotError::new("cancelled"));
            }
            let _ = self
                .inner
                .app
                .emit("screenshot://delay", serde_json::json!({ "seconds": left }));
            for _ in 0..5 {
                if DELAY_CANCEL.load(Ordering::SeqCst) {
                    return Err(ScreenshotError::new("cancelled"));
                }
                std::thread::sleep(Duration::from_millis(200));
                let _ = self
                    .inner
                    .app
                    .emit("screenshot://delay", serde_json::json!({ "seconds": left }));
            }
        }
        if DELAY_CANCEL.load(Ordering::SeqCst) {
            return Err(ScreenshotError::new("cancelled"));
        }
        Ok(())
    }

    pub fn copy_png(&self, png_base64: &str) -> Result<CopyResult, ScreenshotError> {
        let history = self.write_clipboard(png_base64)?;
        Ok(CopyResult { history })
    }

    pub fn copy_frame(&self, session_id: u64) -> Result<CopyResult, ScreenshotError> {
        let png = self.frame_png(session_id)?;
        let history = self.store_png(&png)?;
        Ok(CopyResult { history })
    }

    pub fn save_frame(&self, session_id: u64) -> Result<SaveResult, ScreenshotError> {
        let png = self.frame_png(session_id)?;
        self.save_encoded(&png, None, None, true)
    }

    pub(super) fn frame_pixels(
        &self,
        session_id: u64,
    ) -> Result<(u32, u32, Vec<u8>), ScreenshotError> {
        let rgba = {
            let slot = self
                .inner
                .session
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            let session = slot
                .as_ref()
                .filter(|session| session.id == session_id)
                .ok_or_else(|| ScreenshotError::new("cancelled"))?;
            let index = session.editor.document().monitor_index as usize;
            let bytes = session
                .frames
                .get(index)
                .ok_or_else(|| ScreenshotError::new("capture_failed"))?;
            let (width, height, _) = frame::header(bytes)?;
            (width, height, bytes[16..].to_vec())
        };
        Ok(rgba)
    }
    fn frame_png(&self, session_id: u64) -> Result<Vec<u8>, ScreenshotError> {
        let rgba = self.frame_pixels(session_id)?;
        super::bytes::encode_png(rgba.0, rgba.1, &rgba.2)
    }

    pub fn check_session(&self, id: u64) -> Result<(), ScreenshotError> {
        let slot = self
            .inner
            .session
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if slot.as_ref().is_some_and(|session| session.id == id) {
            Ok(())
        } else {
            Err(ScreenshotError::new("cancelled"))
        }
    }

    pub fn reveal_saved(&self, id: u64) -> Result<(), ScreenshotError> {
        use tauri_plugin_opener::OpenerExt;
        let path = self
            .inner
            .session
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .as_ref()
            .filter(|session| session.id == id)
            .and_then(|session| session.saved_path.clone())
            .ok_or_else(|| ScreenshotError::new("not_found"))?;
        self.inner
            .app
            .opener()
            .reveal_item_in_dir(path)
            .map_err(|_| ScreenshotError::new("storage"))
    }

    pub fn save_png(
        &self,
        id: u64,
        png_base64: &str,
        directory: Option<&str>,
        note: Option<&str>,
    ) -> Result<SaveResult, ScreenshotError> {
        self.check_session(id)?;
        let bytes = decode_base64(png_base64)?;
        let result = self.save_encoded(&bytes, directory, note, false)?;
        let mut slot = self
            .inner
            .session
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if let Some(session) = slot.as_mut().filter(|session| session.id == id) {
            session.saved_path = Some(PathBuf::from(&result.path));
        }
        Ok(result)
    }

    fn save_encoded(
        &self,
        bytes: &[u8],
        directory: Option<&str>,
        note: Option<&str>,
        scrolling: bool,
    ) -> Result<SaveResult, ScreenshotError> {
        let (width, height, rgba) = decode_rgba_png(bytes)?;
        let settings = self.settings();
        let directory = resolve_save_directory(directory, &settings.save_dir)?;
        fs::create_dir_all(&directory).map_err(|error| {
            eprintln!("screenshot directory: {error}");
            ScreenshotError::new("storage")
        })?;
        let path = if settings.format == "jpeg" {
            let encoded = encode_jpeg(width, height, &rgba, settings.jpeg_quality)?;
            write_new_image(&directory, &local_stamp(), "jpg", &encoded)?
        } else {
            write_new_image(&directory, &local_stamp(), "png", bytes)?
        };
        let saved = path.to_string_lossy().into_owned();
        if scrolling {
            match self.with_library(|library| library.remember_capture(&path, note, true)) {
                Some(Ok(())) => self.notify_library(),
                _ => eprintln!("screenshot library: scroll save failed"),
            }
        } else {
            self.remember_file(&path, note);
        }
        Ok(SaveResult { path: saved })
    }

    pub fn remember_file(&self, path: &Path, text: Option<&str>) {
        let Some(saved) = self.with_library(|library| library.remember(path, text)) else {
            return;
        };
        if let Err(error) = saved {
            eprintln!("screenshot library: {}", error.code);
            return;
        }
        self.notify_library();
    }

    fn notify_library(&self) {
        let _ = self.inner.app.emit("screenshot://library", ());
    }

    pub fn favorite(&self, id: i64, path: &str, value: bool) -> Result<(), ScreenshotError> {
        self.with_library(|library| library.set_favorite(id, path, value))
            .ok_or_else(|| ScreenshotError::new("storage"))??;
        self.notify_library();
        Ok(())
    }

    pub fn library_list(&self, query: Option<&str>) -> Vec<LibraryItem> {
        self.library_filtered(query, None)
    }
    pub fn library_filtered(
        &self,
        query: Option<&str>,
        category: Option<&str>,
    ) -> Vec<LibraryItem> {
        let mut items = self
            .with_library(|library| {
                if category.is_some() {
                    library.list_filtered(query, 80, category)
                } else {
                    library.list(query, 80)
                }
            })
            .and_then(Result::ok)
            .unwrap_or_default();
        let root = PathBuf::from(&self.lock_settings().save_dir);
        for item in &mut items {
            item.can_delete_file = super::library::inside_dir(&root, Path::new(&item.path));
        }
        items
    }

    pub fn library_delete(
        &self,
        targets: &[(i64, String)],
        delete_file: bool,
    ) -> Result<(), ScreenshotError> {
        let save_dir = PathBuf::from(&self.lock_settings().save_dir);
        self.with_library(|library| library.delete(targets, delete_file, &save_dir))
            .ok_or_else(|| ScreenshotError::new("storage"))??;
        self.notify_library();
        Ok(())
    }

    pub fn library_path(&self, id: i64) -> Result<String, ScreenshotError> {
        Ok(self
            .with_library(|library| library.get(id))
            .ok_or_else(|| ScreenshotError::new("storage"))??
            .path)
    }

    pub fn studio_image(&self, id: i64) -> Result<Vec<u8>, ScreenshotError> {
        let item = self
            .with_library(|l| l.get(id))
            .ok_or_else(|| ScreenshotError::new("storage"))??;
        if item.kind != "image"
            || fs::metadata(&item.path)
                .map_err(|_| ScreenshotError::new("not_found"))?
                .len()
                > 80 * 1024 * 1024
        {
            return Err(ScreenshotError::new("invalid_input"));
        }
        let data = fs::read(item.path).map_err(|_| ScreenshotError::new("storage"))?;
        let (w, h) = super::bytes::image_size(&data)?;
        if u64::from(w) * u64::from(h) > 80_000_000 {
            return Err(ScreenshotError::new("invalid_input"));
        }
        Ok(data)
    }
    pub fn library_thumb(&self, id: i64) -> Result<Vec<u8>, ScreenshotError> {
        let item = self
            .with_library(|library| library.get(id))
            .ok_or_else(|| ScreenshotError::new("storage"))??;
        if item.kind != "image" {
            return Err(ScreenshotError::new("invalid_input"));
        }
        let encoded = fs::read(&item.path).map_err(|_| ScreenshotError::new("not_found"))?;
        super::bytes::preview_jpeg(&encoded, 360)
    }

    pub fn library_copy(&self, id: i64) -> Result<(), ScreenshotError> {
        let item = self
            .with_library(|library| library.get(id))
            .ok_or_else(|| ScreenshotError::new("storage"))??;
        let clipboard = self
            .inner
            .app
            .try_state::<crate::clipboard::ClipboardState>()
            .ok_or_else(|| ScreenshotError::new("storage"))?;
        let bytes = fs::metadata(&item.path)
            .map(|meta| meta.len())
            .map_err(|_| ScreenshotError::new("not_found"))?;
        if item.kind == "video" || bytes > 80 * 1024 * 1024 {
            return clipboard
                .copy_file_path(&item.path)
                .map_err(clipboard_error);
        }
        let encoded = fs::read(&item.path).map_err(|_| ScreenshotError::new("storage"))?;
        if encoded.starts_with(b"\x89PNG\r\n\x1a\n") {
            clipboard
                .record_produced_png(&encoded)
                .map_err(clipboard_error)?;
            return Ok(());
        }
        let image =
            image::load_from_memory(&encoded).map_err(|_| ScreenshotError::new("invalid_input"))?;
        let rgba = image.to_rgba8();
        clipboard
            .record_produced_image(rgba.width(), rgba.height(), rgba.as_raw())
            .map_err(clipboard_error)?;
        Ok(())
    }

    fn with_library<T>(&self, apply: impl FnOnce(&Library) -> T) -> Option<T> {
        let library = self
            .inner
            .library
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        library.as_ref().map(apply)
    }

    pub fn prepare_library_pin(
        &self,
        id: i64,
        monitor: Option<super::capture::MonitorLayout>,
    ) -> Result<PlacedPin, ScreenshotError> {
        let item = self
            .with_library(|library| library.get(id))
            .ok_or_else(|| ScreenshotError::new("storage"))??;
        if item.kind != "image" {
            return Err(ScreenshotError::new("invalid_input"));
        }
        let encoded = fs::read(&item.path).map_err(|_| ScreenshotError::new("not_found"))?;
        place_clipboard_image(encoded, monitor)
    }

    pub fn library_recognize(&self, id: i64) -> Result<super::ocr::OcrText, ScreenshotError> {
        if !super::ocr::available() {
            return Err(ScreenshotError::with_params(
                "unsupported",
                serde_json::json!({ "reason": "ocr" }),
            ));
        }
        let item = self
            .with_library(|library| library.get(id))
            .ok_or_else(|| ScreenshotError::new("storage"))??;
        if item.kind != "image" {
            return Err(ScreenshotError::new("invalid_input"));
        }
        let encoded = fs::read(&item.path).map_err(|_| ScreenshotError::new("not_found"))?;
        if encoded.len() > 32 * 1024 * 1024 {
            return Err(ScreenshotError::new("too_large"));
        }
        let png = if encoded.starts_with(b"\x89PNG\r\n\x1a\n") {
            encoded
        } else {
            let (width, height, rgba) = super::bytes::decode_rgba_png(&encoded)?;
            super::bytes::encode_png(width, height, &rgba)?
        };
        let text = super::ocr::recognize_png(&png)?;
        self.with_library(|library| library.set_text(id, &item.path, &text.text))
            .ok_or_else(|| ScreenshotError::new("storage"))??;
        self.notify_library();
        Ok(text)
    }

    pub fn present_clipboard_pin(&self, placed: PlacedPin) -> Result<u8, ScreenshotError> {
        self.show_pin_bytes(
            placed.png,
            placed.x,
            placed.y,
            placed.width,
            placed.height,
            placed.scale,
            false,
        )
    }

    pub fn pin(
        &self,
        png_base64: &str,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        scale_factor: f64,
    ) -> Result<u8, ScreenshotError> {
        let bytes = decode_base64(png_base64)?;
        self.show_pin_bytes(bytes, x, y, width, height, scale_factor, true)
    }

    fn show_pin_bytes(
        &self,
        bytes: Vec<u8>,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        scale_factor: f64,
        wait_ready: bool,
    ) -> Result<u8, ScreenshotError> {
        if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err(ScreenshotError::new("invalid_input"));
        }
        let slot = {
            let mut pins = self
                .inner
                .pins
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            let slot = pins
                .iter()
                .position(|pin| pin.is_none())
                .ok_or_else(|| ScreenshotError::new("pin_limit"))?;
            pins[slot] = Some(PinImage { png: bytes });
            slot
        };
        let (sender, ready) = sync_channel(1);
        {
            let mut waiters = self
                .inner
                .pin_ready
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            waiters[slot] = Some(sender);
        }
        let shown = slot as u8 + 1;
        let pixel_width = width.round().max(1.0) as u32;
        let pixel_height = height.round().max(1.0) as u32;
        if let Err(error) = windows::show_pin(
            &self.inner.app,
            shown,
            x.round() as i32,
            y.round() as i32,
            pixel_width,
            pixel_height,
            scale_factor,
        ) {
            self.clear_pin(shown);
            return Err(error);
        }
        let _ = self.inner.app.emit(
            "screenshot://pin-show",
            serde_json::json!({ "slot": shown }),
        );
        // The capture overlay stays up until the warmed pin has painted this image.
        // Clipboard pins return immediately so a large picture cannot freeze the click.
        if wait_ready {
            let _ = ready.recv_timeout(Duration::from_secs(4));
        }
        Ok(shown)
    }

    pub fn pin_ready(&self, slot: u8) {
        let Some(sender) = self.take_pin_waiter(slot) else {
            return;
        };
        let _ = sender.send(());
    }

    fn take_pin_waiter(&self, slot: u8) -> Option<SyncSender<()>> {
        let index = slot.wrapping_sub(1) as usize;
        let mut waiters = self
            .inner
            .pin_ready
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        waiters.get_mut(index)?.take()
    }

    fn clear_pin(&self, slot: u8) {
        let index = slot.wrapping_sub(1) as usize;
        let mut pins = self
            .inner
            .pins
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if let Some(pin) = pins.get_mut(index) {
            *pin = None;
        }
        drop(pins);
        let _ = self.take_pin_waiter(slot);
    }

    pub fn pin_png(&self, slot: u8) -> Result<Vec<u8>, ScreenshotError> {
        let pins = self
            .inner
            .pins
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        pins.get(slot.wrapping_sub(1) as usize)
            .and_then(|pin| pin.as_ref().map(|pin| pin.png.clone()))
            .ok_or_else(|| ScreenshotError::new("not_found"))
    }

    pub fn pin_copy(&self, slot: u8) -> Result<CopyResult, ScreenshotError> {
        let png = self.pin_png(slot)?;
        let history = self.store_png(&png)?;
        Ok(CopyResult { history })
    }

    pub fn pin_rotate(&self, slot: u8) -> Result<(), ScreenshotError> {
        if self.pin_png(slot).is_err() {
            return Err(ScreenshotError::new("not_found"));
        }
        windows::rotate_pin(&self.inner.app, slot)
    }

    pub fn pin_click_through(&self, slot: u8, enabled: bool) -> Result<(), ScreenshotError> {
        if self.pin_png(slot).is_err() {
            return Err(ScreenshotError::new("not_found"));
        }
        windows::set_pin_click_through(&self.inner.app, slot, enabled)
    }

    pub fn pin_close(&self, slot: u8) -> Result<(), ScreenshotError> {
        let mut pins = self
            .inner
            .pins
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let index = slot.wrapping_sub(1) as usize;
        if index >= pins.len() || pins[index].is_none() {
            return Err(ScreenshotError::new("not_found"));
        }
        pins[index] = None;
        drop(pins);
        let _ = self.take_pin_waiter(slot);
        let _ = self.inner.app.emit(
            "screenshot://pin-clear",
            serde_json::json!({ "slot": slot }),
        );
        windows::conceal_pin(&self.inner.app, slot);
        Ok(())
    }

    pub fn finish(&self, id: u64) -> Result<(), ScreenshotError> {
        self.end_session(Some(id), false)
    }

    pub fn cancel_session(&self, id: u64) -> Result<(), ScreenshotError> {
        self.end_session(Some(id), true)
    }

    fn start_live(&self, hide_self: bool, mode: &str) -> Result<SessionView, ScreenshotError> {
        ensure_capture_allowed()?;
        let previous_app = windows::other_front_bundle(&self.inner.app);
        if self
            .inner
            .session
            .lock()
            .ok()
            .is_some_and(|slot| slot.is_some())
        {
            let _ = self.cancel();
        }
        let hidden = hide_own_windows(&self.inner.app, hide_self);
        std::thread::sleep(Duration::from_millis(32));
        let (captured, truncated) = match capture::capture_monitors() {
            Ok(captured) => captured,
            Err(error) => {
                give_back(&self.inner.app, &hidden, previous_app.as_deref());
                return Err(error);
            }
        };
        let id = self.inner.next_id.fetch_add(1, Ordering::Relaxed);
        let monitors = monitor_infos(&captured);
        let mut editor = Editor::new();
        if mode == "repeat" {
            let last = self
                .inner
                .last_region
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone();
            let Some(document) =
                last.and_then(|(saved, rect)| repeat_region(&monitors, &saved, rect))
            else {
                give_back(&self.inner.app, &hidden, previous_app.as_deref());
                return Err(ScreenshotError::with_params(
                    "not_found",
                    serde_json::json!({"reason":"region"}),
                ));
            };
            let widths: Vec<_> = monitors.iter().map(|m| m.width).collect();
            let heights: Vec<_> = monitors.iter().map(|m| m.height).collect();
            if let Err(error) = editor.adopt(document, &widths, &heights) {
                give_back(&self.inner.app, &hidden, previous_app.as_deref());
                return Err(error);
            }
        }
        let mut frames = Vec::with_capacity(captured.len());
        for monitor in &captured {
            match frame::encode(monitor.width, monitor.height, &monitor.rgba) {
                Ok(bytes) => frames.push(bytes),
                Err(error) => {
                    give_back(&self.inner.app, &hidden, previous_app.as_deref());
                    return Err(error);
                }
            }
        }
        drop(captured);
        let signature = capture::monitor_signature().unwrap_or_else(|| {
            monitors
                .iter()
                .map(|monitor| (monitor.x, monitor.y, monitor.width, monitor.height))
                .collect()
        });
        let mut overlays = Vec::with_capacity(monitors.len());
        for (index, monitor) in monitors.iter().enumerate() {
            match windows::open_overlay(
                &self.inner.app,
                index,
                monitor.x,
                monitor.y,
                monitor.width,
                monitor.height,
                monitor.scale_factor,
            ) {
                Ok(label) => overlays.push(label),
                Err(error) => {
                    give_back(&self.inner.app, &hidden, previous_app.as_deref());
                    return Err(error);
                }
            }
        }
        let session = LiveSession {
            saved_path: None,
            id,
            frames,
            monitors: monitors.clone(),
            windows: Vec::new(),
            editor,
            hidden,
            previous_app,
            signature,
            content: monitors
                .iter()
                .map(|monitor| (monitor.width, monitor.height))
                .collect(),
            truncated,
            mode: if mode == "repeat" {
                "capture".into()
            } else {
                mode.to_string()
            },
        };
        windows::arm_labels(&self.inner.app, &overlays, &session.frames, id);
        let view = session.view();
        *self
            .inner
            .session
            .lock()
            .unwrap_or_else(|error| error.into_inner()) = Some(session);
        self.emit_session("live", None);
        publish_windows(Arc::clone(&self.inner), id, monitors);
        Ok(view)
    }

    pub fn library_edit(&self, id: i64) -> Result<SessionView, ScreenshotError> {
        if super::record::is_active() {
            return Err(ScreenshotError::new("busy"));
        }
        if !self.lock_settings().enabled {
            return Err(ScreenshotError::new("unsupported"));
        }
        let item = self
            .with_library(|library| library.get(id))
            .ok_or_else(|| ScreenshotError::new("storage"))??;
        if item.kind != "image" {
            return Err(ScreenshotError::new("invalid_input"));
        }
        let length = fs::metadata(&item.path)
            .map(|meta| meta.len())
            .map_err(|_| ScreenshotError::new("not_found"))?;
        if length > 80 * 1024 * 1024 {
            return Err(ScreenshotError::new("too_large"));
        }
        let encoded = fs::read(&item.path).map_err(|_| ScreenshotError::new("not_found"))?;
        self.edit_encoded(&encoded)
    }

    pub fn edit_encoded(&self, encoded: &[u8]) -> Result<SessionView, ScreenshotError> {
        if !self.lock_settings().enabled {
            return Err(ScreenshotError::new("unsupported"));
        }
        if super::record::is_active() {
            return Err(ScreenshotError::new("busy"));
        }
        if encoded.len() > 80 * 1024 * 1024 {
            return Err(ScreenshotError::new("too_large"));
        }
        let (width, height) = super::bytes::image_size(encoded)?;
        if u64::from(width) * u64::from(height) > 160_000_000 {
            return Err(ScreenshotError::new("too_large"));
        }
        if self.inner.starting.swap(true, Ordering::SeqCst) {
            return Err(ScreenshotError::new("busy"));
        }
        let result = self.start_library(encoded);
        self.inner.starting.store(false, Ordering::SeqCst);
        result
    }

    fn start_library(&self, encoded: &[u8]) -> Result<SessionView, ScreenshotError> {
        let image =
            image::load_from_memory(encoded).map_err(|_| ScreenshotError::new("invalid_input"))?;
        let (source_width, source_height) = (image.width(), image.height());
        if u64::from(source_width) * u64::from(source_height) > 160_000_000 {
            return Err(ScreenshotError::new("too_large"));
        }
        let layout = capture::monitor_under_cursor()
            .or_else(|| capture::monitor_layout().into_iter().next())
            .unwrap_or(capture::MonitorLayout {
                origin_x: 0,
                origin_y: 0,
                width: 1440,
                height: 900,
                scale_factor: 1.0,
            });
        let (width, height) = super::edit::fitted_size(
            source_width,
            source_height,
            layout.width.max(1),
            layout.height.max(1),
        )
        .ok_or_else(|| ScreenshotError::new("invalid_input"))?;
        let rgba = if width == source_width && height == source_height {
            image.to_rgba8()
        } else {
            image
                .resize_exact(width, height, image::imageops::FilterType::Triangle)
                .to_rgba8()
        };
        let frame_bytes = frame::encode(rgba.width(), rgba.height(), rgba.as_raw())?;
        let (x, y) = super::edit::centered_origin(
            layout.origin_x,
            layout.origin_y,
            layout.width.max(1),
            layout.height.max(1),
            rgba.width(),
            rgba.height(),
        );
        let previous_app = windows::other_front_bundle(&self.inner.app);
        if self
            .inner
            .session
            .lock()
            .ok()
            .is_some_and(|slot| slot.is_some())
        {
            let _ = self.cancel();
        }
        let hidden = hide_own_windows(&self.inner.app, self.lock_settings().hide_self);
        let opened = windows::open_overlay(
            &self.inner.app,
            0,
            x,
            y,
            rgba.width(),
            rgba.height(),
            layout.scale_factor,
        );
        let overlay = match opened {
            Ok(label) => label,
            Err(error) => {
                give_back(&self.inner.app, &hidden, previous_app.as_deref());
                return Err(error);
            }
        };
        let mut editor = Editor::new();
        if let Err(error) = editor.adopt(
            EditorDocument {
                monitor_index: 0,
                selection: Some(Rect {
                    x: 0.0,
                    y: 0.0,
                    w: f64::from(rgba.width()),
                    h: f64::from(rgba.height()),
                }),
                marks: Vec::new(),
                watermark: None,
            },
            &[rgba.width()],
            &[rgba.height()],
        ) {
            give_back(&self.inner.app, &hidden, previous_app.as_deref());
            if let Some(window) = self.inner.app.get_webview_window(&overlay) {
                let _ = window.close();
            }
            return Err(error);
        }
        let id = self.inner.next_id.fetch_add(1, Ordering::Relaxed);
        let monitor = MonitorInfo {
            index: 0,
            x,
            y,
            width: rgba.width(),
            height: rgba.height(),
            scale_factor: layout.scale_factor,
        };
        let session = LiveSession {
            saved_path: None,
            id,
            frames: vec![frame_bytes],
            monitors: vec![monitor],
            windows: Vec::new(),
            editor,
            hidden,
            previous_app,
            signature: capture::monitor_signature().unwrap_or_else(|| {
                vec![(
                    layout.origin_x,
                    layout.origin_y,
                    layout.width,
                    layout.height,
                )]
            }),
            content: vec![(rgba.width(), rgba.height())],
            truncated: false,
            mode: "edit".to_string(),
        };
        windows::arm_labels(&self.inner.app, &[overlay], &session.frames, id);
        let view = session.view();
        *self
            .inner
            .session
            .lock()
            .unwrap_or_else(|error| error.into_inner()) = Some(session);
        self.emit_session("live", None);
        Ok(view)
    }

    fn step(&self, session_id: u64, undo: bool) -> Result<SessionView, ScreenshotError> {
        let mut slot = self
            .inner
            .session
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let session = slot
            .as_mut()
            .filter(|session| session.id == session_id)
            .ok_or_else(|| ScreenshotError::new("cancelled"))?;
        if undo {
            session.editor.undo();
        } else {
            session.editor.redo();
        }
        let view = session.view();
        drop(slot);
        let _ = self.inner.app.emit(
            "screenshot://editor",
            serde_json::json!({ "version": view.version }),
        );
        Ok(view)
    }

    fn write_clipboard(&self, png_base64: &str) -> Result<String, ScreenshotError> {
        let bytes = decode_base64(png_base64)?;
        self.store_png(&bytes)
    }

    fn store_png(&self, png: &[u8]) -> Result<String, ScreenshotError> {
        let clipboard = self
            .inner
            .app
            .try_state::<crate::clipboard::ClipboardState>()
            .ok_or_else(|| ScreenshotError::new("storage"))?;
        match clipboard.record_produced_png(png) {
            Ok(history) => Ok(history.as_str().to_string()),
            Err(error) => Err(ScreenshotError::new(error.code)),
        }
    }

    fn end_session(&self, expected: Option<u64>, cancel: bool) -> Result<(), ScreenshotError> {
        let mut slot = self
            .inner
            .session
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if !matches_session(expected, slot.as_ref().map(|session| session.id)) {
            return Ok(());
        }
        if cancel {
            super::scroll::request_stop();
            super::ocr::cancel_recognition();
            cancel_capture_delay();
        }
        let session = slot.take();
        drop(slot);
        if let Some(session) = session {
            if !cancel
                && session.mode == "capture"
                && session
                    .content
                    .iter()
                    .zip(&session.monitors)
                    .all(|(d, m)| *d == (m.width, m.height))
            {
                let doc = session.editor.document();
                if let (Some(rect), Some(monitor)) = (
                    doc.selection,
                    session.monitors.get(doc.monitor_index as usize),
                ) {
                    *self
                        .inner
                        .last_region
                        .lock()
                        .unwrap_or_else(|e| e.into_inner()) = Some((monitor.clone(), rect));
                }
            }
            self.end_overlays(session.hidden, session.previous_app);
            let phase = if cancel { "cancelled" } else { "finished" };
            let _ = self.inner.app.emit(
                "screenshot://session",
                serde_json::json!({"phase":phase, "id":session.id, "code":null}),
            );
        }
        Ok(())
    }

    fn end_overlays(&self, hidden: Vec<HiddenWindow>, previous: Option<String>) {
        give_back(&self.inner.app, &hidden, previous.as_deref());
    }

    fn emit_session(&self, phase: &str, code: Option<&str>) {
        let _ = self.inner.app.emit(
            "screenshot://session",
            serde_json::json!({ "phase": phase, "code": code }),
        );
    }

    fn lock_settings(&self) -> ShotSettings {
        self.inner
            .settings
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
    }

    fn register_current(&self) {
        let settings = self.lock_settings();
        if let Err(error) = self.rebind_shortcuts(
            &settings.shortcut,
            &settings.record_shortcut,
            settings.enabled && !capture::is_wayland(),
        ) {
            eprintln!("screenshot shortcut: {error}");
        }
    }

    fn rebind_shortcuts(
        &self,
        capture: &str,
        record: &str,
        active: bool,
    ) -> Result<(), ScreenshotError> {
        self.sync_shortcut(capture, false, super::hotkey::HotkeyKind::Capture)?;
        self.sync_shortcut(record, false, super::hotkey::HotkeyKind::Record)?;
        if !active {
            return Ok(());
        }
        self.sync_shortcut(capture, true, super::hotkey::HotkeyKind::Capture)?;
        if let Err(error) = self.sync_shortcut(record, true, super::hotkey::HotkeyKind::Record) {
            let _ = self.sync_shortcut(capture, false, super::hotkey::HotkeyKind::Capture);
            return Err(error);
        }
        Ok(())
    }

    fn sync_shortcut(
        &self,
        desired: &str,
        active: bool,
        kind: super::hotkey::HotkeyKind,
    ) -> Result<(), ScreenshotError> {
        let slot = match kind {
            super::hotkey::HotkeyKind::Capture => &self.inner.shortcut,
            super::hotkey::HotkeyKind::Record => &self.inner.record_shortcut,
        };
        let mut registered = slot.lock().unwrap_or_else(|error| error.into_inner());
        super::hotkey::sync(&self.inner.app, desired, active, &mut registered, kind)
    }
}

fn repeat_region(
    monitors: &[MonitorInfo],
    saved: &MonitorInfo,
    selection: Rect,
) -> Option<EditorDocument> {
    let monitor = monitors.iter().find(|m| {
        (m.x, m.y, m.width, m.height, m.scale_factor)
            == (
                saved.x,
                saved.y,
                saved.width,
                saved.height,
                saved.scale_factor,
            )
    })?;
    Some(EditorDocument {
        monitor_index: monitor.index,
        selection: Some(selection),
        ..Default::default()
    })
}

impl LiveSession {
    fn view(&self) -> SessionView {
        SessionView {
            id: self.id,
            monitors: self.monitors.clone(),
            windows: self.windows.clone(),
            document: self.editor.document().clone(),
            version: self.editor.version(),
            can_undo: self.editor.can_undo(),
            can_redo: self.editor.can_redo(),
            truncated: self.truncated,
            mode: self.mode.clone(),
        }
    }
}

pub(super) fn write_new_image(
    directory: &Path,
    stamp: &str,
    extension: &str,
    bytes: &[u8],
) -> Result<PathBuf, ScreenshotError> {
    use std::io::Write;
    for index in 1..=1000 {
        let suffix = if index == 1 {
            String::new()
        } else {
            format!("-{index}")
        };
        let path = directory.join(format!("Pixo_{stamp}{suffix}.{extension}"));
        let mut file = match fs::File::create_new(&path) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => return Err(ScreenshotError::new("storage")),
        };
        if file.write_all(bytes).is_err() {
            drop(file);
            if let Err(error) = fs::remove_file(&path) {
                eprintln!("screenshot partial file cleanup: {error}");
            }
            return Err(ScreenshotError::new("storage"));
        }
        return Ok(path);
    }
    Err(ScreenshotError::new("storage"))
}

#[test]
fn simultaneous_image_names_do_not_overwrite() {
    let dir = std::env::temp_dir().join(format!(
        "pixo-save-{}-{:?}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir_all(&dir).unwrap();
    let a = write_new_image(&dir, "same", "png", b"first").unwrap();
    let b = write_new_image(&dir, "same", "png", b"second").unwrap();
    assert_ne!(a, b);
    assert_eq!(fs::read(a).unwrap(), b"first");
    assert_eq!(fs::read(b).unwrap(), b"second");
    fs::remove_dir_all(dir).unwrap();
}

fn matches_session(expected: Option<u64>, current: Option<u64>) -> bool {
    expected.is_none() || expected == current
}

#[test]
fn delayed_completion_cannot_close_a_new_capture() {
    assert!(!matches_session(Some(1), Some(2)));
    assert!(!matches_session(Some(1), None));
    assert!(matches_session(Some(2), Some(2)));
    assert!(matches_session(None, Some(2)));
}

fn bounded_device(value: &str, limit: usize) -> Result<String, ScreenshotError> {
    let value = value.trim();
    if value.len() > limit {
        return Err(ScreenshotError::new("invalid_input"));
    }
    Ok(value.to_string())
}

fn ensure_capture_allowed() -> Result<(), ScreenshotError> {
    if capture::is_wayland() {
        return Err(ScreenshotError::with_params(
            "unsupported",
            serde_json::json!({ "reason": "wayland" }),
        ));
    }
    if crate::permissions::screen_recording_granted() {
        return Ok(());
    }
    let accepted = crate::permissions::request_screen_recording();
    if crate::permissions::screen_recording_granted() {
        return Ok(());
    }
    if accepted {
        Err(ScreenshotError::with_params(
            "permission_denied",
            serde_json::json!({ "reason": "relaunch_required" }),
        ))
    } else {
        Err(ScreenshotError::new("permission_denied"))
    }
}

fn capture_capability() -> (bool, Option<String>) {
    if capture::is_wayland() {
        return (false, Some("wayland".into()));
    }
    if !crate::permissions::screen_recording_granted() {
        return (false, Some("permission_denied".into()));
    }
    (true, None)
}

fn hide_own_windows(app: &AppHandle, hide: bool) -> Vec<HiddenWindow> {
    let labels: Vec<String> = app
        .webview_windows()
        .into_iter()
        .map(|(label, _)| label)
        .filter(|label| {
            !label.starts_with("screenshot-overlay-")
                && !label.starts_with("screenshot-pin-")
                && !label.starts_with("screenshot-scroll")
                && label != "screenshot-recorder"
                && label != "screenshot-delay"
                && label != "screenshot-camera"
                && !label.starts_with("screenshot-record-frame-")
        })
        .collect();
    windows::hide_app_windows(app, &labels, hide)
        .into_iter()
        .map(|(label, was_visible)| HiddenWindow { label, was_visible })
        .collect()
}

fn give_back(app: &AppHandle, hidden: &[HiddenWindow], previous: Option<&str>) {
    let windows: Vec<(String, bool)> = hidden
        .iter()
        .map(|window| (window.label.clone(), window.was_visible))
        .collect();
    windows::settle_after_shot(app, &windows, previous);
}

fn monitor_infos(captured: &[CapturedMonitor]) -> Vec<MonitorInfo> {
    captured
        .iter()
        .enumerate()
        .map(|(index, monitor)| MonitorInfo {
            index: index as u32,
            x: monitor.origin_x,
            y: monitor.origin_y,
            width: monitor.width,
            height: monitor.height,
            scale_factor: monitor.scale_factor,
        })
        .collect()
}

fn publish_windows(inner: Arc<Inner>, id: u64, monitors: Vec<MonitorInfo>) {
    std::thread::spawn(move || {
        let windows = snap_infos(&monitors);
        let mut slot = inner
            .session
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let Some(session) = slot.as_mut() else {
            return;
        };
        if session.id != id {
            return;
        }
        session.windows = windows;
        drop(slot);
        let _ = inner
            .app
            .emit("screenshot://windows", serde_json::json!({ "id": id }));
    });
}

fn warm_overlays(app: AppHandle) {
    if capture::is_wayland() {
        return;
    }
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(500));
        let layout = capture::monitor_layout();
        if layout.is_empty() {
            return;
        }
        let ui = app.clone();
        let _ = app.run_on_main_thread(move || {
            for (index, monitor) in layout.iter().enumerate() {
                let _ = windows::warm_overlay(
                    &ui,
                    index,
                    monitor.origin_x,
                    monitor.origin_y,
                    monitor.width,
                    monitor.height,
                    monitor.scale_factor,
                );
            }
        });
    });
}

fn snap_infos(monitors: &[MonitorInfo]) -> Vec<SnapInfo> {
    let own_pid = std::process::id();
    let listed = capture::list_windows();
    let mut infos = Vec::new();
    for monitor in monitors {
        let bounds = Bounds {
            x: monitor.x,
            y: monitor.y,
            width: monitor.width,
            height: monitor.height,
        };
        let pixels = listed
            .iter()
            .map(|window| capture::window_in_pixels(window, monitor.scale_factor))
            .collect::<Vec<_>>();
        for window in snap_windows(&pixels, bounds, own_pid) {
            infos.push(SnapInfo {
                x: window.x,
                y: window.y,
                width: window.width,
                height: window.height,
            });
        }
    }
    infos
}

fn open_library(app: &AppHandle, save_dir: &str) -> Option<Library> {
    let root = app.path().app_data_dir().ok()?;
    let directory = root.join("screenshot");
    if fs::create_dir_all(&directory).is_err() {
        return None;
    }
    match Library::open(&directory.join("library.db"), Path::new(save_dir)) {
        Ok(library) => Some(library),
        Err(error) => {
            eprintln!("screenshot library: {}", error.code);
            None
        }
    }
}

fn clipboard_error(error: crate::clipboard::ClipboardError) -> ScreenshotError {
    ScreenshotError::new(match error.code {
        "too_large" => "too_large",
        "busy" => "busy",
        "invalid_input" => "invalid_input",
        "not_found" => "not_found",
        _ => "storage",
    })
}

fn cache_root(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_cache_dir()
        .ok()
        .map(|path| path.join("screenshot"))
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, ScreenshotError> {
    let root = app.path().app_data_dir().map_err(|error| {
        eprintln!("screenshot settings path: {error}");
        ScreenshotError::new("storage")
    })?;
    Ok(root.join("screenshot").join("settings.json"))
}

fn load_settings(app: &AppHandle) -> Result<ShotSettings, ScreenshotError> {
    let path = settings_path(app)?;
    if let Ok(bytes) = fs::read(&path) {
        if let Ok(mut settings) = serde_json::from_slice::<ShotSettings>(&bytes) {
            if settings.save_dir.trim().is_empty() {
                settings.save_dir = default_save_dir(app);
                let _ = save_settings(app, &settings);
            }
            if settings.validate().is_ok() {
                return Ok(settings);
            }
        }
    }
    let save_dir = default_save_dir(app);
    let settings = ShotSettings::fresh(save_dir);
    let _ = save_settings(app, &settings);
    Ok(settings)
}

fn save_settings(app: &AppHandle, settings: &ShotSettings) -> Result<(), ScreenshotError> {
    let path = settings_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|_| ScreenshotError::new("storage"))?;
    }
    let bytes = serde_json::to_vec_pretty(settings).map_err(|_| ScreenshotError::new("storage"))?;
    let temporary = path.with_extension("json.tmp");
    fs::write(&temporary, bytes).map_err(|_| ScreenshotError::new("storage"))?;
    fs::rename(&temporary, &path).map_err(|_| ScreenshotError::new("storage"))?;
    Ok(())
}

fn default_save_dir(app: &AppHandle) -> String {
    let pictures = app
        .path()
        .picture_dir()
        .unwrap_or_else(|_| app.path().home_dir().unwrap_or_else(|_| PathBuf::from(".")));
    let directory = pictures.join("Pixo");
    let _ = fs::create_dir_all(&directory);
    directory.to_string_lossy().into_owned()
}

pub(crate) fn resolve_save_directory(
    requested: Option<&str>,
    fallback: &str,
) -> Result<PathBuf, ScreenshotError> {
    let Some(raw) = requested else {
        return Ok(PathBuf::from(fallback.trim()));
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().count() > 1024 || trimmed.contains('\0') {
        return Err(ScreenshotError::new("invalid_input"));
    }
    let directory = PathBuf::from(trimmed);
    if !directory.is_dir() {
        return Err(ScreenshotError::new("invalid_input"));
    }
    Ok(directory)
}

pub(crate) fn folder_dialog_start(current: &str, fallback: &Path) -> PathBuf {
    let trimmed = current.trim();
    let candidate = PathBuf::from(trimmed);
    if !trimmed.is_empty() && candidate.is_dir() {
        return candidate;
    }
    if let Some(parent) = candidate.parent() {
        if !parent.as_os_str().is_empty() && parent.is_dir() {
            return parent.to_path_buf();
        }
    }
    if fallback.is_dir() {
        return fallback.to_path_buf();
    }
    if let Some(parent) = fallback.parent() {
        if parent.is_dir() {
            return parent.to_path_buf();
        }
    }
    fallback.to_path_buf()
}

fn conflicts_with_clipboard(app: &AppHandle, shortcut: &str) -> bool {
    app.try_state::<crate::clipboard::ClipboardState>()
        .is_some_and(|clipboard| {
            clipboard
                .shortcut_bindings()
                .iter()
                .any(|binding| binding == shortcut)
        })
}

static DELAY_CANCEL: AtomicBool = AtomicBool::new(false);
static DELAY_ACTIVE: AtomicBool = AtomicBool::new(false);

pub fn cancel_capture_delay() {
    if DELAY_ACTIVE.load(Ordering::SeqCst) {
        DELAY_CANCEL.store(true, Ordering::SeqCst);
    }
}

pub fn conflicts_with(app: &AppHandle, shortcuts: &[&str]) -> bool {
    app.try_state::<ScreenshotState>().is_some_and(|state| {
        let bindings = state.bindings();
        shortcuts
            .iter()
            .any(|shortcut| bindings.iter().any(|binding| binding == *shortcut))
    })
}

pub fn capture_from_hotkey(app: &AppHandle) {
    open_from_hotkey(app, "capture");
}

pub fn record_from_hotkey(app: &AppHandle) {
    open_from_hotkey(app, "record");
}

pub fn scroll_from_hotkey(app: &AppHandle) {
    open_from_hotkey(app, "scroll");
}

pub fn ocr_from_hotkey(app: &AppHandle) {
    open_from_hotkey(app, "ocr");
}

fn open_from_hotkey(app: &AppHandle, mode: &str) {
    let app = app.clone();
    let mode = mode.to_string();
    // The shortcut callback is on the main thread. Capture has to leave it,
    // or AppKit stays frozen until the whole screen has been copied.
    std::thread::spawn(move || {
        let Some(state) = app.try_state::<ScreenshotState>() else {
            return;
        };
        let hide = state.settings().hide_self;
        if let Err(error) = state.start(&mode, hide) {
            eprintln!("screenshot start: {}", error.code);
            let _ = app.emit(
                "screenshot://session",
                serde_json::json!({ "phase": "failed", "code": error.code, "params": error.params }),
            );
        }
    });
}

fn scroll_area(x: f64, y: f64, width: f64, height: f64) -> Option<(u32, u32, u32, u32)> {
    if ![x, y, width, height].iter().all(|value| value.is_finite()) {
        return None;
    }
    if width < 32.0 || height < 48.0 || x < -0.5 || y < -0.5 {
        return None;
    }
    Some((
        x.round().max(0.0) as u32,
        y.round().max(0.0) as u32,
        width.round() as u32,
        height.round() as u32,
    ))
}

fn scroll_cursor(monitor: &MonitorInfo, area: (u32, u32, u32, u32)) -> super::scroll::Cursor {
    let left = f64::from(monitor.x) + f64::from(area.0);
    let top = f64::from(monitor.y) + f64::from(area.1);
    let right = left + f64::from(area.2);
    let bottom = top + f64::from(area.3);
    let scale = if cfg!(target_os = "macos") {
        monitor.scale_factor.max(1.0)
    } else {
        1.0
    };
    let point = |value: f64| value / scale;
    super::scroll::Cursor {
        x: point((left + right) / 2.0),
        y: point((top + bottom) / 2.0),
        left: point(left),
        top: point(top),
        right: point(right),
        bottom: point(bottom),
    }
}

pub struct PlacedPin {
    pub png: Vec<u8>,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub scale: f64,
}

pub fn place_clipboard_image(
    encoded: Vec<u8>,
    monitor: Option<super::capture::MonitorLayout>,
) -> Result<PlacedPin, ScreenshotError> {
    if encoded.len() > 80 * 1024 * 1024 {
        return Err(ScreenshotError::new("too_large"));
    }
    let (width, height) = super::bytes::image_size(&encoded)?;
    let monitor = pin_monitor(monitor, || {
        super::capture::monitor_layout().into_iter().next()
    });
    let (x, y, width, height, scale) = place_pin(monitor.as_ref(), width, height);
    let png = super::bytes::fit_pin_png(
        encoded,
        width.round().max(1.0) as u32,
        height.round().max(1.0) as u32,
    )?;
    Ok(PlacedPin {
        png,
        x,
        y,
        width,
        height,
        scale,
    })
}

fn pin_monitor(
    current: Option<super::capture::MonitorLayout>,
    fallback: impl FnOnce() -> Option<super::capture::MonitorLayout>,
) -> Option<super::capture::MonitorLayout> {
    current.or_else(fallback)
}

fn place_pin(
    monitor: Option<&super::capture::MonitorLayout>,
    image_w: u32,
    image_h: u32,
) -> (f64, f64, f64, f64, f64) {
    let scale = monitor
        .map(|item| item.scale_factor.max(1.0))
        .unwrap_or(1.0);
    let origin_x = monitor.map(|item| item.origin_x).unwrap_or(0);
    let origin_y = monitor.map(|item| item.origin_y).unwrap_or(0);
    let monitor_w = f64::from(monitor.map(|item| item.width).unwrap_or(1440).max(1));
    let monitor_h = f64::from(monitor.map(|item| item.height).unwrap_or(900).max(1));
    let max_w = monitor_w * 0.8;
    let max_h = monitor_h * 0.8;
    let mut width = f64::from(image_w.max(1));
    let mut height = f64::from(image_h.max(1));
    let fit = (max_w / width).min(max_h / height).min(1.0);
    width = (width * fit).max(1.0);
    height = (height * fit).max(1.0);
    let x = f64::from(origin_x) + (monitor_w - width) / 2.0;
    let y = f64::from(origin_y) + (monitor_h - height) / 2.0;
    (x, y, width, height, scale)
}

fn result_frame(monitor: &MonitorInfo, image_w: u32, image_h: u32) -> (f64, f64, f64, f64) {
    let scale = monitor.scale_factor.max(1.0);
    let monitor_w = f64::from(monitor.width) / scale;
    let monitor_h = f64::from(monitor.height) / scale;
    let max_w = (monitor_w - 48.0).max(280.0).min(960.0);
    let max_h = (monitor_h - 48.0).max(280.0).min(1040.0);
    // The result footer is a single 40px line. Extra height becomes a black
    // band under the picture because the image is top-aligned in that space.
    let chrome = 40.0;
    let content_max_h = (max_h - chrome).max(120.0);
    let aspect = f64::from(image_w.max(1)) / f64::from(image_h.max(1));
    let mut content_w = max_w;
    let mut content_h = content_w / aspect;
    if content_h > content_max_h {
        content_h = content_max_h;
        content_w = (content_h * aspect).min(max_w);
    }
    let window_w = content_w.clamp(180.0, max_w);
    let window_h = content_h + chrome;
    let left = f64::from(monitor.x) / scale + (monitor_w - window_w) / 2.0;
    let top = f64::from(monitor.y) / scale + (monitor_h - window_h) / 2.0;
    (left, top, window_w, window_h)
}

fn park_scroll_hud(app: &AppHandle, monitor: &MonitorInfo, area: (u32, u32, u32, u32)) -> bool {
    let scale = monitor.scale_factor.max(1.0);
    let hud_height = ((f64::from(monitor.height) / scale) - 24.0).clamp(180.0, 420.0);
    let hud_w = capture::scale_len(260, scale);
    let hud_h = capture::scale_len(hud_height.round() as u32, scale);
    let gap = capture::scale_len(12, scale) as i32;
    let (x, y) = preview_origin(monitor, area, hud_w, hud_h, gap);
    let edges = super::record::selection_frame(
        monitor.x,
        monitor.y,
        monitor.width,
        monitor.height,
        f64::from(area.0),
        f64::from(area.1),
        f64::from(area.2),
        f64::from(area.3),
        scale,
    );
    super::windows::open_scroll_hud(
        app,
        f64::from(x) / scale,
        f64::from(y) / scale,
        260.0,
        hud_height,
        edges,
    )
    .is_ok()
}

fn preview_origin(
    monitor: &MonitorInfo,
    area: (u32, u32, u32, u32),
    hud_w: u32,
    hud_h: u32,
    gap: i32,
) -> (i32, i32) {
    let hud_w = hud_w as i32;
    let hud_h = hud_h as i32;
    let selection_x = monitor.x + area.0 as i32;
    let selection_y = monitor.y + area.1 as i32;
    let monitor_right = monitor.x + monitor.width as i32;
    let monitor_bottom = monitor.y + monitor.height as i32;
    let y = selection_y.clamp(monitor.y, (monitor_bottom - hud_h).max(monitor.y));
    let right = selection_x + area.2 as i32 + gap;
    if right + hud_w <= monitor_right {
        return (right, y);
    }
    let left = selection_x - gap - hud_w;
    if left >= monitor.x {
        return (left, y);
    }
    hud_origin(monitor, area, hud_w as u32, hud_h as u32, gap)
}

fn hud_origin(
    monitor: &MonitorInfo,
    area: (u32, u32, u32, u32),
    hud_w: u32,
    hud_h: u32,
    gap: i32,
) -> (i32, i32) {
    let hud_w = hud_w as i32;
    let hud_h = hud_h as i32;
    let centered = monitor.x + (monitor.width as i32 - hud_w) / 2;
    let top = monitor.y + gap;
    let bottom = monitor.y + monitor.height as i32 - hud_h - gap;
    let selection = (
        monitor.x + area.0 as i32,
        monitor.y + area.1 as i32,
        area.2 as i32,
        area.3 as i32,
    );
    if !rects_overlap(
        centered,
        top,
        hud_w,
        hud_h,
        selection.0,
        selection.1,
        selection.2,
        selection.3,
    ) {
        (centered, top)
    } else {
        (centered, bottom.max(monitor.y))
    }
}

fn rects_overlap(ax: i32, ay: i32, aw: i32, ah: i32, bx: i32, by: i32, bw: i32, bh: i32) -> bool {
    ax < bx.saturating_add(bw)
        && ax.saturating_add(aw) > bx
        && ay < by.saturating_add(bh)
        && ay.saturating_add(ah) > by
}

struct ScrollRestore<'a> {
    app: &'a AppHandle,
    parked: bool,
    retain: bool,
}

impl Drop for ScrollRestore<'_> {
    fn drop(&mut self) {
        if self.parked && !self.retain {
            super::windows::close_scroll_hud(self.app);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{folder_dialog_start, resolve_save_directory};
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn repeat_uses_geometry_not_monitor_order_and_rejects_scale_changes() {
        let old = super::MonitorInfo {
            index: 0,
            x: -800,
            y: 0,
            width: 800,
            height: 600,
            scale_factor: 1.,
        };
        let mut current = old.clone();
        current.index = 1;
        let rect = super::Rect {
            x: 12.,
            y: 50.,
            w: 120.,
            h: 70.,
        };
        let doc = super::repeat_region(&[current.clone()], &old, rect).unwrap();
        assert_eq!(doc.monitor_index, 1);
        assert_eq!(doc.selection, Some(rect));
        assert!(doc.marks.is_empty());
        current.scale_factor = 2.;
        assert!(super::repeat_region(&[current], &old, rect).is_none());
    }

    #[test]
    fn resolve_save_directory_keeps_the_setting_until_a_real_folder_is_chosen() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("pixo-save-dir-{stamp}"));
        let chosen = root.join("chosen");
        let fallback = root.join("fallback");
        fs::create_dir_all(&chosen).unwrap();
        assert_eq!(
            resolve_save_directory(Some(chosen.to_str().unwrap()), fallback.to_str().unwrap())
                .unwrap(),
            chosen
        );
        assert_eq!(
            resolve_save_directory(None, fallback.to_str().unwrap()).unwrap(),
            fallback
        );
        assert!(resolve_save_directory(Some("   "), fallback.to_str().unwrap()).is_err());
        assert!(
            resolve_save_directory(
                Some(root.join("missing").to_str().unwrap()),
                fallback.to_str().unwrap()
            )
            .is_err()
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn folder_dialog_starts_in_the_current_or_parent_directory() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("pixo-folder-{stamp}"));
        let current = root.join("current");
        let parent = root.join("parent");
        let fallback = root.join("fallback");
        fs::create_dir_all(&current).unwrap();
        fs::create_dir_all(&parent).unwrap();
        fs::create_dir_all(&fallback).unwrap();
        assert_eq!(
            folder_dialog_start(&current.to_string_lossy(), &fallback),
            current
        );
        assert_eq!(
            folder_dialog_start(&parent.join("later").to_string_lossy(), &fallback),
            parent
        );
        assert_eq!(
            folder_dialog_start(
                &root.join("gone").join("later").to_string_lossy(),
                &fallback
            ),
            fallback
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_pin_prefers_the_screen_under_the_pointer() {
        let primary = super::super::capture::MonitorLayout {
            origin_x: 0,
            origin_y: 0,
            width: 1512,
            height: 982,
            scale_factor: 2.0,
        };
        let current = super::super::capture::MonitorLayout {
            origin_x: 3024,
            origin_y: 0,
            width: 1920,
            height: 1080,
            scale_factor: 1.0,
        };
        assert_eq!(
            super::pin_monitor(Some(current), || Some(primary))
                .unwrap()
                .origin_x,
            3024
        );
        assert_eq!(
            super::pin_monitor(None, || Some(primary)).unwrap().origin_x,
            0
        );
    }

    #[test]
    fn a_pin_is_centered_on_the_monitor_under_the_pointer() {
        let monitor = super::super::capture::MonitorLayout {
            origin_x: 3024,
            origin_y: -200,
            width: 1920,
            height: 1080,
            scale_factor: 2.0,
        };
        let (x, y, width, height, scale) = super::place_pin(Some(&monitor), 400, 200);
        assert_eq!((width, height, scale), (400.0, 200.0, 2.0));
        assert!((x - (3024.0 + (1920.0 - 400.0) / 2.0)).abs() < 0.01);
        assert!((y - (-200.0 + (1080.0 - 200.0) / 2.0)).abs() < 0.01);
    }

    #[test]
    fn result_window_hugs_the_picture_and_one_footer_line() {
        let monitor = super::MonitorInfo {
            index: 0,
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            scale_factor: 1.0,
        };
        let (_, _, width, height) = super::result_frame(&monitor, 800, 400);
        assert!((width - 960.0).abs() < 0.5, "{width}");
        assert!((height - 520.0).abs() < 0.5, "{height}");
        let (_, _, short_w, short_h) = super::result_frame(&monitor, 800, 50);
        assert!((short_w - 960.0).abs() < 0.5, "{short_w}");
        assert!((short_h - 100.0).abs() < 0.5, "{short_h}");
    }
}
