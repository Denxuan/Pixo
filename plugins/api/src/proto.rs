use std::path::{Path, PathBuf};

use prost::Message;
use prost_reflect::{DescriptorPool, DynamicMessage, MessageDescriptor, MethodDescriptor};
use serde_json::de::Deserializer;

use super::error::ApiError;
use super::model::{MAX_PROTO_FILE, MAX_PROTO_FILES, MAX_PROTO_TOTAL};

const WELL_KNOWN: &[(&str, &str)] = &[
    ("google/protobuf/timestamp.proto", include_str!("../protos/google/protobuf/timestamp.proto")),
    ("google/protobuf/duration.proto", include_str!("../protos/google/protobuf/duration.proto")),
    ("google/protobuf/empty.proto", include_str!("../protos/google/protobuf/empty.proto")),
    ("google/protobuf/field_mask.proto", include_str!("../protos/google/protobuf/field_mask.proto")),
    ("google/protobuf/any.proto", include_str!("../protos/google/protobuf/any.proto")),
    ("google/protobuf/wrappers.proto", include_str!("../protos/google/protobuf/wrappers.proto")),
    ("google/protobuf/struct.proto", include_str!("../protos/google/protobuf/struct.proto")),
];

pub fn install_well_known(root: &Path) -> Result<PathBuf, ApiError> {
    let dir = root.join("protos").join("_well_known");
    for (relative, text) in WELL_KNOWN {
        let path = dir.join(relative);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(storage)?;
        }
        std::fs::write(path, text).map_err(storage)?;
    }
    Ok(dir)
}

pub fn import_tree(source: &Path, dest: &Path) -> Result<Vec<PathBuf>, ApiError> {
    if !source.is_dir() {
        return Err(ApiError::invalid());
    }
    std::fs::create_dir_all(dest).map_err(storage)?;
    let mut files = Vec::new();
    let mut total = 0u64;
    walk(source, source, dest, &mut files, &mut total)?;
    if files.is_empty() {
        return Err(ApiError::with("proto_invalid", serde_json::json!({ "file": source.display().to_string(), "line": 0 })));
    }
    Ok(files)
}

fn walk(root: &Path, dir: &Path, dest: &Path, files: &mut Vec<PathBuf>, total: &mut u64) -> Result<(), ApiError> {
    let entries = std::fs::read_dir(dir).map_err(storage)?;
    for entry in entries {
        let entry = entry.map_err(storage)?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') {
            continue;
        }
        let file_type = entry.file_type().map_err(storage)?;
        if file_type.is_symlink() {
            continue;
        }
        let path = entry.path();
        if file_type.is_dir() {
            walk(root, &path, dest, files, total)?;
            continue;
        }
        if !name.ends_with(".proto") {
            continue;
        }
        let relative = path.strip_prefix(root).map_err(|_| ApiError::invalid())?;
        if relative.components().any(|component| component.as_os_str() == "..") {
            return Err(ApiError::invalid());
        }
        let relative_text = relative.to_string_lossy().replace('\\', "/");
        if relative_text.starts_with("google/protobuf/") {
            continue;
        }
        let len = entry.metadata().map_err(storage)?.len();
        if len > MAX_PROTO_FILE || files.len() >= MAX_PROTO_FILES {
            return Err(ApiError::new("too_large"));
        }
        *total += len;
        if *total > MAX_PROTO_TOTAL {
            return Err(ApiError::new("too_large"));
        }
        let target = dest.join(relative);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(storage)?;
        }
        std::fs::copy(&path, &target).map_err(storage)?;
        files.push(target);
    }
    Ok(())
}

pub fn compile(files: &[PathBuf], includes: &[PathBuf]) -> Result<DescriptorPool, ApiError> {
    let compiled = protox::compile(files, includes).map_err(|error| proto_error(&error.to_string()))?;
    let bytes = compiled.encode_to_vec();
    DescriptorPool::decode(bytes.as_slice()).map_err(|error| proto_error(&error.to_string()))
}

