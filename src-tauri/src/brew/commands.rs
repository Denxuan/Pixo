use tauri::{AppHandle, Manager, State};

use super::error::BrewError;
use super::service::{BrewState, BrewStatus, BrewView, SearchHit};

/// Homebrew commands that wait on `brew` must leave the UI thread. On macOS the
/// invoke handler runs there, so a synchronous `brew upgrade` freezes the window
/// until the process exits.
async fn away<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, BrewError> + Send + 'static,
) -> Result<T, BrewError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .unwrap_or_else(|error| {
            eprintln!("brew task: {error}");
            Err(BrewError::new("unknown"))
        })
}

#[tauri::command]
pub fn brew_status(state: State<'_, BrewState>) -> Result<BrewStatus, BrewError> {
    state.status()
}

#[tauri::command]
pub fn brew_set_enabled(state: State<'_, BrewState>, enabled: bool) -> Result<BrewStatus, BrewError> {
    state.set_enabled(enabled)
}

#[tauri::command(async)]
pub async fn brew_snapshot(app: AppHandle) -> Result<BrewView, BrewError> {
    away(move || app.state::<BrewState>().snapshot()).await
}

#[tauri::command]
pub fn brew_cached(state: State<'_, BrewState>) -> Result<BrewView, BrewError> {
    state.cached()
}

#[tauri::command(async)]
pub async fn brew_check_updates(app: AppHandle) -> Result<BrewView, BrewError> {
    away(move || app.state::<BrewState>().check_updates()).await
}

#[tauri::command(async)]
pub async fn brew_search(app: AppHandle, query: String) -> Result<Vec<SearchHit>, BrewError> {
    away(move || app.state::<BrewState>().search(&query)).await
}

#[tauri::command(async)]
pub async fn brew_install(
    app: AppHandle,
    kind: String,
    name: String,
    prompt: String,
) -> Result<BrewView, BrewError> {
    away(move || app.state::<BrewState>().install(&kind, &name, &prompt)).await
}

#[tauri::command(async)]
pub async fn brew_upgrade(
    app: AppHandle,
    kind: String,
    name: String,
    prompt: String,
) -> Result<BrewView, BrewError> {
    away(move || app.state::<BrewState>().upgrade(&kind, &name, &prompt)).await
}

#[tauri::command(async)]
pub async fn brew_upgrade_all(app: AppHandle, prompt: String) -> Result<BrewView, BrewError> {
    away(move || app.state::<BrewState>().upgrade_all(&prompt)).await
}

#[tauri::command(async)]
pub async fn brew_uninstall(
    app: AppHandle,
    kind: String,
    name: String,
    prompt: String,
) -> Result<BrewView, BrewError> {
    away(move || app.state::<BrewState>().uninstall(&kind, &name, &prompt)).await
}

#[tauri::command(async)]
pub async fn brew_pin(
    app: AppHandle,
    kind: String,
    name: String,
    pinned: bool,
) -> Result<BrewView, BrewError> {
    away(move || app.state::<BrewState>().pin(&kind, &name, pinned)).await
}

#[tauri::command]
pub fn brew_open(state: State<'_, BrewState>, kind: String, name: String) -> Result<(), BrewError> {
    state.open_app(&kind, &name)
}
