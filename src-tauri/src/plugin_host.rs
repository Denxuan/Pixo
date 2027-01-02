use std::cell::Cell;
use std::ffi::{CStr, CString, c_char, c_void};
use std::fs;
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use std::collections::HashSet;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use pixo_plugin_abi::HostFns;
use sha2::{Digest, Sha256};
use tauri::ipc::{Channel, InvokeResponseBody};
use crate::plugin_runtime::{AppHandle, plugins_root};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

mod trust;

pub const API_VERSION: u32 = 1;
pub const CATALOG_URL: &str =
    "https://github.com/Denxuan/Pixo/releases/download/plugins/plugins.json";
pub const DOWNLOAD_PREFIX: &str = "https://github.com/Denxuan/Pixo/releases/download/";
const MAX_BYTES: usize = 80 * 1024 * 1024;
const RUNTIME_DIR: &str = ".runtime";
static LIBRARY_SEQ: AtomicU64 = AtomicU64::new(1);
static ACTIVE_INSTALLS: LazyLock<Mutex<HashSet<String>>> =
    LazyLock::new(|| Mutex::new(HashSet::new()));
static RECORD_LOCK: Mutex<()> = Mutex::new(());
static COMMIT_LOCK: Mutex<()> = Mutex::new(());
const CATALOG_TIMEOUT: Duration = Duration::from_secs(8);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(60);
const CATALOG_OK: Duration = Duration::from_secs(180);
const CATALOG_MISS: Duration = Duration::from_secs(20);

const PERMISSIONS: &[&str] = &[
    "dialog:allow-open",
    "path:appdata",
    "opener:allow-reveal-item-in-dir",
    "opener:allow-open-url",
];

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginUpdate {
    pub id: String,
    pub current: String,
    pub latest: String,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PluginDownload {
    id: String,
    received: u64,
    total: Option<u64>,
}

struct InstallClaim {
    id: String,
}

impl Drop for InstallClaim {
    fn drop(&mut self) {
        ACTIVE_INSTALLS
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .remove(&self.id);
    }
}

fn claim_install(id: &str) -> Result<InstallClaim, String> {
    let mut active = ACTIVE_INSTALLS
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    if !active.insert(id.to_string()) {
        return Err("busy".into());
    }
    Ok(InstallClaim { id: id.to_string() })
}

fn record_guard() -> MutexGuard<'static, ()> {
    RECORD_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner())
}

fn commit_guard() -> MutexGuard<'static, ()> {
    COMMIT_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner())
}

pub fn select_plugin_updates(
    installed: &[(&str, &str)],
    catalog: &[(&str, &str)],
) -> Vec<PluginUpdate> {
    let mut updates = Vec::new();
    for (id, current) in installed {
        let Some((_, latest)) = catalog.iter().find(|(catalog_id, _)| catalog_id == id) else {
            continue;
        };
        if crate::semver::is_newer(current, latest) {
            updates.push(PluginUpdate {
                id: (*id).to_string(),
                current: (*current).to_string(),
                latest: (*latest).to_string(),
            });
        }
    }
    updates
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogEntry {
    pub id: String,
    pub version: String,
    pub order: u32,
    pub name: String,
    pub description: String,
    pub permissions: Vec<String>,
    pub process: Vec<String>,
    pub category_id: String,
    pub category: String,
    pub icon: String,
    pub url: String,
    pub sha256: String,
    pub verified: bool,
    pub isolated: bool,
    #[serde(skip)]
    signature: Option<String>,
}

#[derive(serde::Deserialize)]
pub struct Approval {
    version: String,
    sha256: String,
    permissions: Vec<String>,
    process: Vec<String>,
    verified: bool,
}

struct CatalogCache {
    language: String,
    stored: Instant,
    result: Result<Vec<CatalogEntry>, String>,
}

static CATALOG_CACHE: Mutex<Option<CatalogCache>> = Mutex::new(None);
static CATALOG_EPOCH: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct InstalledRecord {
    id: String,
    version: String,
    order: u32,
    name_zh: String,
    name_en: String,
    description_zh: String,
    description_en: String,
    permissions: Vec<String>,
    process: Vec<String>,
    sha256: String,
    #[serde(default)]
    signature: Option<String>,
    #[serde(default)]
    ready: bool,
    route: String,
    nav_group: String,
    #[serde(default)]
    icon: String,
    #[serde(default)]
    category_id: String,
    #[serde(default)]
    category_zh: String,
    #[serde(default)]
    category_en: String,
    #[serde(default)]
    browser: String,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledView {
    pub isolated: bool,
    pub id: String,
    pub version: String,
    pub order: u32,
    pub name: String,
    pub description: String,
    pub permissions: Vec<String>,
    pub process: Vec<String>,
    pub route: String,
    pub nav_group: String,
    pub category_id: String,
    pub category: String,
    pub icon: String,
    pub ui_path: String,
    pub ready: bool,
    pub search_command: String,
    pub status_command: Option<String>,
    pub toggle_command: Option<String>,
    pub enabled_event: Option<String>,
    pub workspace: bool,
    pub workspace_revision: u64,
}

pub struct PluginHost {
    plugins: Mutex<Vec<LoadedPlugin>>,
}

impl PluginHost {
    fn new() -> Self {
        Self {
            plugins: Mutex::new(Vec::new()),
        }
    }
}

type StartFn = unsafe extern "C" fn(*const HostFns) -> i32;
type CallFn = unsafe extern "C" fn(*const c_char, *const c_char, *mut *mut c_char) -> i32;
type FreeFn = unsafe extern "C" fn(*mut c_char);
type StopFn = unsafe extern "C" fn();

struct PluginLink {
    restricted: bool,
    local: bool,
    app: AppHandle,
    id: String,
    permissions: Vec<String>,
    events: Vec<String>,
    file_types: Vec<FileType>,
    generation: u64,
}

#[derive(Clone)]
struct FileType {
    name: String,
    extensions: Vec<String>,
}

struct LoadedPlugin {
    generation: u64,
    id: String,
    commands: Vec<String>,
    tray: Vec<String>,
    events: Vec<String>,
    worker: process::Worker,
}

impl Drop for PluginLink {
    fn drop(&mut self) {
        streams::retire(self.generation);
    }
}

pub(crate) fn shutdown(app: &AppHandle) {
    if let Some(host) = app.try_state::<PluginHost>() {
        let plugins = std::mem::take(&mut *host.plugins.lock().unwrap_or_else(|e| e.into_inner()));
        drop(plugins);
    }
}

pub fn parse_catalog(
    body: &str,
    host_os: &str,
    host_arch: &str,
    language: &str,
) -> Result<Vec<CatalogEntry>, String> {
    let value: serde_json::Value =
        serde_json::from_str(body).map_err(|_| "invalid_catalog".to_string())?;
    if value.get("manifestVersion").and_then(|item| item.as_u64()) != Some(1) {
        return Err("invalid_catalog".into());
    }
    let Some(items) = value.get("plugins").and_then(|item| item.as_array()) else {
        return Err("invalid_catalog".into());
    };
    let mut entries = Vec::new();
    for item in items {
        match one_entry(item, host_os, host_arch, language) {
            Ok(Some(entry)) => entries.push(entry),
            Ok(None) => {}
            Err(code) if code == "incompatible" => {}
            Err(error) => return Err(error),
        }
    }
    entries.sort_by_key(|entry| entry.order);
    Ok(entries)
}

const TARGETS: &[(&str, &str, &str)] = &[
    ("macos", "aarch64", "macos-arm64"),
    ("macos", "x86_64", "macos-x64"),
    ("linux", "x86_64", "linux-amd64"),
    ("linux", "aarch64", "linux-arm64"),
    ("windows", "x86_64", "windows-x64"),
    ("windows", "aarch64", "windows-arm64"),
];

fn target_key(host_os: &str, host_arch: &str) -> Option<&'static str> {
    TARGETS
        .iter()
        .find(|(os, arch, _)| *os == host_os && *arch == host_arch)
        .map(|(_, _, key)| *key)
}

fn one_entry(
    item: &serde_json::Value,
    host_os: &str,
    host_arch: &str,
    language: &str,
) -> Result<Option<CatalogEntry>, String> {
    let id = required_str(item, "name")?;
    if !valid_id(&id) {
        return Err("invalid_catalog".into());
    }
    let version = required_str(item, "version")?;
    if version.is_empty() || version.chars().count() > 32 {
        return Err("invalid_catalog".into());
    }
    compatible_engine(item.get("engines"))?;
    let order = item
        .get("order")
        .and_then(|value| value.as_u64())
        .ok_or("invalid_catalog")? as u32;
    let permissions = string_list(item, "permissions")?;
    if !unique(&permissions)
        || permissions
            .iter()
            .any(|permission| !PERMISSIONS.contains(&permission.as_str()))
    {
        return Err("invalid_catalog".into());
    }
    let process = string_list(item, "process")?;
    if !unique(&process) || process.iter().any(|name| !valid_process(name)) {
        return Err("invalid_catalog".into());
    }
    let name = localized(item, "displayName", language)?;
    let description = localized(item, "description", language)?;
    let platforms = platform_list(item)?;
    let downloads = item
        .get("downloads")
        .and_then(|value| value.as_object())
        .ok_or("invalid_catalog")?;
    if downloads.is_empty() {
        return Err("invalid_catalog".into());
    }
    for (key, download) in downloads {
        let Some(os) = TARGETS
            .iter()
            .find(|(_, _, target)| *target == key)
            .map(|(os, _, _)| *os)
        else {
            return Err("invalid_catalog".into());
        };
        if !platforms.iter().any(|value| value == os) {
            return Err("invalid_catalog".into());
        }
        checked_download(download)?;
    }
    let Some(key) = target_key(host_os, host_arch) else {
        return Ok(None);
    };
    if !platforms.iter().any(|value| value == host_os) {
        return Ok(None);
    }
    let Some(download) = downloads.get(key) else {
        return Ok(None);
    };
    let (url, sha256) = checked_download(download)?;
    let (category_id, category) = catalog_category(item, language)?;
    let icon = catalog_icon(item)?;
    let signature = download.get("signature").map(|v| v.as_str().map(str::to_owned).ok_or("signature")).transpose()?;
    Ok(Some(CatalogEntry {
        isolated: !trust::official(&id),
        signature,
        verified: false,
        name,
        description,
        id,
        version,
        order,
        permissions,
        process,
        category_id,
        category,
        icon,
        url,
        sha256,
    }))
}

fn platform_list(item: &serde_json::Value) -> Result<Vec<String>, String> {
    let values = item
        .get("platforms")
        .and_then(|value| value.as_array())
        .ok_or("invalid_catalog")?;
    let mut platforms = Vec::new();
    for value in values {
        let os = value.as_str().ok_or("invalid_catalog")?;
        if !matches!(os, "macos" | "linux" | "windows")
            || platforms.iter().any(|existing| existing == os)
        {
            return Err("invalid_catalog".into());
        }
        platforms.push(os.to_string());
    }
    if platforms.is_empty() {
        return Err("invalid_catalog".into());
    }
    Ok(platforms)
}

fn checked_download(download: &serde_json::Value) -> Result<(String, String), String> {
    let url = required_str(download, "url")?;
    if !url.starts_with(DOWNLOAD_PREFIX) {
        return Err("invalid_catalog".into());
    }
    let sha256 = required_str(download, "sha256")?.to_ascii_lowercase();
    if !valid_sha256(&sha256) {
        return Err("invalid_catalog".into());
    }
    Ok((url, sha256))
}

pub fn accept_archive(url: &str, bytes: &[u8], expected_sha256: &str) -> Result<(), String> {
    if !url.starts_with(DOWNLOAD_PREFIX) {
        return Err("invalid_url".into());
    }
    if bytes.is_empty() || bytes.len() > MAX_BYTES {
        return Err("invalid_archive".into());
    }
    let actual = hex_sha256(bytes);
    if actual != expected_sha256.to_ascii_lowercase() {
        return Err("checksum".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn plugin_catalog(language: String) -> Result<Vec<CatalogEntry>, String> {
    catalog_for(language).await
}

async fn catalog_for(language: String) -> Result<Vec<CatalogEntry>, String> {
    if let Some(cached) = cached_catalog(&language) {
        return cached;
    }
    let epoch = CATALOG_EPOCH.load(Ordering::Acquire);
    let language_for_fetch = language.clone();
    let parsed = tauri::async_runtime::spawn_blocking(move || fetch_catalog(&language_for_fetch))
        .await
        .map_err(|_| "download".to_string())?;
    if CATALOG_EPOCH.load(Ordering::Acquire) == epoch {
        remember_catalog(&language, parsed.clone());
    }
    parsed
}

fn fetch_catalog(language: &str) -> Result<Vec<CatalogEntry>, String> {
    let body = String::from_utf8(fetch(CATALOG_URL, CATALOG_TIMEOUT)?)
        .map_err(|_| "invalid_catalog".to_string())?;
    let mut entries = parse_catalog(
        &body,
        std::env::consts::OS,
        std::env::consts::ARCH,
        language,
    )?;
    for entry in &mut entries {
        entry.verified = trust::check(&entry.id, &entry.version, &entry.sha256, entry.signature.as_deref(), false)?;
    }
    Ok(entries)
}

fn cached_catalog(language: &str) -> Option<Result<Vec<CatalogEntry>, String>> {
    let guard = CATALOG_CACHE.lock().ok()?;
    let entry = guard.as_ref()?;
    let ttl = if entry.result.is_ok() {
        CATALOG_OK
    } else {
        CATALOG_MISS
    };
    if entry.language == language && entry.stored.elapsed() < ttl {
        Some(entry.result.clone())
    } else {
        None
    }
}

fn remember_catalog(language: &str, result: Result<Vec<CatalogEntry>, String>) {
    if let Ok(mut guard) = CATALOG_CACHE.lock() {
        *guard = Some(CatalogCache {
            language: language.to_string(),
            stored: Instant::now(),
            result,
        });
    }
}

fn forget_catalog_cache() {
    CATALOG_EPOCH.fetch_add(1, Ordering::AcqRel);
    if let Ok(mut guard) = CATALOG_CACHE.lock() {
        *guard = None;
    }
}

#[tauri::command]
pub fn plugin_refresh_catalog() {
    forget_catalog_cache();
}

#[tauri::command]
pub async fn plugin_install(
    app: AppHandle,
    approval: Approval,
    id: String,
    language: String,
) -> Result<InstalledView, String> {
    if !valid_id(&id) || workspace::contains(&app, &id) {
        return Err("invalid_input".into());
    }
    let _claim = claim_install(&id)?;
    if workspace::contains(&app, &id) { return Err("busy".into()); }
    let catalog = catalog_for(language.clone()).await?;
    let Some(entry) = catalog.into_iter().find(|item| item.id == id) else {
        return Err("not_found".into());
    };
    trust::approve(&entry, &approval)?;
    if entry.isolated && (!entry.permissions.is_empty() || !entry.process.is_empty() || !process::sandbox_supported()) {
        return Err("sandbox_unavailable".into());
    }
    let url = entry.url.clone();
    let expected = entry.sha256.clone();
    let root = plugins_root(&app)?;
    let staging = root.join(format!(".{}.staging", entry.id));
    let backup = root.join(format!(".{}.backup", entry.id));
    let dest = root.join(&entry.id);
    let previous = read_records(&root)?.into_iter().find(|item| item.id == entry.id);
    let progress_app = app.clone();
    let progress_id = entry.id.clone();
    let downloaded = tauri::async_runtime::spawn_blocking(move || {
        fetch_with_progress(&url, DOWNLOAD_TIMEOUT, |received, total| {
            let _ = progress_app.emit(
                "plugin://download",
                PluginDownload {
                    id: progress_id.clone(),
                    received,
                    total,
                },
            );
        })
    })
    .await;
    let raw = downloaded.map_err(|_| "download")??;
    accept_archive(&entry.url, &raw, &expected)?;
    discard_tree(&staging);
    fs::create_dir(&staging).map_err(|_| "storage")?;
    let mut record = stage_plugin(&staging, &raw, &entry).inspect_err(|_| discard_tree(&staging))?;

    // Keep the running generation alive throughout download and validation.
    let _commit = commit_guard();
    ensure_host(&app);
    let replacing = dest.try_exists().map_err(|_| "storage")?;
    if replacing {
        park_installed(&dest, &backup).inspect_err(|_| discard_tree(&staging))?;
    }
    if let Err(error) = unload_idle(&app, &entry.id) {
        discard_tree(&staging);
        if replacing {
            restore_backup(&dest, &backup)?;
        }
        return Err(error);
    }
    if let Err(error) = commit_staged(&dest, &staging) {
        revert_install(
            &app,
            &root,
            &dest,
            &staging,
            &backup,
            replacing,
            previous.as_ref(),
        )?;
        return Err(error);
    }
    if let Err(error) = activate(&app, &dest, &record) {
        unload(&app, &entry.id);
        revert_install(
            &app,
            &root,
            &dest,
            &staging,
            &backup,
            replacing,
            previous.as_ref(),
        )?;
        return Err(error);
    }
    record.ready = true;
    if let Err(error) = save_record(&root, &record) {
        unload(&app, &entry.id);
        revert_install(
            &app,
            &root,
            &dest,
            &staging,
            &backup,
            replacing,
            previous.as_ref(),
        )?;
        return Err(error);
    }
    discard_tree(&backup);
    discard_tree(&staging);
    let _ = app.emit("plugin://changed", serde_json::json!({"id":record.id}));
    Ok(view_record(&root, &record, &language, None))
}

fn stage_plugin(
    staging: &Path,
    raw: &[u8],
    entry: &CatalogEntry,
) -> Result<InstalledRecord, String> {
    extract_tar_gz(raw, staging)?;
    let manifest = fs::read_to_string(staging.join("plugin.json"))
        .map_err(|_| "invalid_archive".to_string())?;
    let manifest: serde_json::Value =
        serde_json::from_str(&manifest).map_err(|_| "invalid_archive".to_string())?;
    let package =
        read_package(&manifest, std::env::consts::OS).map_err(|_| "invalid_archive".to_string())?;
    if !staging.join(&package.main).is_file()
        || !staging.join(&package.browser).is_file()
        || package.name != entry.id
        || package.version != entry.version
        || !subset(&package.permissions, &entry.permissions)
        || !same_members(&package.process, &entry.process)
    {
        return Err("invalid_archive".into());
    }
    let mut record = package_record(package, entry.order, entry.sha256.clone())?;
    record.signature.clone_from(&entry.signature);
    Ok(record)
}

fn package_record(package: PackageManifest, order: u32, sha256: String) -> Result<InstalledRecord, String> {
    let record = InstalledRecord {
        id: package.name,
        version: package.version,
        order,
        name_zh: package.display_zh,
        name_en: package.display_en,
        description_zh: package.description_zh,
        description_en: package.description_en,
        permissions: package.permissions,
        process: package.process,
        sha256,
        signature: None,
        ready: false,
        route: package.route,
        nav_group: package.group,
        icon: package.icon,
        category_id: package.category_id,
        category_zh: package.category_zh,
        category_en: package.category_en,
        browser: package.browser,
    };
    if record.route != format!("/{}", record.id) {
        return Err("invalid_archive".into());
    }
    Ok(record)
}

fn discard_tree(path: &Path) {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return;
    };
    if meta.file_type().is_symlink() {
        let _ = fs::remove_file(path);
        return;
    }
    let _ = fs::remove_dir_all(path);
}

// The worker loads a private copy. Rename the entire package on the same volume.
fn park_installed(dest: &Path, backup: &Path) -> Result<(), String> {
    validate_tree(dest, 0)?;
    if fs::symlink_metadata(backup).is_ok() {
        return Err("storage".into());
    }
    fs::rename(dest, backup).map_err(|_| "storage".into())
}

fn validate_tree(path: &Path, depth: u32) -> Result<(), String> {
    if depth > 32 || !real_dir(path) {
        return Err("storage".into());
    }
    for entry in fs::read_dir(path).map_err(|_| "storage")? {
        let entry = entry.map_err(|_| "storage")?;
        let kind = entry.file_type().map_err(|_| "storage")?;
        if kind.is_dir() {
            validate_tree(&entry.path(), depth + 1)?;
        } else if !kind.is_file() {
            return Err("storage".into());
        }
    }
    Ok(())
}

fn commit_staged(dest: &Path, staging: &Path) -> Result<(), String> {
    if fs::symlink_metadata(dest).is_ok() {
        return Err("storage".into());
    }
    fs::rename(staging, dest).map_err(|_| "storage".to_string())
}

fn revert_install(
    app: &AppHandle,
    root: &Path,
    dest: &Path,
    staging: &Path,
    backup: &Path,
    replacing: bool,
    previous: Option<&InstalledRecord>,
) -> Result<(), String> {
    discard_tree(staging);
    if replacing {
        restore_backup(dest, backup)?;
        if let Some(previous) = previous {
            reactivate(app, root, previous)?;
        }
    } else {
        discard_tree(dest);
    }
    Ok(())
}

fn restore_backup(dest: &Path, backup: &Path) -> Result<(), String> {
    if !real_dir(backup) {
        return Err("storage".into());
    }
    discard_tree(dest);
    fs::rename(backup, dest).map_err(|_| "storage".into())
}

/// Put a parked plugin back when the new download never replaced the recorded copy.
fn recover_parked(root: &Path, record: &InstalledRecord) {
    if !valid_id(&record.id) {
        return;
    }
    let backup = root.join(format!(".{}.backup", record.id));
    if fs::symlink_metadata(&backup).is_err() {
        return;
    }
    let dest = root.join(&record.id);
    if real_dir(&dest) && archive_matches(root, record) {
        discard_tree(&backup);
        return;
    }
    if validate_tree(&backup, 0).is_ok()
        && fs::read(backup.join("package.tar.gz")).is_ok_and(|bytes| hex_sha256(&bytes) == record.sha256)
        && restore_backup(&dest, &backup).is_err()
    {
        eprintln!("Failed to restore plugin {}", record.id);
    }
}

fn reactivate(app: &AppHandle, root: &Path, record: &InstalledRecord) -> Result<(), String> {
    if !record.ready {
        return Ok(());
    }
    if !archive_matches(root, record) {
        return Err("storage".into());
    }
    activate(app, &root.join(&record.id), record)
}

#[tauri::command]
pub async fn plugin_remove(app: AppHandle, id: String, delete_data: Option<bool>) -> Result<(), String> {
    if !valid_id(&id) || workspace::contains(&app, &id) {
        return Err("invalid_input".into());
    }
    tauri::async_runtime::spawn_blocking(move || remove_plugin(&app, &id, delete_data.unwrap_or(false)))
        .await
        .map_err(|_| "storage".to_string())?
}

fn remove_plugin(app: &AppHandle, id: &str, delete_data: bool) -> Result<(), String> {
    let _claim = claim_install(id)?;
    if workspace::contains(app, id) {
        return Err("busy".into());
    }
    let _commit = commit_guard();
    let root = plugins_root(app)?;
    let record = removal_record(&read_records(&root)?, id)?;
    let data_root = app.path().app_data_dir().map_err(|_| "storage")?;
    if delete_data {
        data::resolve(&data_root, id)?;
    }
    let dest = root.join(id);
    let backup = root.join(format!(".{id}.backup"));
    let parked = dest.try_exists().map_err(|_| "storage")?;
    if parked {
        park_installed(&dest, &backup)?;
    }
    if let Err(error) = unload_idle(app, id) {
        if parked {
            restore_backup(&dest, &backup)?;
        }
        return Err(error);
    }
    let result = (|| {
        let _records = record_guard();
        let mut records = read_records_file(&root)?;
        records.retain(|item| item.id != id);
        write_records_file(&root, &records)
    })();
    if let Err(error) = result {
        if parked {
            restore_backup(&dest, &backup)?;
            reactivate(app, &root, &record)?;
        }
        return Err(error);
    }
    discard_tree(&backup);
    if real_dir(&root.join(RUNTIME_DIR)) {
        discard_tree(&root.join(RUNTIME_DIR).join(id));
    }
    let _ = app.emit("plugin://changed", serde_json::json!({"id":id}));
    if delete_data {
        remove_plugin_data(&data_root, id).map_err(|_| "cleanup_failed")?;
    }
    Ok(())
}

fn removal_record(records: &[InstalledRecord], id: &str) -> Result<InstalledRecord, String> {
    if !valid_id(id) {
        return Err("invalid_input".into());
    }
    records.iter().find(|item| item.id == id).cloned().ok_or_else(|| "not_found".into())
}

/// Deletes one plugin directory that sits directly inside `root`.
/// A symlink is removed as a link, so the target outside this folder stays.
fn remove_direct_child(root: &Path, name: &str) -> Result<(), String> {
    if !valid_id(name) {
        return Err("invalid_input".into());
    }
    let target = root.join(name);
    let meta = match fs::symlink_metadata(&target) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(_) => return Err("storage".into()),
    };
    if meta.file_type().is_symlink() {
        return fs::remove_file(&target).map_err(|_| "storage".to_string());
    }
    let root = root.canonicalize().map_err(|_| "storage".to_string())?;
    let canonical = target.canonicalize().map_err(|_| "storage".to_string())?;
    let inside = canonical.parent() == Some(root.as_path())
        && canonical.file_name().and_then(|item| item.to_str()) == Some(name);
    if !inside {
        return Err("storage".into());
    }
    if meta.is_dir() {
        fs::remove_dir_all(&canonical).map_err(|_| "storage".to_string())
    } else {
        fs::remove_file(&canonical).map_err(|_| "storage".to_string())
    }
}

fn remove_plugin_data(root: &Path, id: &str) -> Result<(), String> {
    data::resolve(root, id)?;
    remove_direct_child(&root.join("plugin-data"), id)
}

#[tauri::command]
pub async fn plugin_updates(app: AppHandle, language: String) -> Result<Vec<PluginUpdate>, String> {
    let records = tauri::async_runtime::spawn_blocking(move || {
        let root = plugins_root(&app)?;
        let mut records = read_records(&root)?;
        records.retain(|record| !workspace::contains(&app, &record.id));
        Ok::<_, String>(records)
    })
    .await
    .map_err(|_| "storage".to_string())??;
    if records.is_empty() {
        return Ok(Vec::new());
    }
    let catalog = catalog_for(language).await?;
    let installed: Vec<(String, String)> = records
        .into_iter()
        .map(|record| (record.id, record.version))
        .collect();
    let published: Vec<(String, String)> = catalog
        .into_iter()
        .map(|entry| (entry.id, entry.version))
        .collect();
    let installed_refs: Vec<(&str, &str)> = installed
        .iter()
        .map(|(id, version)| (id.as_str(), version.as_str()))
        .collect();
    let published_refs: Vec<(&str, &str)> = published
        .iter()
        .map(|(id, version)| (id.as_str(), version.as_str()))
        .collect();
    Ok(select_plugin_updates(&installed_refs, &published_refs))
}

#[tauri::command]
pub async fn plugin_installed(
    app: AppHandle,
    language: String,
) -> Result<Vec<InstalledView>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = plugins_root(&app)?;
        let records = workspace::records(&app, &root)?;
        Ok(records
            .iter()
            .map(|record| {
                let mut view = workspace::view(&app, &root, &record.id, &language)
                    .unwrap_or_else(|| view_record(&root, record, &language, None));
                view.ready &= worker_running(&app, &record.id);
                view
            })
            .collect())
    })
    .await
    .map_err(|_| "storage".to_string())?
}

