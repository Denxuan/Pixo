use std::collections::HashMap;
use std::path::Path;

use tauri::menu::{MenuItem, Submenu};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, Manager, Wry};

mod bundle;
pub(crate) mod commands;
mod compose;
mod copy;
mod context;
mod error;
mod frames;
mod hostdir;
mod mirrors;
mod model;
mod registry;
mod service;
mod sockets;
mod store;
mod updates;

pub use service::initialize;

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("docker")
        .setup(|app, _api| {
            match initialize(app.clone()) {
                Ok(state) => {
                    app.manage(state);
                }
                Err(_) => eprintln!("docker init failed"),
            }
            Ok(())
        })
        .build()
}

pub(crate) fn live_links(app: &tauri::AppHandle) -> usize {
    app.try_state::<service::DockerState>()
        .map(|state| state.link_count())
        .unwrap_or(0)
}

pub(crate) fn endpoint_names_for_host(app: &tauri::AppHandle, host_id: i64) -> Vec<String> {
    app.try_state::<service::DockerState>()
        .map(|state| state.endpoint_names_for_host(host_id))
        .unwrap_or_default()
}

pub(crate) fn endpoints_json(app: &tauri::AppHandle) -> Result<String, String> {
    let state = app.try_state::<service::DockerState>().ok_or("storage")?;
    let endpoints = state.stored().map_err(|error| error.code.to_string())?;
    let hosts = app
        .try_state::<crate::ssh::SshState>()
        .and_then(|ssh| ssh.list().ok())
        .unwrap_or_default()
        .into_iter()
        .map(|host| (host.id, host.username, host.host, host.port))
        .collect::<Vec<_>>();
    bundle::export_endpoints(&endpoints, &hosts).map_err(|error| error.code.to_string())
}

pub(crate) fn import_endpoints_json(
    app: &tauri::AppHandle,
    body: &str,
) -> Result<bundle::ImportCounts, String> {
    let state = app.try_state::<service::DockerState>().ok_or("storage")?;
    state
        .import_bundle(body)
        .map_err(|error| error.code.to_string())
}

pub(crate) fn menu_endpoints(app: &tauri::AppHandle) -> (bool, Vec<(i64, String)>) {
    let Some(state) = app.try_state::<service::DockerState>() else {
        return (false, Vec::new());
    };
    let enabled = state.status().map(|status| status.enabled).unwrap_or(false);
    if !enabled {
        return (false, Vec::new());
    }
    let items = state
        .list()
        .unwrap_or_default()
        .into_iter()
        .take(8)
        .map(|endpoint| (endpoint.id, endpoint.name))
        .collect();
    (true, items)
}

pub(crate) fn tool_row(app: &AppHandle, root: &Path) -> super::ToolRow {
    super::ToolRow {
        id: "docker".into(),
        db_path: root
            .join("docker")
            .join("endpoints.db")
            .to_string_lossy()
            .into_owned(),
        link_count: live_links(app),
    }
}

pub(crate) fn tray_menu(
    app: &AppHandle,
    labels: Option<&HashMap<String, String>>,
) -> tauri::Result<Option<Submenu<Wry>>> {
    let (enabled, endpoints) = menu_endpoints(app);
    if !enabled {
        return Ok(None);
    }
    let mut owned = Vec::new();
    for (id, label) in endpoints.iter().take(8) {
        owned.push(MenuItem::with_id(
            app,
            format!("tray-endpoint-{id}"),
            super::menu_text(label),
            true,
            None::<&str>,
        )?);
    }
    if owned.is_empty() {
        owned.push(MenuItem::with_id(
            app,
            "tray-endpoints-empty",
            super::plugin_label(labels, "empty", "还没有连接"),
            false,
            None::<&str>,
        )?);
    }
    owned.push(MenuItem::with_id(
        app,
        "tray-docker-open",
        super::plugin_label(labels, "open", "全部连接"),
        true,
        None::<&str>,
    )?);
    let refs: Vec<&dyn tauri::menu::IsMenuItem<Wry>> = owned.iter().map(|item| item as _).collect();
    Ok(Some(Submenu::with_items(
        app,
        super::plugin_label(labels, "title", "Docker"),
        true,
        &refs,
    )?))
}

pub(crate) fn tray_tooltip(app: &AppHandle, labels: Option<&HashMap<String, String>>) -> Option<String> {
    let count = live_links(app);
    if count == 0 {
        return None;
    }
    Some(
        super::plugin_label(labels, "tooltip", "Docker {count}")
            .replace("{count}", &count.to_string()),
    )
}

pub(crate) fn owns_tray_id(id: &str) -> bool {
    id == "tray-docker-open"
        || id
            .strip_prefix("tray-endpoint-")
            .is_some_and(|rest| rest.parse::<i64>().is_ok())
}

pub(crate) fn tray_click(app: &AppHandle, id: &str) -> bool {
    if !owns_tray_id(id) {
        return false;
    }
    if id == "tray-docker-open" {
        if menu_endpoints(app).0 {
            crate::shortcut::present_tool(app, "/docker", None);
        }
        return true;
    }
    if let Some(rest) = id.strip_prefix("tray-endpoint-") {
        let Ok(endpoint_id) = rest.parse::<i64>() else {
            return false;
        };
        if menu_endpoints(app).0 {
            crate::shortcut::present_tool(app, "/docker", Some(endpoint_id));
        }
        return true;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::owns_tray_id;

    #[test]
    fn docker_menu_ids_stay_with_the_plugin() {
        assert!(owns_tray_id("tray-docker-open"));
        assert!(owns_tray_id("tray-endpoint-3"));
        assert!(!owns_tray_id("tray-endpoint-nope"));
        assert!(!owns_tray_id("tray-brew"));
    }
}
