use crate::plugin_host::valid_id;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

type Files = BTreeMap<PathBuf, (SystemTime, u64)>;
#[derive(Clone, Default, PartialEq)]
pub(super) struct Sources {
    pub(super) native: Files,
    ui: Files,
}
impl Sources {
    // Cargo creates the initial lockfile as part of compiling a new crate.
    // An edit to an existing lockfile or any other input still invalidates the build.
    pub(super) fn with_generated_lock(&self, after: &Self) -> bool {
        let lock = Path::new("Cargo.lock");
        self.ui == after.ui
            && !self.native.contains_key(lock)
            && after.native.contains_key(lock)
            && after.native.len() == self.native.len() + 1
            && self
                .native
                .iter()
                .all(|(file, stamp)| after.native.get(file) == Some(stamp))
    }
}

pub(super) type Snapshot = BTreeMap<String, Sources>;

fn collect(root: &Path, dir: &Path, files: &mut Sources) -> std::io::Result<()> {
    for entry in dir.read_dir()? {
        let entry = entry?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') || matches!(name.as_ref(), "target" | "node_modules" | "dist") {
            continue;
        }
        let path = entry.path();
        let kind = entry.file_type()?;
        if kind.is_dir() {
            collect(root, &path, files)?;
        } else if kind.is_file() {
            let relative = path.strip_prefix(root).unwrap();
            let bucket = if relative.starts_with("ui")
                || relative.starts_with("shims")
                || matches!(
                    name.as_ref(),
                    "vite.config.ts" | "package.json" | "tsconfig.json"
                ) {
                &mut files.ui
            } else {
                &mut files.native
            };
            let meta = entry.metadata()?;
            bucket.insert(relative.to_owned(), (meta.modified()?, meta.len()));
        }
    }
    Ok(())
}

// Follow local Cargo dependencies recursively, including target-specific tables.
fn dependencies(base: &Path, dir: &Path, seen: &mut BTreeSet<PathBuf>, files: &mut Files) {
    let Ok(text) = std::fs::read_to_string(dir.join("Cargo.toml")) else {
        return;
    };
    let Ok(manifest) = toml::from_str::<toml::Table>(&text) else {
        return;
    };
    let targets = manifest
        .get("target")
        .and_then(|t| t.as_table())
        .into_iter()
        .flat_map(|t| t.values())
        .filter_map(|t| t.as_table());
    for table in std::iter::once(&manifest).chain(targets) {
        for key in ["dependencies", "build-dependencies"] {
            let Some(deps) = table.get(key).and_then(|t| t.as_table()) else {
                continue;
            };
            for dep in deps.values() {
                let Some(relative) = dep.get("path").and_then(|v| v.as_str()) else {
                    continue;
                };
                let Ok(path) = dir.join(relative).canonicalize() else {
                    continue;
                };
                if !path.starts_with(base) || !seen.insert(path.clone()) {
                    continue;
                }
                let mut sources = Sources::default();
                if collect(base, &path, &mut sources).is_ok() {
                    files.extend(sources.native);
                    files.extend(sources.ui);
                }
                dependencies(base, &path, seen, files);
            }
        }
    }
}

pub(super) fn scan(source: &Path) -> std::io::Result<Snapshot> {
    let mut result = Snapshot::new();
    let base = source.canonicalize()?;
    let mut sdk = Sources::default();
    if let Some(parent) = base.parent() {
        let _ = collect(parent, &parent.join("plugin-sdk"), &mut sdk);
    }
    for entry in source.read_dir()? {
        let Ok(entry) = entry else { continue };
        let id = entry.file_name().to_string_lossy().into_owned();
        let path = entry.path();
        if !entry.file_type().is_ok_and(|kind| kind.is_dir()) || !valid_id(&id) {
            continue;
        }
        match path.join("plugin.json").symlink_metadata() {
            Ok(meta) if meta.is_file() => {}
            Err(err) if err.kind() != std::io::ErrorKind::NotFound => {
                eprintln!("Cannot inspect {id}: {err}");
                result.insert(id, Sources::default());
                continue;
            }
            _ => continue,
        }
        // A valid platform change can remove a plugin. A half-written manifest cannot.
        if super::super::read_manifest(&path)
            .and_then(|manifest| crate::plugin_host::platform_list(&manifest))
            .is_ok_and(|platforms| !platforms.iter().any(|os| os == std::env::consts::OS))
        {
            continue;
        }
        let mut files = Sources::default();
        if let Err(error) = collect(&path, &path, &mut files) {
            eprintln!("Cannot scan {id}: {error}");
            // Preserve the entry on transient I/O errors instead of unloading it.
        }
        dependencies(&base, &path, &mut BTreeSet::new(), &mut files.native);
        files.ui.extend(sdk.native.clone());
        files.ui.extend(sdk.ui.clone());
        result.insert(id, files);
    }
    Ok(result)
}

