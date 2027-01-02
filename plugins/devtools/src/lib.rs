use std::ffi::{CStr, CString, c_char};
use std::sync::{Mutex, OnceLock};

use pixo_plugin_abi::{API_VERSION, HostFns};
use serde_json::Value;

mod commands;
mod qr;
mod error;
mod host;
mod store;
mod tray;

use error::DevtoolsError;
use store::Store;

struct App {
    store: Mutex<Store>,
}

impl App {
    fn open(dir: std::path::PathBuf) -> Result<Self, DevtoolsError> {
        Ok(Self {
            store: Mutex::new(Store::open(&dir)?),
        })
    }

    fn status(&self) -> Result<Value, DevtoolsError> {
        let enabled = self
            .store
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .enabled();
        Ok(serde_json::json!({ "enabled": enabled }))
    }

    fn set_enabled(&self, enabled: bool) -> Result<Value, DevtoolsError> {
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
    let (code, value) = if command == "devtools.tray" {
        match tray::handle(&payload) {
            Ok(value) => (0, value),
            Err(()) => (1, serde_json::json!({ "code": "host_command" })),
        }
    } else {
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

#[cfg(test)]
mod abi_tests {
    use std::ffi::{CStr, CString, c_char, c_void};
    use std::sync::Mutex;

    use pixo_plugin_abi::{API_VERSION, HostFns};

    static DIR: Mutex<String> = Mutex::new(String::new());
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
        let name = unsafe { CStr::from_ptr(name) }.to_str().unwrap_or("").to_string();
        let payload = if payload.is_null() {
            String::new()
        } else {
            unsafe { CStr::from_ptr(payload) }.to_string_lossy().into_owned()
        };
        *LAST.lock().unwrap_or_else(|error| error.into_inner()) = (name.clone(), payload);
        if name != "app:show" {
            return 2;
        }
        let Ok(text) = CString::new("{}") else { return 1 };
        unsafe { *out = text.into_raw() };
        0
    }

    unsafe extern "C" fn release(_: *mut c_char) {}

    unsafe extern "C" fn stream_noop(_: *mut c_void, _: u64, _: u8, _: *const u8, _: usize) -> i32 {
        0
    }

    unsafe extern "C" fn data_dir(_: *mut c_void, buf: *mut u8, len: usize) -> isize {
        let bytes = DIR
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
            .into_bytes();
        if buf.is_null() || len < bytes.len() {
            return bytes.len() as isize;
        }
        unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), buf, bytes.len()) };
        bytes.len() as isize
    }

    #[test]
    fn start_enables_the_tool_until_it_is_turned_off() {
        let dir = std::env::temp_dir().join(format!("pixo-devtools-abi-{}", std::process::id()));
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
        let (code, menu) = call_text("devtools.tray", r#"{"kind":"menu","language":"zh-CN"}"#);
        assert_eq!(code, 0);
        let menu: serde_json::Value = serde_json::from_str(&menu).unwrap();
        assert_eq!(menu["title"], "开发者工具");
        assert_eq!(menu["items"].as_array().map(|items| items.len()), Some(12));
        let (code, _) = call_text("devtools.tray", r#"{"kind":"activate","item":"jwt"}"#);
        assert_eq!(code, 0);
        let last = LAST.lock().unwrap_or_else(|error| error.into_inner()).clone();
        assert_eq!(last.0, "app:show");
        assert!(last.1.contains("\"hostId\":6"), "{}", last.1);
        let (code, _) = call_text("devtools.tray", r#"{"kind":"activate","item":"nope"}"#);
        assert_eq!(code, 1);
        let payload = CString::new("null").unwrap();
        let status = call("devtools.status", &payload);
        assert_eq!(status["enabled"], true);
        let hits = call("devtools.search", &CString::new(r#"{"query":"jWt"}"#).unwrap());
        assert_eq!(hits["items"][0]["hostId"], 6);
        for (query, host_id) in [("yaml", 13), ("Java", 14), ("SQL", 15), ("qrcode", 27)] {
            let payload = CString::new(serde_json::json!({"query":query}).to_string()).unwrap();
            let hits = call("devtools.search", &payload);
            assert_eq!(hits["items"][0]["hostId"], host_id);
        }
        let off = CString::new(r#"{"enabled":false}"#).unwrap();
        let disabled = call("devtools.set_enabled", &off);
        assert_eq!(disabled["enabled"], false);
        let (code, hidden) = call_text("devtools.tray", r#"{"kind":"menu","language":"en"}"#);
        assert_eq!(code, 0);
        assert_eq!(serde_json::from_str::<serde_json::Value>(&hidden).unwrap()["enabled"], false);
        let unknown = CString::new("devtools.missing").unwrap();
        let mut err = std::ptr::null_mut();
        let code = unsafe { super::pixo_plugin_call(unknown.as_ptr(), payload.as_ptr(), &mut err) };
        assert_eq!(code, 1);
        unsafe { super::pixo_plugin_free(err) };
        unsafe { super::pixo_plugin_stop() };
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn call_text(command: &str, payload: &str) -> (i32, String) {
        let command = CString::new(command).unwrap();
        let payload = CString::new(payload).unwrap();
        let mut out = std::ptr::null_mut();
        let code = unsafe { super::pixo_plugin_call(command.as_ptr(), payload.as_ptr(), &mut out) };
        let text = if out.is_null() {
            String::new()
        } else {
            let text = unsafe { CStr::from_ptr(out) }.to_string_lossy().into_owned();
            unsafe { super::pixo_plugin_free(out) };
            text
        };
        (code, text)
    }

    fn call(command: &str, payload: &CString) -> serde_json::Value {
        let command = CString::new(command).unwrap();
        let mut out = std::ptr::null_mut();
        let code = unsafe { super::pixo_plugin_call(command.as_ptr(), payload.as_ptr(), &mut out) };
        assert_eq!(code, 0);
        let text = unsafe { CStr::from_ptr(out) }.to_str().unwrap().to_string();
        unsafe { super::pixo_plugin_free(out) };
        serde_json::from_str(&text).unwrap()
    }
}
