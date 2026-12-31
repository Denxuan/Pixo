use super::{Result, client, tool, validate_version};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
};

const FILES: [&str; 2] = [".sdk-version", ".sdk-version.local"];
struct Selection {
    dir: PathBuf,
    revision: u64,
    hashes: [Option<[u8; 32]>; 2],
}
static CURRENT: Mutex<Option<Selection>> = Mutex::new(None);
static NEXT: AtomicU64 = AtomicU64::new(1);
pub fn clear() {
    CURRENT.lock().unwrap_or_else(|e| e.into_inner()).take();
}

pub(super) fn read(path: &Path) -> Result<Option<String>> {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Ok(m) if m.is_file() && m.len() <= 1024 * 1024 => fs::read_to_string(path)
            .map(Some)
            .map_err(|_| "project_file"),
        _ => Err("project_file"),
    }
}
fn snapshot(dir: &Path) -> Result<[Option<String>; 2]> {
    if dir.canonicalize().as_deref().ok() != Some(dir) {
        return Err("stale");
    }
    Ok([read(&dir.join(FILES[0]))?, read(&dir.join(FILES[1]))?])
}
fn hashes(files: &[Option<String>; 2]) -> [Option<[u8; 32]>; 2] {
    files
        .each_ref()
        .map(|s| s.as_ref().map(|v| Sha256::digest(v.as_bytes()).into()))
}
fn fields(body: &str) -> Value {
    let mut versions = json!({});
    let mut locked = vec![];
    for line in body.lines() {
        if let Some((key, v)) = line.split_once('=') {
            let key = key.trim();
            if let Some(name) = key.strip_prefix("checksum.") {
                locked.push(name.trim().to_ascii_lowercase());
                continue;
            }
            let name = key.to_ascii_lowercase();
            if tool(&json!({"tool":name})).is_ok() {
                versions[name] = json!(v.trim())
            }
        }
    }
    json!({"versions":versions,"locked":locked})
}
pub fn open(exe: &Path, dir: PathBuf) -> Result<Value> {
    let dir = dir.canonicalize().map_err(|_| "project_file")?;
    let files = snapshot(&dir)?;
    let mut data = client::call(exe, "sdk_project_versions", json!({"directory":dir}))?;
    if !data["versions"].is_object() {
        data["versions"] = json!({});
    }
    data["detected"] = detect(&dir);
    let revision = NEXT.fetch_add(1, Ordering::Relaxed);
    data["revision"] = json!(revision);
    data["directory"] = json!(dir);
    for (i, key) in ["shared", "local"].iter().enumerate() {
        data[*key] = fields(files[i].as_deref().unwrap_or_default());
    }
    *CURRENT.lock().map_err(|_| "failed")? = Some(Selection {
        dir,
        revision,
        hashes: hashes(&files),
    });
    Ok(data)
}
fn patch(body: &str, name: &str, version: &str) -> String {
    let mut result = String::new();
    let mut replaced = false;
    for line in body.split_inclusive('\n') {
        if let Some((key, value)) = line.split_once('=') {
            if key
                .trim()
                .strip_prefix("checksum.")
                .is_some_and(|s| s.trim().eq_ignore_ascii_case(name))
            {
                continue;
            }
            if key.trim().eq_ignore_ascii_case(name) {
                result.push_str(key);
                result.push('=');
                result.push_str(&value.replacen(value.trim(), version, 1));
                replaced = true;
                continue;
            }
        }
        result.push_str(line)
    }
    if !replaced {
        let nl = if body.contains("\r\n") { "\r\n" } else { "\n" };
        if !result.is_empty() && !result.ends_with('\n') {
            result.push_str(nl)
        }
        result.push_str(&format!("{name}={version}{nl}"))
    }
    result
}
fn write(selection: &Selection, index: usize, name: &str, version: &str) -> Result<()> {
    let dir = &selection.dir;
    let path = dir.join(FILES[index]);
    let files = snapshot(dir)?;
    if hashes(&files) != selection.hashes {
        return Err("stale");
    }
    let old = files[index].as_deref();
    let body = patch(old.unwrap_or_default(), name, version);
    replace(&path, old, &body, || {
        Ok(hashes(&snapshot(dir)?) == selection.hashes)
    })
}
pub(super) fn replace(
    path: &Path,
    old: Option<&str>,
    body: &str,
    unchanged: impl FnOnce() -> Result<bool>,
) -> Result<()> {
    let dir = path.parent().ok_or("storage")?;
    if body.len() > 1024 * 1024 {
        return Err("project_file");
    }
    let tmp = dir.join(format!(
        ".sdk-version.{}.{}.tmp",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let mut opts = fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut output = opts
        .write(true)
        .create_new(true)
        .open(&tmp)
        .map_err(|_| "storage")?;
    let result = (|| {
        output.write_all(body.as_bytes()).map_err(|_| "storage")?;
        if old.is_some() {
            let permissions = fs::metadata(path).map_err(|_| "storage")?.permissions();
            if permissions.readonly() {
                return Err("storage");
            }
            output.set_permissions(permissions).map_err(|_| "storage")?;
        }
        output.sync_all().map_err(|_| "storage")?;
        drop(output);
        if !unchanged()? || read(path)?.as_deref() != old {
            return Err("stale");
        }
        if old.is_some() {
            fs::rename(&tmp, path)
        } else {
            fs::hard_link(&tmp, path)
        }
        .map_err(|_| "storage")
    })();
    if result.is_err() || old.is_none() {
        let _ = fs::remove_file(tmp);
    }
    result
}
pub fn selected(p: &Value) -> Result<PathBuf> {
    let dir = CURRENT
        .lock()
        .map_err(|_| "failed")?
        .as_ref()
        .filter(|s| Some(s.revision) == p["revision"].as_u64())
        .ok_or("stale")?
        .dir
        .clone();
    Ok(dir)
}
pub fn save(exe: &Path, p: &Value) -> Result<Value> {
    let index = match p["scope"].as_str() {
        Some("shared") => 0,
        Some("local") => 1,
        _ => return Err("invalid"),
    };
    let name = tool(p)?;
    let version = p["version"].as_str().ok_or("invalid")?;
    validate_version(version, false)?;
    let mut current = CURRENT.lock().map_err(|_| "failed")?;
    let selection = current
        .as_ref()
        .filter(|s| Some(s.revision) == p["revision"].as_u64())
        .ok_or("stale")?;
    let installed = client::call(exe, "sdk_list_installed", json!({}))?;
    if !installed["items"].as_array().is_some_and(|items| {
        items
            .iter()
            .any(|r| r["tool"] == name && r["version"] == version)
    }) {
        return Err("uninstalled");
    }
    write(selection, index, name, version)?;
    let dir = selection.dir.clone();
    current.take();
    drop(current);
    open(exe, dir).map_err(|_| "saved_refresh")
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preserves_unrelated_data() {
        let b = "# go=1\r\nenv.KEY=abc=42 \r\n Go = 1.2 \r\nchecksum.go=x\r\nchecksum.java=y\r\n";
        assert_eq!(
            patch(b, "go", "1.3"),
            "# go=1\r\nenv.KEY=abc=42 \r\n Go = 1.3 \r\nchecksum.java=y\r\n"
        );
        assert_eq!(
            fields(b),
            json!({"versions":{"go":"1.2"},"locked":["go","java"]})
        );
        assert_eq!(patch("java=21", "go", "1.3"), "java=21\ngo=1.3\n");
    }
    #[test]
    fn scoped_writes() {
        let root = std::env::temp_dir().join(format!("pixo-sdk-project-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let dir = root.canonicalize().unwrap();
        let selection = Selection {
            hashes: hashes(&snapshot(&dir).unwrap()),
            dir: dir.clone(),
            revision: 1,
        };
        write(&selection, 1, "go", "1.2").unwrap();
        assert_eq!(write(&selection, 0, "java", "21"), Err("stale"));
        assert_eq!(snapshot(&dir).unwrap(), [None, Some("go=1.2\n".into())]);
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.join(FILES[1]), dir.join(FILES[0])).unwrap();
            assert_eq!(snapshot(&dir), Err("project_file"));
        }
        fs::remove_dir_all(root).unwrap();
    }
}

fn hint(file: &str, body: &str) -> Option<String> {
    let raw = if file == "go.mod" {
        let mut go = None;
        for line in body.lines() {
            let mut parts = line.split_whitespace();
            match parts.next() {
                Some("toolchain") => {
                    if let Some(v) = parts.next().and_then(|v| v.strip_prefix("go")) {
                        go = Some(v);
                        break;
                    }
                }
                Some("go") => go = parts.next(),
                _ => {}
            }
        }
        go?
    } else {
        body.lines()
            .map(|l| l.split('#').next().unwrap_or_default().trim())
            .find(|l| !l.is_empty())?
    };
    if file == ".java-version" {
        for (prefix, suffix) in [
            ("temurin-", "tem"),
            ("zulu-", "zulu"),
            ("corretto-", "corretto"),
            ("liberica-", "liberica"),
        ] {
            if let Some(version) = raw.strip_prefix(prefix) {
                let normalized = format!("{version}-{suffix}");
                if version.as_bytes().first()?.is_ascii_digit()
                    && validate_version(&normalized, false).is_ok()
                {
                    return Some(normalized);
                }
                return None;
            }
        }
    }
    let v = match file {
        ".nvmrc" if raw == "lts/*" => "lts",
        ".nvmrc" => raw.strip_prefix('v').unwrap_or(raw),
        _ => raw,
    };
    if v != "lts" && !v.as_bytes().first()?.is_ascii_digit() {
        return None;
    }
    validate_version(v, false).ok()?;
    Some(v.to_owned())
}
fn detect(dir: &Path) -> Value {
    let mut data = json!({});
    for (name, file) in [
        ("nodejs", ".nvmrc"),
        ("java", ".java-version"),
        ("go", "go.mod"),
    ] {
        if let Ok(Some(body)) = read(&dir.join(file))
            && let Some(version) = hint(file, &body)
        {
            data[name] = json!({"version":version,"source":file})
        }
    }
    data
}
#[test]
fn detect_only_versions() {
    assert_eq!(
        hint("go.mod", "module xyz\ngo 1.22\ntoolchain go1.23.1 // ok").unwrap(),
        "1.23.1"
    );
    assert_eq!(hint(".nvmrc", " #test\nv22.1.2 #test").unwrap(), "22.1.2");
    assert_eq!(hint(".nvmrc", "lts/*").unwrap(), "lts");
    assert_eq!(hint(".java-version", "21.0.2-tem").unwrap(), "21.0.2-tem");
    assert_eq!(hint(".nvmrc", "22; echo bad"), None);
    assert_eq!(
        hint(".java-version", "temurin-21.0.2").unwrap(),
        "21.0.2-tem"
    );
}
