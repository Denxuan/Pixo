use std::ffi::{CStr, CString, c_char};
use std::sync::Mutex;

use pixo_plugin_abi::{API_VERSION, HostFns};

use crate::error::DockerError;
use crate::service::DockerState;

mod bundle;
mod commands;
mod compose;
mod context;
mod copy;
mod error;
mod frames;
mod host;
mod hostdir;
mod mirrors;
mod model;
mod pathutil;
mod port;
mod registry;
mod runtime;
mod service;
mod sockets;
mod sshlink;
mod store;
mod tray;
mod updates;

static STATE: Mutex<Option<DockerState>> = Mutex::new(None);

pub(crate) fn with_state<T>(job: impl FnOnce(&DockerState) -> Result<T, DockerError>) -> Result<T, DockerError> {
    let guard = STATE.lock().unwrap_or_else(|error| error.into_inner());
    let state = guard.as_ref().ok_or_else(|| DockerError::new("storage"))?;
    job(state)
}

fn install(state: DockerState) {
    *STATE.lock().unwrap_or_else(|error| error.into_inner()) = Some(state);
}

fn shutdown() {
    if let Some(state) = STATE.lock().unwrap_or_else(|error| error.into_inner()).take() {
        state.shutdown_runtime();
    }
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
    let Ok(dir) = host::data_dir() else {
        host::set_host(std::ptr::null());
        return 1;
    };
    match service::initialize(dir) {
        Ok(state) => {
            install(state);
            0
        }
        Err(_) => {
            host::set_host(std::ptr::null());
            1
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn pixo_plugin_call(command: *const c_char, payload: *const c_char, out: *mut *mut c_char) -> i32 {
    if out.is_null() {
        return 1;
    }
    unsafe { *out = std::ptr::null_mut() };
    let Some(command) = c_text(command) else { return 1 };
    let payload_text = c_text(payload).unwrap_or_else(|| "null".to_string());
    let payload: serde_json::Value = serde_json::from_str(&payload_text).unwrap_or(serde_json::Value::Null);
    let (code, value) = if command == "docker.tray" {
        match tray::handle(&payload) {
            Ok(value) => (0, value),
            Err(()) => (1, serde_json::json!({ "code": "host_command" })),
        }
    } else {
        match with_state(|state| commands::dispatch(state, &command, &payload)) {
            Ok(value) => (0, value),
            Err(error) => (1, serde_json::to_value(&error).unwrap_or(serde_json::Value::Null)),
        }
    };
    let Ok(body) = serde_json::to_string(&value) else { return 1 };
    let Ok(text) = CString::new(body) else { return 1 };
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
    shutdown();
    host::set_host(std::ptr::null());
}

fn c_text(ptr: *const c_char) -> Option<String> {
    if ptr.is_null() {
        return None;
    }
    unsafe { CStr::from_ptr(ptr) }.to_str().ok().map(str::to_string)
}
