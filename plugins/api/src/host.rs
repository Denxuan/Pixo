use std::ffi::{CStr, CString};
use std::path::PathBuf;
use std::sync::Mutex;

use pixo_plugin_abi::HostFns;

use super::error::ApiError;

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

pub fn op(name: &str, payload: &serde_json::Value) -> Result<serde_json::Value, ApiError> {
    let Some(ptr) = table() else { return Err(ApiError::new("storage")) };
    let name = CString::new(name).map_err(|_| ApiError::invalid())?;
    let body = serde_json::to_string(payload).unwrap_or_else(|_| "{}".to_string());
    let body = CString::new(body).map_err(|_| ApiError::invalid())?;
    let mut out = std::ptr::null_mut();
    let code = unsafe { ((*ptr).op)((*ptr).user, name.as_ptr(), body.as_ptr(), &mut out) };
    if out.is_null() {
        return if code == 0 { Ok(serde_json::Value::Null) } else { Err(ApiError::new("storage")) };
    }
    let text = unsafe { CStr::from_ptr(out) }.to_string_lossy().into_owned();
    unsafe { ((*ptr).free)(out) };
    if code != 0 {
        return Err(ApiError::new("storage"));
    }
    serde_json::from_str(&text).map_err(|_| ApiError::new("storage"))
}

pub fn emit(event: &str, payload: &impl serde::Serialize) {
    let Some(ptr) = table() else { return };
    let Ok(event) = CString::new(event) else { return };
    let body = serde_json::to_string(payload).unwrap_or_else(|_| "null".to_string());
    let Ok(body) = CString::new(body) else { return };
    unsafe { ((*ptr).emit)((*ptr).user, event.as_ptr(), body.as_ptr()) };
}

pub fn stream(id: u64, kind: u8, bytes: &[u8]) -> bool {
    if id == 0 {
        return true;
    }
    let Some(ptr) = table() else { return false };
    let code = unsafe { ((*ptr).stream)((*ptr).user, id, kind, bytes.as_ptr(), bytes.len()) };
    code == 0
}

pub fn event(id: u64, payload: &impl serde::Serialize) {
    let Ok(bytes) = serde_json::to_vec(payload) else { return };
    let _ = stream(id, 1, &bytes);
}

pub fn data_dir() -> Result<PathBuf, ApiError> {
    let Some(ptr) = table() else { return Err(ApiError::new("storage")) };
    let needed = unsafe { ((*ptr).data_dir)((*ptr).user, std::ptr::null_mut(), 0) };
    if needed <= 0 {
        return Err(ApiError::new("storage"));
    }
    let mut buf = vec![0u8; needed as usize];
    let written = unsafe { ((*ptr).data_dir)((*ptr).user, buf.as_mut_ptr(), buf.len()) };
    if written <= 0 || written as usize > buf.len() {
        return Err(ApiError::new("storage"));
    }
    buf.truncate(written as usize);
    let text = String::from_utf8(buf).map_err(|_| ApiError::new("storage"))?;
    if text.is_empty() {
        return Err(ApiError::new("storage"));
    }
    Ok(PathBuf::from(text))
}

pub fn pick_directory(title: &str) -> Result<Option<String>, ApiError> {
    let value = op("dialog:allow-open", &serde_json::json!({ "title": title, "directory": true }))?;
    Ok(path_of(&value))
}

pub fn pick_file(title: &str) -> Result<Option<String>, ApiError> {
    let value = op("dialog:allow-open", &serde_json::json!({ "title": title }))?;
    Ok(path_of(&value))
}

pub fn save_file(title: &str, file_name: &str) -> Result<Option<String>, ApiError> {
    let value = op(
        "dialog:allow-open",
        &serde_json::json!({ "title": title, "save": true, "fileName": file_name }),
    )?;
    Ok(path_of(&value))
}

fn path_of(value: &serde_json::Value) -> Option<String> {
    value
        .get("path")
        .and_then(|item| item.as_str())
        .filter(|path| !path.is_empty())
        .map(str::to_string)
}

pub fn reveal(path: &str) -> Result<(), ApiError> {
    op("opener:allow-reveal-item-in-dir", &serde_json::json!({ "path": path })).map(|_| ())
}
