use std::ffi::{CStr, CString};
use std::sync::Mutex;

use pixo_plugin_abi::HostFns;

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

pub fn op(name: &str, payload: &serde_json::Value) -> Result<serde_json::Value, ()> {
    let Some(ptr) = table() else { return Err(()) };
    let name = CString::new(name).map_err(|_| ())?;
    let body = serde_json::to_string(payload).unwrap_or_else(|_| "{}".to_string());
    let body = CString::new(body).map_err(|_| ())?;
    let mut out = std::ptr::null_mut();
    let code = unsafe { ((*ptr).op)((*ptr).user, name.as_ptr(), body.as_ptr(), &mut out) };
    if out.is_null() {
        return if code == 0 {
            Ok(serde_json::Value::Null)
        } else {
            Err(())
        };
    }
    let text = unsafe { CStr::from_ptr(out) }
        .to_string_lossy()
        .into_owned();
    unsafe { ((*ptr).free)(out) };
    if code != 0 {
        return Err(());
    }
    serde_json::from_str(&text).map_err(|_| ())
}

pub fn emit(event: &str, payload: &serde_json::Value) {
    let Some(ptr) = table() else { return };
    let Ok(event) = CString::new(event) else {
        return;
    };
    let body = serde_json::to_string(payload).unwrap_or_else(|_| "null".to_string());
    let Ok(body) = CString::new(body) else { return };
    unsafe { ((*ptr).emit)((*ptr).user, event.as_ptr(), body.as_ptr()) };
}

pub fn stream(id: u64, kind: u8, bytes: &[u8]) {
    let Some(ptr) = table() else { return };
    unsafe { ((*ptr).stream)((*ptr).user, id, kind, bytes.as_ptr(), bytes.len()) };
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
    if text.is_empty() {
        return Err(());
    }
    Ok(std::path::PathBuf::from(text))
}

pub fn dependents(id: i64) -> Vec<String> {
    let Ok(value) = op("app:dependents", &serde_json::json!({ "hostId": id })) else {
        return Vec::new();
    };
    value
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

pub fn pick(title: &str, directory: bool, multiple: bool) -> Result<Option<Vec<String>>, ()> {
    let value = op(
        "dialog:allow-open",
        &serde_json::json!({ "title": title, "directory": directory, "multiple": multiple }),
    )?;
    if let Some(paths) = value.get("paths").and_then(|item| item.as_array()) {
        let paths = paths
            .iter()
            .filter_map(|item| item.as_str().map(str::to_string))
            .collect::<Vec<_>>();
        return Ok((!paths.is_empty()).then_some(paths));
    }
    match value.get("path").and_then(|item| item.as_str()) {
        Some(path) if !path.is_empty() => Ok(Some(vec![path.to_string()])),
        _ => Ok(None),
    }
}

pub fn save_file(title: &str, file_name: &str) -> Result<Option<String>, ()> {
    let value = op(
        "dialog:allow-open",
        &serde_json::json!({ "title": title, "save": true, "fileName": file_name }),
    )?;
    Ok(value
        .get("path")
        .and_then(|item| item.as_str())
        .filter(|path| !path.is_empty())
        .map(str::to_string))
}

pub fn take_grant(token: &str) -> Result<Vec<std::path::PathBuf>, ()> {
    let value = op("dialog:take-grant", &serde_json::json!({ "token": token }))?;
    let paths = value
        .get("paths")
        .and_then(|item| item.as_array())
        .ok_or(())?;
    Ok(paths
        .iter()
        .filter_map(|item| item.as_str().map(std::path::PathBuf::from))
        .collect())
}

pub fn release_grant(token: &str) {
    let _ = op(
        "dialog:release-grant",
        &serde_json::json!({ "token": token }),
    );
}
