use std::collections::BTreeMap;
use std::path::Path;

use super::error::ApiError;
use super::model::{Document, MAX_PROTO_FILE, MAX_PROTO_TOTAL};
use super::store::Store;

pub fn export_collection(store: &Store, collection_id: i64) -> Result<serde_json::Value, ApiError> {
    let collections = store.collections()?;
    let collection = collections
        .iter()
        .find(|item| item["id"].as_i64() == Some(collection_id))
        .cloned()
        .ok_or_else(|| ApiError::new("not_found"))?;
    let folders = collection["folders"].as_array().cloned().unwrap_or_default();
    let requests = collection["requests"].as_array().cloned().unwrap_or_default();
    let items = children_of(store, &folders, &requests, None)?;
    let variables = collection["variables"].as_array().cloned().unwrap_or_default();
    let variables = variables
        .into_iter()
        .map(|mut variable| {
            if variable["secret"].as_bool() == Some(true) {
                variable.as_object_mut().map(|object| object.remove("value"));
            }
            variable
        })
        .collect::<Vec<_>>();
    let proto_sets = proto_sets_for(store, collection_id)?;
    Ok(serde_json::json!({
        "kind": "pixo-api-collection",
        "version": 1,
        "name": collection["name"],
        "variables": variables,
        "items": items,
        "protoSets": proto_sets,
    }))
}

fn children_of(store: &Store, folders: &[serde_json::Value], requests: &[serde_json::Value], parent: Option<i64>) -> Result<Vec<serde_json::Value>, ApiError> {
    let mut into = Vec::new();
    let mut nested = folders.iter().filter(|folder| folder["parentId"].as_i64() == parent).cloned().collect::<Vec<_>>();
    nested.sort_by_key(|folder| folder["sort"].as_i64().unwrap_or(0));
    for folder in nested {
        let id = folder["id"].as_i64().ok_or_else(ApiError::invalid)?;
        into.push(serde_json::json!({
            "type": "folder",
            "name": folder["name"],
            "items": children_of(store, folders, requests, Some(id))?,
        }));
    }
    let mut own = requests.iter().filter(|request| request["folderId"].as_i64() == parent).cloned().collect::<Vec<_>>();
    own.sort_by_key(|request| request["sort"].as_i64().unwrap_or(0));
    for request in own {
        let id = request["id"].as_i64().ok_or_else(ApiError::invalid)?;
        let row = store.request(id)?;
        into.push(serde_json::json!({
            "type": "request",
            "name": row.name,
            "protocol": row.document.protocol,
            "document": row.document,
        }));
    }
    Ok(into)
}

fn proto_sets_for(store: &Store, collection_id: i64) -> Result<Vec<serde_json::Value>, ApiError> {
    let mut ids = Vec::new();
    for id in store.collection_request_ids(collection_id)? {
        let row = store.request(id)?;
        if let Some(grpc) = row.document.grpc {
            if grpc.proto_set_id > 0 && !ids.contains(&grpc.proto_set_id) {
                ids.push(grpc.proto_set_id);
            }
        }
    }
    let mut sets = Vec::new();
    let mut total = 0u64;
    for id in ids {
        let name = store.proto_name(id).unwrap_or_else(|_| format!("proto-{id}"));
        let dir = store.root().join("protos").join(id.to_string());
        let mut files = Vec::new();
        if dir.is_dir() {
            collect_texts(&dir, &dir, &mut files, &mut total)?;
        }
        sets.push(serde_json::json!({ "id": id, "name": name, "files": files }));
    }
    Ok(sets)
}

fn collect_texts(root: &Path, dir: &Path, files: &mut Vec<serde_json::Value>, total: &mut u64) -> Result<(), ApiError> {
    for entry in std::fs::read_dir(dir).map_err(storage)? {
        let entry = entry.map_err(storage)?;
        let path = entry.path();
        if path.is_dir() {
            collect_texts(root, &path, files, total)?;
            continue;
        }
        let len = entry.metadata().map_err(storage)?.len();
        if len > MAX_PROTO_FILE {
            return Err(ApiError::new("too_large"));
        }
        *total += len;
        if *total > MAX_PROTO_TOTAL {
            return Err(ApiError::new("too_large"));
        }
        let text = std::fs::read_to_string(&path).map_err(storage)?;
        let relative = path.strip_prefix(root).map_err(|_| ApiError::invalid())?;
        files.push(serde_json::json!({
            "path": relative.to_string_lossy().replace('\\', "/"),
            "text": text,
        }));
    }
    Ok(())
}

