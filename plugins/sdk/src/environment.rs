use super::*;
use sha2::{Digest, Sha256};

fn home() -> Result<PathBuf> {
    let home = std::env::var_os("SDK_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::home_dir().map(|p| p.join(".sdk")))
        .ok_or("storage")?;
    if !home.is_absolute() {
        return Err("storage");
    }
    Ok(home)
}
fn write_json(path: &Path, old: Option<&str>, value: &Value) -> Result<()> {
    let data = serde_json::to_string_pretty(value).map_err(|_| "storage")?;
    project::replace(path, old, &data, || Ok(true))
}
fn revision(data: &Option<String>) -> String {
    format!(
        "{:x}",
        Sha256::digest(data.as_deref().unwrap_or_default().as_bytes())
    )
}
pub fn folders(root: &Path, exe: &Path, cmd: &str, p: &Value) -> Result<Value> {
    let path = root.join("projects.json");
    let old = project::read(&path)?;
    let mut dirs: Vec<PathBuf> =
        serde_json::from_str(old.as_deref().unwrap_or("[]")).map_err(|_| "storage")?;
    match cmd {
        "sdk.pin" => {
            let dir = project::selected(p)?;
            if !dirs.contains(&dir) {
                dirs.push(dir)
            }
        }
        "sdk.forget" | "sdk.reopen" => {
            let index = dirs
                .iter()
                .position(|d| d.to_str() == p["directory"].as_str())
                .ok_or("stale")?;
            let dir = dirs.remove(index);
            if cmd == "sdk.reopen" {
                if dir.canonicalize().as_ref().ok() != Some(&dir) {
                    return Err("stale");
                }
                return project::open(exe, dir);
            }
        }
        _ => return Ok(json!(dirs)),
    }
    write_json(&path, old.as_deref(), &json!(dirs))?;
    Ok(json!(dirs))
}
fn safe_url(s: &str) -> bool {
    let Some(rest) = s.strip_prefix("https://") else {
        return false;
    };
    let domain = rest.split('/').next().unwrap_or("");
    s.len() < 512
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && !s.contains("..")
        && domain
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-".contains(&b))
        && rest
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"/.-_".contains(&b))
}
pub fn mirrors(p: &Value, save: bool) -> Result<Value> {
    let home = home()?;
    let path = home.join("config.json");
    let old = project::read(&path)?;
    let mut config: Value =
        serde_json::from_str(old.as_deref().unwrap_or("{}")).map_err(|_| "storage")?;
    if !config.is_object() || !(config["mirrors"].is_null() || config["mirrors"].is_object()) {
        return Err("storage");
    }
    let keys = ["go", "nodejs", "mavenArchive", "gradle", "mvnd", "github"];
    if save {
        if p["confirm"] != true || p["revision"] != revision(&old) {
            return Err("stale");
        }
        let key = p["key"]
            .as_str()
            .filter(|k| keys.contains(k))
            .ok_or("invalid")?;
        let url = p["url"].as_str().ok_or("invalid")?;
        if url.is_empty() {
            if let Some(obj) = config["mirrors"].as_object_mut() {
                obj.remove(key);
            }
        } else {
            if !safe_url(url) {
                return Err("mirror");
            }
            config["mirrors"][key] = json!(url);
        }
        fs::create_dir_all(home).map_err(|_| "storage")?;
        write_json(&path, old.as_deref(), &config)?;
        return mirrors(&Value::Null, false);
    }
    let mut entries = json!({});
    for key in keys {
        if let Some(url) = config["mirrors"][key].as_str() {
            entries[key] = if safe_url(url) {
                json!(url)
            } else {
                Value::Null
            }
        }
    }
    Ok(json!({"revision":revision(&old),"entries":entries,"path":path}))
}
fn inventory(exe: &Path) -> Result<Vec<Value>> {
    let data = client::call(exe, "sdk_list_installed", json!({}))?;
    if data["items"].is_null() {
        return Ok(vec![]);
    }
    data["items"].as_array().cloned().ok_or("protocol")
}
fn size(dir: &Path, depth: usize) -> Option<u64> {
    if depth > 64 {
        return None;
    }
    let mut bytes = 0u64;
    for entry in fs::read_dir(dir).ok()? {
        let entry = entry.ok()?;
        let meta = fs::symlink_metadata(entry.path()).ok()?;
        if meta.is_file() {
            bytes = bytes.checked_add(meta.len())?
        } else if meta.is_dir() {
            bytes = bytes.checked_add(size(&entry.path(), depth + 1)?)?
        }
    }
    Some(bytes)
}
fn managed_path(row: &Value) -> Option<PathBuf> {
    if row["managed"] != true || row["tool"] == "rust" {
        return None;
    }
    let version = row["version"].as_str()?;
    validate_version(version, false).ok()?;
    let path = home()
        .ok()?
        .join("tools")
        .join(tool(row).ok()?)
        .join(version);
    if Path::new(row["path"].as_str()?) != path
        || !fs::symlink_metadata(&path).ok()?.is_dir()
        || !fs::symlink_metadata(path.parent()?).ok()?.is_dir()
    {
        return None;
    }
    Some(path)
}
pub fn disk(exe: &Path) -> Result<Value> {
    let mut rows = inventory(exe)?;
    for row in &mut rows {
        row["bytes"] = json!(managed_path(row).and_then(|d| size(&d, 0)));
    }
    Ok(json!(rows))
}
pub fn guard_cleanup(exe: &Path, p: &Value) -> Result<()> {
    let items = inventory(exe)?;
    let item = items
        .iter()
        .find(|r| r["tool"] == p["tool"] && r["version"] == p["version"])
        .ok_or("stale")?;
    if item["current"] != false || managed_path(item).is_none() || item["path"] != p["path"] {
        return Err("stale");
    }
    Ok(())
}
pub fn export(exe: &Path) -> Result<Value> {
    let Some(dir) = host::pick(true)? else {
        return Ok(Value::Null);
    };
    let items: Vec<_> = inventory(exe)?
        .iter()
        .map(|r| json!({"tool":r["tool"],"version":r["version"],"current":r["current"]}))
        .collect();
    if items.len() > 200 {
        return Err("manifest_limit");
    }
    let path = dir.join("pixo-sdk.json");
    if project::read(&path)?.is_some() {
        return Err("duplicate");
    }
    write_json(&path, None, &json!({"format":"pixo-sdk-1","items":items}))?;
    Ok(json!(path))
}
pub fn import() -> Result<Value> {
    let Some(path) = host::pick(false)? else {
        return Ok(Value::Null);
    };
    let content = project::read(&path)?.ok_or("invalid")?;
    manifest(&content)
}
fn manifest(text: &str) -> Result<Value> {
    let v: Value = serde_json::from_str(text).map_err(|_| "invalid")?;
    let rows = v["items"]
        .as_array()
        .filter(|a| a.len() <= 200)
        .ok_or("invalid")?;
    if v["format"] != "pixo-sdk-1" {
        return Err("invalid");
    }
    let mut items = vec![];
    let mut unique = std::collections::HashSet::new();
    let mut defaults = std::collections::HashSet::new();
    for r in rows {
        let name = tool(r)?;
        let version = r["version"].as_str().ok_or("invalid")?;
        validate_version(version, false)?;
        let current = r["current"].as_bool().ok_or("invalid")?;
        if current && !defaults.insert(name) {
            return Err("invalid");
        }
        let entry = json!({"tool":name,"version":version,"current":current});
        if !unique.insert((name, version)) {
            return Err("invalid");
        }
        items.push(entry);
    }
    Ok(json!(items))
}
pub fn notify(p: &Value) -> Result<Value> {
    let body = p["body"]
        .as_str()
        .filter(|s| s.len() < 256 && !s.chars().any(char::is_control))
        .ok_or("invalid")?;
    // Fixed programs and scripts only. The translated body is passed as a separate argument.
    #[cfg(target_os = "macos")]
    let status = client::command(Path::new("/usr/bin/osascript"))
        .args([
            "-e",
            "on run argv",
            "-e",
            "display notification (item 1 of argv) with title \"Pixo · SDK\"",
            "-e",
            "end run",
            "--",
            body,
        ])
        .status();
    #[cfg(target_os = "linux")]
    let status = client::command(Path::new("/usr/bin/notify-send"))
        .args(["--", "Pixo · SDK", body])
        .status();
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    if status.is_ok_and(|s| s.success()) {
        return Ok(Value::Null);
    }
    #[cfg(windows)]
    let _ = body;
    Err("unsupported")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn config_is_data_only() {
        assert!(safe_url("https://npmmirror.com/mirrors/node/"));
        for url in [
            "http://bad.test",
            "https://foo.test/../x",
            "https://user:pass@test.net",
            "https://x.test/a?token=123",
        ] {
            assert!(!safe_url(url))
        }
        let file = json!({"format":"pixo-sdk-1","items":[{"tool":"go","version":"1.23","current":true,"path":"bad"}]});
        assert!(
            manifest(&file.to_string()).unwrap()[0]
                .get("path")
                .is_none()
        );
        assert!(manifest(&file.to_string().replace("1.23", "../x")).is_err());
    }
    #[test]
    fn reject_ambiguous_import() {
        let mut file = json!({"format":"pixo-sdk-1","items":[{"tool":"go","version":"1.23","current":true},{"tool":"go","version":"1.22","current":true}]});
        assert!(manifest(&file.to_string()).is_err());
        file["items"][1]["current"] = json!(false);
        assert!(manifest(&file.to_string()).is_ok());
        file["items"][1]["version"] = json!("1.23");
        assert!(manifest(&file.to_string()).is_err());
    }
    #[test]
    fn counts_files_only() {
        let dir = std::env::temp_dir().join(format!("pixo-size-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("file"), "test").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&dir, dir.join("cycle")).unwrap();
        assert_eq!(size(&dir, 0), Some(4));
        fs::remove_dir_all(dir).unwrap();
    }
}
