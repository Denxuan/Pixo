use std::ffi::{CStr, CString};
use std::path::PathBuf;
use std::sync::Mutex;

use pixo_plugin_abi::HostFns;
use serde_json::{json, Value};

use super::error::NotesError;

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

pub fn show() -> Result<(), ()> {
    let Some(ptr) = table() else { return Err(()) };
    let name = CString::new("app:show").map_err(|_| ())?;
    let body = CString::new("{}").map_err(|_| ())?;
    let mut out = std::ptr::null_mut();
    let code = unsafe { ((*ptr).op)((*ptr).user, name.as_ptr(), body.as_ptr(), &mut out) };
    if !out.is_null() {
        unsafe { ((*ptr).free)(out) };
    }
    if code == 0 { Ok(()) } else { Err(()) }
}

pub fn emit(event: &str, payload: &impl serde::Serialize) {
    let Some(ptr) = table() else { return };
    let Ok(event) = CString::new(event) else {
        return;
    };
    let body = serde_json::to_string(payload).unwrap_or_else(|_| "null".to_string());
    let Ok(body) = CString::new(body) else { return };
    unsafe {
        ((*ptr).emit)((*ptr).user, event.as_ptr(), body.as_ptr());
    }
}

pub fn pick_file(title: &str) -> Result<Option<String>, NotesError> {
    pick(title, json!({ "title": title }))
}

pub fn pick_folder(title: &str) -> Result<Option<String>, NotesError> {
    pick(title, json!({ "title": title, "directory": true }))
}

pub fn pick_save(title: &str, file_name: &str) -> Result<Option<String>, NotesError> {
    pick(title, json!({ "title": title, "save": true, "fileName": file_name }))
}

fn pick(title: &str, payload: serde_json::Value) -> Result<Option<String>, NotesError> {
    let _ = title;
    let Some(ptr) = table() else {
        return Err(NotesError::new("storage"));
    };
    let name = CString::new("dialog:allow-open").map_err(|_| NotesError::new("storage"))?;
    let body = CString::new(payload.to_string()).map_err(|_| NotesError::new("storage"))?;
    let mut out = std::ptr::null_mut();
    let code = unsafe { ((*ptr).op)((*ptr).user, name.as_ptr(), body.as_ptr(), &mut out) };
    let value = if out.is_null() {
        Value::Null
    } else {
        let text = unsafe { CStr::from_ptr(out) }.to_string_lossy().into_owned();
        unsafe { ((*ptr).free)(out) };
        serde_json::from_str(&text).unwrap_or(Value::Null)
    };
    if code != 0 {
        return Err(NotesError::new("storage"));
    }
    Ok(value
        .get("path")
        .and_then(|item| item.as_str())
        .filter(|path| !path.is_empty())
        .map(str::to_string))
}

pub fn data_dir() -> Result<PathBuf, NotesError> {
    let Some(ptr) = table() else {
        return Err(NotesError::new("storage"));
    };
    let needed = unsafe { ((*ptr).data_dir)((*ptr).user, std::ptr::null_mut(), 0) };
    if needed <= 0 {
        return Err(NotesError::new("storage"));
    }
    let mut buf = vec![0u8; needed as usize];
    let written = unsafe { ((*ptr).data_dir)((*ptr).user, buf.as_mut_ptr(), buf.len()) };
    if written <= 0 || written as usize > buf.len() {
        return Err(NotesError::new("storage"));
    }
    buf.truncate(written as usize);
    let text = String::from_utf8(buf).map_err(|_| NotesError::new("storage"))?;
    if text.is_empty() {
        return Err(NotesError::new("storage"));
    }
    Ok(PathBuf::from(text))
}
