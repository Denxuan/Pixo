use serde_json::Value;

use super::error::DevtoolsError;

pub fn dispatch(command: &str, payload: &Value) -> Result<Value, DevtoolsError> {
    let app = crate::state().ok_or_else(|| DevtoolsError::new("storage"))?;
    match command {
        "devtools.search" => Ok(super::tray::search(payload)),
        "devtools.status" => app.status(),
        "devtools.scan_qr" if app.status()?["enabled"] == true => super::qr::scan(payload),
        "devtools.set_enabled" => app.set_enabled(flag(payload, "enabled")),
        _ => Err(DevtoolsError::new("unknown_command")),
    }
}

fn flag(payload: &Value, key: &str) -> bool {
    payload
        .get(key)
        .and_then(|value| value.as_bool())
        .unwrap_or(false)
}
