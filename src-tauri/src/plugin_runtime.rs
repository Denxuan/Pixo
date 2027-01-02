//! Desktop bindings for the host. The integration runner supplies a headless runtime.
use std::path::PathBuf;
use tauri::Manager;

pub(crate) type AppHandle = tauri::AppHandle<tauri::Wry>;
pub(crate) type Window = tauri::WebviewWindow<tauri::Wry>;

pub(crate) fn source() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../plugins")
}

pub(crate) fn plugins_root(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "storage".to_string())?
        .join("plugins");
    std::fs::create_dir_all(&dir).map_err(|_| "storage".to_string())?;
    if !std::fs::symlink_metadata(&dir).is_ok_and(|meta| meta.is_dir() && !meta.file_type().is_symlink()) {
        return Err("storage".into());
    }
    Ok(dir)
}
