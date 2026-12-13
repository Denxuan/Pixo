use tauri::State;

use super::error::ClipboardError;
use super::model::{
    ClipKind, CopyOutcome, Detail, InstalledApp, ListPage, RevealOutcome, Settings, SettingsUpdate,
    SourceMark, Status, Summary,
};
use super::service::ClipboardState;

#[tauri::command]
pub fn clipboard_list(
    state: State<'_, ClipboardState>,
    query: Option<String>,
    kind: Option<String>,
    pinned_only: Option<bool>,
    cursor: Option<String>,
    limit: Option<u32>,
    recent: Option<bool>,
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
        recent.unwrap_or(false),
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

#[tauri::command]
pub fn clipboard_copy(
    app: tauri::AppHandle,
    state: State<'_, ClipboardState>,
    id: i64,
    plain: Option<bool>,
    paste: Option<bool>,
) -> Result<CopyOutcome, ClipboardError> {
    let mut outcome = state.copy(id, plain.unwrap_or(false))?;
    if paste.unwrap_or(false) && outcome.missing.is_empty() {
        let schedule = super::paste::schedule(&app);
        match schedule {
            Ok(()) => outcome.pasted = true,
            Err(code) => outcome.paste_error = Some(code.to_string()),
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
pub fn clipboard_paste_text(
    app: tauri::AppHandle,
    state: State<'_, ClipboardState>,
    text: String,
) -> Result<(), ClipboardError> {
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.chars().count() > 4_000 {
        return Err(ClipboardError::new("invalid_input"));
    }
    state.note_text(trimmed, "pasted")?;
    let schedule = super::paste::schedule(&app);
    let _ = schedule;
    Ok(())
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
) -> Result<Status, ClipboardError> {
    state.set_paused(paused)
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

#[tauri::command]
pub fn clipboard_show_panel(app: tauri::AppHandle) {
    crate::shortcut::show_panel(&app);
}