#[tauri::command]
pub async fn plugin_call(
    app: AppHandle,
    id: String,
    command: String,
    payload: Option<serde_json::Value>,
    timeout_ms: Option<u64>,
) -> Result<serde_json::Value, serde_json::Value> {
    if !valid_id(&id) || !valid_invocation(&id, &command) {
        return Err(error_value("invalid_input"));
    }
    let timeout = timeout_ms.unwrap_or(300_000);
    if !(1..=86_400_000).contains(&timeout) {
        return Err(error_value("invalid_input"));
    }
    let args = payload.unwrap_or(serde_json::Value::Null);
    let payload = serde_json::to_string(&args)
        .map_err(|_| error_value("invalid_input"))?;
    if payload.len() > MAX_BYTES {
        return Err(error_value("invalid_input"));
    }
    tauri::async_runtime::spawn_blocking(move || dispatch_loaded(&app, &id, &command, &payload, Some((&args, None)), Duration::from_millis(timeout)))
        .await
        .map_err(|_| error_value("unknown"))?
}

mod streams;

#[tauri::command]
pub fn plugin_open_stream(app: AppHandle, id: Option<String>, channel: Channel<InvokeResponseBody>) -> Result<u64,String> {
    streams::open(&app, id, streams::ChannelKind::Raw(channel))
}

#[tauri::command]
pub fn plugin_open_json(app: AppHandle, id: Option<String>, channel: Channel<serde_json::Value>) -> Result<u64,String> {
    streams::open(&app, id, streams::ChannelKind::Json(channel))
}

#[tauri::command]
pub fn plugin_close_stream(app: AppHandle, id: String, stream: u64) -> Result<bool,String> {
    Ok(streams::close(streams::generation(&app,&id)?,stream))
}

#[tauri::command]
pub async fn plugin_ui(app: AppHandle, id: String, isolated: Option<bool>) -> Result<Option<String>, String> {
    if !valid_id(&id) {
        return Err("invalid_input".into());
    }
    tauri::async_runtime::spawn_blocking(move || read_ui(&app, &id, isolated.unwrap_or(false)))
        .await
        .map_err(|_| "storage".to_string())?
}

mod workspace;
mod data;
mod process;
pub(crate) use process::run_worker;

#[tauri::command]
pub fn plugin_development(window: crate::plugin_runtime::Window, action: String, id: String, revision: u64) -> Result<serde_json::Value, String> {
    #[cfg(debug_assertions)]
    if workspace::enabled() && window.label() == "main" {
        return workspace::watch::control(window.app_handle(), &action, &id, revision);
    }
    let _ = (window, action, id, revision);
    Err("unavailable".into())
}

pub fn load_installed(app: &AppHandle) {
    let Ok(root) = plugins_root(app) else {
        return;
    };
    ensure_host(app);
    let records = read_records(&root).unwrap_or_else(|error| {
        eprintln!("Cannot read installed plugins: {error}");
        Vec::new()
    });
    let mut changed = false;
    let mut next = Vec::new();
    for mut record in records {
        recover_parked(&root, &record);
        let matched = archive_matches(&root, &record);
        let ready = matched
            && activate(app, &root.join(&record.id), &record).is_ok();
        if ready != record.ready {
            record.ready = ready;
            changed = true;
        }
        next.push(record);
    }
    if changed {
        let _records = record_guard();
        let _ = write_records_file(&root, &next);
    }
    workspace::load(app, &root);
}

