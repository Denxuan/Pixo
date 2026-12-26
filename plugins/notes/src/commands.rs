use serde_json::{json, Value};

use super::error::NotesError;
use super::store::NoteSummary;

pub fn dispatch(command: &str, payload: &Value) -> Result<Value, NotesError> {
    let app = crate::state().ok_or_else(|| NotesError::new("storage"))?;
    match command {
        "notes.status" => app.status(),
        "notes.set_enabled" => app.set_enabled(flag(payload, "enabled")),
        "notes.list" => app.list(query(payload)),
        "notes.groups" => app.groups(),
        "notes.group_create" => app.create_group(title(payload)),
        "notes.group_rename" => app.rename_group(id(payload)?, title(payload)),
        "notes.group_delete" => app.delete_group(id(payload)?),
        "notes.set_group" => app.set_group(id(payload)?, optional_id_key(payload, "groupId")),
        "notes.get" => app.get(id(payload)?),
        "notes.save" => app.save(optional_id(payload), body(payload)?, optional_id_key(payload, "groupId")),
        "notes.image" => app.image(id(payload)?, src(payload)?),
        "notes.import" => app.import_markdown(title(payload)),
        "notes.open_path" => app.open_path(path_text(payload)?),
        "notes.open_folder" => app.open_folder(title(payload)),
        "notes.workspace" => app.workspace_state(),
        "notes.create_file" => app.create_file(
            title(payload),
            payload.get("body").and_then(|value| value.as_str()).unwrap_or(""),
            payload.get("path").and_then(|value| value.as_str()),
        ),
        "notes.export_pending" => app.export_pending(id(payload)?, title(payload)),
        "notes.save_image" => app.save_image(id(payload)?, title(payload), body(payload)?),
        "notes.delete" => app.delete(id(payload)?),
        "notes.search" => app.search(payload),
        _ => Err(NotesError::new("unknown_command")),
    }
}

fn flag(payload: &Value, key: &str) -> bool {
    payload
        .get(key)
        .and_then(|value| value.as_bool())
        .unwrap_or(false)
}

fn id(payload: &Value) -> Result<i64, NotesError> {
    payload
        .get("id")
        .and_then(|value| value.as_i64())
        .filter(|value| *value > 0)
        .ok_or_else(|| NotesError::new("invalid_input"))
}

fn optional_id(payload: &Value) -> Option<i64> {
    optional_id_key(payload, "id")
}

fn optional_id_key(payload: &Value, key: &str) -> Option<i64> {
    payload
        .get(key)
        .and_then(|value| value.as_i64())
        .filter(|value| *value > 0)
}

fn body(payload: &Value) -> Result<&str, NotesError> {
    payload
        .get("body")
        .and_then(|value| value.as_str())
        .ok_or_else(|| NotesError::new("invalid_input"))
}

fn query(payload: &Value) -> &str {
    payload.get("query").and_then(|value| value.as_str()).unwrap_or("")
}

fn title(payload: &Value) -> &str {
    payload
        .get("title")
        .and_then(|value| value.as_str())
        .unwrap_or("")
}

fn path_text(payload: &Value) -> Result<&str, NotesError> {
    payload
        .get("path")
        .and_then(|value| value.as_str())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| NotesError::new("invalid_input"))
}

fn src(payload: &Value) -> Result<&str, NotesError> {
    payload
        .get("src")
        .and_then(|value| value.as_str())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| NotesError::new("invalid_input"))
}

pub fn search_items(notes: Vec<NoteSummary>, language: &str) -> Value {
    let untitled = if language.to_ascii_lowercase().starts_with("zh") {
        "未命名笔记"
    } else {
        "Untitled note"
    };
    json!({
        "items": notes.into_iter().map(|note| {
            let title = if note.title.is_empty() { untitled.to_string() } else { note.title.clone() };
            json!({
                "id": note.id.to_string(),
                "title": title,
                "subtitle": note.preview,
                "usedAt": note.updated_at,
                "focus": note.id.to_string(),
            })
        }).collect::<Vec<_>>()
    })
}

pub fn require_enabled() -> Result<(), NotesError> {
    let app = crate::state().ok_or_else(|| NotesError::new("storage"))?;
    if app.enabled()? {
        Ok(())
    } else {
        Err(NotesError::new("disabled"))
    }
}
