use super::{InstalledRecord, read_records};
#[cfg(debug_assertions)]
use super::{activate_package, workspace_manifest, workspace_ui};
#[cfg(any(debug_assertions, test))]
use super::{package_record, read_manifest, read_package, valid_id};
use crate::plugin_runtime::AppHandle;
use std::path::Path;
use tauri::Manager;

use std::collections::BTreeMap;
use std::sync::Mutex;

#[cfg(debug_assertions)]
pub(super) mod watch;

struct LocalPlugin {
    record: InstalledRecord,
    revision: u64,
    ui: String,
    path: String,
    manifest: serde_json::Value,
}

#[derive(Default)]
struct LocalPlugins(Mutex<BTreeMap<String, LocalPlugin>>);

impl LocalPlugins {
    fn lock(&self) -> std::sync::MutexGuard<'_, BTreeMap<String, LocalPlugin>> {
        self.0.lock().unwrap_or_else(|err| err.into_inner())
    }
}

pub(super) fn view(
    app: &AppHandle,
    root: &Path,
    id: &str,
    language: &str,
) -> Option<super::InstalledView> {
    let local = app.try_state::<LocalPlugins>()?;
    let entries = local.lock();
    let item = entries.get(id)?;
    let mut view = super::view_record(root, &item.record, language, Some(&item.manifest));
    view.workspace = true;
    view.workspace_revision = item.revision;
    view.ui_path.clone_from(&item.path);
    Some(view)
}

pub(super) fn ui(app: &AppHandle, id: &str) -> Option<String> {
    app.try_state::<LocalPlugins>()?
        .lock()
        .get(id)
        .map(|item| item.ui.clone())
}

pub(super) fn enabled() -> bool {
    cfg!(debug_assertions) && tauri::is_dev()
}

pub(super) fn contains(app: &AppHandle, id: &str) -> bool {
    app.try_state::<LocalPlugins>()
        .is_some_and(|local| local.lock().contains_key(id))
}

pub(super) fn records(app: &AppHandle, root: &Path) -> Result<Vec<InstalledRecord>, String> {
    let mut records = read_records(root)?;
    if let Some(local) = app.try_state::<LocalPlugins>() {
        let entries = local.lock();
        records.retain(|record| !entries.contains_key(&record.id));
        records.extend(entries.values().map(|item| item.record.clone()));
        sort_records(&mut records);
    }
    Ok(records)
}

fn sort_records(rows: &mut [InstalledRecord]) {
    rows.sort_by(|a, b| a.order.cmp(&b.order).then_with(|| a.id.cmp(&b.id)));
}

#[cfg(any(debug_assertions, test))]
fn discover(root: &Path, platform: &str) -> Vec<InstalledRecord> {
    let mut plugins = Vec::new();
    let Ok(entries) = root.read_dir() else {
        return plugins;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !entry.file_type().is_ok_and(|kind| kind.is_dir())
            || !path.join("plugin.json").is_file()
            || !path.join("Cargo.toml").is_file()
            || !path.join("vite.config.ts").is_file()
        {
            continue;
        }
        let Some(id) = path
            .file_name()
            .and_then(|s| s.to_str())
            .filter(|id| valid_id(id))
        else {
            continue;
        };
        if !path
            .join("plugin.json")
            .canonicalize()
            .is_ok_and(|file| path.canonicalize().is_ok_and(|dir| file.starts_with(dir)))
        {
            continue;
        }
        let Ok(manifest) = read_manifest(&path) else {
            eprintln!("Invalid development plugin manifest for {id}");
            continue;
        };
        if !manifest["platforms"]
            .as_array()
            .is_some_and(|list| list.iter().any(|os| os == platform))
        {
            continue;
        }
        let order = manifest["order"]
            .as_u64()
            .and_then(|n| u32::try_from(n).ok())
            .unwrap_or(u32::MAX);
        match read_package(&manifest, platform)
            .and_then(|package| package_record(package, order, String::new()))
        {
            Ok(record) if record.id == id => plugins.push(record),
            _ => eprintln!("Invalid development plugin manifest for {id}"),
        }
    }
    sort_records(&mut plugins);
    plugins
}

#[cfg(debug_assertions)]
fn publish(
    app: &AppHandle,
    root: &Path,
    source: &Path,
    mut record: InstalledRecord,
    native: bool,
    revision: u64,
    checked: &str,
) -> Result<(), String> {
    let id = &record.id;
    let path = workspace_ui(id).ok_or("missing UI")?;
    let ui = std::fs::read_to_string(&path).map_err(|err| err.to_string())?;
    if ui != checked || ui.is_empty() || ui.len() > super::MAX_BYTES {
        return Err("invalid UI".into());
    }
    let manifest = workspace_manifest(id).ok_or("missing manifest")?;
    if native {
        let package = read_package(&manifest, std::env::consts::OS)?;
        activate_package(
            app,
            &root.join(id),
            &source.join(id).join("target/debug"),
            id,
            &record.permissions,
            package,
        )?;
    }
    record.ready = true;
    app.state::<LocalPlugins>().lock().insert(
        id.clone(),
        LocalPlugin {
            record,
            revision,
            path: path.to_string_lossy().into_owned(),
            manifest,
            ui,
        },
    );
    Ok(())
}

