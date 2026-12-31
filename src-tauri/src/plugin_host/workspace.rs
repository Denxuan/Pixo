use super::{
    InstalledRecord, activate_package, package_record, read_package, read_records, valid_id,
    workspace_manifest, workspace_ui,
};
use std::path::Path;
use tauri::{AppHandle, Manager};

struct LocalPlugins(Vec<InstalledRecord>);

pub(super) fn enabled() -> bool {
    cfg!(debug_assertions) && tauri::is_dev()
}

pub(super) fn contains(app: &AppHandle, id: &str) -> bool {
    app.try_state::<LocalPlugins>()
        .is_some_and(|local| local.0.iter().any(|item| item.id == id))
}

pub(super) fn records(app: &AppHandle, root: &Path) -> Result<Vec<InstalledRecord>, String> {
    let mut records = read_records(root)?;
    if let Some(local) = app.try_state::<LocalPlugins>() {
        records.retain(|record| !local.0.iter().any(|item| item.id == record.id));
        records.extend(local.0.iter().cloned());
        records.sort_by_key(|item| item.order);
    }
    Ok(records)
}

fn discover(root: &Path, platform: &str) -> Vec<InstalledRecord> {
    let mut plugins = Vec::new();
    let Ok(entries) = root.read_dir() else {
        return plugins;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !entry.file_type().is_ok_and(|kind| kind.is_dir())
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
        let Some(manifest) = workspace_manifest(id) else {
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
    plugins.sort_by_key(|item| item.order);
    plugins
}

pub(super) fn load(app: &AppHandle, root: &Path) {
    if !enabled() {
        return;
    }
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugins");
    let mut plugins = discover(&source, std::env::consts::OS);
    for record in &mut plugins {
        let id = &record.id;
        let result = workspace_manifest(id)
            .filter(|_| workspace_ui(id).is_some())
            .ok_or_else(|| "missing UI".to_string())
            .and_then(|manifest| read_package(&manifest, std::env::consts::OS))
            .and_then(|package| {
                activate_package(
                    app,
                    &root.join(id),
                    &source.join(id).join("target/debug"),
                    id,
                    &record.permissions,
                    package,
                )
            });
        match result {
            Ok(()) => {
                record.ready = true;
                eprintln!("Loaded development plugin {id}");
            }
            Err(reason) => eprintln!("Failed to load development plugin {id}: {reason}"),
        }
    }
    app.manage(LocalPlugins(plugins));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovers_only_supported_plugins_in_display_order() {
        if !enabled() {
            assert!(workspace_manifest("ssh").is_none());
            assert!(workspace_ui("ssh").is_none());
            return;
        }
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugins");
        for platform in ["macos", "windows", "linux"] {
            let rows = discover(&source, platform);
            let names: Vec<_> = rows.iter().map(|item| item.id.as_str()).collect();
            let mut expected = vec!["ssh", "docker", "api", "devtools", "notes", "sdk"];
            if platform == "macos" {
                expected.insert(2, "brew");
            }
            assert_eq!(names, expected);
        }
    }
}
