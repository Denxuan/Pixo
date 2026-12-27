use std::ffi::{CStr, CString, c_char};
use std::sync::{Mutex, OnceLock};

use pixo_plugin_abi::{API_VERSION, HostFns};
use serde_json::Value;

mod commands;
mod error;
mod files;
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

    fn groups(&self) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        serde_json::to_value(self.lock().groups()?).map_err(|_| NotesError::new("storage"))
    }

    fn create_group(&self, name: &str) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        serde_json::to_value(self.lock().create_group(name)?).map_err(|_| NotesError::new("storage"))
    }

    fn delete_group(&self, id: i64) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        self.lock().delete_group(id)?;
        Ok(serde_json::json!({}))
    }

    fn set_group(&self, id: i64, group_id: Option<i64>) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        serde_json::to_value(self.lock().set_group(id, group_id)?).map_err(|_| NotesError::new("storage"))
    }

    fn get(&self, id: i64) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        let mut note = self.lock().get(id)?;
        if let Some(path) = note.path.clone() {
            match read_markdown(&path) {
                Ok(body) => {
                    if body != note.body {
                        note = self.lock().save(Some(id), &body)?;
                    }
                }
                Err(error) if error.code == "missing_file" => note.missing_file = true,
                Err(error) => return Err(error),
            }
        }
        serde_json::to_value(note).map_err(|_| NotesError::new("storage"))
    }

    fn rename_group(&self, id: i64, name: &str) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        serde_json::to_value(self.lock().rename_group(id, name)?).map_err(|_| NotesError::new("storage"))
    }

    fn save(&self, id: Option<i64>, body: &str, group_id: Option<i64>) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        let path = if let Some(id) = id {
            self.lock().get(id)?.path
        } else {
            None
        };
        if let Some(path) = path.as_deref() {
            if !std::path::Path::new(path).is_file() {
                return Err(NotesError::new("missing_file"));
            }
            write_markdown(path, body)?;
        }
        serde_json::to_value(self.lock().save_in_group(id, body, if id.is_none() { group_id } else { None })?)
            .map_err(|_| NotesError::new("storage"))
    }

    fn image(&self, id: i64, src: &str) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        let note = self.lock().get(id)?;
        let path = note.path.ok_or_else(|| NotesError::new("not_found"))?;
        let file = resolve_note_image(&path, src)?;
        let bytes = std::fs::read(&file).map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                NotesError::new("missing_file")
            } else {
                NotesError::new("storage")
            }
        })?;
        if bytes.len() > 8_000_000 {
            return Err(NotesError::new("invalid_input"));
        }
        let mime = image_mime(&file)?;
        Ok(serde_json::json!({ "url": format!("data:{mime};base64,{}", encode_base64(&bytes)) }))
    }

    fn import_markdown(&self, title: &str) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        let Some(path) = host::pick_file(title)? else {
            return Ok(serde_json::json!({ "cancelled": true }));
        };
        self.open_path(&path)
    }

    fn open_path(&self, path: &str) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        let path = canonical_markdown_path(path)?;
        let body = read_markdown(&path)?;
        self.remember_recent(&path)?;
        serde_json::to_value(self.lock().open_file(&path, &body)?).map_err(|_| NotesError::new("storage"))
    }

    fn open_folder(&self, title: &str) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        let Some(path) = host::pick_folder(title)? else {
            return Ok(serde_json::json!({ "cancelled": true }));
        };
        let folder = std::fs::canonicalize(&path).map_err(|_| NotesError::new("storage"))?;
        let text = folder.to_str().ok_or_else(|| NotesError::new("invalid_input"))?.to_string();
        self.lock().set_setting("workspace", &text)?;
        self.workspace_state()
    }

    fn workspace_state(&self) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        let workspace = self.lock().setting("workspace")?;
        let tree = if let Some(folder) = workspace.as_deref() {
            if !std::path::Path::new(folder).is_dir() {
                return Err(NotesError::new("missing_file"));
            }
            let tree = files::list_tree(std::path::Path::new(folder))?;
            self.index_tree(&tree)?;
            tree
        } else {
            Vec::new()
        };
        let recent = self.recent_notes()?;
        let pending = self.lock().pending()?;
        Ok(serde_json::json!({
            "workspace": workspace,
            "tree": tree,
            "recent": recent,
            "pending": pending,
        }))
    }

    fn create_file(&self, title: &str, body: &str, hint: Option<&str>) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        let stem = file_stem(title);
        let workspace = self.lock().setting("workspace")?;
        let path = if let Some(folder) = workspace {
            let dir = create_dir(&folder, hint)?;
            let file = files::untitled_path(&dir, &stem)?;
            files::write_new(&file, body)?;
            file
        } else {
            let Some(chosen) = host::pick_save(title, &format!("{stem}.md"))? else {
                return Ok(serde_json::json!({ "cancelled": true }));
            };
            let chosen = markdown_save_path(&chosen);
            let file = std::path::PathBuf::from(&chosen);
            if !file.exists() {
                files::write_new(&file, body)?;
            }
            file
        };
        let text = path.to_str().ok_or_else(|| NotesError::new("invalid_input"))?;
        self.open_path(text)
    }

    fn export_pending(&self, id: i64, title: &str) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        let note = self.lock().get(id)?;
        if note.path.is_some() {
            return serde_json::to_value(note).map_err(|_| NotesError::new("storage"));
        }
        let stem = file_stem(if note.title.is_empty() { title } else { &note.title });
        let Some(chosen) = host::pick_save(title, &format!("{stem}.md"))? else {
            return Ok(serde_json::json!({ "cancelled": true }));
        };
        let chosen = markdown_save_path(&chosen);
        files::write_new(std::path::Path::new(&chosen), &note.body)?;
        let path = canonical_markdown_path(&chosen)?;
        self.lock().bind_path(id, &path)?;
        self.open_path(&path)
    }

    fn save_image(&self, id: i64, name: &str, data: &str) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        let note = self.lock().get(id)?;
        let path = note.path.ok_or_else(|| NotesError::new("invalid_input"))?;
        let bytes = decode_base64(data)?;
        if bytes.len() > 8_000_000 {
            return Err(NotesError::new("invalid_input"));
        }
        let relative = files::save_image(std::path::Path::new(&path), name, &bytes)?;
        Ok(serde_json::json!({ "path": relative }))
    }

    fn remember_recent(&self, path: &str) -> Result<(), NotesError> {
        let mut recent = self.recent_paths()?;
        recent.retain(|item| item != path);
        recent.insert(0, path.to_string());
        recent.truncate(20);
        self.lock().set_setting("recent", &serde_json::to_string(&recent).unwrap_or_else(|_| "[]".into()))
    }

    fn recent_paths(&self) -> Result<Vec<String>, NotesError> {
        let raw = self.lock().setting("recent")?.unwrap_or_else(|| "[]".into());
        Ok(serde_json::from_str(&raw).unwrap_or_default())
    }

    fn index_tree(&self, nodes: &[files::FileNode]) -> Result<(), NotesError> {
        for node in nodes {
            if node.dir {
                self.index_tree(&node.children)?;
                continue;
            }
            if self.lock().find_by_path(&node.path)?.is_none() {
                if let Ok(body) = read_markdown(&node.path) {
                    let _ = self.lock().open_file(&node.path, &body);
                }
            }
        }
        Ok(())
    }

    fn recent_notes(&self) -> Result<Vec<store::NoteSummary>, NotesError> {
        let mut notes = Vec::new();
        for path in self.recent_paths()? {
            let store = self.lock();
            if let Some(id) = store.find_by_path(&path)? {
                let note = store.get(id)?;
                notes.push(store::NoteSummary {
                    id: note.id,
                    preview: note.title.clone(),
                    title: note.title,
                    updated_at: note.updated_at,
                    group_id: note.group_id,
                    path: note.path,
                });
            }
        }
        Ok(notes)
    }

    fn delete(&self, id: i64) -> Result<Value, NotesError> {
        commands::require_enabled()?;
        let path = self.lock().get(id)?.path;
        self.lock().delete(id)?;
        if let Some(path) = path {
            let _ = std::fs::remove_file(path);
        }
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

pub fn is_markdown_path(path: &str) -> bool {
    let name = path.rsplit(['/', '\\']).next().unwrap_or(path);
    let Some((_, ext)) = name.rsplit_once('.') else {
        return false;
    };
    matches!(ext.to_ascii_lowercase().as_str(), "md" | "markdown")
}

fn file_stem(title: &str) -> String {
    let stem: String = title
        .trim()
        .chars()
        .filter(|ch| *ch != '/' && *ch != '\\' && *ch != ':')
        .take(60)
        .collect();
    if stem.is_empty() { "untitled".into() } else { stem }
}

fn markdown_save_path(path: &str) -> String {
    if is_markdown_path(path) {
        path.to_string()
    } else {
        format!("{path}.md")
    }
}

fn create_dir(workspace: &str, hint: Option<&str>) -> Result<std::path::PathBuf, NotesError> {
    let root = std::fs::canonicalize(workspace).map_err(|_| NotesError::new("missing_file"))?;
    if let Some(hint) = hint {
        if let Ok(file) = std::fs::canonicalize(hint) {
            if let Some(parent) = file.parent() {
                if parent.starts_with(&root) {
                    return Ok(parent.to_path_buf());
                }
            }
        }
    }
    Ok(root)
}

fn canonical_markdown_path(path: &str) -> Result<String, NotesError> {
    if !is_markdown_path(path) {
        return Err(NotesError::new("invalid_input"));
    }
    let path = std::fs::canonicalize(path).map_err(|_| NotesError::new("storage"))?;
    path.to_str()
        .map(str::to_string)
        .ok_or_else(|| NotesError::new("invalid_input"))
}

fn write_markdown(path: &str, body: &str) -> Result<(), NotesError> {
    if !is_markdown_path(path) {
        return Err(NotesError::new("invalid_input"));
    }
    std::fs::write(path, body).map_err(|error| file_error(error))
}

fn read_markdown(path: &str) -> Result<String, NotesError> {
    if !is_markdown_path(path) {
        return Err(NotesError::new("invalid_input"));
    }
    let bytes = std::fs::read(path).map_err(file_error)?;
    if bytes.len() > 800_000 {
        return Err(NotesError::new("invalid_input"));
    }
    let text = String::from_utf8(bytes).map_err(|_| NotesError::new("invalid_input"))?;
    if text.chars().count() > 200_000 {
        return Err(NotesError::new("invalid_input"));
    }
    Ok(text)
}

fn file_error(error: std::io::Error) -> NotesError {
    if error.kind() == std::io::ErrorKind::NotFound {
        NotesError::new("missing_file")
    } else {
        NotesError::new("storage")
    }
}

fn resolve_note_image(note_path: &str, src: &str) -> Result<std::path::PathBuf, NotesError> {
    let src = src.trim();
    if src.is_empty() || src.contains('\0') || src.starts_with("http://") || src.starts_with("https://") || src.starts_with("data:") {
        return Err(NotesError::new("invalid_input"));
    }
    let base = std::path::Path::new(note_path)
        .parent()
        .ok_or_else(|| NotesError::new("invalid_input"))?;
    let joined = if std::path::Path::new(src).is_absolute() {
        std::path::PathBuf::from(src)
    } else {
        base.join(src)
    };
    let file = joined.canonicalize().map_err(file_error)?;
    let root = base.canonicalize().map_err(file_error)?;
    if !file.starts_with(&root) {
        return Err(NotesError::new("invalid_input"));
    }
    Ok(file)
}

fn image_mime(path: &std::path::Path) -> Result<&'static str, NotesError> {
    match path.extension().and_then(|ext| ext.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "png" => Ok("image/png"),
        "jpg" | "jpeg" => Ok("image/jpeg"),
        "gif" => Ok("image/gif"),
        "webp" => Ok("image/webp"),
        _ => Err(NotesError::new("invalid_input")),
    }
}

