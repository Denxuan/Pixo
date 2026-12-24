use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_opener::OpenerExt;

const LATEST_RELEASE: &str = "https://api.github.com/repos/Denxuan/Pixo/releases/latest";
const DOWNLOAD_PREFIX: &str = "https://github.com/Denxuan/Pixo/releases/download/";
const MAX_PACKAGE_BYTES: u64 = 200 * 1024 * 1024;
const MAX_SUMS_BYTES: u64 = 64 * 1024;

static INSTALLING: AtomicBool = AtomicBool::new(false);

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct UpdateProgress {
    received: u64,
    total: Option<u64>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallUpdate {
    pub restarting: bool,
}

#[derive(serde::Deserialize)]
struct GitHubRelease {
    tag_name: String,
    html_url: String,
    assets: Vec<GitHubAsset>,
}

#[derive(serde::Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
}

struct Claim;

impl Drop for Claim {
    fn drop(&mut self) {
        INSTALLING.store(false, Ordering::SeqCst);
    }
}

#[tauri::command]
pub async fn system_install_update(app: AppHandle) -> Result<InstallUpdate, String> {
    if INSTALLING.swap(true, Ordering::SeqCst) {
        return Err("busy".into());
    }
    let _claim = Claim;
    let worker = app.clone();
    let outcome = tauri::async_runtime::spawn_blocking(move || install_now(&worker))
        .await
        .map_err(|_| "unavailable".to_string())??;
    if outcome.restarting {
        let handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(400));
            handle.exit(0);
        });
    }
    Ok(outcome)
}

fn install_now(app: &AppHandle) -> Result<InstallUpdate, String> {
    let current = app.package_info().version.to_string();
    let release = fetch_release()?;
    let latest = release
        .tag_name
        .strip_prefix('v')
        .unwrap_or(&release.tag_name);
    if crate::semver::parse_release(latest).is_none()
        || !release
            .html_url
            .starts_with("https://github.com/Denxuan/Pixo/releases/")
    {
        return Err("unavailable".into());
    }
    if !crate::semver::is_newer(&current, latest) {
        return Err("up_to_date".into());
    }
    let kind = package_kind();
    let name = asset_name(latest, kind).ok_or_else(|| "unavailable".to_string())?;
    let asset = release
        .assets
        .iter()
        .find(|asset| asset.name == name)
        .ok_or_else(|| "unavailable".to_string())?;
    if !valid_asset_url(&asset.browser_download_url, latest, &name) {
        return Err("unavailable".into());
    }
    let sums_url = format!("{DOWNLOAD_PREFIX}v{latest}/SHA256SUMS.txt");
    let sums = download_bytes(&sums_url, MAX_SUMS_BYTES, |_, _| {})?;
    let expected = checksum_for(&String::from_utf8_lossy(&sums), &name)
        .ok_or_else(|| "checksum".to_string())?;
    let dir = update_dir(app)?;
    fs::create_dir_all(&dir).map_err(|_| "storage".to_string())?;
    let package = dir.join(&name);
    let partial = dir.join(format!("{name}.part"));
    let progress_app = app.clone();
    download_file(&asset.browser_download_url, &partial, MAX_PACKAGE_BYTES, |received, total| {
        let _ = progress_app.emit(
            "system://update",
            UpdateProgress { received, total },
        );
    })?;
    let actual = hex_sha256_file(&partial)?;
    if actual != expected {
        let _ = fs::remove_file(&partial);
        crate::diagnostics::write("update checksum mismatch");
        return Err("checksum".into());
    }
    let _ = fs::remove_file(&package);
    fs::rename(&partial, &package).map_err(|_| "storage".to_string())?;
    apply_package(app, &package, kind)
}

fn fetch_release() -> Result<GitHubRelease, String> {
    let body = download_bytes(LATEST_RELEASE, 2 * 1024 * 1024, |_, _| {})?;
    serde_json::from_slice(&body).map_err(|_| "unavailable".to_string())
}

fn package_kind() -> &'static str {
    if cfg!(target_os = "macos") {
        "dmg"
    } else if cfg!(target_os = "windows") {
        "exe"
    } else if std::env::var_os("APPIMAGE").is_some() {
        "AppImage"
    } else if linux_deb_install() {
        "deb"
    } else {
        "AppImage"
    }
}

fn linux_deb_install() -> bool {
    std::env::current_exe()
        .ok()
        .is_some_and(|path| path.starts_with("/usr"))
}

fn asset_name(version: &str, kind: &str) -> Option<String> {
    let (system, arch) = release_target()?;
    Some(format!("pixo-{system}-{arch}-{version}.{kind}"))
}

fn release_target() -> Option<(&'static str, &'static str)> {
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => {
            if cfg!(target_os = "linux") {
                "amd64"
            } else {
                "x64"
            }
        }
        _ => return None,
    };
    let system = if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        return None;
    };
    Some((system, arch))
}

