use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};

use tar::{Builder, EntryType};

pub const MAX_COPY_BYTES: u64 = 512 * 1024 * 1024;
const MAX_ENTRIES: usize = 20_000;
const MAX_DEPTH: usize = 64;

pub const LIST_SCRIPT: &str = "\
cd -- \"$1\" || exit 2
for name in * .[!.]* ..?*; do
  [ -e \"$name\" ] || [ -L \"$name\" ] || continue
  case \"$name\" in
    *[[:cntrl:]]*) continue ;;
  esac
  if [ -L \"$name\" ]; then kind=l
  elif [ -d \"$name\" ]; then kind=d
  elif [ -f \"$name\" ]; then kind=f
  else kind=o
  fi
  size=0
  if [ \"$kind\" = f ]; then
    size=$(wc -c < \"$name\" 2>/dev/null || echo 0)
  fi
  printf '%s\\t%s\\t%s\\n' \"$kind\" \"$size\" \"$name\"
done
";

pub struct ListedFile {
    pub name: String,
    pub path: String,
    pub kind: &'static str,
    pub size: u64,
}

pub fn parent_path(path: &str) -> Option<String> {
    let path = container_path(path)?;
    if path == "/" {
        return None;
    }
    match path.rfind('/') {
        Some(0) => Some("/".to_string()),
        Some(index) => Some(path[..index].to_string()),
        None => None,
    }
}

pub fn parse_listing(dir: &str, text: &str) -> Result<Vec<ListedFile>, &'static str> {
    let dir = container_path(dir).ok_or("invalid_input")?;
    let mut entries = Vec::new();
    for line in text.split('\n') {
        let line = line.trim_end_matches('\r').trim();
        if line.is_empty() {
            continue;
        }
        let mut parts = line.splitn(3, '\t');
        let kind = match parts.next().unwrap_or("") {
            "d" => "dir",
            "f" => "file",
            "l" => "link",
            _ => "other",
        };
        let size = parts
            .next()
            .unwrap_or("0")
            .trim()
            .parse::<u64>()
            .unwrap_or(0);
        let name = parts.next().unwrap_or("").trim();
        if !crate::pathutil::valid_component(name) {
            continue;
        }
        let path = if dir == "/" {
            format!("/{name}")
        } else {
            format!("{dir}/{name}")
        };
        entries.push(ListedFile {
            name: name.to_string(),
            path,
            kind,
            size,
        });
        if entries.len() == 2_000 {
            break;
        }
    }
    entries.sort_by(|left, right| {
        let rank = |kind: &str| if kind == "dir" { 0 } else { 1 };
        rank(left.kind)
            .cmp(&rank(right.kind))
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });
    Ok(entries)
}

pub fn container_path(raw: &str) -> Option<String> {
    if raw.len() > 4096 {
        return None;
    }
    crate::pathutil::normalize_absolute(raw)
}

pub fn pack_local(source: &Path) -> Result<(String, Vec<u8>), &'static str> {
    let name = source
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| crate::pathutil::valid_component(name))
        .ok_or("invalid_input")?
        .to_string();
    let mut builder = Builder::new(Vec::new());
    let mut total = 0u64;
    let mut entries = 0usize;
    append_tree(&mut builder, &name, source, 0, &mut total, &mut entries)?;
    let bytes = builder.into_inner().map_err(|_| "storage")?;
    if bytes.len() as u64 > MAX_COPY_BYTES {
        return Err("too_large");
    }
    Ok((name, bytes))
}

pub fn unpack_into(archive: &[u8], dest: &Path) -> Result<String, &'static str> {
    if archive.len() as u64 > MAX_COPY_BYTES {
        return Err("too_large");
    }
    if !dest.is_dir() {
        return Err("not_found");
    }
    let staging = dest.join(format!(
        ".pixo-copy-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0)
    ));
    fs::create_dir(&staging).map_err(map_io)?;
    let cleanup = Cleanup(&staging);
    let root = extract_archive(archive, &staging)?;
    let children = fs::read_dir(&staging).map_err(map_io)?;
    let mut names = Vec::new();
    for child in children {
        let child = child.map_err(map_io)?;
        let name = child.file_name();
        let name = name.to_str().ok_or("invalid_input")?;
        if !crate::pathutil::valid_component(name) {
            return Err("invalid_input");
        }
        if dest.join(name).exists() {
            return Err("exists");
        }
        names.push(name.to_string());
    }
    for name in &names {
        fs::rename(staging.join(name), dest.join(name)).map_err(map_io)?;
    }
    drop(cleanup);
    Ok(root)
}

fn append_tree(
    builder: &mut Builder<Vec<u8>>,
    archive_path: &str,
    disk: &Path,
    depth: usize,
    total: &mut u64,
    entries: &mut usize,
) -> Result<(), &'static str> {
    if depth > MAX_DEPTH || *entries >= MAX_ENTRIES {
        return Err("too_large");
    }
    *entries += 1;
    let meta = fs::symlink_metadata(disk).map_err(map_io)?;
    let kind = meta.file_type();
    if kind.is_symlink() {
        return Err("symlink");
    }
    if kind.is_dir() {
        builder
            .append_dir(archive_path, disk)
            .map_err(|_| "storage")?;
        let children = fs::read_dir(disk).map_err(map_io)?;
        for child in children {
            let child = child.map_err(map_io)?;
            let name = child.file_name();
            let name = name.to_str().ok_or("invalid_input")?;
            if !crate::pathutil::valid_component(name) {
                return Err("invalid_input");
            }
            append_tree(
                builder,
                &format!("{archive_path}/{name}"),
                &child.path(),
                depth + 1,
                total,
                entries,
            )?;
        }
        return Ok(());
    }
    if !kind.is_file() {
        return Err("invalid_input");
    }
    *total = total.checked_add(meta.len()).ok_or("too_large")?;
    if *total > MAX_COPY_BYTES {
        return Err("too_large");
    }
    let mut file = File::open(disk).map_err(map_io)?;
    builder
        .append_file(archive_path, &mut file)
        .map_err(|_| "storage")?;
    Ok(())
}

