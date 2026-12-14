use std::ffi::CString;
use std::path::PathBuf;
use std::sync::Mutex;

use pixo_plugin_abi::HostFns;

use super::error::DevtoolsError;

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

pub fn show(host_id: i64) -> Result<(), ()> {
    let Some(ptr) = table() else { return Err(()) };
    let name = CString::new("app:show").map_err(|_| ())?;
    let body = CString::new(serde_json::json!({ "hostId": host_id }).to_string()).map_err(|_| ())?;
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

pub fn data_dir() -> Result<PathBuf, DevtoolsError> {
    let Some(ptr) = table() else {
        return Err(DevtoolsError::new("storage"));
    };
    let needed = unsafe { ((*ptr).data_dir)((*ptr).user, std::ptr::null_mut(), 0) };
    if needed <= 0 {
        return Err(DevtoolsError::new("storage"));
    }
    let mut buf = vec![0u8; needed as usize];
    let written = unsafe { ((*ptr).data_dir)((*ptr).user, buf.as_mut_ptr(), buf.len()) };
    if written <= 0 || written as usize > buf.len() {
        return Err(DevtoolsError::new("storage"));
    }
    buf.truncate(written as usize);
    let text = String::from_utf8(buf).map_err(|_| DevtoolsError::new("storage"))?;
    if text.is_empty() {
        return Err(DevtoolsError::new("storage"));
    }
    Ok(PathBuf::from(text))
}