// Wait for two equal observations per plugin, including for removals during atomic saves.
pub(super) fn changes(
    previous: &Snapshot,
    current: &Snapshot,
    attempted: &Snapshot,
) -> Vec<String> {
    current
        .keys()
        .chain(attempted.keys())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .filter(|id| {
            current.get(*id) == previous.get(*id) && current.get(*id) != attempted.get(*id)
        })
        .cloned()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn first_lockfile_is_the_only_change_cargo_can_absorb() {
        let before = Sources::default();
        let mut after = before.clone();
        after
            .native
            .insert("Cargo.lock".into(), (SystemTime::UNIX_EPOCH, 1));
        assert!(before.with_generated_lock(&after));
        let mut edited = after.clone();
        edited
            .native
            .insert("Cargo.lock".into(), (SystemTime::UNIX_EPOCH, 2));
        assert!(!after.with_generated_lock(&edited));
        edited
            .ui
            .insert("ui/index.ts".into(), (SystemTime::UNIX_EPOCH, 3));
        assert!(!before.with_generated_lock(&edited));
        after
            .native
            .insert("src/lib.rs".into(), (SystemTime::UNIX_EPOCH, 4));
        assert!(!before.with_generated_lock(&after));
    }

    #[test]
    fn only_dependents_rebuild_for_transitive_local_changes() {
        let root = std::env::temp_dir().join(format!("pixo-deps-{}", std::process::id()));
        let ids: Vec<_> = (0..4)
            .map(|n| format!("fixture-{}-{n}", std::process::id()))
            .collect();
        for (i, id) in ids.iter().enumerate() {
            let dir = root.join(id);
            fs::create_dir_all(&dir).unwrap();
            if i < 2 {
                fs::write(dir.join("plugin.json"), "{}").unwrap();
            }
            let dep = match i {
                0 => Some(2),
                2 => Some(3),
                _ => None,
            };
            let text = dep
                .map(|n| format!("[dependencies]\nshared={{path='../{}'}}", ids[n]))
                .unwrap_or_default();
            fs::write(dir.join("Cargo.toml"), text).unwrap();
        }
        let before = scan(&root).unwrap();
        fs::write(root.join(&ids[3]).join("lib.rs"), "pub fn run() {}").unwrap();
        let after = scan(&root).unwrap();
        assert_eq!(changes(&after, &after, &before), [ids[0].as_str()]);
        assert_ne!(before[&ids[0]].native, after[&ids[0]].native);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn detects_add_edit_remove_and_readd_without_build_feedback() {
        let root = std::env::temp_dir().join(format!("pixo-watch-{}", std::process::id()));
        let id = format!("fixture-{}", std::process::id());
        let dir = root.join(&id);
        fs::create_dir_all(dir.join("ui")).unwrap();
        let empty = scan(&root).unwrap();
        assert!(empty.is_empty());
        fs::write(dir.join("plugin.json"), "{}").unwrap();
        let added = scan(&root).unwrap();
        assert!(changes(&empty, &added, &empty).is_empty());
        assert_eq!(changes(&added, &added, &empty), [id.as_str()]);
        for path in ["target/ui", "node_modules", ".git", "dist"] {
            fs::create_dir_all(dir.join(path)).unwrap();
            fs::write(dir.join(path).join("output"), "generated").unwrap();
        }
        assert!(changes(&added, &scan(&root).unwrap(), &added).is_empty());
        fs::write(dir.join("ui/page.tsx"), "a").unwrap();
        let editing = scan(&root).unwrap();
        fs::write(dir.join("ui/page.tsx"), "ab").unwrap();
        let edited = scan(&root).unwrap();
        assert!(changes(&editing, &edited, &added).is_empty());
        assert_eq!(changes(&edited, &edited, &added), [id.as_str()]);
        assert_eq!(edited[&id].native, added[&id].native);
        fs::write(dir.join("Cargo.toml"), "").unwrap();
        let native = scan(&root).unwrap();
        assert_ne!(native[&id].native, edited[&id].native);
        fs::rename(&dir, root.join(".removed")).unwrap();
        let removed = scan(&root).unwrap();
        assert!(changes(&native, &removed, &native).is_empty());
        assert_eq!(changes(&removed, &removed, &native), [id.as_str()]);
        fs::rename(root.join(".removed"), &dir).unwrap();
        let restored = scan(&root).unwrap();
        assert_eq!(changes(&restored, &restored, &removed), [id.as_str()]);
        let other = if std::env::consts::OS == "linux" {
            "windows"
        } else {
            "linux"
        };
        fs::write(
            dir.join("plugin.json"),
            serde_json::json!({"platforms":[other]}).to_string(),
        )
        .unwrap();
        assert!(scan(&root).unwrap().is_empty());
        fs::remove_dir_all(root).unwrap();
    }
}