fn extract_archive(archive: &[u8], staging: &Path) -> Result<String, &'static str> {
    let mut reader = tar::Archive::new(io::Cursor::new(archive));
    let mut written = 0u64;
    let mut entries = 0usize;
    let mut root = None;
    for entry in reader.entries().map_err(|_| "invalid_input")? {
        let mut entry = entry.map_err(|_| "invalid_input")?;
        entries += 1;
        if entries > MAX_ENTRIES {
            return Err("too_large");
        }
        let relative = entry.path().map_err(|_| "invalid_input")?;
        let Some(relative) = safe_relative(relative.as_ref()) else {
            return Err("invalid_input");
        };
        let name = relative
            .components()
            .next()
            .and_then(|component| component.as_os_str().to_str())
            .ok_or("invalid_input")?;
        if root.as_ref().is_none() {
            root = Some(name.to_string());
        }
        let target = staging.join(&relative);
        if !target.starts_with(staging) {
            return Err("invalid_input");
        }
        match entry.header().entry_type() {
            EntryType::Directory => {
                fs::create_dir_all(&target).map_err(map_io)?;
            }
            EntryType::Regular => {
                let size = entry.header().size().map_err(|_| "invalid_input")?;
                written = written.checked_add(size).ok_or("too_large")?;
                if written > MAX_COPY_BYTES {
                    return Err("too_large");
                }
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent).map_err(map_io)?;
                }
                let mut file = fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&target)
                    .map_err(map_io)?;
                let mut left = size;
                let mut buffer = [0u8; 64 * 1024];
                while left > 0 {
                    let want = buffer.len().min(left as usize);
                    let read = entry.read(&mut buffer[..want]).map_err(map_io)?;
                    if read == 0 {
                        break;
                    }
                    file.write_all(&buffer[..read]).map_err(map_io)?;
                    left -= read as u64;
                }
            }
            EntryType::Symlink => return Err("symlink"),
            _ => return Err("invalid_input"),
        }
    }
    root.ok_or("invalid_input")
}

fn safe_relative(path: &Path) -> Option<PathBuf> {
    if path.as_os_str().is_empty() {
        return None;
    }
    let mut clean = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Normal(part) => {
                let text = part.to_str()?;
                if !crate::pathutil::valid_component(text) {
                    return None;
                }
                clean.push(text);
            }
            Component::CurDir => {}
            _ => return None,
        }
    }
    if clean.as_os_str().is_empty() {
        None
    } else {
        Some(clean)
    }
}

fn map_io(error: io::Error) -> &'static str {
    match error.kind() {
        io::ErrorKind::NotFound => "not_found",
        io::ErrorKind::PermissionDenied => "permission_denied",
        io::ErrorKind::AlreadyExists => "exists",
        _ => "storage",
    }
}

struct Cleanup<'a>(&'a Path);

