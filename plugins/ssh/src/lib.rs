use std::ffi::{CStr, CString, c_char};

use pixo_plugin_abi::{API_VERSION, HostFns};

mod dispatch;
mod engine;
mod host;
mod port;
mod runtime;
mod state;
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
    let Ok(dir) = host::data_dir() else {
        host::set_host(std::ptr::null());
        return 1;
    };
    match engine::initialize(dir) {
        Ok(ssh) => {
            state::install(ssh);
            0
        }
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
    let payload: serde_json::Value =
        serde_json::from_str(&payload_text).unwrap_or(serde_json::Value::Null);
    let (code, value) = if command == "ssh.tray" {
        match tray::handle(&payload) {
            Ok(value) => (0, value),
            Err(()) => (1, serde_json::json!({ "code": "host_command" })),
        }
    } else {
        match state::with_state(|ssh| dispatch::handle(ssh, &command, &payload)) {
            Ok(value) => (0, value),
            Err(error) => (
                1,
                serde_json::to_value(&error)
                    .unwrap_or_else(|_| serde_json::json!({ "code": "unknown" })),
            ),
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
    state::shutdown();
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

#[cfg(test)]
mod abi_tests {
    use std::ffi::{CStr, CString, c_char, c_void};
    use std::sync::Mutex;

    use pixo_plugin_abi::{API_VERSION, HostFns};

    static LAST: Mutex<(String, String)> = Mutex::new((String::new(), String::new()));

    unsafe extern "C" fn emit(_: *mut c_void, _: *const c_char, _: *const c_char) -> i32 {
        0
    }

    unsafe extern "C" fn op(
        _: *mut c_void,
        name: *const c_char,
        payload: *const c_char,
        out: *mut *mut c_char,
    ) -> i32 {
        let name = unsafe { CStr::from_ptr(name) }
            .to_str()
            .unwrap_or("")
            .to_string();
        let payload = if payload.is_null() {
            String::new()
        } else {
            unsafe { CStr::from_ptr(payload) }
                .to_string_lossy()
                .into_owned()
        };
        *LAST.lock().unwrap_or_else(|error| error.into_inner()) = (name.clone(), payload);
        let body = match name.as_str() {
            "app:show" | "app:dependents" => "[]",
            _ => return 3,
        };
        let Ok(text) = CString::new(body) else {
            return 1;
        };
        unsafe { *out = text.into_raw() };
        0
    }

    unsafe extern "C" fn release(ptr: *mut c_char) {
        if !ptr.is_null() {
            unsafe { drop(CString::from_raw(ptr)) };
        }
    }

    unsafe extern "C" fn data_dir(_: *mut c_void, buf: *mut u8, len: usize) -> isize {
        let path = std::env::temp_dir().join("pixo-ssh-abi");
        let _ = std::fs::create_dir_all(&path);
        let bytes = path.to_string_lossy().into_owned().into_bytes();
        if buf.is_null() || len < bytes.len() {
            return bytes.len() as isize;
        }
        unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), buf, bytes.len()) };
        bytes.len() as isize
    }

    unsafe extern "C" fn stream_noop(_: *mut c_void, _: u64, _: u8, _: *const u8, _: usize) -> i32 {
        0
    }

    fn call(command: &str, payload: &str) -> (i32, String) {
        let command = CString::new(command).unwrap();
        let payload = CString::new(payload).unwrap();
        let mut out = std::ptr::null_mut();
        let code = unsafe { super::pixo_plugin_call(command.as_ptr(), payload.as_ptr(), &mut out) };
        let text = if out.is_null() {
            String::new()
        } else {
            let text = unsafe { CStr::from_ptr(out) }
                .to_string_lossy()
                .into_owned();
            unsafe { super::pixo_plugin_free(out) };
            text
        };
        (code, text)
    }

    #[test]
    fn tray_menu_lists_hosts_from_the_host_and_opens_one() {
        let _guard = crate::state::TEST_STATE.lock().unwrap();
        assert_eq!(unsafe { super::pixo_plugin_start(std::ptr::null()) }, 1);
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
        let _ = std::fs::remove_dir_all(std::env::temp_dir().join("pixo-ssh-abi"));
        assert_eq!(unsafe { super::pixo_plugin_start(&fns) }, 0);
        let (code, _) = call("ssh.set_enabled", r#"{"enabled":true}"#);
        assert_eq!(code, 0);
        let (code, saved) = call(
            "ssh.host_save",
            r#"{"host":{"name":"build","groupName":null,"host":"10.0.0.8","port":22,"username":"dev","auth":"agent","keyPath":null,"startDir":null,"term":null}}"#,
        );
        assert_eq!(code, 0, "{saved}");
        let saved: serde_json::Value = serde_json::from_str(&saved).unwrap();
        let id = saved["id"].as_i64().unwrap().to_string();
        let (code, text) = call("ssh.tray", r#"{"kind":"menu","language":"en"}"#);
        assert_eq!(code, 0);
        let value: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(value["title"], "Hosts");
        assert_eq!(value["items"][0]["id"], id);
        assert_eq!(value["items"][0]["title"], "build 10.0.0.8");
        assert_eq!(value["items"][1]["id"], "open");
        let (code, _) = call(
            "ssh.tray",
            &format!(r#"{{"kind":"activate","item":"{id}"}}"#),
        );
        assert_eq!(code, 0);
        let last = LAST
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
        assert_eq!(last.0, "app:show");
        assert!(last.1.contains(&format!("\"hostId\":{id}")), "{}", last.1);
        unsafe { super::pixo_plugin_stop() };
    }
}