fn decode_base64(text: &str) -> Result<Vec<u8>, NotesError> {
    fn val(byte: u8) -> Option<u8> {
        match byte {
            b'A'..=b'Z' => Some(byte - b'A'),
            b'a'..=b'z' => Some(byte - b'a' + 26),
            b'0'..=b'9' => Some(byte - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let clean: Vec<u8> = text.bytes().filter(|byte| !byte.is_ascii_whitespace()).collect();
    if clean.len() % 4 != 0 {
        return Err(NotesError::new("invalid_input"));
    }
    let mut out = Vec::new();
    for chunk in clean.chunks(4) {
        let pad = chunk.iter().filter(|byte| **byte == b'=').count();
        let n0 = val(chunk[0]).ok_or_else(|| NotesError::new("invalid_input"))?;
        let n1 = val(chunk[1]).ok_or_else(|| NotesError::new("invalid_input"))?;
        let n2 = if chunk[2] == b'=' { 0 } else { val(chunk[2]).ok_or_else(|| NotesError::new("invalid_input"))? };
        let n3 = if chunk[3] == b'=' { 0 } else { val(chunk[3]).ok_or_else(|| NotesError::new("invalid_input"))? };
        let triple = ((n0 as u32) << 18) | ((n1 as u32) << 12) | ((n2 as u32) << 6) | n3 as u32;
        out.push((triple >> 16) as u8);
        if pad < 2 {
            out.push((triple >> 8) as u8);
        }
        if pad < 1 {
            out.push(triple as u8);
        }
    }
    Ok(out)
}

fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 63) as usize] as char);
        out.push(TABLE[((triple >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((triple >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(triple & 63) as usize] as char } else { '=' });
    }
    out
}

#[cfg(test)]
mod import_tests {
    use super::is_markdown_path;

    #[test]
    fn save_path_gets_a_markdown_extension() {
        assert_eq!(super::markdown_save_path("/tmp/note"), "/tmp/note.md");
        assert_eq!(super::markdown_save_path("/tmp/note.md"), "/tmp/note.md");
    }

    #[test]
    fn only_markdown_extensions_are_accepted() {
        assert!(is_markdown_path("/tmp/note.md"));
        assert!(is_markdown_path("C:\\notes\\Plan.MARKDOWN"));
        assert!(!is_markdown_path("/tmp/note.txt"));
        assert!(!is_markdown_path("/tmp/note"));
    }

    #[test]
    fn saved_body_is_written_back_to_the_file() {
        let dir = std::env::temp_dir().join(format!("pixo-notes-write-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("note.md");
        std::fs::write(&file, "# 原文").unwrap();
        let path = file.to_str().unwrap();
        super::write_markdown(path, "# 写回").unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "# 写回");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_markdown_is_reported() {
        let error = super::read_markdown("/tmp/pixo-notes-missing-file.md").unwrap_err();
        assert_eq!(error.code, "missing_file");
    }

    #[test]
    fn note_image_stays_beside_the_markdown() {
        let dir = std::env::temp_dir().join(format!("pixo-notes-image-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("pics")).unwrap();
        let note = dir.join("note.md");
        let image = dir.join("pics/a.png");
        std::fs::write(&note, "# 图").unwrap();
        std::fs::write(&image, [1, 2, 3]).unwrap();
        let resolved = super::resolve_note_image(note.to_str().unwrap(), "pics/a.png").unwrap();
        assert_eq!(resolved, image.canonicalize().unwrap());
        assert!(super::resolve_note_image(note.to_str().unwrap(), "../secret.png").is_err());
        assert_eq!(super::encode_base64(&[1, 2, 3]), "AQID");
        let _ = std::fs::remove_dir_all(&dir);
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

#[test]
fn recent_notes_returns_indexed_files_without_deadlocking() {
    let dir = std::env::temp_dir().join(format!("pixo-notes-recent-{}", std::process::id()));
    std::fs::create_dir(&dir).unwrap();
    let app = App::open(dir.clone()).unwrap();
    let note = app.lock().open_file("recent.md", "# Recent").unwrap();
    app.remember_recent("recent.md").unwrap();
    app.remember_recent("missing.md").unwrap();

    let (tx, rx) = std::sync::mpsc::channel();
    let worker = std::thread::spawn(move || {
        tx.send(app.recent_notes()).unwrap();
    });
    let notes = rx
        .recv_timeout(std::time::Duration::from_secs(3))
        .expect("recent_notes blocked")
        .unwrap();
    worker.join().unwrap();
    std::fs::remove_dir_all(dir).unwrap();
    assert_eq!(notes.len(), 1);
    assert_eq!(notes[0].id, note.id);
}
