use std::ffi::{CStr, CString, c_char};
use std::sync::{Mutex, OnceLock};

use pixo_plugin_abi::{API_VERSION, HostFns};
use serde_json::Value;

mod commands;
mod error;
mod host;
mod store;
mod tray;

use error::NotesError;
use store::Store;

struct App {
    store: Mutex<Store>,
}

impl App {
    fn open(dir: std::path::PathBuf) -> Result<Self, NotesError> {
        Ok(Self {
            store: Mutex::new(Store::open(&dir)?),
        })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Store> {
        self.store.lock().unwrap_or_else(|error| error.into_inner())
    }

    fn enabled(&self) -> Result<bool, NotesError> {
        self.lock().enabled()
    }

    fn status(&self) -> Result<Value, NotesError> {
        let store = self.lock();
        Ok(serde_json::json!({
            "enabled": store.enabled()?,
            "dbPath": store.db_path(),
        }))
    }

    fn set_enabled(&self, enabled: bool) -> Result<Value, NotesError> {
        self.lock().set_enabled(enabled)?;
        host::emit("enabled", &enabled);
        self.status()
    }

    fn list(&self, query: &str) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        serde_json::to_value(self.lock().list(query)?).map_err(|_| NotesError::new("storage"))
    }

    fn get(&self, id: i64) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        serde_json::to_value(self.lock().get(id)?).map_err(|_| NotesError::new("storage"))
    }

    fn save(&self, id: Option<i64>, body: &str) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        serde_json::to_value(self.lock().save(id, body)?).map_err(|_| NotesError::new("storage"))
    }

    fn delete(&self, id: i64) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        self.lock().delete(id)?;
        Ok(serde_json::json!({}))
    }

    fn search(&self, payload: &Value) -> Result<Value, NotesError> {
        if !self.enabled()? {
            return Ok(serde_json::json!({ "items": [] }));
        }
        let query = payload.get("query").and_then(|value| value.as_str()).unwrap_or("");
        let language = payload
            .get("language")
            .and_then(|value| value.as_str())
            .unwrap_or("zh-CN");
        let limit = payload
            .get("limit")
            .and_then(|value| value.as_u64())
            .unwrap_or(6)
            .clamp(1, 6) as usize;
        Ok(commands::search_items(self.lock().search(query, limit)?, language))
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
    let (code, value) = if command == "notes.tray" {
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