fn call_loaded(
    app: &AppHandle,
    id: &str,
    command: &str,
    payload: &str,
) -> Result<serde_json::Value, serde_json::Value> {
    dispatch_loaded(app,id,command,payload,None, Duration::from_secs(300))
}

fn dispatch_loaded(
    app: &AppHandle, id: &str, command: &str, payload: &str,
    streams_from: Option<(&serde_json::Value, Option<u64>)>,
    timeout: Duration,
) -> Result<serde_json::Value, serde_json::Value> {
    let Some(host) = app.try_state::<PluginHost>() else {
        return Err(error_value("not_loaded"));
    };
    let (peer, generation, fresh) = {
        let guard = host
            .plugins
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let Some(loaded) = guard.iter().find(|item| item.id == id) else {
            return Err(error_value("not_loaded"));
        };
        if !loaded.commands.iter().any(|name| name == command) {
            return Err(error_value("unknown_command"));
        }
        let fresh = streams_from.map(|(args, from)| {
            streams::bind_args(loaded.generation, from, args)
        }).unwrap_or_default();
        (loaded.worker.peer.clone(), loaded.generation, fresh)
    };
    let result = peer.call_timeout(command, payload, timeout);
    // A timed-out native job may still be producing output.
    if result.as_ref().is_err_and(|error| error["code"] != "timeout") {
        for stream in fresh {
            streams::close(generation, stream);
        }
    }
    result
}

fn invoke_call(
    call: CallFn,
    free: FreeFn,
    command: &str,
    payload: &str,
) -> Result<serde_json::Value, serde_json::Value> {
    let Ok(command) = CString::new(command) else {
        return Err(error_value("invalid_input"));
    };
    let Ok(payload) = CString::new(payload) else {
        return Err(error_value("invalid_input"));
    };
    let mut out: *mut c_char = std::ptr::null_mut();
    let code = unsafe { call(command.as_ptr(), payload.as_ptr(), &mut out) };
    if out.is_null() {
        return if code == 0 {
            Ok(serde_json::Value::Null)
        } else {
            Err(error_value("unknown"))
        };
    }
    let text = unsafe { CStr::from_ptr(out) }
        .to_string_lossy()
        .into_owned();
    unsafe { free(out) };
    let value = serde_json::from_str(&text).unwrap_or(serde_json::Value::Null);
    if code == 0 { Ok(value) } else { Err(value) }
}

pub(crate) struct TrayItem {
    pub id: String,
    pub title: String,
    pub enabled: bool,
}

pub(crate) struct TrayMenu {
    pub plugin: String,
    pub command: String,
    pub title: String,
    pub items: Vec<TrayItem>,
    pub tooltip: Option<String>,
    seq: usize,
}

struct TrayProbe {
    id: String,
    command: String,
    peer: Arc<process::Peer>,
    labels: std::collections::HashMap<String, String>,
}

/// Asks each loaded plugin for the tray submenu it declared in `menus.tray`.
pub(crate) fn scan_tray(
    app: &AppHandle,
    language: &str,
    labels: &std::collections::HashMap<String, std::collections::HashMap<String, String>>,
) -> Vec<TrayMenu> {
    let Some(host) = app.try_state::<PluginHost>() else {
        return Vec::new();
    };
    let language = if language.trim().is_empty() || language.chars().count() > 16 {
        "zh-CN"
    } else {
        language
    };
    let pending = {
        let guard = host
            .plugins
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let mut pending = Vec::new();
        for plugin in guard.iter() {
            let bag = labels.get(&plugin.id).cloned().unwrap_or_default();
            for command in &plugin.tray {
                pending.push(TrayProbe {
                    id: plugin.id.clone(),
                    command: command.clone(),
                    peer: plugin.worker.peer.clone(),
                    labels: bag.clone(),
                });
            }
        }
        pending
    };
    let mut found = Vec::new();
    for probe in pending {
        let payload =
            serde_json::json!({ "kind": "menu", "language": language, "labels": probe.labels });
        let Ok(body) = serde_json::to_string(&payload) else {
            continue;
        };
        let Ok(value) = probe.peer.call(&probe.command, &body) else {
            continue;
        };
        if let Some(menu) = menu_from_value(&probe.id, &probe.command, &value, found.len()) {
            found.push(menu);
        }
    }
    let order = plugin_order(app);
    found.sort_by_key(|menu| {
        let rank = order
            .iter()
            .find(|(id, _)| id == &menu.plugin)
            .map(|(_, rank)| *rank)
            .unwrap_or(u32::MAX);
        (rank, menu.seq)
    });
    found
}

pub(crate) fn activate_tray(app: &AppHandle, id: &str) -> bool {
    let Some(rest) = id.strip_prefix("tray-plugin/") else {
        return false;
    };
    let Some((plugin, command, item)) = split_tray_id(rest) else {
        return true;
    };
    let payload = serde_json::json!({ "kind": "activate", "item": item }).to_string();
    let _ = call_loaded(app, &plugin, &command, &payload);
    true
}

// Tauri unlisten removes handlers but retains each dynamically named event
// bucket. Keep one app-scoped callback instead of one listener per plugin ID.
pub(crate) struct TrayRefresh(pub fn(&AppHandle));

pub(crate) fn emit_plugin_event(
    app: &AppHandle,
    id: &str,
    event: &str,
    payload: serde_json::Value,
) -> tauri::Result<()> {
    app.emit(&format!("{id}://{event}"), payload)?;
    if let Some(refresh) = app.try_state::<TrayRefresh>() {
        let relevant = app.try_state::<PluginHost>().is_some_and(|host| {
            host.plugins.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|plugin| {
                plugin.id == id && !plugin.tray.is_empty() && plugin.events.iter().any(|e| e == event)
            })
        });
        // Refresh can call back into a plugin. Release the registry lock first.
        if relevant { (refresh.0)(app); }
    }
    Ok(())
}

fn plugin_order(app: &AppHandle) -> Vec<(String, u32)> {
    app.path()
        .app_data_dir()
        .ok()
        .and_then(|dir| workspace::records(app, &dir.join("plugins")).ok())
        .map(|records| {
            records
                .into_iter()
                .map(|record| (record.id, record.order))
                .collect()
        })
        .unwrap_or_default()
}

fn menu_from_value(
    plugin: &str,
    command: &str,
    value: &serde_json::Value,
    seq: usize,
) -> Option<TrayMenu> {
    if value.get("enabled").and_then(|item| item.as_bool()) == Some(false) {
        return None;
    }
    let title = value
        .get("title")
        .and_then(|item| item.as_str())
        .unwrap_or("")
        .trim();
    if title.is_empty() || title.chars().count() > 80 {
        return None;
    }
    let mut items = Vec::new();
    for item in value
        .get("items")
        .and_then(|item| item.as_array())
        .into_iter()
        .flatten()
        .take(12)
    {
        let Some(id) = item.get("id").and_then(|entry| entry.as_str()) else {
            continue;
        };
        if !valid_item_id(id) || items.iter().any(|existing: &TrayItem| existing.id == id) {
            continue;
        }
        let title = item
            .get("title")
            .and_then(|entry| entry.as_str())
            .unwrap_or("")
            .trim();
        if title.is_empty() || title.chars().count() > 80 {
            continue;
        }
        items.push(TrayItem {
            id: id.to_string(),
            title: title.to_string(),
            enabled: item
                .get("enabled")
                .and_then(|entry| entry.as_bool())
                .unwrap_or(true),
        });
    }
    if items.is_empty() {
        return None;
    }
    let tooltip = value
        .get("tooltip")
        .and_then(|item| item.as_str())
        .map(str::trim)
        .filter(|item| !item.is_empty() && item.chars().count() <= 80)
        .map(str::to_string);
    Some(TrayMenu {
        plugin: plugin.to_string(),
        command: command.to_string(),
        title: title.to_string(),
        items,
        tooltip,
        seq,
    })
}

fn split_tray_id(rest: &str) -> Option<(String, String, String)> {
    let mut parts = rest.split('/');
    let plugin = parts.next()?;
    let local = parts.next()?;
    let item = parts.next()?;
    if parts.next().is_some() || !valid_id(plugin) || !valid_command(local) || !valid_item_id(item)
    {
        return None;
    }
    Some((
        plugin.to_string(),
        format!("{plugin}.{local}"),
        item.to_string(),
    ))
}

fn valid_item_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
}

fn show_plugin(
    app: &AppHandle,
    id: &str,
    payload: &serde_json::Value,
) -> Result<serde_json::Value, i32> {
    let host_id = match payload.get("hostId") {
        None | Some(serde_json::Value::Null) => None,
        Some(value) => {
            let id = value.as_i64().filter(|id| *id >= 0).ok_or(1)?;
            Some(id)
        }
    };
    crate::shortcut::present_tool(app, &format!("/{id}"), host_id);
    Ok(serde_json::json!({}))
}

fn ensure_host(app: &AppHandle) {
    if app.try_state::<PluginHost>().is_none() {
        app.manage(PluginHost::new());
    }
}

fn activate(app: &AppHandle, dir: &Path, record: &InstalledRecord) -> Result<(), String> {
    let (package, _) = trust::installed(dir, record)?;
    activate_package(app, dir, dir, &record.id, &record.permissions, package)
}

fn activate_package(
    app: &AppHandle,
    dir: &Path,
    library_dir: &Path,
    id: &str,
    permissions: &[String],
    package: PackageManifest,
) -> Result<(), String> {
    if package.name != id
        || package
            .permissions
            .iter()
            .any(|permission| !permissions.contains(permission))
    {
        return Err("invalid_archive".into());
    }
    let local = library_dir != dir;
    let restricted = !local && !trust::official(id);
    if restricted && (!permissions.is_empty() || !package.process.is_empty() || !process::sandbox_supported()) {
        return Err("sandbox_unavailable".into());
    }
    let commands = package.commands;
    let events = package.events.clone();
    let tray = package.tray;
    ensure_host(app);
    let root = dir.parent().ok_or_else(|| "load".to_string())?;
    static NEXT_GENERATION: AtomicU64 = AtomicU64::new(1);
    let generation = NEXT_GENERATION.fetch_add(1, Ordering::Relaxed);
    let link = Arc::new(PluginLink {
        restricted,
        local,
        app: app.clone(),
        id: id.to_string(),
        permissions: permissions.to_vec(),
        events: events.clone(),
        file_types: package.file_types,
        generation,
    });
    let worker = process::Worker::start(link, root, &library_dir.join(&package.main), local, package.library_hash.as_deref())?;
    let host = app.try_state::<PluginHost>().ok_or("load")?;
    let loaded = LoadedPlugin { generation, id: id.to_string(), commands, events, tray, worker };
    // Publish only after the new process acknowledges startup.
    let mut plugins = host.plugins.lock().unwrap_or_else(|error| error.into_inner());
    if !loaded.worker.peer.connected() {
        return Err("load".into());
    }
    let previous = plugins.iter().position(|item| item.id == id)
        .map(|index| plugins.swap_remove(index));
    plugins.push(loaded);
    drop(plugins);
    drop(previous);
    Ok(())
}

unsafe fn plugin_symbols(
    library: &libloading::Library,
) -> Result<(StartFn, CallFn, FreeFn, Option<StopFn>), String> {
    unsafe {
        let start = library
            .get::<StartFn>(b"pixo_plugin_start\0")
            .map_err(|_| "load".to_string())
            .map(|symbol| *symbol)?;
        let call = library
            .get::<CallFn>(b"pixo_plugin_call\0")
            .map_err(|_| "load".to_string())
            .map(|symbol| *symbol)?;
        let free = library
            .get::<FreeFn>(b"pixo_plugin_free\0")
            .map_err(|_| "load".to_string())
            .map(|symbol| *symbol)?;
        let stop = library
            .get::<StopFn>(b"pixo_plugin_stop\0")
            .ok()
            .map(|symbol| *symbol);
        Ok((start, call, free, stop))
    }
}

fn release_library_path(slot: &Path) {
    if let Some(dir) = slot.parent() {
        discard_tree(dir);
    }
}

fn stage_private_library(root: &Path, id: &str, source: &Path) -> Result<PathBuf, String> {
    let meta = fs::symlink_metadata(source).map_err(|_| "load".to_string())?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err("load".into());
    }
    let name = source
        .file_name()
        .and_then(|item| item.to_str())
        .filter(|item| valid_file_name(item))
        .ok_or("load")?;
    let seq = LIBRARY_SEQ.fetch_add(1, Ordering::Relaxed);
    let slot = runtime_slot(root, id, seq)?;
    let dest = slot.join(private_library_name(name, seq));
    if fs::copy(source, &dest).is_err() {
        discard_tree(&slot);
        return Err("load".into());
    }
    Ok(dest)
}

fn private_library_name(original: &str, seq: u64) -> String {
    match original.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && !ext.is_empty() && !ext.contains('.') => {
            format!("{stem}-{seq:x}.{ext}")
        }
        _ => format!("{original}-{seq:x}"),
    }
}

fn runtime_slot(root: &Path, id: &str, seq: u64) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err("load".into());
    }
    let runtime = root.join(RUNTIME_DIR);
    ensure_plain_dir(&runtime)?;
    let plugin = runtime.join(id);
    ensure_plain_dir(&plugin)?;
    let slot = plugin.join(format!("{seq:x}"));
    ensure_plain_dir(&slot)?;
    Ok(slot)
}

fn ensure_plain_dir(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() || !meta.is_dir() => Err("load".into()),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            fs::create_dir(path).map_err(|_| "load".to_string())
        }
        Err(_) => Err("load".into()),
    }
}

fn sweep_runtime_slots(root: &Path, id: &str, keep: &Path) {
    if !valid_id(id) {
        return;
    }
    let Ok(entries) = fs::read_dir(root.join(RUNTIME_DIR).join(id)) else {
        return;
    };
    for entry in entries.flatten() {
        if entry.path() == keep {
            continue;
        }
        discard_tree(&entry.path());
    }
}

fn worker_running(app: &AppHandle, id: &str) -> bool {
    app.try_state::<PluginHost>().is_some_and(|host| {
        host.plugins.lock().unwrap_or_else(|e| e.into_inner()).iter()
            .any(|plugin| plugin.id == id && plugin.worker.peer.connected())
    })
}

fn unload_idle(app: &AppHandle, id: &str) -> Result<(), String> {
    if let Some(host) = app.try_state::<PluginHost>() {
        let plugins = host.plugins.lock().unwrap_or_else(|error| error.into_inner());
        if let Some(plugin) = plugins.iter().find(|plugin| plugin.id == id) {
            if !plugin.worker.peer.retire_if_idle() {
                return Err("busy".into());
            }
        }
    }
    unload(app, id);
    Ok(())
}

fn unload(app: &AppHandle, id: &str) {
    let Some(host) = app.try_state::<PluginHost>() else {
        return;
    };
    let mut plugins = host.plugins.lock().unwrap_or_else(|error| error.into_inner());
    let previous = plugins.iter().position(|item| item.id == id)
        .map(|index| plugins.swap_remove(index));
    drop(plugins);
    drop(previous);
}