fn valid_asset_url(url: &str, version: &str, name: &str) -> bool {
    url == format!("{DOWNLOAD_PREFIX}v{version}/{name}")
}

fn checksum_for(sums: &str, name: &str) -> Option<String> {
    for line in sums.lines() {
        let mut parts = line.split_whitespace();
        let Some(hash) = parts.next() else {
            continue;
        };
        let Some(file) = parts.next() else {
            continue;
        };
        let file = file.trim_start_matches('*');
        if file == name && hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

fn update_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_cache_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|error| error.to_string())?
        .join("updates"))
}

fn download_bytes(
    url: &str,
    max: u64,
    progress: impl FnMut(u64, Option<u64>),
) -> Result<Vec<u8>, String> {
    let dir = std::env::temp_dir().join(format!("pixo-update-{}", std::process::id()));
    fs::create_dir_all(&dir).map_err(|_| "storage".to_string())?;
    let path = dir.join("download.bin");
    download_file(url, &path, max, progress)?;
    let bytes = fs::read(&path).map_err(|_| "download".to_string())?;
    let _ = fs::remove_dir_all(dir);
    Ok(bytes)
}

fn download_file(
    url: &str,
    dest: &Path,
    max: u64,
    mut progress: impl FnMut(u64, Option<u64>),
) -> Result<(), String> {
    if url != LATEST_RELEASE && !url.starts_with(DOWNLOAD_PREFIX) {
        return Err("invalid_url".into());
    }
    let response = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(180))
        .redirects(4)
        .build()
        .get(url)
        .set("User-Agent", "Pixo")
        .set("Accept", "application/octet-stream, application/json, text/plain")
        .call()
        .map_err(|_| "download".to_string())?;
    if !allowed_final_url(response.get_url()) {
        return Err("invalid_url".into());
    }
    let total = response
        .header("Content-Length")
        .and_then(|value| value.parse::<u64>().ok())
        .filter(|value| *value > 0 && *value <= max);
    let mut reader = response.into_reader().take(max + 1);
    let mut file = File::create(dest).map_err(|_| "storage".to_string())?;
    let mut buf = [0u8; 64 * 1024];
    let mut received = 0u64;
    let mut last_emit = 0u64;
    progress(0, total);
    loop {
        let read = reader.read(&mut buf).map_err(|_| "download".to_string())?;
        if read == 0 {
            break;
        }
        received += read as u64;
        if received > max {
            let _ = fs::remove_file(dest);
            return Err("download".into());
        }
        file.write_all(&buf[..read])
            .map_err(|_| "storage".to_string())?;
        if received - last_emit >= 64 * 1024 || total.is_some_and(|size| received >= size) {
            progress(received, total);
            last_emit = received;
        }
    }
    file.flush().map_err(|_| "storage".to_string())?;
    if received == 0 {
        let _ = fs::remove_file(dest);
        return Err("download".into());
    }
    progress(received, total.or(Some(received)));
    Ok(())
}

