use serde_json::{json, Value};

use super::host;

pub fn handle(payload: &Value) -> Result<Value, ()> {
    let kind = payload.get("kind").and_then(|value| value.as_str()).unwrap_or("menu");
    if kind == "activate" {
        return activate(payload);
    }
    if !enabled() {
        return Ok(json!({ "enabled": false }));
    }
    Ok(menu(payload))
}

fn activate(payload: &Value) -> Result<Value, ()> {
    let item = payload.get("item").and_then(|value| value.as_str()).unwrap_or("");
    if item != "open" {
        return Err(());
    }
    host::show()?;
    Ok(Value::Null)
}

fn enabled() -> bool {
    crate::state()
        .and_then(|app| app.enabled().ok())
        .unwrap_or(false)
}

fn menu(payload: &Value) -> Value {
    let zh = payload
        .get("language")
        .and_then(|value| value.as_str())
        .unwrap_or("zh-CN")
        .to_ascii_lowercase()
        .starts_with("zh");
    json!({
        "title": if zh { "笔记" } else { "Notes" },
        "enabled": true,
        "items": [{ "id": "open", "title": if zh { "打开" } else { "Open" }, "enabled": true }]
    })
}
