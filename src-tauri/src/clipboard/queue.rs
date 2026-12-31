use super::{ClipboardError, ClipboardState, paste};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const KEY: &str = "F8";
#[derive(Default)]
struct Queue {
    ids: Vec<(i64, i64)>,
    next: usize,
    running: bool,
    revision: u64,
}
static QUEUE: Mutex<Queue> = Mutex::new(Queue {
    ids: Vec::new(),
    next: 0,
    running: false,
    revision: 0,
});
#[derive(serde::Serialize, Clone)]
pub struct Progress {
    pub next: usize,
    pub total: usize,
    pub error: Option<String>,
}
impl Queue {
    fn progress(&self, error: Option<String>) -> Progress {
        Progress {
            next: self.next,
            total: self.ids.len(),
            error,
        }
    }
    fn begin(&mut self) -> Option<(i64, i64, u64)> {
        if self.running {
            return None;
        }
        let &(id, created) = self.ids.get(self.next)?;
        self.running = true;
        Some((id, created, self.revision))
    }
    fn finish(&mut self, revision: u64, error: Option<String>) -> Option<Progress> {
        if revision != self.revision || !self.running {
            return None;
        }
        self.running = false;
        if error.is_none() {
            self.next += 1;
        }
        if error.is_some() || self.next == self.ids.len() {
            self.reset();
        }
        Some(self.progress(error))
    }
    fn reset(&mut self) {
        self.ids.clear();
        self.next = 0;
        self.running = false;
        self.revision = self.revision.wrapping_add(1);
    }
}

pub fn configure(
    app: &AppHandle,
    state: &ClipboardState,
    ids: Option<Vec<i64>>,
) -> Result<Progress, ClipboardError> {
    let mut q = QUEUE.lock().unwrap_or_else(|e| e.into_inner());
    let Some(ids) = ids else {
        return Ok(q.progress(None));
    };
    if !ids.is_empty() && (!state.settings().enabled || q.running) {
        return Err(ClipboardError::new("invalid_input"));
    }
    if ids.len() > 100 {
        return Err(ClipboardError::new("invalid_input"));
    }
    let mut entries = Vec::new();
    for id in ids {
        let item = state.get(id)?;
        if item.kind != "text" {
            return Err(ClipboardError::new("invalid_input"));
        }
        entries.push((id, item.created_at));
    }
    if entries.is_empty() {
        if !q.ids.is_empty() {
            let _ = app.global_shortcut().unregister(KEY);
        }
    } else if q.ids.is_empty() {
        paste::available().map_err(ClipboardError::new)?;
        if app.global_shortcut().is_registered(KEY) {
            return Err(ClipboardError::new("shortcut_conflict"));
        }
        app.global_shortcut()
            .on_shortcut(KEY, |app, _, event| {
                if event.state == ShortcutState::Released {
                    let app = app.clone();
                    tauri::async_runtime::spawn_blocking(move || advance(app));
                }
            })
            .map_err(|_| ClipboardError::new("shortcut_conflict"))?;
    }
    q.reset();
    q.ids = entries;
    let progress = q.progress(None);
    drop(q);
    let _ = app.emit("clipboard://queue", &progress);
    Ok(progress)
}

fn advance(app: AppHandle) {
    let Some((id, created, revision)) = QUEUE.lock().unwrap_or_else(|e| e.into_inner()).begin()
    else {
        return;
    };
    let result = (|| {
        let state = app.state::<ClipboardState>();
        let item = state.get(id)?;
        if item.created_at != created || item.kind != "text" {
            return Err(ClipboardError::new("not_found"));
        }
        paste::available().map_err(ClipboardError::new)?;
        if QUEUE.lock().unwrap_or_else(|e| e.into_inner()).revision != revision
            || !state.settings().enabled
        {
            return Err(ClipboardError::new("cancelled"));
        }
        state.copy(id, true)?;
        if QUEUE.lock().unwrap_or_else(|e| e.into_inner()).revision != revision {
            return Err(ClipboardError::new("cancelled"));
        }
        #[cfg(target_os = "windows")]
        paste::remember_target();
        paste::paste_now(&app).map_err(ClipboardError::new)
    })();

    let handle = app.clone();
    let error = result.err().map(|e| e.code.to_owned());
    if app
        .run_on_main_thread(move || {
            let Some(progress) = QUEUE
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .finish(revision, error)
            else {
                return;
            };
            if progress.total == 0 {
                let _ = handle.global_shortcut().unregister(KEY);
            }
            let _ = handle.emit("clipboard://queue", progress);
        })
        .is_err()
    {
        let mut q = QUEUE.lock().unwrap_or_else(|e| e.into_inner());
        if q.revision == revision {
            q.reset();
        }
    }
}

#[test]
fn sequential_releases_ignore_overlap_and_stale_completion() {
    let mut q = Queue {
        ids: vec![(12, 3), (4, 2)],
        ..Queue::default()
    };
    assert_eq!(q.begin(), Some((12, 3, 0)));
    assert!(q.begin().is_none());
    assert_eq!(q.finish(0, None).unwrap().next, 1);
    assert_eq!(q.begin(), Some((4, 2, 0)));
    assert_eq!(q.finish(0, None).unwrap().total, 0);
    assert!(q.begin().is_none());
    q.ids.push((5, 6));
    let (_, _, rev) = q.begin().unwrap();
    assert!(q.finish(0, None).is_none());
    let stopped = q.finish(rev, Some("not_found".into())).unwrap();
    assert_eq!(stopped.total, 0);
    assert!(stopped.error.is_some());
}
