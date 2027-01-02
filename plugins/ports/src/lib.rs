use std::ffi::{CStr, CString, c_char};
use std::sync::{Mutex, OnceLock};

use pixo_plugin_abi::{API_VERSION, HostFns};
use serde_json::Value;

mod commands;
mod docker;
mod error;
mod host;
mod process;
mod sockets;
mod store;

use error::PortsError;
use store::Store;

struct App {
    store: Mutex<Store>,
}

impl App {
    fn open(dir: std::path::PathBuf) -> Result<Self, PortsError> {
        Ok(Self {
            store: Mutex::new(Store::open(&dir)?),
        })
    }

    fn status(&self) -> Result<Value, PortsError> {
        let enabled = self
            .store
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .enabled();
        Ok(serde_json::json!({ "enabled": enabled }))
    }

    fn set_enabled(&self, enabled: bool) -> Result<Value, PortsError> {
        self.store
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .set_enabled(enabled)?;
        host::emit("enabled", &enabled);
        self.status()
    }
}

static STATE: OnceLock<App> = OnceLock::new();

pub(crate) fn state() -> Option<&'static App> {
    STATE.get()
}

fn publish(app: App) -> bool {
    STATE.set(app).is_ok()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn pixo_plugin_start(table: *const HostFns) -> i32 {
    if table.is_null() {
        return 1;
    }
    let api = unsafe { (*table).api };
    let size = unsafe { (*table).size };
    if api != API_VERSION || size < std::mem::size_of::<HostFns>() {
        return 1;
    }
    host::set_host(table);
    match host::data_dir() {
        Ok(dir) => match App::open(dir) {
            Ok(app) => {
                if !publish(app) {
                    host::set_host(std::ptr::null());
                    return 1;
                }
                0
            }
            Err(_) => {
                host::set_host(std::ptr::null());
                1
            }
        },
        Err(_) => {
            host::set_host(std::ptr::null());
            1
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn pixo_plugin_call(
    command: *const c_char,
    payload: *const c_char,
    out: *mut *mut c_char,
) -> i32 {
    if out.is_null() {
        return 1;
    }
    unsafe { *out = std::ptr::null_mut() };
    let Some(command) = c_text(command) else {
        return 1;
    };
    let payload_text = c_text(payload).unwrap_or_else(|| "null".to_string());
    let payload: Value = serde_json::from_str(&payload_text).unwrap_or(Value::Null);
    let (code, value) = {
        match commands::dispatch(&command, &payload) {
            Ok(value) => (0, value),
            Err(error) => (1, serde_json::to_value(&error).unwrap_or(Value::Null)),
        }
    };
    let Ok(body) = serde_json::to_string(&value) else {
        return 1;
    };
    let Ok(text) = CString::new(body) else {
        return 1;
    };
    unsafe { *out = text.into_raw() };
    code
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn pixo_plugin_free(ptr: *mut c_char) {
    if !ptr.is_null() {
        unsafe { drop(CString::from_raw(ptr)) };
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn pixo_plugin_stop() {
    host::set_host(std::ptr::null());
}

fn c_text(ptr: *const c_char) -> Option<String> {
    if ptr.is_null() {
        return None;
    }
    unsafe { CStr::from_ptr(ptr) }
        .to_str()
        .ok()
        .map(str::to_string)
}