fn allowed_final_url(url: &str) -> bool {
    if url == LATEST_RELEASE || url.starts_with(DOWNLOAD_PREFIX) {
        return true;
    }
    let Some(("https", rest)) = url.split_once("://") else {
        return false;
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    host == "api.github.com"
        || host == "release-assets.githubusercontent.com"
        || host == "objects.githubusercontent.com"
}

fn hex_sha256_file(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|_| "storage".to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buf).map_err(|_| "storage".to_string())?;
        if read == 0 {
            break;
        }
        hasher.update(&buf[..read]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

fn apply_package(app: &AppHandle, package: &Path, kind: &str) -> Result<InstallUpdate, String> {
    match kind {
        "dmg" => apply_macos(app, package),
        "exe" => apply_windows(app, package),
        "AppImage" => apply_appimage(app, package),
        _ => open_package(app, package),
    }
}

fn open_package(app: &AppHandle, package: &Path) -> Result<InstallUpdate, String> {
    app.opener()
        .open_path(package.to_string_lossy().as_ref(), None::<&str>)
        .map_err(|_| "install".to_string())?;
    Ok(InstallUpdate { restarting: false })
}

fn apply_macos(app: &AppHandle, package: &Path) -> Result<InstallUpdate, String> {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, package);
        Err("install".into())
    }
    #[cfg(target_os = "macos")]
    {
        let Some(bundle) = macos_bundle() else {
            return open_package(app, package);
        };
        let Some(parent) = bundle.parent() else {
            return open_package(app, package);
        };
        if !writable_dir(parent) {
            return open_package(app, package);
        }
        let dir = update_dir(app)?;
        let mount = dir.join("mount");
        let staged = parent.join("pixo.app.updating");
        let _ = fs::remove_dir_all(&mount);
        let _ = fs::remove_dir_all(&staged);
        fs::create_dir_all(&mount).map_err(|_| "storage".to_string())?;
        let attached = std::process::Command::new("hdiutil")
            .args(["attach", "-nobrowse", "-readonly", "-mountpoint"])
            .arg(&mount)
            .arg(package)
            .status()
            .map_err(|_| "install".to_string())?;
        if !attached.success() {
            return open_package(app, package);
        }
        let source = mount.join("pixo.app");
        let copied = source.is_dir()
            && std::process::Command::new("ditto")
                .arg(&source)
                .arg(&staged)
                .status()
                .map(|status| status.success())
                .unwrap_or(false);
        let verified = copied
            && std::process::Command::new("codesign")
                .args(["--verify", "--deep", "--strict"])
                .arg(&staged)
                .status()
                .map(|status| status.success())
                .unwrap_or(false);
        let _ = std::process::Command::new("hdiutil")
            .args(["detach", "-quiet"])
            .arg(&mount)
            .status();
        if !verified {
            let _ = fs::remove_dir_all(&staged);
            crate::diagnostics::write("update macos verify failed");
            return Err("install".into());
        }
        let script = dir.join("replace.sh");
        fs::write(
            &script,
            "#!/bin/sh\nset -eu\npid=\"$1\"\napp=\"$2\"\nstaged=\"$3\"\nwhile kill -0 \"$pid\" 2>/dev/null; do sleep 0.2; done\nrm -rf \"$app\"\nmv \"$staged\" \"$app\"\nopen \"$app\"\n",
        )
        .map_err(|_| "storage".to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&script, fs::Permissions::from_mode(0o755));
        }
        std::process::Command::new("/bin/sh")
            .arg(&script)
            .arg(std::process::id().to_string())
            .arg(&bundle)
            .arg(&staged)
            .spawn()
            .map_err(|_| "install".to_string())?;
        crate::diagnostics::write("update macos replace scheduled");
        Ok(InstallUpdate { restarting: true })
    }
}

fn apply_windows(app: &AppHandle, package: &Path) -> Result<InstallUpdate, String> {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, package);
        Err("install".into())
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new(package)
            .spawn()
            .map_err(|_| "install".to_string())?;
        crate::diagnostics::write("update windows installer launched");
        Ok(InstallUpdate { restarting: true })
    }
}

fn apply_appimage(app: &AppHandle, package: &Path) -> Result<InstallUpdate, String> {
    let Some(current) = std::env::var_os("APPIMAGE") else {
        return open_package(app, package);
    };
    let current = PathBuf::from(current);
    let staged = current.with_extension("AppImage.updating");
    fs::copy(package, &staged).map_err(|_| "install".to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&staged, fs::Permissions::from_mode(0o755))
            .map_err(|_| "install".to_string())?;
    }
    fs::rename(&staged, &current).map_err(|_| "install".to_string())?;
    std::process::Command::new(&current)
        .spawn()
        .map_err(|_| "install".to_string())?;
    crate::diagnostics::write("update appimage replaced");
    Ok(InstallUpdate { restarting: true })
}

#[cfg(target_os = "macos")]
fn macos_bundle() -> Option<PathBuf> {
    let mut path = std::env::current_exe().ok()?;
    loop {
        if path.extension().and_then(|ext| ext.to_str()) == Some("app") && path.is_dir() {
            return Some(path);
        }
        path = path.parent()?.to_path_buf();
    }
}

#[cfg(target_os = "macos")]
fn writable_dir(path: &Path) -> bool {
    let probe = path.join(".pixo-update-write");
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
    {
        Ok(_) => {
            let _ = fs::remove_file(probe);
            true
        }
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::{asset_name, checksum_for, valid_asset_url};

    #[test]
    fn release_asset_matches_this_build() {
        let name = asset_name("1.0.26", super::package_kind()).unwrap();
        assert!(name.starts_with("pixo-"));
        assert!(name.contains("-1.0.26."));
        assert!(valid_asset_url(
            &format!(
                "https://github.com/Denxuan/Pixo/releases/download/v1.0.26/{name}"
            ),
            "1.0.26",
            &name
        ));
        assert!(!valid_asset_url(
            "https://example.com/pixo.dmg",
            "1.0.26",
            &name
        ));
    }

    #[test]
    fn checksum_file_selects_the_named_package() {
        let sums = "\
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  pixo-macos-arm64-1.0.26.dmg
bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb *SHA256SUMS.txt
";
        assert_eq!(
            checksum_for(sums, "pixo-macos-arm64-1.0.26.dmg").as_deref(),
            Some("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
        );
        assert!(checksum_for(sums, "missing.dmg").is_none());
    }
}
