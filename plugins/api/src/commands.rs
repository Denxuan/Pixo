use serde_json::Value;

use super::error::ApiError;
use super::model::{Document, SendPayload};

pub fn dispatch(command: &str, payload: &Value) -> Result<Value, ApiError> {
    let app = crate::state().ok_or_else(|| ApiError::new("storage"))?;
    if command == "api.search" {
        return app.search(text(payload, "query"));
    }
    if !matches!(command, "api.status" | "api.set_enabled") && !app.status()?.get("enabled").and_then(|item| item.as_bool()).unwrap_or(false) {
        return Err(ApiError::new("disabled"));
    }
    match command {
        "api.status" => app.status(),
        "api.set_enabled" => app.set_enabled(flag(payload, "enabled")),
        "api.collections" => app.collections(),
        "api.collection_save" => app.collection_save(opt_i64(payload, "id"), text(payload, "name")),
        "api.collection_delete" => app.collection_delete(need_i64(payload, "id")?),
        "api.folder_save" => app.folder_save(opt_i64(payload, "id"), need_i64(payload, "collectionId")?, opt_i64(payload, "parentId"), text(payload, "name")),
        "api.folder_delete" => app.folder_delete(need_i64(payload, "id")?),
        "api.request_get" => app.request_get(need_i64(payload, "id")?),
        "api.request_save" => {
            let document: Document = serde_json::from_value(payload.get("document").cloned().unwrap_or(Value::Null)).map_err(|_| ApiError::invalid())?;
            app.request_save(
                opt_i64(payload, "id"),
                need_i64(payload, "collectionId")?,
                opt_i64(payload, "folderId"),
                text(payload, "name"),
                document,
                text(payload, "authSecret"),
            )
        }
        "api.request_delete" => app.request_delete(need_i64(payload, "id")?),
        "api.request_duplicate" => app.request_duplicate(need_i64(payload, "id")?, text(payload, "name")),
        "api.reorder" => app.reorder(text(payload, "kind"), opt_i64(payload, "collectionId"), opt_i64(payload, "parentId"), &id_list(payload, "ids")),
        "api.environments" => app.environments(),
        "api.environment_save" => app.environment_save(opt_i64(payload, "id"), text(payload, "name"), text(payload, "baseUrl")),
        "api.environment_delete" => app.environment_delete(need_i64(payload, "id")?),
        "api.environment_activate" => app.environment_activate(opt_i64(payload, "id")),
        "api.globals_get" => app.globals_get(),
        "api.globals_save" => app.globals_save(payload),
        "api.variable_save" => app.variable_save(text(payload, "scope"), need_i64(payload, "ownerId")?, text(payload, "name"), text(payload, "value"), flag(payload, "secret")),
        "api.variable_delete" => app.variable_delete(text(payload, "scope"), need_i64(payload, "ownerId")?, text(payload, "name")),
        "api.exchange_send" => {
            let send: SendPayload = serde_json::from_value(payload.clone()).map_err(|_| ApiError::invalid())?;
            let streams = [send.events, send.output];
            let result = app.exchange_send(send);
            for stream in streams.into_iter().filter(|id| *id != 0) {
                crate::host::stream(stream, 2, &[]);
            }
            result
        }
        "api.exchange_cancel" => app.exchange_cancel(need_u64(payload, "exchangeId")?),
        "api.exchange_frame" => app.exchange_frame(need_u64(payload, "exchangeId")?, text(payload, "text")),
        "api.scope_auth" => app.scope_auth(need_i64(payload, "collectionId")?, opt_i64(payload, "folderId"), &payload["config"]),
        "api.spec_read" => app.spec_read(text(payload, "url"), text(payload, "title")),
        "api.spec_import" => app.spec_import(payload),
        "api.history_body" => app.history_body(need_i64(payload, "id")?),
        "api.history" => app.history(),
        "api.history_delete" => app.history_delete(need_i64(payload, "id")?),
        "api.history_clear" => app.history_clear(),
        "api.proto_import" => app.proto_import(text(payload, "title")),
        "api.proto_sets" => app.proto_sets(),
        "api.proto_delete" => app.proto_delete(need_i64(payload, "id")?),
        "api.proto_methods" => app.proto_methods(need_i64(payload, "protoSetId")?),
        "api.export_collection" => app.export_collection(need_i64(payload, "collectionId")?, text(payload, "title"), text(payload, "fileName")),
        "api.import_collection" => app.import_collection(text(payload, "title")),
        "api.save_body" => app.save_body(need_i64(payload, "historyId")?, text(payload, "title"), text(payload, "fileName")),
        "api.pick_file" => app.pick_file(text(payload, "title")),
        "api.settings_get" => app.settings_get(),
        "api.settings_set" => app.settings_set(opt_u64(payload, "timeoutSeconds"), opt_bool(payload, "followRedirects"), opt_text(payload, "ca"), text(payload, "title")),
        _ => Err(ApiError::new("unknown")),
    }
}

fn text<'a>(payload: &'a Value, key: &str) -> &'a str {
    payload.get(key).and_then(|value| value.as_str()).unwrap_or("")
}

fn opt_text<'a>(payload: &'a Value, key: &str) -> Option<&'a str> {
    match payload.get(key) {
        None | Some(Value::Null) => None,
        Some(value) => value.as_str(),
    }
}

fn flag(payload: &Value, key: &str) -> bool {
    payload.get(key).and_then(|value| value.as_bool()).unwrap_or(false)
}

fn opt_bool(payload: &Value, key: &str) -> Option<bool> {
    payload.get(key).and_then(|value| value.as_bool())
}

fn opt_i64(payload: &Value, key: &str) -> Option<i64> {
    payload.get(key).and_then(|value| value.as_i64())
}

fn need_i64(payload: &Value, key: &str) -> Result<i64, ApiError> {
    opt_i64(payload, key).ok_or_else(ApiError::invalid)
}

fn opt_u64(payload: &Value, key: &str) -> Option<u64> {
    payload.get(key).and_then(|value| value.as_u64())
}

fn need_u64(payload: &Value, key: &str) -> Result<u64, ApiError> {
    opt_u64(payload, key).ok_or_else(ApiError::invalid)
}

fn id_list(payload: &Value, key: &str) -> Vec<i64> {
    payload
        .get(key)
        .and_then(|value| value.as_array())
        .map(|items| items.iter().filter_map(|item| item.as_i64()).collect())
        .unwrap_or_default()
}
