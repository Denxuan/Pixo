//! A line-oriented adapter for the real plugin host. Only the window runtime,
//! storage locations and unrelated desktop services differ from the desktop binary.
#![allow(dead_code)]

mod plugin_host;
mod hot_reload_metrics;
use std::sync::atomic::{AtomicUsize, Ordering};
static LIVE_STREAMS: AtomicUsize = AtomicUsize::new(0);

struct StreamProbe;
impl Drop for StreamProbe {
    fn drop(&mut self) {
        LIVE_STREAMS.fetch_sub(1, Ordering::SeqCst);
    }
}

static HITS: AtomicUsize = AtomicUsize::new(0);
mod semver;

use serde_json::{Value, json};
use std::io::{self, Write};
use std::sync::{Arc, Mutex};
use tauri::{Listener, Manager};

mod plugin_runtime {
    use std::path::PathBuf;
    pub type AppHandle = tauri::AppHandle<tauri::test::MockRuntime>;
    pub type Window = tauri::WebviewWindow<tauri::test::MockRuntime>;

    pub fn source() -> PathBuf {
        std::env::current_dir().unwrap().join("plugins")
    }

    pub fn plugins_root(_: &AppHandle) -> Result<PathBuf, String> {
        Ok(std::env::current_dir().unwrap().join("runtime"))
    }
}

mod shortcut {
    pub fn present_tool(_: &super::plugin_runtime::AppHandle, _: &str, _: Option<i64>) {
        unreachable!("integration plugins must not open windows")
    }
}

mod window_drop {
    pub fn take_grant(_: &serde_json::Value) -> Result<serde_json::Value, i32> {
        Err(1)
    }
    pub fn release_grant(_: &serde_json::Value) -> Result<serde_json::Value, i32> {
        Err(1)
    }
}

#[derive(serde::Deserialize)]
struct Request {
    action: String,
    id: String,
    #[serde(default)]
    revision: u64,
}

fn handle(window: &plugin_runtime::Window, req: Request) -> Result<Value, String> {
    let app = window.app_handle().clone();
    let id = req.id;
    match req.action.as_str() {
        "resources" => hot_reload_metrics::sample().map_err(|e| e.to_string()),
        "pulse" => {
            HITS.store(0, Ordering::SeqCst);
            plugin_host::emit_plugin_event(&app, &id, "pulse", Value::Null)
                .map_err(|e| e.to_string())?;
            Ok(json!(HITS.load(Ordering::SeqCst)))
        }
        "open_unused" => {
            LIVE_STREAMS.fetch_add(1, Ordering::SeqCst);
            let probe = StreamProbe;
            let channel = tauri::ipc::Channel::new(move |_| {
                let _keep = &probe;
                Ok(())
            });
            let stream = plugin_host::plugin_open_json(app, Some(id), channel)?;
            Ok(json!(stream))
        }
        "live_streams" => Ok(json!(LIVE_STREAMS.load(Ordering::SeqCst))),
        "bridge" => {
            use tauri::ipc::{Channel, InvokeResponseBody};
            let (tx, rx) = std::sync::mpsc::channel();
            let stream = plugin_host::plugin_open_stream(app.clone(), Some(id.clone()), Channel::new(move |body| {
                if let InvokeResponseBody::Raw(bytes) = body {
                    let _ = tx.send(bytes);
                }
                Ok(())
            }))?;
            HITS.store(0, Ordering::SeqCst);
            let command = format!("{id}.status");
            let result = tauri::async_runtime::block_on(plugin_host::plugin_call(
                app.clone(), id.clone(), command, Some(json!(stream)), None,
            )).map_err(|e| e.to_string())?;
            assert!(plugin_host::plugin_close_stream(app.clone(), id.clone(), stream)?);
            assert!(!plugin_host::plugin_close_stream(app, id, stream)?);
            Ok(json!({"result":result, "bytes":rx.try_recv().ok(), "hits":HITS.load(Ordering::SeqCst)}))
        }
        "call" => {
            let command = format!("{id}.status");
            tauri::async_runtime::block_on(plugin_host::plugin_call(app, id, command, None, None))
                .map_err(|e| e.to_string())
        }
        "ui" => tauri::async_runtime::block_on(plugin_host::plugin_ui(app, id, None)).map(|ui| json!(ui)),
        "installed" => {
            tauri::async_runtime::block_on(plugin_host::plugin_installed(app, "en".into()))
                .map(|rows| json!(rows))
        }
        "list" | "candidate" | "accept" | "reject" | "reload" | "rebuild" | "pending" => {
            plugin_host::plugin_development(window.clone(), req.action, id, req.revision)
        }
        _ => Err("unknown_action".into()),
    }
}

fn main() {
    plugin_host::run_worker();
    // Refuse to run in a real workspace, even when started by hand.
    let source = plugin_runtime::source();
    assert!(
        source
            .parent()
            .unwrap()
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("pixo-integration-")
    );
    assert!(source.read_dir().unwrap().next().is_none());
    std::fs::create_dir("runtime").unwrap();
    let app = tauri::test::mock_app();
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let changes = Arc::new(Mutex::new(Vec::<String>::new()));
    let events = changes.clone();
    app.manage(plugin_host::TrayRefresh(|_| {
        HITS.fetch_add(1, Ordering::SeqCst);
    }));
    app.listen("plugin://changed", move |event| {
        events
            .lock()
            .unwrap()
            .push(serde_json::from_str(event.payload()).unwrap());
    });
    plugin_host::load_installed(app.handle());
    let mut out = io::stdout().lock();
    writeln!(out, "{}", json!({"pid": std::process::id()})).unwrap();
    out.flush().unwrap();
    for line in io::stdin().lines().map_while(Result::ok) {
        let req: Request = serde_json::from_str(&line).unwrap();
        let reply = if req.action == "changes" {
            json!({"value": std::mem::take(&mut *changes.lock().unwrap())})
        } else {
            match handle(&window, req) {
                Ok(value) => json!({"value": value}),
                Err(error) => json!({"error": error}),
            }
        };
        writeln!(out, "{reply}").unwrap();
        out.flush().unwrap();
    }
    plugin_host::shutdown(app.handle());
}
