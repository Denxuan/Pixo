use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};

use super::error::ScreenshotError;
use super::model::{EditorDocument, ShotSettings};
use super::session::{CopyResult, SaveResult, ScreenshotState, SessionView, ShotStatus};

#[tauri::command]
pub fn screenshot_status(state: State<'_, ScreenshotState>) -> ShotStatus {
    state.status()
}

#[tauri::command]
pub fn screenshot_get_settings(state: State<'_, ScreenshotState>) -> ShotSettings {
    state.settings()
}

#[tauri::command]
pub fn screenshot_update_settings(
    state: State<'_, ScreenshotState>,
    settings: ShotSettings,
) -> Result<ShotSettings, ScreenshotError> {
    state.update_settings(settings)
}

#[tauri::command]
pub fn screenshot_set_enabled(
    state: State<'_, ScreenshotState>,
    enabled: bool,
) -> Result<ShotSettings, ScreenshotError> {
    state.set_enabled(enabled)
}

#[tauri::command(async)]
pub async fn screenshot_pick_save_dir(
    window: WebviewWindow,
    state: State<'_, ScreenshotState>,
    title: String,
) -> Result<Option<String>, ScreenshotError> {
    state.pick_save_dir(&window, &title).await
}

#[tauri::command]
pub fn screenshot_request_access(state: State<'_, ScreenshotState>) -> ShotStatus {
    state.request_access()
}

#[tauri::command(async)]
pub async fn screenshot_start(
    state: State<'_, ScreenshotState>,
    mode: Option<String>,
    hide_self: Option<bool>,
) -> Result<SessionView, ScreenshotError> {
    let state = (*state).clone();
    let settings = state.settings();
    let mode = mode.unwrap_or_else(|| "capture".to_string());
    let hide = hide_self.unwrap_or(settings.hide_self);
    tauri::async_runtime::spawn_blocking(move || state.start(&mode, hide))
        .await
        .map_err(|error| {
            eprintln!("screenshot start: {error}");
            ScreenshotError::new("capture_failed")
        })?
}

#[tauri::command]
pub fn screenshot_current(
    state: State<'_, ScreenshotState>,
) -> Result<SessionView, ScreenshotError> {
    state.current()
}

#[tauri::command]
pub fn screenshot_overlay_ready(
    window: WebviewWindow,
    state: State<'_, ScreenshotState>,
    session_id: u64,
) -> Result<(), ScreenshotError> {
    let active = state.current().ok().map(|view| view.id);
    super::windows::reveal_armed(&window, session_id, active);
    Ok(())
}

