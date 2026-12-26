use std::path::{Path, PathBuf};

use serde::Serialize;

use super::error::NotesError;
use super::is_markdown_path;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileNode {
    pub name: String,
    pub path: String,
    pub dir: bool,
    pub children: Vec<FileNode>,
}

pub fn list_tree(root: &Path) -> Result<Vec<FileNode>, NotesError> {
    let mut nodes = Vec::new();
    let entries = std::fs::read_dir(root).map_err(|_| NotesError::new("storage"))?;
    for entry in entries {
        let entry = entry.map_err(|_| NotesError::new("storage"))?;
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let meta = entry.metadata().map_err(|_| NotesError::new("storage"))?;
        if meta.is_dir() {
            let children = list_tree(&path)?;
            if children.is_empty() {
                continue;
            }
            nodes.push(FileNode {
                name,
                path: path_text(&path)?,
                dir: true,
                children,
            });
        } else if is_markdown_path(&name) {
            nodes.push(FileNode {
                name,
                path: path_text(&path)?,
                dir: false,
                children: Vec::new(),
            });
        }
    }
    nodes.sort_by(|left, right| right.dir.cmp(&left.dir).then(left.name.to_lowercase().cmp(&right.name.to_lowercase())));
    Ok(nodes)
}

pub fn untitled_path(dir: &Path, stem: &str) -> Result<PathBuf, NotesError> {
    let first = dir.join(format!("{stem}.md"));
    if !first.exists() {
        return Ok(first);
    }
    for index in 2..1000 {
        let next = dir.join(format!("{stem} {index}.md"));
        if !next.exists() {
            return Ok(next);
        }
    }
    Err(NotesError::new("storage"))
}

pub fn write_new(path: &Path, body: &str) -> Result<(), NotesError> {
    if path.exists() {
        return Err(NotesError::new("invalid_input"));
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|_| NotesError::new("storage"))?;
    }
    std::fs::write(path, body).map_err(|_| NotesError::new("storage"))
}

pub fn save_image(note_path: &Path, file_name: &str, bytes: &[u8]) -> Result<String, NotesError> {
    let safe = safe_image_name(file_name)?;
    let dir = note_path.parent().ok_or_else(|| NotesError::new("invalid_input"))?.join("assets");
    std::fs::create_dir_all(&dir).map_err(|_| NotesError::new("storage"))?;
    let mut target = dir.join(&safe);
    if target.exists() {
        let stem = Path::new(&safe).file_stem().and_then(|value| value.to_str()).unwrap_or("image");
        let ext = Path::new(&safe).extension().and_then(|value| value.to_str()).unwrap_or("png");
        for index in 2..1000 {
            let next = dir.join(format!("{stem}-{index}.{ext}"));
            if !next.exists() {
                target = next;
                break;
            }
        }
    }
    std::fs::write(&target, bytes).map_err(|_| NotesError::new("storage"))?;
    let relative = target.strip_prefix(note_path.parent().unwrap()).map_err(|_| NotesError::new("storage"))?;
    Ok(relative.to_string_lossy().replace('\\', "/"))
}

fn safe_image_name(file_name: &str) -> Result<String, NotesError> {
    let name = Path::new(file_name)
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("");
    if name.is_empty() || name.contains("..") {
        return Err(NotesError::new("invalid_input"));
    }
    let lower = name.to_ascii_lowercase();
    if !(lower.ends_with(".png") || lower.ends_with(".jpg") || lower.ends_with(".jpeg") || lower.ends_with(".gif") || lower.ends_with(".webp")) {
        return Err(NotesError::new("invalid_input"));
    }
    Ok(name.to_string())
}

fn path_text(path: &Path) -> Result<String, NotesError> {
    let path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    path.to_str().map(str::to_string).ok_or_else(|| NotesError::new("invalid_input"))
}

#[cfg(test)]
mod tests {
    use super::{list_tree, save_image, untitled_path};

    #[test]
    fn folder_lists_markdown_and_new_names_stay_unique() {
        let dir = std::env::temp_dir().join(format!("pixo-notes-tree-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("a.md"), "# A").unwrap();
        std::fs::write(dir.join("sub/b.md"), "# B").unwrap();
        std::fs::write(dir.join("skip.txt"), "x").unwrap();
        let tree = list_tree(&dir).unwrap();
        assert_eq!(tree.len(), 2);
        assert!(tree.iter().any(|node| node.dir && node.children.len() == 1));
        let first = untitled_path(&dir, "未命名").unwrap();
        std::fs::write(&first, "").unwrap();
        let second = untitled_path(&dir, "未命名").unwrap();
        assert!(second.ends_with("未命名 2.md"));
        let note = dir.join("a.md");
        let relative = save_image(&note, "shot.png", &[1, 2, 3]).unwrap();
        assert_eq!(relative, "assets/shot.png");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
