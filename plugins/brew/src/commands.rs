use serde_json::Value;

use super::error::BrewError;
use super::service::state;

pub fn dispatch(command: &str, payload: &Value) -> Result<Value, BrewError> {
    let state = state().ok_or_else(|| BrewError::new("not_loaded"))?;
    let value = match command {
        "brew.status" => serde_json::to_value(state.status()?).map_err(json_error)?,
        "brew.set_enabled" => serde_json::to_value(state.set_enabled(flag(payload, "enabled"))?).map_err(json_error)?,
        "brew.snapshot" => serde_json::to_value(state.snapshot()?).map_err(json_error)?,
        "brew.cached" => serde_json::to_value(state.cached()?).map_err(json_error)?,
        "brew.check_updates" => serde_json::to_value(state.check_updates()?).map_err(json_error)?,
        "brew.search" => serde_json::to_value(state.search(text(payload, "query"))?).map_err(json_error)?,
        "brew.find" => serde_json::to_value(state.find(payload)?).map_err(json_error)?,
        "brew.install" => serde_json::to_value(state.install(text(payload, "kind"), text(payload, "name"), text(payload, "prompt"))?).map_err(json_error)?,
        "brew.upgrade" => serde_json::to_value(state.upgrade(text(payload, "kind"), text(payload, "name"), text(payload, "prompt"))?).map_err(json_error)?,
        "brew.upgrade_all" => serde_json::to_value(state.upgrade_all(text(payload, "prompt"))?).map_err(json_error)?,
        "brew.uninstall" => serde_json::to_value(state.uninstall(text(payload, "kind"), text(payload, "name"), text(payload, "prompt"))?).map_err(json_error)?,
        "brew.pin" => serde_json::to_value(state.pin(text(payload, "kind"), text(payload, "name"), flag(payload, "pinned"))?).map_err(json_error)?,
        "brew.open" => {
            state.open_app(text(payload, "kind"), text(payload, "name"))?;
            Value::Null
        }
        _ => return Err(BrewError::new("unknown_command")),
    };
    Ok(value)
}

fn text<'a>(payload: &'a Value, key: &str) -> &'a str {
    payload.get(key).and_then(|value| value.as_str()).unwrap_or("")
}

fn flag(payload: &Value, key: &str) -> bool {
    payload.get(key).and_then(|value| value.as_bool()).unwrap_or(false)
}

fn json_error(_: serde_json::Error) -> BrewError {
    BrewError::new("unknown")
}
