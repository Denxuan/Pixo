use super::*;
use sha2::{Digest, Sha256};
use std::{env, io::Write};

const EXE: &str = if cfg!(windows) { "sdk.exe" } else { "sdk" };
const VERSION: &str = "0.3.0";
pub fn selected(root: &Path) -> Result<Option<PathBuf>> {
    let file = root.join("executable.json");
    match fs::read(file) {
        Ok(data) => serde_json::from_slice::<PathBuf>(&data)
            .map(Some)
            .map_err(|_| "storage"),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        _ => Err("storage"),
    }
}
pub fn find(root: &Path) -> Result<Option<PathBuf>> {
    if let Some(path) = selected(root)? {
        return Ok(path.is_file().then_some(path));
    }
    let mut dirs = vec![root.join("bin")];
    #[cfg(unix)]
    dirs.extend(
        [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/home/linuxbrew/.linuxbrew/bin",
            "/usr/bin",
        ]
        .map(PathBuf::from),
    );
    if let Some(home) = env::home_dir() {
        dirs.push(home.join(".local/bin"));
        dirs.push(home.join("bin"));
    }
    if let Some(paths) = env::var_os("PATH") {
        dirs.extend(env::split_paths(&paths).filter(|p| p.is_absolute()));
    }
    Ok(dirs.into_iter().map(|d| d.join(EXE)).find(|p| p.is_file()))
}
pub fn connect(root: &Path) -> Result<Value> {
    let Some(path) = find(root)? else {
        return Ok(json!({"connected":false,"custom":selected(root)?.is_some()}));
    };
    let mut data = client::call(&path, "", json!({}))?;
    data["path"] = json!(path);
    data["custom"] = json!(selected(root)?.is_some());
    Ok(data)
}
pub fn choose(root: &Path) -> Result<Value> {
    let Some(path) = host::pick(false)? else {
        return Ok(Value::Null);
    };
    if !path.is_absolute() || path.file_name() != Some(EXE.as_ref()) || !path.is_file() {
        return Err("invalid");
    }
    client::call(&path, "", json!({}))?;
    fs::write(
        root.join("executable.json"),
        serde_json::to_vec(&path).map_err(|_| "storage")?,
    )
    .map_err(|_| "storage")?;
    connect(root)
}
fn asset(os: &str, arch: &str) -> Result<(&'static str, &'static str)> {
    // Denxuan/sdk release 0.3.0. Never execute a download without a pinned digest.
    Ok(match (os, arch) {
        ("macos", "aarch64") => (
            "darwin_arm64",
            "6c1b5927c7445049a1b1142eefbfe0716867eaa2aff2a4d3a1445510307c019d",
        ),
        ("macos", "x86_64") => (
            "darwin_amd64",
            "4cfbf0676685d934e9f8f26cd22fb517226e5ca6c0cea075da85e2f85f136bc8",
        ),
        ("linux", "aarch64") => (
            "linux_arm64",
            "ee03c94c3065b32cb508c790aa10428a89d44e116a8fbaad9400386c25c651a0",
        ),
        ("linux", "x86_64") => (
            "linux_amd64",
            "fa3f10c947a6d32439da6feceb6c7f627ef03116619a795448ebb1b28df2441e",
        ),
        ("windows", "x86_64" | "aarch64") => (
            "windows_amd64",
            "2e29682d992d8b059f70cd5579210aec224354cb5a33ea5bd612ba8d6435479a",
        ),
        _ => return Err("unsupported"),
    })
}
fn system(name: &str) -> PathBuf {
    #[cfg(windows)]
    return PathBuf::from(env::var_os("SystemRoot").unwrap_or_default())
        .join("System32")
        .join(format!("{name}.exe"));
    #[cfg(not(windows))]
    Path::new("/usr/bin").join(name)
}
struct Temp(PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
pub fn bootstrap(root: &Path) -> Result<Value> {
    if find(root)?.is_some() || selected(root)?.is_some() {
        return Err("exists");
    }
    install(root)
}
fn install(root: &Path) -> Result<Value> {
    let (platform, digest) = asset(env::consts::OS, env::consts::ARCH)?;
    let base = format!("sdk_{VERSION}_{platform}");
    let suffix = if cfg!(windows) { "zip" } else { "tar.gz" };
    let url = format!("https://github.com/Denxuan/sdk/releases/download/{VERSION}/{base}.{suffix}");
    let dir = root.join("bin");
    fs::create_dir_all(&dir).map_err(|_| "storage")?;
    let archive = dir.join(format!("download-{}.{}", std::process::id(), suffix));
    let file = fs::File::create_new(&archive).map_err(|_| "storage")?;
    let _archive = Temp(archive.clone());
    let status = client::command(&system("curl"))
        .args([
            "-q",
            "--retry","2","--retry-max-time","200",
            "--connect-timeout","20",
            "--proto",
            "=https",
            "--proto-redir",
            "=https",
            "-fsSL",
            "--max-time",
            "180",
            "--max-filesize",
            "67108864",
            &url,
        ])
        .stdout(file)
        .status()
        .map_err(|_| "dependency")?;
    if !status.success() {
        return Err("download");
    }
    let bytes = fs::read(&archive).map_err(|_| "storage")?;
    if format!("{:x}", Sha256::digest(&bytes)) != digest {
        return Err("checksum");
    }
    let output = client::command(&system("tar"))
        .arg("-xOf")
        .arg(&archive)
        .arg(format!("{base}/{EXE}"))
        .output()
        .map_err(|_| "dependency")?;
    if !output.status.success() || output.stdout.is_empty() {
        return Err("archive");
    }
    let stage = dir.join(format!("stage-{}-{EXE}", std::process::id()));
    let mut file = fs::File::create_new(&stage).map_err(|_| "storage")?;
    let _stage = Temp(stage.clone());
    file.write_all(&output.stdout).map_err(|_| "storage")?;
    drop(file);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&stage, fs::Permissions::from_mode(0o700)).map_err(|_| "storage")?;
    }
    client::call(&stage, "", json!({}))?;
    fs::hard_link(stage, dir.join(EXE)).map_err(|_| "storage")?;
    connect(root)
}
#[test]
fn only_pinned_targets() {
    assert!(asset("linux", "mips").is_err());
    for os in ["windows", "macos", "linux"] {
        for arch in ["aarch64", "x86_64"] {
            assert_eq!(asset(os, arch).unwrap().1.len(), 64);
        }
    }
}

#[test]
#[ignore = "downloads the pinned release into a temporary directory"]
fn install_isolated() {
    let root = std::env::temp_dir().join(format!("pixo-sdk-test-{}", std::process::id()));
    fs::create_dir(&root).unwrap();
    let result = install(&root);
    if result.is_ok() {
        assert_eq!(bootstrap(&root), Err("exists"))
    }
    fs::remove_dir_all(root).unwrap();
    assert_eq!(result.unwrap()["version"], VERSION);
}