pub fn import_collection(store: &Store, value: &serde_json::Value, root: &Path) -> Result<i64, ApiError> {
    if value.get("kind").and_then(|item| item.as_str()) != Some("pixo-api-collection") || value.get("version").and_then(|item| item.as_i64()) != Some(1) {
        return Err(ApiError::new("import_invalid"));
    }
    let name = value.get("name").and_then(|item| item.as_str()).unwrap_or("").trim();
    if name.is_empty() {
        return Err(ApiError::new("import_invalid"));
    }
    let collection_id = store.save_collection(None, name)?;
    if let Some(variables) = value.get("variables").and_then(|item| item.as_array()) {
        for variable in variables {
            let var_name = variable.get("name").and_then(|item| item.as_str()).unwrap_or("");
            let secret = variable.get("secret").and_then(|item| item.as_bool()).unwrap_or(false);
            let var_value = if secret { "" } else { variable.get("value").and_then(|item| item.as_str()).unwrap_or("") };
            store.save_variable("collection", collection_id, var_name, var_value, secret)?;
        }
    }
    let mut proto_map = BTreeMap::new();
    if let Some(sets) = value.get("protoSets").and_then(|item| item.as_array()) {
        for set in sets {
            let old = set.get("id").and_then(|item| item.as_i64()).unwrap_or(0);
            let set_name = set.get("name").and_then(|item| item.as_str()).unwrap_or("proto");
            let new_id = store.save_proto_set(set_name)?;
            let dir = root.join("protos").join(new_id.to_string());
            std::fs::create_dir_all(&dir).map_err(storage)?;
            let mut total = 0u64;
            if let Some(files) = set.get("files").and_then(|item| item.as_array()) {
                for file in files {
                    let relative = file.get("path").and_then(|item| item.as_str()).unwrap_or("");
                    let text = file.get("text").and_then(|item| item.as_str()).unwrap_or("");
                    if relative.is_empty() || relative.contains("..") || relative.starts_with('/') || relative.starts_with("google/protobuf/") {
                        return Err(ApiError::new("import_invalid"));
                    }
                    total += text.len() as u64;
                    if text.len() as u64 > MAX_PROTO_FILE || total > MAX_PROTO_TOTAL {
                        return Err(ApiError::new("too_large"));
                    }
                    let path = dir.join(relative);
                    if let Some(parent) = path.parent() {
                        std::fs::create_dir_all(parent).map_err(storage)?;
                    }
                    std::fs::write(path, text).map_err(storage)?;
                }
            }
            if old > 0 {
                proto_map.insert(old, new_id);
            }
        }
    }
    if let Some(items) = value.get("items").and_then(|item| item.as_array()) {
        import_items(store, collection_id, None, items, &proto_map)?;
    }
    Ok(collection_id)
}

fn import_items(store: &Store, collection_id: i64, parent: Option<i64>, items: &[serde_json::Value], proto_map: &BTreeMap<i64, i64>) -> Result<(), ApiError> {
    for item in items {
        match item.get("type").and_then(|kind| kind.as_str()) {
            Some("folder") => {
                let name = item.get("name").and_then(|name| name.as_str()).unwrap_or("");
                let folder_id = store.save_folder(None, collection_id, parent, name)?;
                if let Some(children) = item.get("items").and_then(|items| items.as_array()) {
                    import_items(store, collection_id, Some(folder_id), children, proto_map)?;
                }
            }
            Some("request") => {
                let name = item.get("name").and_then(|name| name.as_str()).unwrap_or("");
                let mut document: Document = serde_json::from_value(item.get("document").cloned().unwrap_or(serde_json::Value::Null)).map_err(|_| ApiError::new("import_invalid"))?;
                if let Some(http) = document.http.as_mut() { http.extractions.clear(); }
                if let Some(grpc) = document.grpc.as_mut() {
                    if let Some(new_id) = proto_map.get(&grpc.proto_set_id) {
                        grpc.proto_set_id = *new_id;
                    }
                }
                store.save_request(None, collection_id, parent, name, &document)?;
            }
            _ => return Err(ApiError::new("import_invalid")),
        }
    }
    Ok(())
}

fn storage(error: impl std::fmt::Display) -> ApiError {
    eprintln!("api bundle: {error}");
    ApiError::new("storage")
}