impl Drop for Cleanup<'_> {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch() -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "pixo-copy-test-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|duration| duration.as_nanos())
                .unwrap_or(0)
        ));
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn the_list_script_passes_the_path_as_an_argument() {
        assert!(LIST_SCRIPT.contains("printf '%s\\t%s\\t%s\\n'"));
        assert!(LIST_SCRIPT.contains("case \"$name\" in"));
        assert!(LIST_SCRIPT.contains("cd -- \"$1\" || exit 2"));
    }

    #[test]
    fn a_listing_opens_folders_and_keeps_the_parent() {
        let text = "f\t      12\tzed.txt\nd\t0\tapp\nl\t0\tlink\njunk\n";
        let entries = parse_listing("/data", text).unwrap();
        assert_eq!(
            entries
                .iter()
                .map(|entry| (entry.kind, entry.path.as_str(), entry.size))
                .collect::<Vec<_>>(),
            vec![
                ("dir", "/data/app", 0),
                ("link", "/data/link", 0),
                ("file", "/data/zed.txt", 12),
            ]
        );
        assert_eq!(parent_path("/data/app").as_deref(), Some("/data"));
        assert_eq!(parent_path("/"), None);
    }

    #[test]
    fn a_container_path_must_be_absolute() {
        assert_eq!(
            container_path("/app/../etc/hosts").as_deref(),
            Some("/etc/hosts")
        );
        assert_eq!(container_path("app/file"), None);
        assert_eq!(container_path("/").as_deref(), Some("/"));
    }

    #[test]
    fn a_file_round_trips_and_an_existing_name_is_kept() {
        let root = scratch();
        let source = root.join("note.txt");
        fs::write(&source, b"hello").unwrap();
        let (name, archive) = pack_local(&source).unwrap();
        assert_eq!(name, "note.txt");
        let saved = root.join("saved");
        fs::create_dir(&saved).unwrap();
        assert_eq!(unpack_into(&archive, &saved).unwrap(), "note.txt");
        assert_eq!(fs::read(saved.join("note.txt")).unwrap(), b"hello");
        assert_eq!(unpack_into(&archive, &saved).unwrap_err(), "exists");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_directory_round_trips() {
        let root = scratch();
        let source = root.join("site");
        fs::create_dir(&source).unwrap();
        fs::write(source.join("index.html"), b"ok").unwrap();
        let (_, archive) = pack_local(&source).unwrap();
        let saved = root.join("saved");
        fs::create_dir(&saved).unwrap();
        assert_eq!(unpack_into(&archive, &saved).unwrap(), "site");
        assert_eq!(fs::read(saved.join("site/index.html")).unwrap(), b"ok");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_parent_path_in_the_archive_is_rejected() {
        let root = scratch();
        let archive = raw_file_tar("../outside.txt", b"nope");
        let saved = root.join("saved");
        fs::create_dir(&saved).unwrap();
        assert_eq!(unpack_into(&archive, &saved).unwrap_err(), "invalid_input");
        assert!(!root.join("outside.txt").exists());
        let _ = fs::remove_dir_all(&root);
    }

    fn raw_file_tar(name: &str, data: &[u8]) -> Vec<u8> {
        let mut header = vec![0u8; 512];
        header[..name.len()].copy_from_slice(name.as_bytes());
        write_octal(&mut header[100..108], 0o644);
        write_octal(&mut header[124..136], data.len() as u64);
        header[148..156].fill(b' ');
        header[156] = b'0';
        header[257..262].copy_from_slice(b"ustar");
        header[263..265].copy_from_slice(b"00");
        let sum: u32 = header.iter().map(|byte| u32::from(*byte)).sum();
        let checksum = format!("{sum:06o}");
        header[148..154].copy_from_slice(checksum.as_bytes());
        header[154] = 0;
        header[155] = b' ';
        let mut archive = header;
        archive.extend_from_slice(data);
        let pad = (512 - (data.len() % 512)) % 512;
        archive.extend(std::iter::repeat_n(0, pad + 1024));
        archive
    }

    fn write_octal(slot: &mut [u8], value: u64) {
        let text = format!("{value:0width$o}", width = slot.len() - 1);
        slot[..text.len()].copy_from_slice(text.as_bytes());
    }

    #[test]
    fn a_symlink_is_not_packed() {
        let root = scratch();
        let source = root.join("link");
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("target", &source).unwrap();
            assert_eq!(pack_local(&source).unwrap_err(), "symlink");
        }
        #[cfg(not(unix))]
        {
            let _ = source;
        }
        let _ = fs::remove_dir_all(&root);
    }
}