fn workspace_ui(id: &str) -> Option<std::path::PathBuf> {
    if !workspace::enabled() || !valid_id(id) {
        return None;
    }
    let path = crate::plugin_runtime::source()
        .join(id)
        .join("target/ui")
        .join(browser_file(&workspace_manifest(id)?).ok()?);
    let canonical = path.canonicalize().ok()?;
    let root = crate::plugin_runtime::source()
        .join(id)
        .canonicalize()
        .ok()?;
    canonical.starts_with(&root).then_some(canonical)
}

fn read_ui(app: &AppHandle, id: &str, isolated: bool) -> Result<Option<String>, String> {
    if let Some(text) = workspace::ui(app, id) {
        if isolated { return Err("approval_changed".into()); }
        return Ok(Some(text));
    }
    let root = plugins_root(app)?;
    let Some(record) = read_records(&root)?.into_iter().find(|r| r.id == id && r.ready) else {
        return Ok(None);
    };
    if isolated == trust::official(id) { return Err("approval_changed".into()); }
    if !worker_running(app,id) { return Ok(None); }
    let (_, ui) = trust::installed(&root.join(id), &record)?;
    Ok(Some(ui))
}

fn read_manifest(dir: &Path) -> Result<serde_json::Value, String> {
    let text =
        fs::read_to_string(dir.join("plugin.json")).map_err(|_| "invalid_archive".to_string())?;
    serde_json::from_str(&text).map_err(|_| "invalid_archive".to_string())
}

struct PackageManifest {
    library_hash: Option<String>,
    name: String,
    version: String,
    display_zh: String,
    display_en: String,
    description_zh: String,
    description_en: String,
    permissions: Vec<String>,
    process: Vec<String>,
    commands: Vec<String>,
    events: Vec<String>,
    tray: Vec<String>,
    file_types: Vec<FileType>,
    main: String,
    browser: String,
    route: String,
    group: String,
    icon: String,
    category_id: String,
    category_zh: String,
    category_en: String,
}

fn read_package(manifest: &serde_json::Value, host_os: &str) -> Result<PackageManifest, String> {
    if manifest
        .get("manifestVersion")
        .and_then(|value| value.as_u64())
        != Some(1)
    {
        return Err("invalid_archive".into());
    }
    let name = required_str(manifest, "name").map_err(|_| "invalid_archive".to_string())?;
    if !valid_id(&name) {
        return Err("invalid_archive".into());
    }
    let version = required_str(manifest, "version").map_err(|_| "invalid_archive".to_string())?;
    if version.chars().count() > 32 {
        return Err("invalid_archive".into());
    }
    compatible_engine(manifest.get("engines")).map_err(|_| "invalid_archive".to_string())?;
    let activation = manifest
        .get("activationEvents")
        .and_then(|value| value.as_array())
        .ok_or("invalid_archive")?;
    if activation.len() != 1 || activation[0].as_str() != Some("onStartupFinished") {
        return Err("invalid_archive".into());
    }
    let platforms = manifest
        .get("platforms")
        .and_then(|value| value.as_array())
        .ok_or("invalid_archive")?;
    if !platforms
        .iter()
        .any(|value| value.as_str() == Some(host_os))
    {
        return Err("invalid_archive".into());
    }
    let permissions = known_list(manifest, "permissions")?;
    let process = string_items(
        manifest
            .get("process")
            .and_then(|value| value.as_array())
            .ok_or("invalid_archive")?,
    )?;
    if process.iter().any(|item| !valid_process(item)) || !unique(&process) {
        return Err("invalid_archive".into());
    }
    let contributes = manifest.get("contributes").ok_or("invalid_archive")?;
    let views = contributes
        .get("views")
        .and_then(|value| value.as_array())
        .ok_or("invalid_archive")?;
    if views.len() != 1 {
        return Err("invalid_archive".into());
    }
    let view_id = views[0]
        .get("id")
        .and_then(|value| value.as_str())
        .ok_or("invalid_archive")?;
    let group = views[0]
        .get("group")
        .and_then(|value| value.as_str())
        .ok_or("invalid_archive")?;
    if view_id != name || (group != "more" && group != "common") {
        return Err("invalid_archive".into());
    }
    let icon = view_icon_name(&views[0])?;
    let category = view_category(&views[0])?;
    let commands = contribution_commands(contributes, &name)?;
    let events = contribution_events(contributes, &name)?;
    let tray = contribution_menus(contributes, &commands)?;
    contribution_search(contributes, &commands)?;
    let file_types = read_file_types(manifest)?;
    Ok(PackageManifest {
        library_hash: None,
        display_zh: localized(manifest, "displayName", "zh-CN")
            .map_err(|_| "invalid_archive".to_string())?,
        display_en: localized(manifest, "displayName", "en")
            .map_err(|_| "invalid_archive".to_string())?,
        description_zh: localized(manifest, "description", "zh-CN")
            .map_err(|_| "invalid_archive".to_string())?,
        description_en: localized(manifest, "description", "en")
            .map_err(|_| "invalid_archive".to_string())?,
        main: native_library(manifest, host_os)?,
        browser: browser_file(manifest)?,
        route: format!("/{name}"),
        group: group.to_string(),
        icon,
        category_id: category.id,
        category_zh: category.zh,
        category_en: category.en,
        name,
        version,
        permissions,
        process,
        commands,
        events,
        tray,
        file_types,
    })
}

fn read_file_types(manifest: &serde_json::Value) -> Result<Vec<FileType>, String> {
    let Some(value) = manifest.get("fileTypes") else {
        return Ok(Vec::new());
    };
    let items = value.as_array().ok_or("invalid_archive")?;
    if items.len() > 8 {
        return Err("invalid_archive".into());
    }
    let mut types = Vec::new();
    for item in items {
        let name = item
            .get("name")
            .and_then(|value| value.as_str())
            .map(str::trim)
            .filter(|name| !name.is_empty() && name.chars().count() <= 40)
            .ok_or("invalid_archive")?;
        let extensions = item
            .get("extensions")
            .and_then(|value| value.as_array())
            .ok_or("invalid_archive")?;
        if extensions.is_empty() || extensions.len() > 16 {
            return Err("invalid_archive".into());
        }
        let mut parsed = Vec::new();
        for extension in extensions {
            let extension = extension
                .as_str()
                .map(str::trim)
                .filter(|value| valid_extension(value))
                .ok_or("invalid_archive")?
                .to_ascii_lowercase();
            if parsed.iter().any(|item| item == &extension) {
                return Err("invalid_archive".into());
            }
            parsed.push(extension);
        }
        types.push(FileType {
            name: name.to_string(),
            extensions: parsed,
        });
    }
    Ok(types)
}

fn valid_extension(value: &str) -> bool {
    let len = value.len();
    (1..=16).contains(&len) && value.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

fn compatible_engine(engines: Option<&serde_json::Value>) -> Result<(), String> {
    let Some(pixo) = engines.and_then(|value| value.get("pixo")) else {
        return Err("invalid_catalog".into());
    };
    let matches = match pixo {
        serde_json::Value::Number(number) => number.as_u64() == Some(u64::from(API_VERSION)),
        serde_json::Value::String(text) => engine_range(text),
        _ => false,
    };
    if matches {
        Ok(())
    } else {
        Err("incompatible".into())
    }
}

fn engine_range(text: &str) -> bool {
    let text = text.trim().trim_start_matches(['^', '~']);
    let Some(major) = text.split('.').next() else {
        return false;
    };
    major == API_VERSION.to_string()
        && !text.is_empty()
        && text.chars().all(|ch| ch.is_ascii_digit() || ch == '.')
}

fn known_list(manifest: &serde_json::Value, key: &str) -> Result<Vec<String>, String> {
    let items = manifest
        .get(key)
        .and_then(|value| value.as_array())
        .ok_or("invalid_archive")?;
    let values = string_items(items)?;
    if !unique(&values)
        || values
            .iter()
            .any(|value| !PERMISSIONS.contains(&value.as_str()))
    {
        return Err("invalid_archive".into());
    }
    Ok(values)
}

fn string_items(items: &[serde_json::Value]) -> Result<Vec<String>, String> {
    items
        .iter()
        .map(|item| {
            item.as_str()
                .map(str::to_string)
                .ok_or_else(|| "invalid_archive".to_string())
        })
        .collect()
}

fn unique(items: &[String]) -> bool {
    let mut seen = Vec::new();
    for item in items {
        if seen.iter().any(|existing| *existing == item) {
            return false;
        }
        seen.push(item);
    }
    true
}

fn subset(requested: &[String], granted: &[String]) -> bool {
    requested
        .iter()
        .all(|item| granted.iter().any(|grant| grant == item))
}

fn same_members(left: &[String], right: &[String]) -> bool {
    subset(left, right) && subset(right, left)
}

fn contribution_commands(
    contributes: &serde_json::Value,
    name: &str,
) -> Result<Vec<String>, String> {
    let Some(items) = contributes
        .get("commands")
        .and_then(|value| value.as_array())
    else {
        return Err("invalid_archive".into());
    };
    let mut commands = Vec::new();
    for item in items {
        let command = item
            .get("command")
            .and_then(|value| value.as_str())
            .ok_or("invalid_archive")?;
        let title = item
            .get("title")
            .and_then(|value| value.as_str())
            .unwrap_or("")
            .trim();
        if title.is_empty()
            || title.chars().count() > 80
            || !valid_invocation(name, command)
            || commands.iter().any(|existing| existing == command)
        {
            return Err("invalid_archive".into());
        }
        commands.push(command.to_string());
    }
    Ok(commands)
}

fn contribution_events(contributes: &serde_json::Value, name: &str) -> Result<Vec<String>, String> {
    let Some(items) = contributes.get("events").and_then(|value| value.as_array()) else {
        return Ok(Vec::new());
    };
    let mut events = Vec::new();
    for item in items {
        let event = item.as_str().ok_or("invalid_archive")?;
        let Some((prefix, local)) = event.split_once('.') else {
            return Err("invalid_archive".into());
        };
        if prefix != name
            || !valid_command(local)
            || events.iter().any(|existing| existing == local)
        {
            return Err("invalid_archive".into());
        }
        events.push(local.to_string());
    }
    Ok(events)
}

fn contribution_menus(
    contributes: &serde_json::Value,
    commands: &[String],
) -> Result<Vec<String>, String> {
    let Some(tray) = contributes
        .get("menus")
        .and_then(|value| value.get("tray"))
        .and_then(|value| value.as_array())
    else {
        return Ok(Vec::new());
    };
    let mut listed = Vec::new();
    for item in tray {
        let command = item
            .get("command")
            .and_then(|value| value.as_str())
            .ok_or("invalid_archive")?;
        if !commands.iter().any(|existing| existing == command)
            || listed.iter().any(|existing| existing == command)
        {
            return Err("invalid_archive".into());
        }
        if let Some(when) = item.get("when") {
            let when = when.as_str().ok_or("invalid_archive")?;
            if when.trim().is_empty() || when.chars().count() > 80 {
                return Err("invalid_archive".into());
            }
        }
        listed.push(command.to_string());
    }
    Ok(listed)
}

fn contribution_search(
    contributes: &serde_json::Value,
    commands: &[String],
) -> Result<String, String> {
    let Some(search) = contributes.get("search") else {
        return Ok(String::new());
    };
    let command = search
        .get("command")
        .and_then(|value| value.as_str())
        .ok_or("invalid_archive")?;
    if !commands.iter().any(|existing| existing == command) {
        return Err("invalid_archive".into());
    }
    Ok(command.to_string())
}

fn native_library(manifest: &serde_json::Value, host_os: &str) -> Result<String, String> {
    let main = manifest.get("main").ok_or("invalid_archive")?;
    let name = match main {
        serde_json::Value::String(text) => text.clone(),
        serde_json::Value::Object(_) => {
            required_str(main, host_os).map_err(|_| "invalid_archive".to_string())?
        }
        _ => return Err("invalid_archive".into()),
    };
    let suffix = match host_os {
        "macos" => ".dylib",
        "linux" => ".so",
        "windows" => ".dll",
        _ => return Err("invalid_archive".into()),
    };
    if !valid_file_name(&name) || !name.ends_with(suffix) {
        return Err("invalid_archive".into());
    }
    Ok(name)
}

fn browser_file(manifest: &serde_json::Value) -> Result<String, String> {
    let name = required_str(manifest, "browser").map_err(|_| "invalid_archive".to_string())?;
    if !valid_file_name(&name) || !name.ends_with(".js") {
        return Err("invalid_archive".into());
    }
    Ok(name)
}

fn error_value(code: &str) -> serde_json::Value {
    serde_json::json!({ "code": code })
}

unsafe extern "C" fn host_emit(
    user: *mut c_void,
    event: *const c_char,
    payload: *const c_char,
) -> i32 {
    if user.is_null() || event.is_null() {
        return 1;
    }
    let link = unsafe { &*(user as *const PluginLink) };
    let Ok(event) = unsafe { CStr::from_ptr(event) }.to_str() else {
        return 1;
    };
    if !link.events.iter().any(|name| name == event) {
        return 1;
    }
    let payload = if payload.is_null() {
        serde_json::Value::Null
    } else {
        let Ok(text) = unsafe { CStr::from_ptr(payload) }.to_str() else {
            return 1;
        };
        serde_json::from_str(text).unwrap_or(serde_json::Value::Null)
    };
    if emit_plugin_event(&link.app, &link.id, event, payload).is_ok() {
        0
    } else {
        1
    }
}

unsafe extern "C" fn host_data_dir(user: *mut c_void, buf: *mut u8, len: usize) -> isize {
    if user.is_null() {
        return -1;
    }
    let link = unsafe { &*(user as *const PluginLink) };
    if !link
        .permissions
        .iter()
        .any(|permission| permission == "path:appdata")
    {
        return -1;
    }
    let Ok(root) = link.app.path().app_data_dir() else {
        return -1;
    };
    let Ok(path) = data::resolve(&root, &link.id) else {
        return -1;
    };
    let bytes = path
        .to_string_lossy()
        .into_owned()
        .into_bytes();
    if buf.is_null() || len < bytes.len() {
        return bytes.len() as isize;
    }
    unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), buf, bytes.len()) };
    bytes.len() as isize
}

unsafe extern "C" fn host_free(ptr: *mut c_char) {
    if !ptr.is_null() {
        unsafe { drop(CString::from_raw(ptr)) };
    }
}