pub struct MethodInfo {
    pub service: String,
    pub method: String,
    pub kind: String,
    pub descriptor: MethodDescriptor,
}

pub fn methods(pool: &DescriptorPool) -> Vec<serde_json::Value> {
    let mut out = Vec::new();
    for service in pool.services() {
        for method in service.methods() {
            out.push(serde_json::json!({
                "service": service.full_name(),
                "method": method.name(),
                "kind": kind(&method),
            }));
        }
    }
    out.sort_by(|left, right| {
        (left["service"].as_str().unwrap_or(""), left["method"].as_str().unwrap_or(""))
            .cmp(&(right["service"].as_str().unwrap_or(""), right["method"].as_str().unwrap_or("")))
    });
    out
}

pub fn find_method(pool: &DescriptorPool, service_name: &str, method_name: &str) -> Result<MethodDescriptor, ApiError> {
    let service = pool.get_service_by_name(service_name).ok_or_else(|| ApiError::new("proto_missing"))?;
    service
        .methods()
        .find(|method| method.name() == method_name)
        .ok_or_else(|| ApiError::new("proto_missing"))
}

pub fn encode_request(method: &MethodDescriptor, json: &str) -> Result<Vec<u8>, ApiError> {
    let kind = kind(method);
    if kind == "client" || kind == "bidi" {
        return Err(ApiError::invalid());
    }
    let mut deserializer = Deserializer::from_str(json);
    let message = DynamicMessage::deserialize(method.input(), &mut deserializer).map_err(|_| ApiError::new("json_invalid"))?;
    deserializer.end().map_err(|_| ApiError::new("json_invalid"))?;
    Ok(message.encode_to_vec())
}

pub fn decode_message(descriptor: &MessageDescriptor, bytes: &[u8]) -> Result<serde_json::Value, ApiError> {
    let message = DynamicMessage::decode(descriptor.clone(), bytes).map_err(|_| ApiError::new("json_invalid"))?;
    serde_json::to_value(&message).map_err(|_| ApiError::new("json_invalid"))
}

pub fn kind(method: &MethodDescriptor) -> String {
    match (method.is_client_streaming(), method.is_server_streaming()) {
        (false, false) => "unary",
        (false, true) => "server",
        (true, false) => "client",
        (true, true) => "bidi",
    }
    .to_string()
}

fn proto_error(text: &str) -> ApiError {
    let mut file = text.to_string();
    let mut line = 0i64;
    if let Some((path, rest)) = text.split_once(':') {
        if let Some((number, _)) = rest.split_once(':') {
            if let Ok(parsed) = number.trim().parse() {
                file = path.to_string();
                line = parsed;
            }
        }
    }
    ApiError::with(
        "proto_invalid",
        serde_json::json!({ "file": super::error::sanitize_detail(&file), "line": line }),
    )
}

fn storage(error: impl std::fmt::Display) -> ApiError {
    eprintln!("api proto: {error}");
    ApiError::new("storage")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_roundtrip_includes_a_timestamp() {
        let dir = std::env::temp_dir().join(format!("pixo-api-proto-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let well_known = install_well_known(&dir).unwrap();
        let proto = dir.join("wrap.proto");
        std::fs::write(
            &proto,
            "syntax = \"proto3\";\npackage demo;\nimport \"google/protobuf/timestamp.proto\";\nmessage Wrap { google.protobuf.Timestamp at = 1; }\n",
        )
        .unwrap();
        let pool = compile(&[proto], &[well_known, dir.clone()]).unwrap();
        let descriptor = pool.get_message_by_name("demo.Wrap").unwrap();
        let json = "{\"at\":\"1970-01-01T00:00:00Z\"}";
        let mut deserializer = Deserializer::from_str(json);
        let message = DynamicMessage::deserialize(descriptor.clone(), &mut deserializer).unwrap();
        deserializer.end().unwrap();
        let bytes = message.encode_to_vec();
        let decoded = decode_message(&descriptor, &bytes).unwrap();
        assert_eq!(decoded["at"], "1970-01-01T00:00:00Z");
        let _ = std::fs::remove_dir_all(dir);
    }
}
