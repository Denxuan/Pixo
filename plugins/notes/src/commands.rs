use serde_json::{json, Value};

use super::error::NotesError;
use super::store::NoteSummary;

pub fn dispatch(command: &str, payload: &Value) -> Result<Value, NotesError> {
    let app = crate::state().ok_or_else(|| NotesError::new("storage"))?;
    match command {
        "notes.status" => app.status(),
        "notes.set_enabled" => app.set_enabled(flag(payload, "enabled")),
        "notes.list" => app.list(query(payload)),
        "notes.get" => app.get(id(payload)?),
        "notes.save" => app.save(optional_id(payload), body(payload)?),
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
    payload
        .get("id")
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