unsafe extern "C" fn host_op(
    user: *mut c_void,
    op: *const c_char,
    payload: *const c_char,
    out: *mut *mut c_char,
) -> i32 {
    if user.is_null() || op.is_null() || out.is_null() {
        return 1;
    }
    unsafe { *out = std::ptr::null_mut() };
    let link = unsafe { &*(user as *const PluginLink) };
    let Ok(op) = unsafe { CStr::from_ptr(op) }.to_str() else {
        return 1;
    };
    let Ok(payload) = read_payload(payload) else {
        return 1;
    };
    if op == "app:show" {
        return match show_plugin(&link.app, &link.id, &payload) {
            Ok(value) => write_out(out, &value),
            Err(code) => code,
        };
    }
    if op == "app:dependents" {
        if !link.local && link.id != "ssh" { return 1; }
        let Some(host_id) = payload
            .get("hostId")
            .and_then(|value| value.as_i64())
            .filter(|id| *id >= 0)
        else {
            return 1;
        };
        return match dependent_names(&link.app, &link.id, host_id) {
            Ok(names) => write_out(
                out,
                &serde_json::Value::Array(
                    names.into_iter().map(serde_json::Value::String).collect(),
                ),
            ),
            Err(()) => 1,
        };
    }
    if op == "plugin:call" {
        let id = payload
            .get("id")
            .and_then(|value| value.as_str())
            .unwrap_or("");
        let command = payload
            .get("command")
            .and_then(|value| value.as_str())
            .unwrap_or("");
        if !valid_id(id) || !valid_invocation(id, command) {
            return 1;
        }
        if !link.local && !(link.id == "docker" && id == "ssh" &&
            matches!(command, "ssh.status" | "ssh.socket_op" | "ssh.hostkey_decide" | "ssh.answer")) {
            return 1;
        }
        let inner = payload
            .get("payload")
            .cloned()
            .unwrap_or(serde_json::json!({}));
        let Ok(body) = serde_json::to_string(&inner) else {
            return 1;
        };
        if body.len() > MAX_BYTES {
            return 1;
        }
        return match dispatch_loaded(&link.app, id, command, &body, Some((&inner, Some(link.generation))), Duration::from_secs(300)) {
            Ok(value) => write_out(out, &value),
            Err(error) => {
                let _ = write_out(out, &error);
                1
            }
        };
    }
    let needed = match op {
        "dialog:take-grant" | "dialog:release-grant" => "dialog:allow-open",
        _ => op,
    };
    let allowed = PERMISSIONS.contains(&needed)
        && link
            .permissions
            .iter()
            .any(|permission| permission == needed);
    if !allowed {
        return 2;
    }
    let result = match op {
        "dialog:allow-open" => pick_path(&link.app, &payload, &link.file_types),
        "dialog:take-grant" => crate::window_drop::take_grant(&payload),
        "dialog:release-grant" => crate::window_drop::release_grant(&payload),
        "opener:allow-open-url" => open_link(&link.app, &payload),
        "opener:allow-reveal-item-in-dir" => reveal_plugin_path(&link.app, &link.id, &payload),
        _ => return 3,
    };
    match result {
        Ok(value) => write_out(out, &value),
        Err(code) => code,
    }
}

fn read_payload(payload: *const c_char) -> Result<serde_json::Value, ()> {
    if payload.is_null() {
        return Ok(serde_json::json!({}));
    }
    let text = unsafe { CStr::from_ptr(payload) }
        .to_str()
        .map_err(|_| ())?;
    if text.is_empty() || text == "null" {
        return Ok(serde_json::json!({}));
    }
    serde_json::from_str(text).map_err(|_| ())
}

fn write_out(out: *mut *mut c_char, value: &serde_json::Value) -> i32 {
    let Ok(text) = serde_json::to_string(value) else {
        return 1;
    };
    let Ok(text) = CString::new(text) else {
        return 1;
    };
    unsafe { *out = text.into_raw() };
    0
}

thread_local! {
    static DEPENDENT_DEPTH: Cell<u32> = const { Cell::new(0) };
}

fn dependent_names(app: &AppHandle, caller: &str, host_id: i64) -> Result<Vec<String>, ()> {
    let nested = DEPENDENT_DEPTH.with(|depth| {
        if depth.get() > 0 {
            true
        } else {
            depth.set(1);
            false
        }
    });
    if nested {
        return Ok(Vec::new());
    }
    struct Reset;
    impl Drop for Reset {
        fn drop(&mut self) {
            DEPENDENT_DEPTH.with(|depth| depth.set(0));
        }
    }
    let _reset = Reset;
    let Some(host) = app.try_state::<PluginHost>() else {
        return Ok(Vec::new());
    };
    let probes = {
        let guard = host
            .plugins
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let mut probes = Vec::new();
        for plugin in guard.iter() {
            if plugin.id == caller {
                continue;
            }
            let command = format!("{}.dependents", plugin.id);
            if !plugin.commands.iter().any(|name| name == &command) {
                continue;
            }
            probes.push((command, plugin.worker.peer.clone()));
        }
        probes
    };
    let body = serde_json::to_string(&serde_json::json!({ "hostId": host_id })).map_err(|_| ())?;
    let mut names = Vec::new();
    for (command, peer) in probes {
        let value = peer.call(&command, &body).map_err(|_| ())?;
        if !value.is_array() {
            return Err(());
        }
        push_names(&mut names, &value);
    }
    Ok(names)
}

fn push_names(names: &mut Vec<String>, value: &serde_json::Value) {
    let Some(items) = value.as_array() else {
        return;
    };
    for item in items {
        let Some(name) = item
            .as_str()
            .map(str::trim)
            .filter(|name| !name.is_empty() && name.chars().count() <= 80)
        else {
            continue;
        };
        if names.iter().any(|existing| existing == name) {
            continue;
        }
        names.push(name.to_string());
        if names.len() == 12 {
            break;
        }
    }
}

unsafe extern "C" fn host_stream(
    user: *mut c_void,
    id: u64,
    kind: u8,
    data: *const u8,
    len: usize,
) -> i32 {
    if user.is_null() || len > MAX_BYTES || (data.is_null() && len > 0) {
        return 1;
    }
    let bytes = if len == 0 {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(data, len) }
    };
    let link = unsafe { &*(user as *const PluginLink) };
    streams::send(link.generation, id, kind, bytes)
}

fn pick_path(
    app: &AppHandle,
    payload: &serde_json::Value,
    file_types: &[FileType],
) -> Result<serde_json::Value, i32> {
    let title = payload
        .get("title")
        .and_then(|value| value.as_str())
        .unwrap_or("");
    if title.chars().count() > 80 {
        return Err(1);
    }
    let directory = payload
        .get("directory")
        .and_then(|value| value.as_bool())
        .unwrap_or(false);
    let multiple = payload
        .get("multiple")
        .and_then(|value| value.as_bool())
        .unwrap_or(false);
    let save = payload
        .get("save")
        .and_then(|value| value.as_bool())
        .unwrap_or(false);
    let mut dialog = app.dialog().file();
    // Parent the panel to the main window so it opens on the same screen.
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&window);
    }
    let dialog = if title.is_empty() {
        dialog
    } else {
        dialog.set_title(title)
    };
    if save {
        let file_name = payload
            .get("fileName")
            .and_then(|value| value.as_str())
            .unwrap_or("export.json");
        if file_name.is_empty()
            || file_name.len() > 80
            || file_name.contains('/')
            || file_name.contains('\\')
        {
            return Err(1);
        }
        let dialog = with_file_filters(dialog.set_file_name(file_name), file_types, true);
        return match dialog.blocking_save_file() {
            None => Ok(serde_json::json!({ "path": null })),
            Some(path) => {
                let path = path.into_path().map_err(|_| 1)?;
                Ok(serde_json::json!({ "path": path.to_string_lossy() }))
            }
        };
    }
    let dialog = if directory {
        dialog
    } else {
        with_file_filters(dialog, file_types, false)
    };
    if multiple && !directory {
        return match dialog.blocking_pick_files() {
            None => Ok(serde_json::json!({ "paths": [] })),
            Some(paths) => {
                let mut names = Vec::new();
                for path in paths {
                    names.push(serde_json::Value::String(
                        path.into_path()
                            .map_err(|_| 1)?
                            .to_string_lossy()
                            .into_owned(),
                    ));
                }
                Ok(serde_json::json!({ "paths": names }))
            }
        };
    }
    let picked = if directory {
        dialog.blocking_pick_folder()
    } else {
        dialog.blocking_pick_file()
    };
    match picked {
        None => Ok(serde_json::json!({ "path": null })),
        Some(path) => {
            let path = path.into_path().map_err(|_| 1)?;
            Ok(serde_json::json!({ "path": path.to_string_lossy() }))
        }
    }
}

fn with_file_filters<R: tauri::Runtime>(
    mut dialog: tauri_plugin_dialog::FileDialogBuilder<R>,
    file_types: &[FileType],
    save: bool,
) -> tauri_plugin_dialog::FileDialogBuilder<R> {
    if file_types.is_empty() {
        if save {
            dialog = dialog.add_filter("JSON", &["json"]);
        }
        return dialog;
    }
    for item in file_types {
        let extensions: Vec<&str> = item.extensions.iter().map(String::as_str).collect();
        dialog = dialog.add_filter(&item.name, &extensions);
    }
    dialog
}

fn open_link(app: &AppHandle, payload: &serde_json::Value) -> Result<serde_json::Value, i32> {
    let url = payload
        .get("url")
        .and_then(|value| value.as_str())
        .ok_or(1)?;
    if !openable_url(url) {
        return Err(1);
    }
    app.opener().open_url(url, None::<&str>).map_err(|_| 1)?;
    Ok(serde_json::json!({}))
}

fn reveal_plugin_path(
    app: &AppHandle,
    id: &str,
    payload: &serde_json::Value,
) -> Result<serde_json::Value, i32> {
    let raw = payload
        .get("path")
        .and_then(|value| value.as_str())
        .ok_or(1)?;
    let root = data::resolve(&app.path().app_data_dir().map_err(|_| 1)?, id).map_err(|_| 1)?;
    let path = revealable(&root, raw).ok_or(1)?;
    app.opener().reveal_item_in_dir(&path).map_err(|_| 1)?;
    Ok(serde_json::json!({}))
}

fn openable_url(url: &str) -> bool {
    if url.len() > 2048
        || url
            .chars()
            .any(|item| item.is_whitespace() || item.is_control())
    {
        return false;
    }
    let Some((scheme, rest)) = url.split_once("://") else {
        return false;
    };
    (scheme == "http" || scheme == "https") && !rest.is_empty()
}

fn revealable(root: &Path, raw: &str) -> Option<PathBuf> {
    if raw.is_empty() || raw.len() > 4096 {
        return None;
    }
    let root = root.canonicalize().ok()?;
    let path = PathBuf::from(raw).canonicalize().ok()?;
    path.starts_with(&root).then_some(path)
}

fn archive_matches(root: &Path, record: &InstalledRecord) -> bool {
    let path = root.join(&record.id).join("package.tar.gz");
    let Ok(bytes) = fs::read(&path) else {
        return false;
    };
    hex_sha256(&bytes) == record.sha256
}

fn view_record(
    root: &Path,
    record: &InstalledRecord,
    language: &str,
    local: Option<&serde_json::Value>,
) -> InstalledView {
    let installed = if local.is_none() {
        read_manifest(&root.join(&record.id)).ok()
    } else {
        None
    };
    let manifest = local.or(installed.as_ref());
    let zh = language.to_ascii_lowercase().starts_with("zh");
    let (icon, category_id, category) = presented(manifest, record, zh);
    let commands = manifest.and_then(|m| contribution_commands(&m["contributes"], &record.id).ok()).unwrap_or_default();
    let capability = |key: &str, default: &str| {
        let value = &manifest?["capabilities"][key];
        if value == false { return None }
        let name = value.as_str().map(str::to_owned).unwrap_or_else(|| format!("{}.{}", record.id, default));
        commands.iter().find(|cmd| **cmd == name).cloned()
    };
    InstalledView {
        isolated: local.is_none() && !trust::official(&record.id),
        id: record.id.clone(),
        version: record.version.clone(),
        order: record.order,
        name: if zh {
            record.name_zh.clone()
        } else {
            record.name_en.clone()
        },
        description: if zh {
            record.description_zh.clone()
        } else {
            record.description_en.clone()
        },
        permissions: record.permissions.clone(),
        process: record.process.clone(),
        route: record.route.clone(),
        nav_group: view_group(manifest, record),
        icon,
        category_id,
        category,
        ui_path: root
            .join(&record.id)
            .join(if record.browser.is_empty() {
                "ui.js"
            } else {
                &record.browser
            })
            .to_string_lossy()
            .into_owned(),
        ready: record.ready,
        search_command: view_search(manifest, record),
        status_command: capability("status", "status"),
        toggle_command: capability("toggle", "set_enabled"),
        enabled_event: manifest.and_then(|m| {
            contribution_events(&m["contributes"], &record.id).ok()?.into_iter()
                .find(|event| event == "enabled" && m["capabilities"]["toggle"] != false)
                .map(|event| format!("{}://{event}", record.id))
        }),
        workspace: false,
        workspace_revision: 0,
    }
}

fn view_search(manifest: Option<&serde_json::Value>, record: &InstalledRecord) -> String {
    manifest
        .and_then(|manifest| {
            manifest
                .get("contributes")?
                .get("search")?
                .get("command")?
                .as_str()
        })
        .filter(|command| command.starts_with(&format!("{}.", record.id)))
        .unwrap_or("")
        .to_string()
}

fn view_group(manifest: Option<&serde_json::Value>, record: &InstalledRecord) -> String {
    manifest
        .and_then(|manifest| {
            manifest
                .get("contributes")?
                .get("views")?
                .as_array()?
                .first()?
                .get("group")?
                .as_str()
        })
        .filter(|group| *group == "common" || *group == "more")
        .map(str::to_string)
        .unwrap_or_else(|| record.nav_group.clone())
}

fn presented(manifest: Option<&serde_json::Value>, record: &InstalledRecord, zh: bool) -> (String, String, String) {
    let fallback = ViewCategory {
        id: record.category_id.clone(),
        zh: record.category_zh.clone(),
        en: record.category_en.clone(),
    };
    let view = manifest
        .and_then(|manifest| {
            manifest
                .get("contributes")?
                .get("views")?
                .as_array()?
                .first()
                .cloned()
        });
    let icon = view
        .as_ref()
        .and_then(|view| stored_icon_value(view))
        .unwrap_or_else(|| record.icon.clone());
    let category = view
        .as_ref()
        .and_then(|view| view_category(view).ok())
        .filter(|category| !category.id.is_empty())
        .unwrap_or(fallback);
    let name = if zh { category.zh } else { category.en };
    (icon, category.id, name)
}

fn workspace_manifest(id: &str) -> Option<serde_json::Value> {
    if !workspace::enabled() || !valid_id(id) {
        return None;
    }
    let path = crate::plugin_runtime::source()
        .join(id)
        .join("plugin.json");
    let canonical = path.canonicalize().ok()?;
    let root = crate::plugin_runtime::source()
        .join(id)
        .canonicalize()
        .ok()?;
    if !canonical.starts_with(&root) {
        return None;
    }
    read_manifest(&root).ok()
}

fn workspace_manifest_icon(id: &str) -> Option<String> {
    workspace_manifest(id).as_ref().and_then(stored_icon)
}

struct ViewCategory {
    id: String,
    zh: String,
    en: String,
}

fn catalog_category(item: &serde_json::Value, language: &str) -> Result<(String, String), String> {
    let Some(category) = item.get("category") else {
        return Ok((String::new(), String::new()));
    };
    let category = parse_category(category).map_err(|_| "invalid_catalog".to_string())?;
    let zh = language.to_ascii_lowercase().starts_with("zh");
    Ok((category.id, if zh { category.zh } else { category.en }))
}

fn catalog_icon(item: &serde_json::Value) -> Result<String, String> {
    match item.get("icon") {
        None => Ok(String::new()),
        Some(value) => {
            let text = value.as_str().ok_or("invalid_catalog")?;
            if valid_icon(text) {
                Ok(text.to_string())
            } else {
                Err("invalid_catalog".into())
            }
        }
    }
}

