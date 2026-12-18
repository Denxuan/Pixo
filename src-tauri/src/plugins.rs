use std::collections::HashMap;
use std::path::Path;

use tauri::menu::{IsMenuItem, MenuItem, Submenu};
use tauri::{AppHandle, Wry};

pub fn bind(builder: tauri::Builder<Wry>) -> tauri::Builder<Wry> {
    crate::command_list::bind(builder)
}

pub struct ToolRow {
    pub id: String,
    pub db_path: String,
    pub link_count: usize,
}

pub fn tool_rows(_app: &AppHandle, _root: &Path) -> Vec<ToolRow> {
    Vec::new()
}

pub fn tray_menus(
    app: &AppHandle,
    language: &str,
    labels: &HashMap<String, HashMap<String, String>>,
) -> tauri::Result<Vec<Submenu<Wry>>> {
    let mut menus = Vec::new();
    for menu in crate::plugin_host::scan_tray(app, language, labels) {
        let Some((_, local)) = menu.command.split_once('.') else {
            continue;
        };
        let mut owned = Vec::new();
        for item in &menu.items {
            owned.push(MenuItem::with_id(
                app,
                format!("tray-plugin/{}/{local}/{}", menu.plugin, item.id),
                menu_text(&item.title),
                item.enabled,
                None::<&str>,
            )?);
        }
        let refs: Vec<&dyn IsMenuItem<Wry>> = owned.iter().map(|item| item as _).collect();
        menus.push(Submenu::with_items(
            app,
            menu_text(&menu.title),
            true,
            &refs,
        )?);
    }
    Ok(menus)
}

pub fn tray_tooltips(
    app: &AppHandle,
    language: &str,
    labels: &HashMap<String, HashMap<String, String>>,
) -> Vec<String> {
    crate::plugin_host::scan_tray(app, language, labels)
        .into_iter()
        .filter_map(|menu| menu.tooltip)
        .collect()
}

pub fn tray_events(app: &AppHandle) -> Vec<String> {
    crate::plugin_host::tray_events(app)
}

pub fn handle_tray(
    app: &AppHandle,
    id: &str,
    _labels: &HashMap<String, HashMap<String, String>>,
) -> bool {
    crate::plugin_host::activate_tray(app, id)
}

fn menu_text(value: &str) -> String {
    let trimmed = value.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = if trimmed.is_empty() {
        value.trim()
    } else {
        trimmed.as_str()
    };
    let mut text: String = trimmed.chars().take(48).collect();
    if trimmed.chars().count() > 48 {
        text.push('…');
    }
    #[cfg(windows)]
    {
        text = text.replace('&', "&&");
    }
    text
}