#[tauri::command(async)]
pub async fn screenshot_frame(
    state: State<'_, ScreenshotState>,
    session_id: u64,
    index: u32,
) -> Result<tauri::ipc::Response, ScreenshotError> {
    let state = (*state).clone();
    tauri::async_runtime::spawn_blocking(move || state.frame(session_id, index))
        .await
        .map_err(|error| {
            eprintln!("screenshot frame: {error}");
            ScreenshotError::new("capture_failed")
        })?
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub fn screenshot_editor_commit(
    state: State<'_, ScreenshotState>,
    session_id: u64,
    base_version: u64,
    document: EditorDocument,
) -> Result<SessionView, ScreenshotError> {
    state.commit(session_id, base_version, document)
}

#[tauri::command]
pub fn screenshot_editor_undo(
    state: State<'_, ScreenshotState>,
    session_id: u64,
) -> Result<SessionView, ScreenshotError> {
    state.undo(session_id)
}

#[tauri::command]
pub fn screenshot_editor_redo(
    state: State<'_, ScreenshotState>,
    session_id: u64,
) -> Result<SessionView, ScreenshotError> {
    state.redo(session_id)
}

#[tauri::command]
pub fn screenshot_cancel(
    state: State<'_, ScreenshotState>,
    session_id: u64,
) -> Result<(), ScreenshotError> {
    state.cancel_session(session_id)
}

#[tauri::command]
pub fn screenshot_delay_cancel() {
    super::session::cancel_capture_delay();
}

#[tauri::command]
pub fn screenshot_finish(
    state: State<'_, ScreenshotState>,
    session_id: u64,
) -> Result<(), ScreenshotError> {
    state.finish(session_id)
}

#[tauri::command(async)]
pub async fn screenshot_recognize_text(
    png_base64: String,
) -> Result<super::ocr::OcrText, ScreenshotError> {
    tauri::async_runtime::spawn_blocking(move || super::ocr::recognize(&png_base64))
        .await
        .map_err(|error| {
            eprintln!("screenshot ocr: {error}");
            ScreenshotError::new("capture_failed")
        })?
}

#[tauri::command]
pub fn screenshot_copy_text(app: AppHandle, text: String) -> Result<(), ScreenshotError> {
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.len() > 1024 * 1024 {
        return Err(ScreenshotError::new("invalid_input"));
    }
    if let Some(clipboard) = app.try_state::<crate::clipboard::ClipboardState>() {
        clipboard
            .note_text(trimmed, "screenshot")
            .map_err(|error| {
                eprintln!("screenshot ocr clipboard: {}", error.code);
                ScreenshotError::new(match error.code {
                    "busy" => "busy",
                    "too_large" => "too_large",
                    "invalid_input" => "invalid_input",
                    _ => "storage",
                })
            })?;
    } else {
        super::ocr::copy_text(trimmed)?;
    }
    Ok(())
}

#[tauri::command]
pub fn screenshot_library_favorite(
    state: State<'_, ScreenshotState>,
    id: i64,
    path: String,
    value: bool,
) -> Result<(), ScreenshotError> {
    state.favorite(id, &path, value)
}

#[tauri::command]
pub fn screenshot_library_list(
    state: State<'_, ScreenshotState>,
    query: Option<String>,
    category: Option<String>,
) -> Vec<super::library::LibraryItem> {
    state.library_filtered(query.as_deref(), category.as_deref())
}

#[tauri::command]
pub fn screenshot_library_delete(
    state: State<'_, ScreenshotState>,
    targets: Vec<(i64, String)>,
    delete_file: bool,
) -> Result<(), ScreenshotError> {
    state.library_delete(&targets, delete_file)
}

#[tauri::command]
pub fn screenshot_library_copy(
    state: State<'_, ScreenshotState>,
    id: i64,
) -> Result<(), ScreenshotError> {
    state.library_copy(id)
}

#[tauri::command(async)]
pub fn screenshot_edit_clipboard(
    state: State<'_, ScreenshotState>,
    clipboard: State<'_, crate::clipboard::ClipboardState>,
    id: i64,
) -> Result<SessionView, ScreenshotError> {
    let bytes = clipboard
        .image(id, false)
        .map_err(|_| ScreenshotError::new("not_found"))?;
    if !bytes.starts_with(b"\x89PNG") {
        return Err(ScreenshotError::new("invalid_input"));
    }
    state.edit_encoded(&bytes)
}

#[tauri::command(async)]
pub async fn screenshot_library_edit(
    state: State<'_, ScreenshotState>,
    id: i64,
) -> Result<SessionView, ScreenshotError> {
    let state = (*state).clone();
    tauri::async_runtime::spawn_blocking(move || state.library_edit(id))
        .await
        .map_err(|error| {
            eprintln!("screenshot library edit: {error}");
            ScreenshotError::new("capture_failed")
        })?
}

#[tauri::command]
pub fn screenshot_library_path(
    state: State<'_, ScreenshotState>,
    id: i64,
) -> Result<String, ScreenshotError> {
    state.library_path(id)
}

#[tauri::command(async)]
pub async fn screenshot_library_pin(
    state: State<'_, ScreenshotState>,
    id: i64,
) -> Result<u8, ScreenshotError> {
    // Read the pointer before the file is decoded. A large picture can take
    // long enough for the pointer to reach another display.
    let monitor = super::capture::monitor_under_cursor();
    let state = (*state).clone();
    let prepare = state.clone();
    // Decoding on this command, then waiting for the pin page to paint, blocks
    // the click until the new window has finished loading.
    let placed =
        tauri::async_runtime::spawn_blocking(move || prepare.prepare_library_pin(id, monitor))
            .await
            .map_err(|error| {
                eprintln!("screenshot library pin: {error}");
                ScreenshotError::new("capture_failed")
            })??;
    state.present_clipboard_pin(placed)
}

#[tauri::command(async)]
pub async fn screenshot_library_recognize(
    state: State<'_, ScreenshotState>,
    id: i64,
) -> Result<super::ocr::OcrText, ScreenshotError> {
    let state = (*state).clone();
    tauri::async_runtime::spawn_blocking(move || state.library_recognize(id))
        .await
        .map_err(|error| {
            eprintln!("screenshot library ocr: {error}");
            ScreenshotError::new("capture_failed")
        })?
}

#[tauri::command(async)]
pub async fn screenshot_pin_clipboard(
    clipboard: State<'_, crate::clipboard::ClipboardState>,
    shots: State<'_, ScreenshotState>,
    id: i64,
) -> Result<u8, ScreenshotError> {
    // Read the pointer before the image leaves disk. A large clipboard file
    // can take long enough for the pointer to reach another display.
    let monitor = super::capture::monitor_under_cursor();
    let bytes = clipboard.image(id, false).map_err(|error| {
        ScreenshotError::new(match error.code {
            "not_found" => "not_found",
            "too_large" => "too_large",
            _ => "storage",
        })
    })?;
    let shots = (*shots).clone();
    // Resize away from the window call. Opening the pin while this task is
    // still awaited deadlocks the main thread, so the click never finishes.
    let placed = tauri::async_runtime::spawn_blocking(move || {
        super::session::place_clipboard_image(bytes, monitor)
    })
    .await
    .map_err(|error| {
        eprintln!("clipboard pin: {error}");
        ScreenshotError::new("capture_failed")
    })??;
    shots.present_clipboard_pin(placed)
}

#[tauri::command(async)]
pub async fn screenshot_library_thumb(
    state: State<'_, ScreenshotState>,
    id: i64,
) -> Result<tauri::ipc::Response, ScreenshotError> {
    let state = (*state).clone();
    let bytes = tauri::async_runtime::spawn_blocking(move || state.library_thumb(id))
        .await
        .map_err(|error| {
            eprintln!("screenshot thumb: {error}");
            ScreenshotError::new("storage")
        })??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn screenshot_scroll_stop() {
    super::scroll::request_stop();
}

#[tauri::command]
pub fn screenshot_scroll_set_auto(
    state: State<'_, ScreenshotState>,
    enabled: bool,
) -> Result<ShotSettings, ScreenshotError> {
    state.set_scroll_auto(enabled)
}

#[tauri::command]
pub fn screenshot_scroll_set_speed(speed: u8) {
    super::scroll::set_speed(speed);
}

#[tauri::command(async)]
pub async fn screenshot_scroll_retry(
    state: State<'_, ScreenshotState>,
    session_id: u64,
) -> Result<(), ScreenshotError> {
    let state = (*state).clone();
    tauri::async_runtime::spawn_blocking(move || state.scroll_retry(session_id))
        .await
        .map_err(|error| {
            eprintln!("screenshot scroll retry: {error}");
            ScreenshotError::new("capture_failed")
        })?
}

#[tauri::command(async)]
pub async fn screenshot_scroll(
    state: State<'_, ScreenshotState>,
    session_id: u64,
    monitor_index: u32,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), ScreenshotError> {
    let state = (*state).clone();
    tauri::async_runtime::spawn_blocking(move || {
        state.scroll_capture(session_id, monitor_index, x, y, width, height)
    })
    .await
    .map_err(|error| {
        eprintln!("screenshot scroll: {error}");
        ScreenshotError::new("capture_failed")
    })?
}

#[tauri::command(async)]
pub async fn screenshot_scroll_copy(
    state: State<'_, ScreenshotState>,
    session_id: u64,
) -> Result<CopyResult, ScreenshotError> {
    let state = (*state).clone();
    tauri::async_runtime::spawn_blocking(move || state.copy_frame(session_id))
        .await
        .map_err(|error| {
            eprintln!("screenshot scroll copy: {error}");
            ScreenshotError::new("storage")
        })?
}

#[tauri::command(async)]
pub async fn screenshot_scroll_save(
    state: State<'_, ScreenshotState>,
    session_id: u64,
) -> Result<SaveResult, ScreenshotError> {
    let state = (*state).clone();
    tauri::async_runtime::spawn_blocking(move || state.save_frame(session_id))
        .await
        .map_err(|error| {
            eprintln!("screenshot scroll save: {error}");
            ScreenshotError::new("storage")
        })?
}

#[tauri::command]
pub fn screenshot_copy(
    state: State<'_, ScreenshotState>,
    session_id: Option<u64>,
    png_base64: String,
) -> Result<CopyResult, ScreenshotError> {
    if let Some(id) = session_id {
        state.check_session(id)?;
    }
    state.copy_png(&png_base64)
}

#[tauri::command(async)]
pub async fn screenshot_save(
    state: State<'_, ScreenshotState>,
    session_id: u64,
    png_base64: String,
    directory: Option<String>,
    note: Option<String>,
) -> Result<SaveResult, ScreenshotError> {
    let state = (*state).clone();
    tauri::async_runtime::spawn_blocking(move || {
        state.save_png(
            session_id,
            &png_base64,
            directory.as_deref(),
            note.as_deref(),
        )
    })
    .await
    .map_err(|error| {
        eprintln!("screenshot save: {error}");
        ScreenshotError::new("storage")
    })?
}

#[tauri::command]
pub fn screenshot_reveal_saved(
    state: State<'_, ScreenshotState>,
    session_id: u64,
) -> Result<(), ScreenshotError> {
    state.reveal_saved(session_id)
}

#[tauri::command]
pub fn screenshot_adopt_pin(
    state: State<'_, ScreenshotState>,
    session_id: u64,
    window: WebviewWindow,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale_factor: f64,
    crop_x: f64,
    crop_y: f64,
    page_width: f64,
    page_height: f64,
) -> Result<bool, ScreenshotError> {
    let app = window.app_handle().clone();
    state.check_session(session_id)?;
    super::windows::adopt_overlay(
        &app,
        window.label(),
        x.round() as i32,
        y.round() as i32,
        width.round().max(1.0) as u32,
        height.round().max(1.0) as u32,
        scale_factor,
        crop_x,
        crop_y,
        page_width,
        page_height,
    )
}

#[tauri::command]
pub fn screenshot_overlay_opacity(
    window: WebviewWindow,
    opacity: f64,
) -> Result<(), ScreenshotError> {
    super::windows::set_overlay_opacity(window, opacity)
}

#[tauri::command]
pub fn screenshot_release_pin(window: WebviewWindow) -> Result<(), ScreenshotError> {
    let app = window.app_handle().clone();
    super::windows::release_overlay(&app, window.label())
}

#[tauri::command]
pub fn screenshot_pin(
    state: State<'_, ScreenshotState>,
    png_base64: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    scale_factor: f64,
) -> Result<u8, ScreenshotError> {
    state.pin(&png_base64, x, y, width, height, scale_factor)
}

#[tauri::command]
pub fn screenshot_pin_ready(state: State<'_, ScreenshotState>, slot: u8) {
    state.pin_ready(slot);
}

#[tauri::command]
pub fn screenshot_pin_image(
    state: State<'_, ScreenshotState>,
    slot: u8,
) -> Result<tauri::ipc::Response, ScreenshotError> {
    Ok(tauri::ipc::Response::new(state.pin_png(slot)?))
}

#[tauri::command]
pub fn screenshot_pin_copy(
    state: State<'_, ScreenshotState>,
    slot: u8,
) -> Result<CopyResult, ScreenshotError> {
    state.pin_copy(slot)
}

#[tauri::command]
pub fn screenshot_pin_close(
    state: State<'_, ScreenshotState>,
    slot: u8,
) -> Result<(), ScreenshotError> {
    state.pin_close(slot)
}

#[tauri::command]
pub fn screenshot_pin_rotate(
    state: State<'_, ScreenshotState>,
    slot: u8,
) -> Result<(), ScreenshotError> {
    state.pin_rotate(slot)
}

#[tauri::command]
pub fn screenshot_pin_click_through(
    state: State<'_, ScreenshotState>,
    slot: u8,
    enabled: bool,
) -> Result<(), ScreenshotError> {
    state.pin_click_through(slot, enabled)
}

#[tauri::command]
pub fn screenshot_open_capture(app: AppHandle) {
    capture_from_app(&app);
}

pub fn screenshot_open_record(app: AppHandle) {
    super::session::record_from_hotkey(&app);
}

pub fn screenshot_open_scroll(app: AppHandle) {
    super::session::scroll_from_hotkey(&app);
}

pub fn screenshot_open_ocr(app: AppHandle) {
    super::session::ocr_from_hotkey(&app);
}

pub fn screenshot_menu_copy(app: &AppHandle, id: i64) {
    if let Some(state) = app.try_state::<super::session::ScreenshotState>() {
        let _ = state.library_copy(id);
    }
}

pub fn screenshot_menu_shots(app: &AppHandle) -> Vec<(i64, String)> {
    let Some(state) = app.try_state::<super::session::ScreenshotState>() else {
        return Vec::new();
    };
    state
        .library_list(None)
        .into_iter()
        .take(6)
        .map(|item| {
            let label = item
                .text
                .as_deref()
                .map(str::trim)
                .filter(|text| !text.is_empty())
                .unwrap_or(item.name.as_str());
            (item.id, label.to_string())
        })
        .collect()
}

#[tauri::command]
pub fn screenshot_record_start(
    state: State<'_, ScreenshotState>,
    session_id: u64,
    monitor_index: u32,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    format: String,
    cursor: String,
    speaker: bool,
    microphone: bool,
    speaker_device: String,
    microphone_device: String,
) -> Result<(), ScreenshotError> {
    state.start_record(
        session_id,
        monitor_index,
        x,
        y,
        width,
        height,
        &format,
        &cursor,
        speaker,
        microphone,
        &speaker_device,
        &microphone_device,
    )
}

#[derive(serde::Serialize)]
pub struct AudioDevices {
    pub speakers: Vec<String>,
    pub microphones: Vec<String>,
}

#[tauri::command(async)]
pub async fn screenshot_audio_devices() -> AudioDevices {
    let (speakers, microphones) = tauri::async_runtime::spawn_blocking(super::audio::list_devices)
        .await
        .unwrap_or_default();
    AudioDevices {
        speakers,
        microphones,
    }
}

#[tauri::command]
pub fn screenshot_camera_open(
    state: State<'_, ScreenshotState>,
    monitor_index: u32,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    device_id: String,
) -> Result<bool, ScreenshotError> {
    state.open_camera_preview(monitor_index, x, y, width, height, &device_id)
}

#[tauri::command]
pub fn screenshot_camera_close(app: AppHandle) {
    super::windows::close_camera(&app);
}

#[tauri::command]
pub fn screenshot_record_stop(generation: Option<u64>) {
    super::record::stop_generation(generation);
}

#[tauri::command]
pub fn screenshot_record_pause(
    app: AppHandle,
    generation: Option<u64>,
) -> Result<(), ScreenshotError> {
    super::record::set_paused_generation(true, generation)?;
    let _ = app.emit(
        "screenshot://record",
        serde_json::json!({ "phase": "paused", "generation": super::record::generation() }),
    );
    Ok(())
}

#[tauri::command]
pub fn screenshot_record_resume(
    app: AppHandle,
    generation: Option<u64>,
) -> Result<(), ScreenshotError> {
    super::record::set_paused_generation(false, generation)?;
    let _ = app.emit(
        "screenshot://record",
        serde_json::json!({ "phase": "recording", "generation": super::record::generation() }),
    );
    Ok(())
}

#[tauri::command]
pub fn screenshot_record_preview(
    generation: Option<u64>,
) -> Result<tauri::ipc::Response, ScreenshotError> {
    Ok(tauri::ipc::Response::new(
        super::record::preview_bytes_generation(generation)?,
    ))
}

#[tauri::command]
pub fn screenshot_record_held() -> bool {
    super::record::has_held()
}

#[tauri::command]
pub fn screenshot_record_meta() -> Result<serde_json::Value, ScreenshotError> {
    let (bytes, format) = super::record::preview_meta()?;
    Ok(
        serde_json::json!({ "bytes": bytes, "format": format, "generation": super::record::generation() }),
    )
}

#[tauri::command]
pub fn screenshot_record_download(
    app: AppHandle,
    generation: Option<u64>,
) -> Result<SaveResult, ScreenshotError> {
    let path = super::record::download_preview_generation(generation)?;
    if let Some(state) = app.try_state::<ScreenshotState>() {
        state.remember_file(std::path::Path::new(&path), None);
    }
    Ok(SaveResult { path })
}

#[tauri::command]
pub fn screenshot_record_copy(
    app: AppHandle,
    generation: Option<u64>,
) -> Result<(), ScreenshotError> {
    super::record::copy_preview_generation(&app, generation)
}

#[tauri::command]
pub fn screenshot_record_close(app: AppHandle, generation: Option<u64>) {
    super::record::close_preview_generation(&app, generation);
}

#[tauri::command]
pub fn screenshot_record_discard(app: AppHandle) {
    super::record::discard_held_preview(&app);
}

fn capture_from_app(app: &AppHandle) {
    super::session::capture_from_hotkey(app);
}

pub fn screenshot_is_enabled(app: &AppHandle) -> bool {
    app.try_state::<ScreenshotState>()
        .is_none_or(|state| state.settings().enabled)
}

#[tauri::command]
pub async fn screenshot_studio_image(
    state: State<'_, ScreenshotState>,
    id: i64,
) -> Result<tauri::ipc::Response, ScreenshotError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        state.studio_image(id).map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|_| ScreenshotError::new("storage"))?
}
#[tauri::command]
pub async fn screenshot_studio_save(
    state: State<'_, ScreenshotState>,
    png_base64: String,
) -> Result<String, ScreenshotError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if png_base64.len() > 90 * 1024 * 1024 {
            return Err(ScreenshotError::new("invalid_input"));
        }
        let bytes = super::bytes::decode_base64(&png_base64)?;
        let (width, height) = super::bytes::image_size(&bytes)?;
        if !bytes.starts_with(b"\x89PNG\r\n\x1a\n")
            || width.max(height) > 16384
            || u64::from(width) * u64::from(height) > 16_000_000
        {
            return Err(ScreenshotError::new("invalid_input"));
        }
        let (w, h, rgba) = super::bytes::decode_rgba_png(&bytes)?;
        let data = super::bytes::encode_png(w, h, &rgba)?;
        let dir = super::session::resolve_save_directory(None, &state.settings().save_dir)?;
        std::fs::create_dir_all(&dir).map_err(|_| ScreenshotError::new("storage"))?;
        let path =
            super::session::write_new_image(&dir, &super::clock::local_stamp(), "png", &data)?;
        state.remember_file(&path, None);
        Ok(path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|_| ScreenshotError::new("storage"))?
}
#[tauri::command]
pub async fn screenshot_split(
    state: State<'_, ScreenshotState>,
    id: Option<i64>,
    session_id: Option<u64>,
    height: u32,
) -> Result<usize, ScreenshotError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (w, h, pixels) = match (id, session_id) {
            (Some(id), None) => {
                let im = image::load_from_memory(&state.studio_image(id)?)
                    .map_err(|_| ScreenshotError::new("invalid_input"))?
                    .into_rgba8();
                (im.width(), im.height(), im.into_raw())
            }
            (None, Some(s)) => state.frame_pixels(s)?,
            _ => return Err(ScreenshotError::new("invalid_input")),
        };
        let dir = super::session::resolve_save_directory(None, &state.settings().save_dir)?;
        std::fs::create_dir_all(&dir).map_err(|_| ScreenshotError::new("storage"))?;
        let paths = split_parts(&dir, w, h, &pixels, height)?;
        for path in &paths {
            state.remember_file(path, None);
        }
        Ok(paths.len())
    })
    .await
    .map_err(|_| ScreenshotError::new("storage"))?
}
fn split_parts(
    dir: &std::path::Path,
    w: u32,
    h: u32,
    pixels: &[u8],
    height: u32,
) -> Result<Vec<std::path::PathBuf>, ScreenshotError> {
    if w == 0
        || h == 0
        || !(128..=16384).contains(&height)
        || h.div_ceil(height) > 100
        || u64::from(w) * u64::from(h) != pixels.len() as u64 / 4
        || pixels.len() % 4 != 0
    {
        return Err(ScreenshotError::new("invalid_input"));
    }
    let stamp = super::clock::local_stamp();
    let mut paths = vec![];
    for (i, chunk) in pixels.chunks(w as usize * 4 * height as usize).enumerate() {
        let part = super::bytes::encode_png(w, (chunk.len() / 4 / w as usize) as u32, chunk)
            .and_then(|data| {
                super::session::write_new_image(dir, &format!("{stamp}_{:03}", i + 1), "png", &data)
            });
        match part {
            Ok(path) => paths.push(path),
            Err(e) => {
                for path in paths {
                    let _ = std::fs::remove_file(path);
                }
                return Err(e);
            }
        }
    }
    Ok(paths)
}
#[test]
fn split_keeps_last_partial_row() {
    let dir = std::env::temp_dir();
    let data = (0..257 * 4).map(|i| i as u8).collect::<Vec<_>>();
    let paths = split_parts(&dir, 1, 257, &data, 128).unwrap();
    assert_eq!(paths.len(), 3);
    let mut all = vec![];
    for p in paths {
        all.extend(
            super::bytes::decode_rgba_png(&std::fs::read(&p).unwrap())
                .unwrap()
                .2,
        );
        std::fs::remove_file(p).unwrap();
    }
    assert_eq!(all, data);
    assert!(split_parts(&dir, 1, 257, &data, 0).is_err());
}
#[tauri::command]
pub async fn screenshot_record_trim(
    state: State<'_, ScreenshotState>,
    generation: u64,
    start: u32,
    end: u32,
) -> Result<String, ScreenshotError> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = super::record::trim_held(generation, start, end)?;
        state.remember_file(&path, None);
        Ok(path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|_| ScreenshotError::new("storage"))?
}
