use tauri::State;

use super::error::ClipboardError;
use super::model::{
    ClipKind, CopyOutcome, Detail, InstalledApp, ListPage, RevealOutcome, Settings, SettingsUpdate,
    SourceMark, Status, Summary,
};
use super::service::ClipboardState;

#[tauri::command]
pub fn clipboard_groups(
    state: State<'_, ClipboardState>,
    change: Option<super::store::groups::Change>,
) -> Result<Vec<super::store::groups::Group>, ClipboardError> {
    state.groups(change)
}

#[tauri::command]
pub fn clipboard_queue(
    app: tauri::AppHandle,
    state: State<'_, ClipboardState>,
    ids: Option<Vec<i64>>,
) -> Result<super::queue::Progress, ClipboardError> {
    super::queue::configure(&app, &state, ids)
}

#[tauri::command]
pub fn clipboard_list(
    state: State<'_, ClipboardState>,
    query: Option<String>,
    kind: Option<String>,
    pinned_only: Option<bool>,
    cursor: Option<String>,
    limit: Option<u32>,
) -> Result<ListPage, ClipboardError> {
    let kind = match kind
        .as_deref()
        .map(str::trim)
        .filter(|kind| !kind.is_empty())
    {
        None => None,
        Some(kind) => {
            Some(ClipKind::parse(kind).ok_or_else(|| ClipboardError::new("invalid_input"))?)
        }
    };
    let limit = limit.unwrap_or(200);
    if !(1..=5000).contains(&limit) {
        return Err(ClipboardError::new("invalid_input"));
    }
    state.list(
        query.as_deref(),
        kind,
        pinned_only.unwrap_or(false),
        cursor.as_deref(),
        limit,
    )
}

#[tauri::command]
pub fn clipboard_get(state: State<'_, ClipboardState>, id: i64) -> Result<Detail, ClipboardError> {
    state.get(id)
}

#[tauri::command]
pub fn clipboard_source_icon(source: String) -> Result<Option<SourceMark>, ClipboardError> {
    Ok(super::monitor::source_mark(&source))
}

#[tauri::command]
pub fn clipboard_installed_apps() -> Result<Vec<InstalledApp>, ClipboardError> {
    Ok(super::monitor::installed_apps())
}

#[tauri::command]
pub fn clipboard_image(
    state: State<'_, ClipboardState>,
    id: i64,
    thumb: Option<bool>,
) -> Result<tauri::ipc::Response, ClipboardError> {
    let bytes = state.image(id, thumb.unwrap_or(false))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Paste hides the nonactivating panel and posts Command-V on the main thread.
/// The copy itself can still take long enough that this command stays async.
#[tauri::command(async)]
pub fn clipboard_copy(
    app: tauri::AppHandle,
    state: State<'_, ClipboardState>,
    id: i64,
    plain: Option<bool>,
    paste: Option<bool>,
) -> Result<CopyOutcome, ClipboardError> {
    let mut outcome = state.copy(id, plain.unwrap_or(false))?;
    if paste.unwrap_or(false) && outcome.missing.is_empty() {
        if let Err(code) = super::paste::paste_now(&app) {
            outcome.paste_error = Some(code.to_string());
        }
    }
    Ok(outcome)
}

#[tauri::command]
pub fn clipboard_reveal(
    state: State<'_, ClipboardState>,
    id: i64,
) -> Result<RevealOutcome, ClipboardError> {
    let (existing, missing) = state.files_to_reveal(id)?;
    tauri_plugin_opener::reveal_items_in_dir(&existing).map_err(|error| {
        eprintln!("clipboard reveal: {error}");
        ClipboardError::new("unsupported")
    })?;
    Ok(RevealOutcome { missing })
}

#[tauri::command]
pub fn clipboard_ignore_next(state: State<'_, ClipboardState>) {
    state.arm_ignore_next();
}

#[tauri::command]
pub fn clipboard_set_pinned(
    state: State<'_, ClipboardState>,
    id: i64,
    pinned: bool,
) -> Result<(), ClipboardError> {
    state.set_pinned(id, pinned)
}

#[tauri::command]
pub fn clipboard_delete(
    state: State<'_, ClipboardState>,
    ids: Vec<i64>,
) -> Result<(), ClipboardError> {
    state.delete(ids)
}

#[tauri::command]
pub fn clipboard_clear(
    state: State<'_, ClipboardState>,
    keep_pinned: bool,
) -> Result<(), ClipboardError> {
    state.clear(keep_pinned)
}

#[tauri::command]
pub fn clipboard_read_now(state: State<'_, ClipboardState>) -> Result<Summary, ClipboardError> {
    state.read_now()
}

#[tauri::command]
pub fn clipboard_status(state: State<'_, ClipboardState>) -> Result<Status, ClipboardError> {
    Ok(state.status())
}

#[tauri::command]
pub fn clipboard_set_paused(
    state: State<'_, ClipboardState>,
    paused: bool,
    minutes: Option<u32>,
) -> Result<Status, ClipboardError> {
    state.pause_for(paused, minutes)
}

#[tauri::command]
pub fn clipboard_set_enabled(
    state: State<'_, ClipboardState>,
    enabled: bool,
) -> Result<Status, ClipboardError> {
    state.set_enabled(enabled)
}

#[tauri::command]
pub fn clipboard_get_settings(
    state: State<'_, ClipboardState>,
) -> Result<Settings, ClipboardError> {
    Ok(state.settings())
}

#[tauri::command]
pub fn clipboard_update_settings(
    state: State<'_, ClipboardState>,
    settings: SettingsUpdate,
) -> Result<Settings, ClipboardError> {
    state.update_settings(settings)
}

#[tauri::command]
pub fn clipboard_save_text(
    state: State<'_, ClipboardState>,
    title: String,
    body: String,
) -> Result<Summary, ClipboardError> {
    state.save_text(&title, &body)
}

#[tauri::command]
pub fn clipboard_set_label(
    state: State<'_, ClipboardState>,
    id: i64,
    label: Option<String>,
) -> Result<(), ClipboardError> {
    state.set_label(id, label.as_deref())
}

#[tauri::command(async)]
pub fn clipboard_copy_processed(
    state: State<'_, ClipboardState>,
    text: String,
) -> Result<(), ClipboardError> {
    state.note_text(&text, "clipboard").map(|_| ())
}