fn stored_icon(manifest: &serde_json::Value) -> Option<String> {
    stored_icon_value(
        manifest
            .get("contributes")?
            .get("views")?
            .as_array()?
            .first()?,
    )
}

fn stored_icon_value(view: &serde_json::Value) -> Option<String> {
    let icon = view_icon_name(view).ok()?;
    (!icon.is_empty()).then_some(icon)
}

fn view_category(view: &serde_json::Value) -> Result<ViewCategory, String> {
    match view.get("category") {
        None => Ok(ViewCategory {
            id: String::new(),
            zh: String::new(),
            en: String::new(),
        }),
        Some(category) => parse_category(category).map_err(|_| "invalid_archive".to_string()),
    }
}

fn parse_category(category: &serde_json::Value) -> Result<ViewCategory, ()> {
    let id = category
        .get("id")
        .and_then(|value| value.as_str())
        .ok_or(())?;
    let zh = category
        .get("zh-CN")
        .and_then(|value| value.as_str())
        .unwrap_or("");
    let en = category
        .get("en")
        .and_then(|value| value.as_str())
        .unwrap_or("");
    if !valid_category_id(id) || !valid_category_label(zh) || !valid_category_label(en) {
        return Err(());
    }
    Ok(ViewCategory {
        id: id.to_string(),
        zh: zh.to_string(),
        en: en.to_string(),
    })
}

fn valid_category_id(id: &str) -> bool {
    let mut chars = id.chars();
    match chars.next() {
        Some(first) if first.is_ascii_lowercase() => {}
        _ => return false,
    }
    id.len() <= 32 && chars.all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-')
}

fn valid_category_label(text: &str) -> bool {
    let count = text.chars().count();
    count > 0 && count <= 24 && !text.chars().any(|ch| ch.is_control())
}

fn view_icon_name(view: &serde_json::Value) -> Result<String, String> {
    match view.get("icon") {
        None => Ok(String::new()),
        Some(value) => {
            let text = value.as_str().ok_or("invalid_archive")?;
            if valid_icon(text) {
                Ok(text.to_string())
            } else {
                Err("invalid_archive".into())
            }
        }
    }
}

fn valid_icon(icon: &str) -> bool {
    let Some(suffix) = ["Outlined", "Filled", "TwoTone"]
        .into_iter()
        .find(|suffix| icon.ends_with(suffix))
    else {
        return false;
    };
    !icon.is_empty()
        && icon.len() > suffix.len()
        && icon.len() <= 64
        && icon.is_ascii()
        && icon
            .chars()
            .next()
            .is_some_and(|ch| ch.is_ascii_uppercase())
        && icon.chars().all(|ch| ch.is_ascii_alphanumeric())
}

fn save_record(root: &Path, record: &InstalledRecord) -> Result<(), String> {
    let _records = record_guard();
    let mut records = read_records_file(root)?;
    records.retain(|item| item.id != record.id);
    records.push(record.clone());
    write_records_file(root, &records)
}

fn read_records(root: &Path) -> Result<Vec<InstalledRecord>, String> {
    let _records = record_guard();
    read_records_file(root)
}

fn read_records_file(root: &Path) -> Result<Vec<InstalledRecord>, String> {
    let path = root.join("installed.json");
    // Only a genuinely missing registry means a fresh installation. Never
    // overwrite the previous list after a metadata error or a broken link.
    match fs::symlink_metadata(&path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Ok(meta) if meta.is_file() => {}
        _ => return Err("storage".into()),
    }
    let body = fs::read_to_string(path).map_err(|_| "storage".to_string())?;
    serde_json::from_str(&body).map_err(|_| "storage".to_string())
}

fn write_records_file(root: &Path, records: &[InstalledRecord]) -> Result<(), String> {
    let body = serde_json::to_string_pretty(records).map_err(|_| "storage".to_string())?;
    let temp = root.join(".installed.json.tmp");
    if fs::symlink_metadata(&temp).is_ok() {
        fs::remove_file(&temp).map_err(|_| "storage")?;
    }
    let mut file = fs::File::create_new(&temp).map_err(|_| "storage")?;
    io::Write::write_all(&mut file, body.as_bytes()).map_err(|_| "storage")?;
    file.sync_all().map_err(|_| "storage")?;
    drop(file);
    fs::rename(temp, root.join("installed.json")).map_err(|_| "storage".to_string())
}

fn extract_tar_gz(bytes: &[u8], dest: &Path) -> Result<(), String> {
    fs::write(dest.join("package.tar.gz"), bytes).map_err(|_| "storage".to_string())?;
    let decoder = flate2::read::GzDecoder::new(bytes);
    let mut archive = tar::Archive::new(decoder);
    archive.set_preserve_permissions(false);
    archive.set_preserve_mtime(false);
    archive.set_unpack_xattrs(false);
    let mut total = 0u64;
    let mut count = 0u32;
    for entry in archive
        .entries()
        .map_err(|_| "invalid_archive".to_string())?
    {
        let mut entry = entry.map_err(|_| "invalid_archive".to_string())?;
        count += 1;
        if count > 256 {
            return Err("invalid_archive".into());
        }
        let path = entry
            .path()
            .map_err(|_| "invalid_archive".to_string())?
            .into_owned();
        if path.as_os_str().len() > 4096 || !safe_relative(&path) {
            return Err("invalid_archive".into());
        }
        let kind = entry.header().entry_type();
        if kind == tar::EntryType::Directory {
            place_entry(dest, &path, true)?;
            continue;
        }
        // Links and special files can point outside dest. Plugin packages are regular files only.
        if !matches!(kind, tar::EntryType::Regular | tar::EntryType::Continuous) {
            return Err("invalid_archive".into());
        }
        let target = place_entry(dest, &path, false)?;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map_err(|_| "invalid_archive".to_string())?;
        let remaining = (MAX_BYTES as u64).saturating_sub(total);
        let mut limited = (&mut entry).take(remaining.saturating_add(1));
        let copied =
            io::copy(&mut limited, &mut file).map_err(|_| "invalid_archive".to_string())?;
        if copied > remaining {
            return Err("invalid_archive".into());
        }
        total += copied;
    }
    Ok(())
}

