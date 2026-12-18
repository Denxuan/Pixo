use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde_json::json;
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, WebviewWindow, WindowEvent};

const GRANT_TTL: Duration = Duration::from_secs(600);

struct Grant {
    paths: Vec<PathBuf>,
    at: Instant,
}

static GRANTS: LazyLock<Mutex<HashMap<String, Grant>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static INSTALLED: AtomicBool = AtomicBool::new(false);

pub fn install(window: &WebviewWindow) {
    if INSTALLED.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = window.app_handle().clone();
    window.on_window_event(move |event| {
        let WindowEvent::DragDrop(drag) = event else {
            return;
        };
        match drag {
            DragDropEvent::Enter { position, .. } | DragDropEvent::Over { position } => {
                emit_drag(&app, "over", Some((position.x, position.y)));
            }
            DragDropEvent::Leave => emit_drag(&app, "leave", None),
            DragDropEvent::Drop { paths, position } => {
                if let Some(grant) = issue(paths) {
                    let _ = app.emit(
                        "window://dropped",
                        json!({
                            "token": grant.token,
                            "names": grant.names,
                            "x": position.x,
                            "y": position.y,
                        }),
                    );
                }
            }
            _ => {}
        }
    });
}

pub fn take_grant(payload: &serde_json::Value) -> Result<serde_json::Value, i32> {
    let token = payload
        .get("token")
        .and_then(|value| value.as_str())
        .ok_or(1)?;
    let mut map = GRANTS.lock().unwrap_or_else(|error| error.into_inner());
    expire(&mut map);
    let grant = map.remove(token).ok_or(1)?;
    let paths: Vec<String> = grant
        .paths
        .iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect();
    Ok(json!({ "paths": paths }))
}

pub fn release_grant(payload: &serde_json::Value) -> Result<serde_json::Value, i32> {
    let token = payload
        .get("token")
        .and_then(|value| value.as_str())
        .unwrap_or("");
    if !token.is_empty() {
        let mut map = GRANTS.lock().unwrap_or_else(|error| error.into_inner());
        map.remove(token);
    }
    Ok(json!({}))
}

struct Issued {
    token: String,
    names: Vec<String>,
}

fn issue(paths: &[PathBuf]) -> Option<Issued> {
    let mut kept = Vec::new();
    let mut names = Vec::new();
    for path in paths {
        let name = path.file_name()?.to_string_lossy();
        if name.is_empty() || name.contains('\0') || !path.exists() {
            continue;
        }
        names.push(name.into_owned());
        kept.push(path.clone());
    }
    if kept.is_empty() {
        return None;
    }
    let token = format!("{:032x}", rand_token());
    GRANTS
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .insert(
            token.clone(),
            Grant {
                paths: kept,
                at: Instant::now(),
            },
        );
    Some(Issued { token, names })
}

fn expire(map: &mut HashMap<String, Grant>) {
    let now = Instant::now();
    map.retain(|_, grant| now.saturating_duration_since(grant.at) < GRANT_TTL);
}

fn rand_token() -> u128 {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let mut hasher = RandomState::new().build_hasher();
    hasher.write_u128(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|time| time.as_nanos())
            .unwrap_or(0),
    );
    hasher.finish() as u128
}

fn emit_drag(app: &AppHandle, phase: &str, position: Option<(f64, f64)>) {
    let _ = app.emit(
        "window://drag",
        match position {
            Some((x, y)) => json!({"phase": phase, "x": x, "y": y}),
            None => json!({"phase": phase}),
        },
    );
}
