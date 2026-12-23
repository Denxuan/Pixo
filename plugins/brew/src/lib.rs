use std::ffi::{CStr, CString, c_char};

use pixo_plugin_abi::{API_VERSION, HostFns};

mod commands;
mod error;
mod host;
mod model;
mod parse;
mod process;
mod queue;
mod service;
mod store;
mod tray;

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
    match service::initialize() {
        Ok(state) => {
            if !service::publish(state) {
                host::set_host(std::ptr::null());
                return 1;
            }
            service::warm();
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
    let (code, value) = if command == "brew.tray" {
        match tray::handle(&payload) {
            Ok(value) => (0, value),
            Err(()) => (1, serde_json::json!({ "code": "host_command" })),
        }
    } else {
        match commands::dispatch(&command, &payload) {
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
    host::set_host(std::ptr::null());
}

fn c_text(ptr: *const c_char) -> Option<String> {
    if ptr.is_null() {
        return None;
    }
    unsafe { CStr::from_ptr(ptr) }.to_str().ok().map(str::to_string)
}

#[cfg(test)]
mod abi_tests {
    use std::ffi::{CStr, CString, c_char, c_void};
    use std::sync::Mutex;

    use pixo_plugin_abi::{API_VERSION, HostFns};

    static DIR: Mutex<String> = Mutex::new(String::new());

    unsafe extern "C" fn emit(_: *mut c_void, _: *const c_char, _: *const c_char) -> i32 {
        0
    }

    unsafe extern "C" fn op(_: *mut c_void, _: *const c_char, _: *const c_char, _: *mut *mut c_char) -> i32 {
        2
    }

    unsafe extern "C" fn release(_: *mut c_char) {}

    unsafe extern "C" fn stream_noop(_: *mut c_void, _: u64, _: u8, _: *const u8, _: usize) -> i32 {
        0
    }

    unsafe extern "C" fn data_dir(_: *mut c_void, buf: *mut u8, len: usize) -> isize {
        let bytes = DIR.lock().unwrap_or_else(|error| error.into_inner()).clone().into_bytes();
        if buf.is_null() || len < bytes.len() {
            return bytes.len() as isize;
        }
        unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), buf, bytes.len()) };
        bytes.len() as isize
    }

    #[test]
    fn start_reports_disabled_status() {
        let dir = std::env::temp_dir().join(format!("pixo-brew-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        *DIR.lock().unwrap_or_else(|error| error.into_inner()) = dir.to_string_lossy().into_owned();
        let fns = HostFns {
            size: std::mem::size_of::<HostFns>(),
            api: API_VERSION,
            user: std::ptr::null_mut(),
            emit,
            data_dir,
            op,
            free: release,
            stream: stream_noop,
        };
        assert_eq!(unsafe { super::pixo_plugin_start(&fns) }, 0);
        let command = CString::new("brew.status").unwrap();
        let payload = CString::new("null").unwrap();
        let mut out = std::ptr::null_mut();
        let code = unsafe { super::pixo_plugin_call(command.as_ptr(), payload.as_ptr(), &mut out) };
        assert_eq!(code, 0);
        let text = unsafe { CStr::from_ptr(out) }.to_str().unwrap().to_string();
        unsafe { super::pixo_plugin_free(out) };
        let value: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(value["enabled"], false);
        let unknown = CString::new("brew.missing").unwrap();
        let mut err = std::ptr::null_mut();
        let code = unsafe { super::pixo_plugin_call(unknown.as_ptr(), payload.as_ptr(), &mut err) };
        assert_eq!(code, 1);
        unsafe { super::pixo_plugin_free(err) };
        unsafe { super::pixo_plugin_stop() };
        let _ = std::fs::remove_dir_all(&dir);
    }
}