fn place_entry(dest: &Path, rel: &Path, directory: bool) -> Result<PathBuf, String> {
    let mut names = Vec::new();
    for component in rel.components() {
        match component {
            Component::CurDir => {}
            Component::Normal(name) => {
                let name = name
                    .to_str()
                    .filter(|item| {
                        !item.is_empty() && item.len() <= 255 && *item != "package.tar.gz"
                    })
                    .ok_or("invalid_archive")?;
                names.push(name.to_string());
            }
            _ => return Err("invalid_archive".into()),
        }
    }
    if names.is_empty() {
        return Err("invalid_archive".into());
    }
    let mut cursor = dest.to_path_buf();
    if !real_dir(&cursor) {
        return Err("invalid_archive".into());
    }
    let last = names.len() - 1;
    for (index, name) in names.iter().enumerate() {
        cursor.push(name);
        let is_dir = directory || index != last;
        match fs::symlink_metadata(&cursor) {
            Ok(meta) if meta.file_type().is_symlink() => return Err("invalid_archive".into()),
            Ok(meta) if is_dir && meta.is_dir() => {}
            Ok(_) => return Err("invalid_archive".into()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound && is_dir => {
                fs::create_dir(&cursor).map_err(|_| "invalid_archive".to_string())?;
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err("invalid_archive".into()),
        }
    }
    Ok(cursor)
}

fn real_dir(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|meta| !meta.file_type().is_symlink() && meta.is_dir())
}

fn allowed_final_url(url: &str) -> bool {
    if url == CATALOG_URL || url.starts_with(DOWNLOAD_PREFIX) {
        return true;
    }
    let Some(("https", rest)) = url.split_once("://") else {
        return false;
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    // GitHub release files redirect from the download URL to this asset host.
    host == "release-assets.githubusercontent.com" || host == "objects.githubusercontent.com"
}

fn fetch(url: &str, timeout: Duration) -> Result<Vec<u8>, String> {
    fetch_with_progress(url, timeout, |_, _| {})
}

fn fetch_with_progress(
    url: &str,
    timeout: Duration,
    progress: impl FnMut(u64, Option<u64>),
) -> Result<Vec<u8>, String> {
    if url != CATALOG_URL && !url.starts_with(DOWNLOAD_PREFIX) {
        return Err("invalid_url".into());
    }
    let response = ureq::AgentBuilder::new()
        .timeout(timeout)
        .redirects(4)
        .build()
        .get(url)
        .set("User-Agent", "Pixo")
        .set("Accept", "application/octet-stream, application/json")
        .call()
        .map_err(|_| "download".to_string())?;
    let final_url = response.get_url().to_string();
    if !allowed_final_url(&final_url) {
        return Err("invalid_url".into());
    }
    let total = response
        .header("Content-Length")
        .and_then(|value| value.parse::<u64>().ok())
        .filter(|value| *value > 0 && *value <= MAX_BYTES as u64);
    read_download(
        response.into_reader().take(MAX_BYTES as u64 + 1),
        total,
        progress,
    )
}

fn read_download(
    mut reader: impl Read,
    total: Option<u64>,
    mut progress: impl FnMut(u64, Option<u64>),
) -> Result<Vec<u8>, String> {
    progress(0, total);
    let mut body = Vec::new();
    let mut buf = [0u8; 64 * 1024];
    let mut last_emit = 0u64;
    loop {
        let read = reader
            .read(&mut buf)
            .map_err(|_| "download".to_string())?;
        if read == 0 {
            break;
        }
        body.extend_from_slice(&buf[..read]);
        if body.len() > MAX_BYTES {
            return Err("invalid_archive".into());
        }
        let received = body.len() as u64;
        let finished = total.is_some_and(|size| received >= size);
        if received - last_emit >= 64 * 1024 || finished {
            progress(received, total);
            last_emit = received;
        }
    }
    let received = body.len() as u64;
    if received != last_emit {
        progress(received, total);
    }
    Ok(body)
}

fn hex_sha256(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn required_str(value: &serde_json::Value, key: &str) -> Result<String, String> {
    value
        .get(key)
        .and_then(|item| item.as_str())
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
        .ok_or_else(|| "invalid_catalog".to_string())
}

fn string_list(value: &serde_json::Value, key: &str) -> Result<Vec<String>, String> {
    let Some(items) = value.get(key).and_then(|item| item.as_array()) else {
        return Err("invalid_catalog".into());
    };
    items
        .iter()
        .map(|item| {
            item.as_str()
                .map(str::to_string)
                .ok_or_else(|| "invalid_catalog".to_string())
        })
        .collect()
}

fn localized(value: &serde_json::Value, key: &str, language: &str) -> Result<String, String> {
    let field = value.get(key).ok_or("invalid_catalog")?;
    let preferred = if language.to_ascii_lowercase().starts_with("zh") {
        "zh-CN"
    } else {
        "en"
    };
    field
        .get(preferred)
        .and_then(|item| item.as_str())
        .or_else(|| field.get("en").and_then(|item| item.as_str()))
        .map(str::to_string)
        .filter(|text| !text.is_empty())
        .ok_or_else(|| "invalid_catalog".to_string())
}

fn valid_invocation(plugin: &str, command: &str) -> bool {
    let Some((prefix, local)) = command.split_once('.') else {
        return false;
    };
    prefix == plugin && !local.contains('.') && valid_command(local)
}

fn valid_command(name: &str) -> bool {
    let mut chars = name.chars();
    match chars.next() {
        Some(first) if first.is_ascii_lowercase() => {}
        _ => return false,
    }
    name.len() <= 64 && chars.all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '_')
}

fn valid_id(id: &str) -> bool {
    if matches!(id, "clipboard" | "screenshot" | "plugins" | "plugin-data" | "hosts" | "updates" | "logs") {
        return false;
    }
    let mut chars = id.chars();
    match chars.next() {
        Some(first) if first.is_ascii_lowercase() => {}
        _ => return false,
    }
    id.len() <= 32 && chars.all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-')
}

fn valid_sha256(value: &str) -> bool {
    value.len() == 64 && value.chars().all(|ch| ch.is_ascii_hexdigit())
}

fn valid_process(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 32
        && !name.contains('/')
        && !name.contains('\\')
        && name
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == '.')
}

fn valid_file_name(name: &str) -> bool {
    !name.is_empty() && !name.contains('/') && !name.contains('\\') && name != "." && name != ".."
}

fn safe_relative(path: &Path) -> bool {
    let mut depth = 0i32;
    for component in path.components() {
        match component {
            Component::Normal(_) => depth += 1,
            Component::CurDir => {}
            _ => return false,
        }
    }
    depth > 0
}

#[cfg(test)]
fn fixture_id() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    format!("p{}x{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed))
}

#[cfg(test)]
mod tests {
    use super::{DOWNLOAD_PREFIX, accept_archive, parse_catalog};

    fn catalog(id: &str, downloads: serde_json::Value) -> String {
        serde_json::json!({
            "manifestVersion": 1,
            "plugins": [{
                "name": id,
                "version": "1.0.0",
                "engines": {"pixo": "^1.0.0"},
                "platforms": ["macos"],
                "order": 20,
                "displayName": {"zh-CN": "Example", "en": "Example"},
                "description": {"zh-CN": "容器", "en": "Containers"},
                "permissions": ["dialog:allow-open"],
                "process": [id],
                "icon": "CodeOutlined",
                "category": {"id": "containers", "zh-CN": "容器", "en": "Containers"},
                "downloads": downloads
            }]
        })
        .to_string()
    }

    #[test]
    fn removal_requires_an_installed_non_reserved_id() {
        let records = [installed_record("notes", "abc"), installed_record("clipboard", "abc")];
        assert!(super::removal_record(&records, "notes").is_ok());
        assert!(super::removal_record(&records, "ssh").is_err());
        assert!(super::removal_record(&records, "clipboard").is_err());
    }

    #[test]
    fn removing_a_plugin_clears_only_that_directory() {
        let [id, other] = std::array::from_fn(|_| super::fixture_id());
        let root = std::env::temp_dir().join(format!("pixo-plugin-remove-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("plugin-data").join(&id)).unwrap();
        std::fs::write(root.join("plugin-data").join(&id).join("store.db"), b"db").unwrap();
        std::fs::create_dir_all(root.join("plugin-data").join(&other)).unwrap();
        std::fs::write(root.join("plugin-data").join(&other).join("store.db"), b"db").unwrap();
        super::remove_plugin_data(&root, &id).unwrap();
        assert!(!root.join("plugin-data").join(&id).exists());
        assert_eq!(
            std::fs::read(root.join("plugin-data").join(&other).join("store.db")).unwrap(),
            b"db"
        );
        assert!(super::remove_plugin_data(&root, "plugins").is_err());
        assert!(super::remove_direct_child(&root, "..").is_err());
        assert!(super::remove_direct_child(&root, &format!("{id}/../../{id}")).is_err());
        super::remove_plugin_data(&root, &super::fixture_id()).unwrap();
        #[cfg(unix)]
        {
            let outside = root.join("outside");
            std::fs::create_dir_all(&outside).unwrap();
            std::fs::write(outside.join("keep"), b"keep").unwrap();
            std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();
            super::remove_direct_child(&root, "link").unwrap();
            assert_eq!(std::fs::read(outside.join("keep")).unwrap(), b"keep");
            assert!(!root.join("link").exists());
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn debug_ui_stays_inside_the_named_plugin() {
        let id = super::fixture_id();
        assert!(super::workspace_ui(&format!("../{id}")).is_none());
        assert!(super::workspace_ui(&format!("{id}/../../{id}")).is_none());
        assert!(super::workspace_ui(&id.to_uppercase()).is_none());
    }

    #[test]
    fn refresh_drops_the_cached_catalog() {
        super::remember_catalog("zh-CN", Ok(Vec::new()));
        assert!(super::cached_catalog("zh-CN").is_some());
        super::forget_catalog_cache();
        assert!(super::cached_catalog("zh-CN").is_none());
    }

    #[test]
    fn selects_plugin_updates_only_when_the_catalog_version_is_newer() {
        let ids: [_; 4] = std::array::from_fn(|_| super::fixture_id());
        let updates = super::select_plugin_updates(
            &[
                (ids[0].as_str(), "1.0.0"),
                (ids[1].as_str(), "1.2.0"),
                (ids[2].as_str(), "beta"),
                (ids[3].as_str(), "1.0.0"),
            ],
            &[
                (ids[0].as_str(), "1.1.0"),
                (ids[1].as_str(), "1.2.0"),
                (ids[2].as_str(), "1.0.0"),
                (ids[3].as_str(), "1.0"),
            ],
        );
        assert_eq!(updates.len(), 2);
        assert_eq!(updates[0].id, ids[0].as_str());
        assert_eq!(updates[0].current, "1.0.0");
        assert_eq!(updates[0].latest, "1.1.0");
        assert_eq!(updates[1].id, ids[2].as_str());
        assert_eq!(updates[1].latest, "1.0.0");
    }

    #[test]
    fn catalog_url_is_the_plugins_prerelease() {
        assert_eq!(
            super::CATALOG_URL,
            "https://github.com/Denxuan/Pixo/releases/download/plugins/plugins.json"
        );
    }

    #[test]
    fn github_release_asset_host_is_an_allowed_download_target() {
        assert!(super::allowed_final_url(super::CATALOG_URL));
        assert!(super::allowed_final_url(
            "https://github.com/Denxuan/Pixo/releases/download/v1.0.0/plugins.json"
        ));
        assert!(super::allowed_final_url(
            "https://release-assets.githubusercontent.com/github-production-release-asset/1?sig=abc"
        ));
        assert!(super::allowed_final_url(
            "https://objects.githubusercontent.com/github-production-release-asset/1"
        ));
        assert!(!super::allowed_final_url(
            "https://example.com/plugins.json"
        ));
        assert!(!super::allowed_final_url(
            "http://release-assets.githubusercontent.com/x"
        ));
        assert!(!super::allowed_final_url(
            "https://release-assets.githubusercontent.com.evil.com/x"
        ));
    }

    #[test]
    fn catalog_keeps_the_current_architecture_and_rejects_a_foreign_url() {
        let id = super::fixture_id();
        let sha = "ab".repeat(32);
        let arm = format!("{DOWNLOAD_PREFIX}v1/{id}-macos-arm64.tar.gz");
        let intel = format!("{DOWNLOAD_PREFIX}v1/{id}-macos-x64.tar.gz");
        let body = catalog(&id, serde_json::json!({
            "macos-arm64": {"url": arm, "sha256": sha},
            "macos-x64": {"url": intel, "sha256": sha},
        }));
        let entries = parse_catalog(&body, "macos", "aarch64", "zh-CN").unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "Example");
        assert_eq!(entries[0].category_id, "containers");
        assert_eq!(entries[0].category, "容器");
        assert_eq!(entries[0].icon, "CodeOutlined");
        assert_eq!(entries[0].url, arm);
        assert_eq!(
            parse_catalog(&body, "macos", "x86_64", "en").unwrap()[0].url,
            intel
        );
        assert_eq!(
            parse_catalog(&body, "macos", "x86_64", "en").unwrap()[0].category,
            "Containers"
        );
        assert!(
            parse_catalog(&body, "linux", "x86_64", "en")
                .unwrap()
                .is_empty()
        );
        let only_arm = catalog(&id, serde_json::json!({ "macos-arm64": {"url": arm, "sha256": sha} }));
        assert!(
            parse_catalog(&only_arm, "macos", "x86_64", "en")
                .unwrap()
                .is_empty()
        );
        let bad = catalog(&id, serde_json::json!({
            "macos-arm64": {"url": format!("https://example.com/{id}.tar.gz"), "sha256": sha},
        }));
        assert!(parse_catalog(&bad, "macos", "aarch64", "en").is_err());
        let foreign = catalog(&id, serde_json::json!({
            "macos-arm64": {"url": arm, "sha256": sha},
            "linux-amd64": {"url": arm, "sha256": sha},
        }));
        assert!(parse_catalog(&foreign, "macos", "aarch64", "en").is_err());
    }

    #[test]
    fn package_manifest_uses_contribution_points() {
        let id = super::fixture_id();
        let manifest = serde_json::json!({
            "manifestVersion": 1,
            "name": id,
            "displayName": { "zh-CN": "Example", "en": "Example" },
            "description": { "zh-CN": "容器", "en": "Containers" },
            "version": "1.0.0",
            "engines": { "pixo": "^1.0.0" },
            "activationEvents": ["onStartupFinished"],
            "platforms": ["macos"],
            "main": { "macos": format!("lib{id}.dylib") },
            "browser": "ui.js",
            "permissions": ["dialog:allow-open"],
            "process": [id],
            "contributes": {
                "views": [{ "id": id, "group": "more" }],
                "commands": [{ "command": format!("{id}.status"), "title": "Status" }],
                "events": [format!("{id}.enabled")],
                "menus": { "tray": [{ "command": format!("{id}.status") }] }
            }
        });
        let package = super::read_package(&manifest, "macos").unwrap();
        assert_eq!(package.icon, "");
        assert_eq!(package.category_id, "");
        assert_eq!(package.commands, [format!("{id}.status")]);
        assert_eq!(package.events, ["enabled"]);
        assert_eq!(package.tray, [format!("{id}.status")]);
        assert_eq!(package.route, format!("/{id}"));
        assert!(package.file_types.is_empty());
        let mut typed = manifest.clone();
        typed["fileTypes"] = serde_json::json!([{ "name": "Markdown", "extensions": ["md", "markdown"] }]);
        let typed = super::read_package(&typed, "macos").unwrap();
        assert_eq!(typed.file_types[0].name, "Markdown");
        assert_eq!(typed.file_types[0].extensions, ["md", "markdown"]);
        let mut bad_types = manifest.clone();
        bad_types["fileTypes"] = serde_json::json!([{ "name": "Markdown", "extensions": [".md"] }]);
        assert!(super::read_package(&bad_types, "macos").is_err());
        let mut searchable = manifest.clone();
        searchable["contributes"]["commands"] = serde_json::json!([
            { "command": format!("{id}.status"), "title": "Status" },
            { "command": format!("{id}.search"), "title": "Search" }
        ]);
        searchable["contributes"]["search"] = serde_json::json!({ "command": format!("{id}.search") });
        assert!(super::read_package(&searchable, "macos").is_ok());
        searchable["contributes"]["search"] = serde_json::json!({ "command": format!("{id}.missing") });
        assert!(super::read_package(&searchable, "macos").is_err());
        let mut bad = manifest.clone();
        bad["permissions"] = serde_json::json!([format!("{id}.use")]);
        assert!(super::read_package(&bad, "macos").is_err());
        bad = manifest.clone();
        bad["contributes"]["commands"] =
            serde_json::json!([{ "command": "status", "title": "Status" }]);
        assert!(super::read_package(&bad, "macos").is_err());
        bad = manifest.clone();
        bad["contributes"]["views"][0]["icon"] = serde_json::json!("not an icon");
        assert!(super::read_package(&bad, "macos").is_err());
        bad["contributes"]["views"][0]["icon"] = serde_json::json!("CloudServerOutlined");
        assert_eq!(
            super::read_package(&bad, "macos").unwrap().icon,
            "CloudServerOutlined"
        );
        bad["contributes"]["views"][0]["category"] = serde_json::json!("remote");
        assert!(super::read_package(&bad, "macos").is_err());
        bad["contributes"]["views"][0]["category"] =
            serde_json::json!({ "id": "remote", "zh-CN": "远程", "en": "Remote" });
        assert_eq!(
            super::read_package(&bad, "macos").unwrap().category_id,
            "remote"
        );
    }

    #[test]
    fn workspace_icon_stays_inside_the_named_plugin() {
        let id = super::fixture_id();
        assert!(super::workspace_manifest_icon(&format!("../{id}")).is_none());
        assert!(super::workspace_manifest_icon(&format!("{id}/../../{id}")).is_none());
        assert!(super::workspace_manifest_icon(&id.to_uppercase()).is_none());
    }

    #[test]
    fn archive_must_match_the_published_checksum() {
        let bytes = b"plugin";
        let sha = super::hex_sha256(bytes);
        let url = format!("{DOWNLOAD_PREFIX}v1/{}.tar.gz", super::fixture_id());
        assert!(accept_archive(&url, bytes, &sha).is_ok());
        assert_eq!(
            accept_archive(&url, bytes, &"ab".repeat(32)).unwrap_err(),
            "checksum"
        );
        assert_eq!(
            accept_archive("https://example.com/x", bytes, &sha).unwrap_err(),
            "invalid_url"
        );
    }

    #[test]
    fn tray_scan_keeps_a_plugin_menu_and_drops_a_turned_off_one() {
        let id = super::fixture_id();
        let command = format!("{id}.tray");
        let shown = super::menu_from_value(
            &id,
            &command,
            &serde_json::json!({
                "title": "主机",
                "enabled": true,
                "items": [
                    { "id": "4", "title": "build 10.0.0.8" },
                    { "id": "../x", "title": "nope" },
                    { "id": "open", "title": "全部主机" }
                ]
            }),
            0,
        )
        .unwrap();
        assert_eq!(
            shown
                .items
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            ["4", "open"]
        );
        assert!(
            super::menu_from_value(
                &id,
                &command,
                &serde_json::json!({ "enabled": false }),
                1
            )
            .is_none()
        );
        assert_eq!(
            super::split_tray_id(&format!("{id}/tray/4")),
            Some((id.clone(), command, "4".into()))
        );
        assert!(super::split_tray_id(&format!("{id}/tray/../4")).is_none());
    }

    #[test]
    fn opener_urls_stay_on_http_and_reveals_stay_in_the_data_dir() {
        assert!(super::openable_url("https://example.org"));
        assert!(super::openable_url("http://127.0.0.1:8080/path"));
        assert!(!super::openable_url("file:///etc/passwd"));
        assert!(!super::openable_url("https://example.org/a b"));
        let root = std::env::temp_dir().join(format!("pixo-reveal-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("nested")).unwrap();
        std::fs::write(root.join("nested/note.txt"), "ok").unwrap();
        let outside = std::env::temp_dir().join(format!("pixo-reveal-out-{}", std::process::id()));
        std::fs::write(&outside, "no").unwrap();
        assert!(super::revealable(&root, root.join("nested/note.txt").to_str().unwrap()).is_some());
        assert!(super::revealable(&root, outside.to_str().unwrap()).is_none());
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_file(&outside);
    }

    fn gzip_tar(build: impl FnOnce(&mut tar::Builder<Vec<u8>>)) -> Vec<u8> {
        let mut builder = tar::Builder::new(Vec::new());
        build(&mut builder);
        let raw = builder.into_inner().unwrap();
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        std::io::Write::write_all(&mut encoder, &raw).unwrap();
        encoder.finish().unwrap()
    }

    #[test]
    fn runtime_rechecks_legacy_manifest_library_and_ui_against_the_archive() {
        let dir = std::env::temp_dir().join(super::fixture_id());
        std::fs::create_dir(&dir).unwrap();
        let manifest = include_bytes!("../../plugins/notes/plugin.json");
        let package = super::read_package(&serde_json::from_slice(manifest).unwrap(), std::env::consts::OS).unwrap();
        let main = package.main.clone();
        let browser = package.browser.clone();
        let files = [("plugin.json", &manifest[..]), (&main[..], &b"library"[..]), (&browser[..], &b"module"[..])];
        let archive = gzip_tar(|builder| {
            for (path, bytes) in files {
                let mut header = tar::Header::new_gnu();
                header.set_size(bytes.len() as u64);
                header.set_cksum();
                builder.append_data(&mut header, path, bytes).unwrap();
            }
        });
        super::extract_tar_gz(&archive, &dir).unwrap();
        let mut record = super::package_record(package, 0, super::hex_sha256(&archive)).unwrap();
        assert_eq!(super::trust::installed(&dir, &record).unwrap().1, "module");
        for (path, bytes) in files {
            std::fs::write(dir.join(path), b"changed").unwrap();
            assert!(super::trust::installed(&dir, &record).is_err());
            std::fs::write(dir.join(path), bytes).unwrap();
        }
        record.permissions.clear();
        assert!(super::trust::installed(&dir, &record).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn archive_entries_stay_inside_the_plugin_directory() {
        let root = std::env::temp_dir().join(format!("pixo-tar-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let dest = root.join(super::fixture_id());
        std::fs::create_dir_all(&dest).unwrap();
        let plain = gzip_tar(|builder| {
            let mut header = tar::Header::new_gnu();
            let body = b"ui";
            header.set_size(body.len() as u64);
            header.set_cksum();
            builder
                .append_data(&mut header, "ui.js", &body[..])
                .unwrap();
        });
        super::extract_tar_gz(&plain, &dest).unwrap();
        assert_eq!(std::fs::read(dest.join("ui.js")).unwrap(), b"ui");
        assert!(dest.join("package.tar.gz").is_file());

        let slipped = gzip_tar(|builder| {
            let mut header = tar::Header::new_gnu();
            header.set_entry_type(tar::EntryType::Symlink);
            header.set_size(0);
            builder
                .append_link(&mut header, "escape", "../outside")
                .unwrap();
        });
        let linked = dest.join("again");
        std::fs::create_dir_all(&linked).unwrap();
        assert!(super::extract_tar_gz(&slipped, &linked).is_err());
        assert!(std::fs::symlink_metadata(linked.join("escape")).is_err());

        let escaped = gzip_bytes(&finished_tar("../evil.txt", b"no"));
        let nested = dest.join("nested");
        std::fs::create_dir_all(&nested).unwrap();
        assert!(super::extract_tar_gz(&escaped, &nested).is_err());
        assert!(!dest.join("evil.txt").exists());
        assert!(!root.join("evil.txt").exists());

        let replaced = dest.join("checksum");
        std::fs::create_dir_all(&replaced).unwrap();
        let spoof = gzip_bytes(&finished_tar("package.tar.gz", b"replaced"));
        assert!(super::extract_tar_gz(&spoof, &replaced).is_err());
        assert_eq!(
            std::fs::read(replaced.join("package.tar.gz")).unwrap(),
            spoof
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    fn finished_tar(name: &str, body: &[u8]) -> Vec<u8> {
        let mut raw = tar_entry(name, body);
        raw.extend_from_slice(&[0u8; 1024]);
        raw
    }

    fn tar_entry(name: &str, body: &[u8]) -> Vec<u8> {
        let mut header = [0u8; 512];
        header[..name.len()].copy_from_slice(name.as_bytes());
        write_octal(&mut header[100..108], 0o644);
        write_octal(&mut header[108..116], 0);
        write_octal(&mut header[116..124], 0);
        write_octal(&mut header[124..136], body.len() as u64);
        write_octal(&mut header[136..148], 0);
        header[148..156].fill(b' ');
        header[156] = b'0';
        header[257..262].copy_from_slice(b"ustar");
        header[263..265].copy_from_slice(b"00");
        let sum: u32 = header.iter().map(|byte| u32::from(*byte)).sum();
        let checksum = format!("{sum:06o}\0 ");
        header[148..156].copy_from_slice(checksum.as_bytes());
        let mut entry = header.to_vec();
        entry.extend_from_slice(body);
        let pad = (512 - (body.len() % 512)) % 512;
        entry.extend(std::iter::repeat_n(0, pad));
        entry
    }

    fn write_octal(slot: &mut [u8], value: u64) {
        let text = format!("{:0width$o}", value, width = slot.len() - 1);
        slot[..text.len()].copy_from_slice(text.as_bytes());
    }

    fn gzip_bytes(raw: &[u8]) -> Vec<u8> {
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        std::io::Write::write_all(&mut encoder, raw).unwrap();
        encoder.finish().unwrap()
    }

    fn installed_record(id: &str, sha: &str) -> super::InstalledRecord {
        super::InstalledRecord {
            id: id.to_string(),
            version: "1.0.0".into(),
            order: 1,
            name_zh: String::new(),
            name_en: String::new(),
            description_zh: String::new(),
            description_en: String::new(),
            permissions: Vec::new(),
            process: Vec::new(),
            sha256: sha.to_string(),
            signature: None,
            ready: true,
            route: format!("/{id}"),
            nav_group: "more".into(),
            icon: String::new(),
            category_id: String::new(),
            category_zh: String::new(),
            category_en: String::new(),
            browser: "ui.js".into(),
        }
    }

    #[test]
    fn failed_registry_commit_recovers_previous_package_and_preserves_data() {
        let id = super::fixture_id();
        let root = std::env::temp_dir().join(format!("pixo-commit-{id}"));
        let dest = root.join(&id);
        let backup = root.join(format!(".{id}.backup"));
        std::fs::create_dir_all(&dest).unwrap();
        let data = super::data::resolve(&root, &id).unwrap().join("user-data");
        std::fs::create_dir(data.parent().unwrap()).unwrap();
        std::fs::write(&data, b"notes").unwrap();
        std::fs::write(dest.join("package.tar.gz"), b"old").unwrap();
        let old = installed_record(&id, &super::hex_sha256(b"old"));
        super::save_record(&root, &old).unwrap();
        super::park_installed(&dest, &backup).unwrap();
        std::fs::create_dir(&dest).unwrap();
        std::fs::write(dest.join("package.tar.gz"), b"new").unwrap();
        // Block the temporary write, then simulate restart before rollback.
        let obstruction = root.join(".installed.json.tmp");
        std::fs::create_dir(&obstruction).unwrap();
        let new = installed_record(&id, &super::hex_sha256(b"new"));
        assert!(super::save_record(&root, &new).is_err());
        let records = super::read_records(&root).unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].sha256, old.sha256);
        for _ in 0..2 {
            super::recover_parked(&root, &records[0]);
            assert!(super::archive_matches(&root, &old));
        }
        assert_eq!(std::fs::read(data).unwrap(), b"notes");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn damaged_registry_is_not_replaced_on_install() {
        let id = super::fixture_id();
        let root = std::env::temp_dir().join(format!("pixo-damaged-{id}"));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("installed.json");
        std::fs::write(&path, b"[{").unwrap();
        assert!(super::save_record(&root, &installed_record(&id, "new")).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"[{");
        #[cfg(unix)]
        {
            std::fs::remove_file(&path).unwrap();
            std::os::unix::fs::symlink(root.join("missing"), &path).unwrap();
            assert!(super::save_record(&root, &installed_record(&id, "new")).is_err());
            assert!(path.is_symlink());
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_update_restores_the_backup_after_a_failed_switch() {
        let root = std::env::temp_dir().join(format!("pixo-park-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let id = super::fixture_id();
        let dest = root.join(&id);
        let backup = root.join(format!(".{id}.backup"));
        std::fs::create_dir_all(dest.join("nested")).unwrap();
        std::fs::write(dest.join("nested/note.txt"), b"old").unwrap();
        super::park_installed(&dest, &backup).unwrap();
        assert!(!dest.exists());
        assert_eq!(
            std::fs::read(backup.join("nested/note.txt")).unwrap(),
            b"old"
        );
        super::restore_backup(&dest, &backup).unwrap();
        assert_eq!(std::fs::read(dest.join("nested/note.txt")).unwrap(), b"old");
        assert!(!backup.exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn an_update_keeps_the_backup_until_the_new_tree_replaces_it() {
        let root = std::env::temp_dir().join(format!("pixo-park-commit-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let id = super::fixture_id();
        let dest = root.join(&id);
        let staging = root.join(format!(".{id}.staging"));
        let backup = root.join(format!(".{id}.backup"));
        std::fs::create_dir_all(&dest).unwrap();
        std::fs::write(dest.join("old"), b"old").unwrap();
        super::park_installed(&dest, &backup).unwrap();
        std::fs::create_dir_all(&staging).unwrap();
        std::fs::write(staging.join("new"), b"new").unwrap();
        super::commit_staged(&dest, &staging).unwrap();
        assert_eq!(std::fs::read(dest.join("new")).unwrap(), b"new");
        assert_eq!(std::fs::read(backup.join("old")).unwrap(), b"old");
        assert!(!staging.exists());
        super::restore_backup(&dest, &backup).unwrap();
        assert_eq!(std::fs::read(dest.join("old")).unwrap(), b"old");
        assert!(std::fs::read(dest.join("new")).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn parking_refuses_a_symlink_and_leaves_the_plugin_directory() {
        let root = std::env::temp_dir().join(format!("pixo-park-link-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let id = super::fixture_id();
        let dest = root.join(&id);
        let backup = root.join(format!(".{id}.backup"));
        let outside = root.join("outside.txt");
        std::fs::create_dir_all(&dest).unwrap();
        std::fs::write(dest.join("old"), b"old").unwrap();
        std::fs::write(&outside, b"secret").unwrap();
        std::os::unix::fs::symlink(&outside, dest.join("link")).unwrap();
        assert!(super::park_installed(&dest, &backup).is_err());
        assert_eq!(std::fs::read(dest.join("old")).unwrap(), b"old");
        assert!(!backup.exists());
        assert_eq!(std::fs::read(&outside).unwrap(), b"secret");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_missing_plugin_comes_back_from_the_backup_that_matches_the_record() {
        let root = std::env::temp_dir().join(format!("pixo-recover-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let id = super::fixture_id();
        let backup = root.join(format!(".{id}.backup"));
        std::fs::create_dir_all(&backup).unwrap();
        std::fs::write(backup.join("package.tar.gz"), b"recorded").unwrap();
        let record = installed_record(&id, &super::hex_sha256(b"recorded"));
        super::recover_parked(&root, &record);
        assert_eq!(
            std::fs::read(root.join(&id).join("package.tar.gz")).unwrap(),
            b"recorded"
        );
        assert!(!backup.exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn recovery_never_overwrites_a_package_with_an_unverified_backup() {
        let id = super::fixture_id();
        let root = std::env::temp_dir().join(format!("pixo-invalid-backup-{id}"));
        let dest = root.join(&id);
        let backup = root.join(format!(".{id}.backup"));
        std::fs::create_dir_all(&dest).unwrap();
        std::fs::create_dir_all(&backup).unwrap();
        std::fs::write(dest.join("package.tar.gz"), b"new").unwrap();
        std::fs::write(backup.join("package.tar.gz"), b"incomplete").unwrap();
        let record = installed_record(&id, &super::hex_sha256(b"recorded"));
        super::recover_parked(&root, &record);
        assert_eq!(std::fs::read(dest.join("package.tar.gz")).unwrap(), b"new");
        assert!(backup.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn recovery_rejects_a_linked_backup_even_when_the_archive_digest_matches() {
        let id = super::fixture_id();
        let root = std::env::temp_dir().join(format!("pixo-linked-backup-{id}"));
        let dest = root.join(&id);
        let backup = root.join(format!(".{id}.backup"));
        std::fs::create_dir_all(&dest).unwrap();
        std::fs::create_dir(&backup).unwrap();
        std::fs::write(dest.join("package.tar.gz"), b"current").unwrap();
        let outside = root.join("outside");
        std::fs::write(&outside, b"old").unwrap();
        std::os::unix::fs::symlink(&outside, backup.join("package.tar.gz")).unwrap();
        super::recover_parked(&root, &installed_record(&id, &super::hex_sha256(b"old")));
        assert_eq!(std::fs::read(dest.join("package.tar.gz")).unwrap(), b"current");
        assert_eq!(std::fs::read(outside).unwrap(), b"old");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_half_updated_plugin_returns_to_the_recorded_archive() {
        let root = std::env::temp_dir().join(format!("pixo-recover-half-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let id = super::fixture_id();
        let dest = root.join(&id);
        let backup = root.join(format!(".{id}.backup"));
        std::fs::create_dir_all(&dest).unwrap();
        std::fs::create_dir_all(&backup).unwrap();
        std::fs::write(dest.join("package.tar.gz"), b"new").unwrap();
        std::fs::write(backup.join("package.tar.gz"), b"recorded").unwrap();
        let record = installed_record(&id, &super::hex_sha256(b"recorded"));
        super::recover_parked(&root, &record);
        assert_eq!(
            std::fs::read(dest.join("package.tar.gz")).unwrap(),
            b"recorded"
        );
        assert!(!backup.exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_finished_plugin_drops_a_leftover_backup() {
        let root = std::env::temp_dir().join(format!("pixo-recover-done-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let id = super::fixture_id();
        let dest = root.join(&id);
        let backup = root.join(format!(".{id}.backup"));
        std::fs::create_dir_all(&dest).unwrap();
        std::fs::create_dir_all(&backup).unwrap();
        std::fs::write(dest.join("package.tar.gz"), b"recorded").unwrap();
        std::fs::write(backup.join("package.tar.gz"), b"old").unwrap();
        let record = installed_record(&id, &super::hex_sha256(b"recorded"));
        super::recover_parked(&root, &record);
        assert_eq!(
            std::fs::read(dest.join("package.tar.gz")).unwrap(),
            b"recorded"
        );
        assert!(!backup.exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn dependent_replies_keep_short_unique_names() {
        let mut names = Vec::new();
        super::push_names(
            &mut names,
            &serde_json::json!([" build ", "build", "", "x".repeat(81), "lab"]),
        );
        assert_eq!(names, ["build", "lab"]);
        super::push_names(&mut names, &serde_json::json!({ "name": "nope" }));
        assert_eq!(names, ["build", "lab"]);
    }

    #[test]
    fn a_private_library_copy_lives_outside_the_plugin_directory() {
        let root = std::env::temp_dir().join(format!("pixo-private-lib-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let id = super::fixture_id();
        let plugin = root.join(&id);
        std::fs::create_dir_all(&plugin).unwrap();
        let source = plugin.join(format!("lib{id}.dylib"));
        std::fs::write(&source, b"plugin-bytes").unwrap();
        let first = super::stage_private_library(&root, &id, &source).unwrap();
        let second = super::stage_private_library(&root, &id, &source).unwrap();
        assert_ne!(first, second);
        assert!(first.starts_with(root.join(".runtime").join(&id)));
        assert!(!first.starts_with(&plugin));
        assert_eq!(std::fs::read(&first).unwrap(), b"plugin-bytes");
        assert_eq!(std::fs::read(&source).unwrap(), b"plugin-bytes");
        super::sweep_runtime_slots(&root, &id, second.parent().unwrap());
        assert!(!first.parent().unwrap().exists());
        assert!(second.is_file());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn a_symlinked_library_is_not_loaded_from_outside_the_plugin_directory() {
        let root = std::env::temp_dir().join(format!("pixo-private-link-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let id = super::fixture_id();
        let plugin = root.join(&id);
        let outside = root.join("outside.dylib");
        std::fs::create_dir_all(&plugin).unwrap();
        std::fs::write(&outside, b"outside").unwrap();
        std::os::unix::fs::symlink(&outside, plugin.join(format!("lib{id}.dylib"))).unwrap();
        assert!(
            super::stage_private_library(&root, &id, &plugin.join(format!("lib{id}.dylib"))).is_err()
        );
        assert!(!root.join(".runtime").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

}

#[cfg(test)]
mod download_tests {
    use super::{claim_install, read_download, save_record};
    use std::io::Cursor;
    use std::sync::{Arc, Mutex};

    #[test]
    fn download_progress_reports_the_start_and_the_finished_size() {
        let bytes = vec![7u8; 70 * 1024];
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        let body = read_download(Cursor::new(bytes.clone()), Some(bytes.len() as u64), move |received, total| {
            log.lock().unwrap().push((received, total));
        })
        .unwrap();
        assert_eq!(body, bytes);
        let seen = seen.lock().unwrap();
        assert_eq!(seen.first(), Some(&(0, Some(bytes.len() as u64))));
        assert_eq!(seen.last(), Some(&(bytes.len() as u64, Some(bytes.len() as u64))));
        assert!(seen.windows(2).all(|pair| pair[0].0 <= pair[1].0));
    }

    #[test]
    fn the_same_plugin_cannot_be_claimed_twice() {
        let id = super::fixture_id();
        let first = claim_install(&id).unwrap();
        assert!(matches!(claim_install(&id), Err(error) if error == "busy"));
        drop(first);
        let second = claim_install(&id).unwrap();
        drop(second);
    }

    #[test]
    fn parallel_record_writes_keep_both_plugins() {
        let root = std::env::temp_dir().join(format!("pixo-records-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let left = record(&super::fixture_id(), "aa");
        let right = record(&super::fixture_id(), "bb");
        std::thread::scope(|scope| {
            scope.spawn(|| save_record(&root, &left).unwrap());
            scope.spawn(|| save_record(&root, &right).unwrap());
        });
        let mut ids: Vec<_> = super::read_records(&root)
            .unwrap()
            .into_iter()
            .map(|record| record.id)
            .collect();
        ids.sort();
        let mut expected = vec![left.id, right.id];
        expected.sort();
        assert_eq!(ids, expected);
        let _ = std::fs::remove_dir_all(&root);
    }

    fn record(id: &str, sha: &str) -> super::InstalledRecord {
        super::InstalledRecord {
            id: id.to_string(),
            version: "1.0.0".into(),
            order: 1,
            name_zh: String::new(),
            name_en: String::new(),
            description_zh: String::new(),
            description_en: String::new(),
            permissions: Vec::new(),
            process: Vec::new(),
            sha256: sha.to_string(),
            signature: None,
            ready: true,
            route: format!("/{id}"),
            nav_group: "more".into(),
            icon: String::new(),
            category_id: String::new(),
            category_zh: String::new(),
            category_en: String::new(),
            browser: "ui.js".into(),
        }
    }
}