pub(super) fn load(app: &AppHandle, root: &Path) {
    if !enabled() {
        return;
    }
    let source = crate::plugin_runtime::source();
    app.manage(LocalPlugins::default());
    #[cfg(debug_assertions)]
    watch::start(app.clone(), root.to_owned(), source);
    #[cfg(not(debug_assertions))]
    let _ = (root, source);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn discovers_only_supported_plugins_in_display_order() {
        let root = crate::plugin_runtime::source();
        let mut manifests = Vec::new();
        for entry in fs::read_dir(&root).unwrap() {
            let entry = entry.unwrap();
            let path = entry.path();
            if !entry.file_type().unwrap().is_dir() || !path.join("plugin.json").is_file() {
                continue;
            }
            let manifest = read_manifest(&path).unwrap();
            let id = entry.file_name().into_string().unwrap();
            assert_eq!(manifest["name"], id);
            assert!(valid_id(&id), "Invalid plugin ID: {id}");
            for file in ["Cargo.toml", "vite.config.ts"] {
                assert!(path.join(file).is_file(), "{id}: missing {file}");
            }
            let platforms = manifest["platforms"].as_array().unwrap();
            assert!(!platforms.is_empty(), "{id}: missing platforms");
            for os in platforms {
                let os = os.as_str().unwrap();
                assert!(
                    matches!(os, "macos" | "windows" | "linux"),
                    "{id}: unsupported {os}"
                );
                let package =
                    read_package(&manifest, os).unwrap_or_else(|e| panic!("{id}/{os}: {e}"));
                assert_eq!(package.route, format!("/{id}"));
                let view = &manifest["contributes"]["views"][0];
                assert_eq!(package.group, view["group"]);
                assert_eq!(package.icon, view["icon"].as_str().unwrap_or_default());
                assert_eq!(
                    package.category_id,
                    view["category"]["id"].as_str().unwrap_or_default()
                );
                assert_eq!(
                    package.category_zh,
                    view["category"]["zh-CN"].as_str().unwrap_or_default()
                );
                let contributions = &manifest["contributes"];
                for command in contributions["commands"].as_array().unwrap() {
                    assert!(
                        package
                            .commands
                            .iter()
                            .any(|name| name == &command["command"])
                    );
                }
                for menu in contributions["menus"]["tray"]
                    .as_array()
                    .into_iter()
                    .flatten()
                {
                    assert!(package.tray.iter().any(|name| name == &menu["command"]));
                }
            }
            if enabled() {
                assert_eq!(
                    super::super::workspace_manifest_icon(&id).as_deref(),
                    manifest["contributes"]["views"][0]["icon"].as_str()
                );
            }
            manifests.push((manifest["order"].as_u64().unwrap(), id, manifest));
        }
        manifests.sort_by(|a, b| (a.0, &a.1).cmp(&(b.0, &b.1)));
        for os in ["macos", "windows", "linux"] {
            let expected: Vec<_> = manifests
                .iter()
                .filter(|(_, _, m)| m["platforms"].as_array().unwrap().iter().any(|p| p == os))
                .map(|(_, id, _)| id.clone())
                .collect();
            let found: Vec<_> = discover(&root, os).into_iter().map(|r| r.id).collect();
            assert_eq!(found, expected, "{os}");
        }
    }

    #[test]
    fn discovers_new_directory_without_a_registry_entry() {
        let root = std::env::temp_dir().join(format!("pixo-discovery-{}", std::process::id()));
        let id = format!("fixture-{}", std::process::id());
        let path = root.join(&id);
        fs::create_dir_all(&path).unwrap();
        for file in ["Cargo.toml", "vite.config.ts"] {
            fs::write(path.join(file), "").unwrap();
        }
        assert!(discover(&root, "linux").is_empty());
        let manifest = serde_json::json!({
            "manifestVersion":1, "name":id, "version":"1.0.0", "order":1,
            "displayName":{"zh-CN":"示例","en":"Example"}, "description":{"zh-CN":"测试","en":"Test"},
            "engines":{"pixo":"^1.0.0"}, "activationEvents":["onStartupFinished"],
            "platforms":["linux"], "main":format!("lib{id}.so"), "browser":"ui.js",
            "permissions":[], "process":[], "contributes":{
                "views":[{"id":id,"group":"more","icon":"CodeOutlined"}],
                "commands":[{"command":format!("{id}.status"),"title":"Status"}],
                "events":[]
            }
        });
        fs::write(path.join("plugin.json"), manifest.to_string()).unwrap();
        let rows = discover(&root, "linux");
        assert!(discover(&root, "windows").is_empty());
        let view = super::super::view_record(&root, &rows[0], "en", Some(&manifest));
        assert_eq!(view.status_command, Some(format!("{id}.status")));
        assert!(view.toggle_command.is_none());
        assert!(view.enabled_event.is_none());
        let mut disabled = manifest.clone();
        disabled["capabilities"] =
            serde_json::json!({"status": false, "toggle": format!("{id}.missing")});
        let view = super::super::view_record(&root, &rows[0], "en", Some(&disabled));
        assert!(view.status_command.is_none() && view.toggle_command.is_none());
        fs::remove_dir_all(&root).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, id);
    }
}
