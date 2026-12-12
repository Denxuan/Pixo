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
mod spec;
mod sshlink;
mod store;
mod tray;
mod updates;

static STATE: Mutex<Option<DockerState>> = Mutex::new(None);

pub(crate) fn with_state<T>(
    job: impl FnOnce(&DockerState) -> Result<T, DockerError>,
) -> Result<T, DockerError> {
    let state = {
        let guard = STATE.lock().unwrap_or_else(|error| error.into_inner());
        guard
            .as_ref()
            .cloned()
            .ok_or_else(|| DockerError::new("storage"))?
    };
    job(&state)
}

fn install(state: DockerState) {
    *STATE.lock().unwrap_or_else(|error| error.into_inner()) = Some(state);
}

fn shutdown() {
    if let Some(state) = STATE
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .take()
    {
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
    let (code, value) = if command == "docker.tray" {
        match tray::handle(&payload) {
            Ok(value) => (0, value),
            Err(()) => (1, serde_json::json!({ "code": "host_command" })),
        }
    } else {
        match with_state(|state| commands::dispatch(state, &command, &payload)) {
            Ok(value) => (0, value),
            Err(error) => (
                1,
                serde_json::to_value(&error).unwrap_or(serde_json::Value::Null),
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
    shutdown();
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
mod tests {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    use super::{install, shutdown, with_state};

    #[test]
    fn one_call_does_not_block_the_next() {
        let dir = std::env::temp_dir().join(format!("pixo-docker-lock-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        install(crate::service::initialize(dir.clone()).expect("docker state"));
        let entered = Arc::new(AtomicBool::new(false));
        let release = Arc::new(AtomicBool::new(false));
        let entered_worker = Arc::clone(&entered);
        let release_worker = Arc::clone(&release);
        let worker = std::thread::spawn(move || {
            with_state(|_| {
                entered_worker.store(true, Ordering::SeqCst);
                while !release_worker.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(10));
                }
                Ok(())
            })
        });
        let start = Instant::now();
        while !entered.load(Ordering::SeqCst) {
            if start.elapsed() > Duration::from_secs(2) {
                release.store(true, Ordering::SeqCst);
                let _ = worker.join();
                shutdown();
                let _ = std::fs::remove_dir_all(&dir);
                panic!("first call did not enter");
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        let finished = Arc::new(AtomicBool::new(false));
        let finished_worker = Arc::clone(&finished);
        let second = std::thread::spawn(move || {
            let value = with_state(|_| Ok(7));
            finished_worker.store(true, Ordering::SeqCst);
            value
        });
        let wait = Instant::now();
        while !finished.load(Ordering::SeqCst) && wait.elapsed() < Duration::from_millis(200) {
            std::thread::sleep(Duration::from_millis(10));
        }
        let passed = finished.load(Ordering::SeqCst);
        release.store(true, Ordering::SeqCst);
        let _ = worker.join();
        let _ = second.join();
        shutdown();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(passed, "a second call waited behind the first");
    }
}
