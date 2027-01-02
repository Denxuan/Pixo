use super::{ensure_plain_dir, valid_id};
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::Mutex,
};

static MIGRATION: Mutex<()> = Mutex::new(());

fn directory(path: &Path) -> Result<bool, String> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        _ => Err("storage".into()),
    }
}

// Only known legacy tools own top-level directories. Never infer ownership
// of an arbitrary app directory from a manifest or a removal request.
pub(super) fn resolve(root: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err("invalid_input".into());
    }
    let _guard = MIGRATION.lock().map_err(|_| "storage")?;
    let base = root.join("plugin-data");
    ensure_plain_dir(&base).map_err(|_| "storage")?;
    let group: &[&str] = match id {
        "ssh" | "docker" => &["hosts", "ssh", "docker"],
        "notes" | "api" | "devtools" | "sdk" | "brew" | "ports" => std::slice::from_ref(&id),
        _ => &[],
    };
    let mut moves = Vec::new();
    for name in group {
        let old = root.join(name);
        let new = base.join(name);
        let exists = directory(&new)?;
        if directory(&old)? {
            if exists {
                return Err("storage".into());
            }
            moves.push((old, new));
        }
    }
    for (index, (old, new)) in moves.iter().enumerate() {
        if fs::rename(old, new).is_err() {
            for (from, to) in moves[..index].iter().rev() {
                fs::rename(to, from).map_err(|_| "storage")?;
            }
            return Err("storage".into());
        }
    }
    let path = base.join(id);
    directory(&path)?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> PathBuf {
        let root = std::env::temp_dir().join(format!("pixo-data-{}", super::super::fixture_id()));
        fs::create_dir(&root).unwrap();
        root
    }

    #[test]
    fn shared_catalog_moves_with_legacy_ssh_and_docker_in_either_order() {
        for first in ["ssh", "docker"] {
            let root = fixture();
            for name in ["hosts", "ssh", "docker"] {
                fs::create_dir(root.join(name)).unwrap();
                fs::write(root.join(name).join("hosts.db-wal"), name).unwrap();
            }
            resolve(&root, first).unwrap();
            for name in ["hosts", "ssh", "docker"] {
                assert!(!root.join(name).exists());
                assert_eq!(
                    fs::read_to_string(root.join("plugin-data").join(name).join("hosts.db-wal"))
                        .unwrap(),
                    name
                );
            }
            super::super::remove_plugin_data(&root, first).unwrap();
            assert!(root.join("plugin-data/hosts/hosts.db-wal").exists());
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn conflicting_directories_leave_the_whole_group_untouched() {
        let root = fixture();
        for name in ["hosts", "docker", "plugin-data/docker"] {
            fs::create_dir_all(root.join(name)).unwrap();
        }
        assert!(resolve(&root, "ssh").is_err());
        assert!(root.join("hosts").exists());
        assert!(root.join("docker").exists());
        assert!(root.join("plugin-data/docker").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn repeated_resolution_preserves_legacy_data_and_never_adopts_unknown_directories() {
        let root = fixture();
        fs::create_dir(root.join("notes")).unwrap();
        fs::write(root.join("notes/store.db"), b"old").unwrap();
        let path = resolve(&root, "notes").unwrap();
        assert_eq!(path, resolve(&root, "notes").unwrap());
        assert_eq!(fs::read(path.join("store.db")).unwrap(), b"old");
        fs::create_dir(root.join("other")).unwrap();
        super::super::remove_plugin_data(&root, "other").unwrap();
        assert!(root.join("other").exists());
        for id in [
            "clipboard",
            "screenshot",
            "plugins",
            "plugin-data",
            "hosts",
            "../escape",
        ] {
            assert!(resolve(&root, id).is_err());
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn refuses_redirected_data_root() {
        let root = fixture();
        std::os::unix::fs::symlink(&root, root.join("plugin-data")).unwrap();
        fs::create_dir(root.join("notes")).unwrap();
        assert!(super::super::remove_plugin_data(&root, "notes").is_err());
        assert!(root.join("notes").exists());
        fs::remove_dir_all(root).unwrap();
    }
}
