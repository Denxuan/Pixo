use std::ffi::{CStr, CString};
use std::sync::Mutex;

use pixo_plugin_abi::HostFns;
use serde_json::{Value, json};

use crate::error::DockerError;

struct HostPtr(*const HostFns);
unsafe impl Send for HostPtr {}

static HOST: Mutex<HostPtr> = Mutex::new(HostPtr(std::ptr::null()));

pub fn set_host(host: *const HostFns) {
    HOST.lock().unwrap_or_else(|error| error.into_inner()).0 = host;
}

fn table() -> Option<*const HostFns> {
    let ptr = HOST.lock().unwrap_or_else(|error| error.into_inner()).0;
    if ptr.is_null() { None } else { Some(ptr) }
}

pub fn emit(event: &str, payload: &Value) {
    let Some(ptr) = table() else { return };
    let Ok(event) = CString::new(event) else { return };
    let body = serde_json::to_string(payload).unwrap_or_else(|_| "null".to_string());
    let Ok(body) = CString::new(body) else { return };
    unsafe { ((*ptr).emit)((*ptr).user, event.as_ptr(), body.as_ptr()) };
}

pub fn stream(id: u64, kind: u8, bytes: &[u8]) -> i32 {
    let Some(ptr) = table() else { return 1 };
    unsafe { ((*ptr).stream)((*ptr).user, id, kind, bytes.as_ptr(), bytes.len()) }
}

pub fn data_dir() -> Result<std::path::PathBuf, ()> {
    let Some(ptr) = table() else { return Err(()) };
    let needed = unsafe { ((*ptr).data_dir)((*ptr).user, std::ptr::null_mut(), 0) };
    if needed <= 0 {
        return Err(());
    }
    let mut buf = vec![0u8; needed as usize];
    let written = unsafe { ((*ptr).data_dir)((*ptr).user, buf.as_mut_ptr(), buf.len()) };
    if written <= 0 || written as usize > buf.len() {
        return Err(());
    }
    buf.truncate(written as usize);
    let text = String::from_utf8(buf).map_err(|_| ())?;
    if text.is_empty() { return Err(()) }
    Ok(std::path::PathBuf::from(text))
}

fn op(name: &str, payload: &Value) -> Result<Value, (i32, Value)> {
    let Some(ptr) = table() else { return Err((1, json!({ "code": "unknown" }))) };
    let name = CString::new(name).map_err(|_| (1, json!({ "code": "unknown" })))?;
    let body = serde_json::to_string(payload).unwrap_or_else(|_| "{}".to_string());
    let body = CString::new(body).map_err(|_| (1, json!({ "code": "unknown" })))?;
    let mut out = std::ptr::null_mut();
    let code = unsafe { ((*ptr).op)((*ptr).user, name.as_ptr(), body.as_ptr(), &mut out) };
    if out.is_null() {
        return if code == 0 { Ok(Value::Null) } else { Err((code, json!({ "code": "unknown" }))) };
    }
    let text = unsafe { CStr::from_ptr(out) }.to_string_lossy().into_owned();
    unsafe { ((*ptr).free)(out) };
    let value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if code == 0 { Ok(value) } else { Err((code, value)) }
}

pub fn plugin_call(id: &str, command: &str, payload: &Value) -> Result<Value, DockerError> {
    match op("plugin:call", &json!({ "id": id, "command": command, "payload": payload })) {
        Ok(value) => Ok(value),
        Err((_, value)) => Err(mapped(&value)),
    }
}

pub fn show(host_id: Option<i64>) -> Result<(), ()> {
    let payload = match host_id {
        Some(id) => json!({ "hostId": id }),
        None => json!({}),
    };
    op("app:show", &payload).map(|_| ()).map_err(|_| ())
}

pub fn pick(title: &str, directory: bool, multiple: bool) -> Result<Option<Vec<String>>, ()> {
    let value = op("dialog:allow-open", &json!({ "title": title, "directory": directory, "multiple": multiple })).map_err(|_| ())?;
    if let Some(paths) = value.get("paths").and_then(|item| item.as_array()) {
        let paths = paths.iter().filter_map(|item| item.as_str().map(str::to_string)).collect::<Vec<_>>();
        return Ok((!paths.is_empty()).then_some(paths));
    }
    match value.get("path").and_then(|item| item.as_str()) {
        Some(path) if !path.is_empty() => Ok(Some(vec![path.to_string()])),
        _ => Ok(None),
    }
}

fn mapped(value: &Value) -> DockerError {
    let code = value.get("code").and_then(|item| item.as_str()).unwrap_or("unknown");
    let params = value.get("params").cloned().unwrap_or(json!({}));
    let code = match code {
        "not_loaded" | "disabled" => "ssh_disabled",
        "dir_missing" => "dir_missing",
        "dir_denied" => "dir_denied",
        "disconnected" => "disconnected",
        "timeout" => "timeout",
        "unreachable" => "unreachable",
        "sftp_unavailable" => "sftp_unavailable",
        "compose_file_missing" => "compose_file_missing",
        "permission_denied" => "permission_denied",
        "invalid_input" => "invalid_input",
        "compose_cli" => "compose_cli",
        "not_found" => "not_found",
        _ => "unknown",
    };
    DockerError::with_params(code, params)
}
