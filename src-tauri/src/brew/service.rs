use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use super::error::BrewError;
use super::model::{Kind, Package, classify, valid_prompt, valid_token};
use super::parse::{parse_installed, parse_outdated, parse_search, search_is_empty};
use super::process::{self, RunOptions};
use super::store::Store;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageView {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub display_name: String,
    pub installed_version: String,
    pub current_version: Option<String>,
    pub pinned: bool,
    pub updatable: bool,
    pub self_updating: bool,
    pub app_name: Option<String>,
    pub dependencies: Vec<String>,
    pub requested: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrewStatus {
    pub enabled: bool,
    pub present: bool,
    pub missing: bool,
    pub busy: bool,
    pub phase: String,
    pub checked_at: Option<i64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrewView {
    pub status: BrewStatus,
    pub packages: Vec<PackageView>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub kind: String,
    pub name: String,
}

struct Cache {
    present: bool,
    looked: bool,
    busy: bool,
    phase: String,
    checked_at: Option<i64>,
    packages: Vec<PackageView>,
}

impl Default for Cache {
    fn default() -> Self {
        Self {
            present: false,
            looked: false,
            busy: false,
            phase: "idle".into(),
            checked_at: None,
            packages: Vec::new(),
        }
    }
}

pub struct BrewState {
    app: AppHandle,
    dir: PathBuf,
    store: Mutex<Store>,
    cache: Arc<Mutex<Cache>>,
}

struct BusyGuard {
    cache: Arc<Mutex<Cache>>,
    app: AppHandle,
}

impl Drop for BusyGuard {
    fn drop(&mut self) {
        {
            let mut cache = self.cache.lock().unwrap_or_else(|error| error.into_inner());
            cache.busy = false;
            cache.phase = "idle".into();
        }
        let _ = self.app.emit("brew://snapshot", ());
    }
}

impl BrewState {
    pub fn new(app: AppHandle, dir: PathBuf, store: Store) -> Self {
        Self {
            app,
            dir,
            store: Mutex::new(store),
            cache: Arc::new(Mutex::new(Cache::default())),
        }
    }

    pub fn status(&self) -> Result<BrewStatus, BrewError> {
        Ok(self.view()?.status)
    }

    pub fn cached(&self) -> Result<BrewView, BrewError> {
        self.view()
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<BrewStatus, BrewError> {
        if !enabled && self.is_busy() {
            return Err(BrewError::new("busy"));
        }
        self.store
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .set_enabled(enabled)?;
        let _ = self.app.emit("brew://enabled", enabled);
        if enabled {
            let app = self.app.clone();
            std::thread::spawn(move || {
                let Some(state) = app.try_state::<BrewState>() else {
                    return;
                };
                if state.refresh().is_ok() {
                    let _ = app.emit("brew://snapshot", ());
                }
            });
        }
        self.status()
    }

    pub fn snapshot(&self) -> Result<BrewView, BrewError> {
        self.ensure_enabled()?;
        if self.is_busy() {
            return self.view();
        }
        self.refresh()?;
        let _ = self.app.emit("brew://snapshot", ());
        self.view()
    }

    pub fn check_updates(&self) -> Result<BrewView, BrewError> {
        self.ensure_enabled()?;
        let _guard = self.begin("checking")?;
        let brew = self.require_brew()?;
        let finished = process::run(
            &brew,
            &["update".to_string()],
            &RunOptions {
                auto_update: true,
                askpass: None,
            },
        )?;
        if !finished.success {
            return Err(BrewError::with_params(
                "update_failed",
                serde_json::json!({ "detail": process::one_line(&format!("{}\n{}", finished.stderr, finished.stdout)) }),
            ));
        }
        self.load_into_cache(&brew)?;
        drop(_guard);
        let _ = self.app.emit("brew://snapshot", ());
        self.view()
    }

    pub fn search(&self, query: &str) -> Result<Vec<SearchHit>, BrewError> {
        self.ensure_enabled()?;
        if !valid_token(query) {
            return Err(BrewError::new("invalid_input"));
        }
        let _guard = self.begin("searching")?;
        let brew = self.require_brew()?;
        let formulae = self.search_kind(&brew, Kind::Formula, query.trim())?;
        let casks = self.search_kind(&brew, Kind::Cask, query.trim())?;
        let mut hits = Vec::new();
        for name in formulae {
            hits.push(SearchHit {
                kind: Kind::Formula.as_str().into(),
                name,
            });
        }
        for name in casks {
            hits.push(SearchHit {
                kind: Kind::Cask.as_str().into(),
                name,
            });
        }
        Ok(hits)
    }

    pub fn install(&self, kind: &str, name: &str, prompt: &str) -> Result<BrewView, BrewError> {
        self.change(kind, name, prompt, "installing", |kind, name| {
            vec!["install".into(), kind.flag().into(), name]
        })
    }

    pub fn upgrade(&self, kind: &str, name: &str, prompt: &str) -> Result<BrewView, BrewError> {
        let kind = self.known_kind(kind, name)?;
        if self
            .package(kind, name)
            .is_some_and(|package| package.pinned)
        {
            return Err(BrewError::new("pinned"));
        }
        if self
            .package(kind, name)
            .is_some_and(|package| !package.updatable)
        {
            return Err(BrewError::new("not_installed"));
        }
        self.change(kind.as_str(), name, prompt, "upgrading", |kind, name| {
            vec!["upgrade".into(), kind.flag().into(), name]
        })
    }

    pub fn upgrade_all(&self, prompt: &str) -> Result<BrewView, BrewError> {
        self.ensure_enabled()?;
        if !valid_prompt(prompt) {
            return Err(BrewError::new("invalid_input"));
        }
        let _guard = self.begin("upgrading")?;
        let brew = self.require_brew()?;
        let askpass = process::write_askpass(&self.dir, prompt)?;
        let finished = process::run(
            &brew,
            &["upgrade".to_string()],
            &RunOptions {
                auto_update: false,
                askpass: Some(askpass),
            },
        )?;
        self.finish_mutation(&brew, &finished, true, _guard)
    }

    pub fn uninstall(&self, kind: &str, name: &str, prompt: &str) -> Result<BrewView, BrewError> {
        self.known_kind(kind, name)?;
        self.change(kind, name, prompt, "uninstalling", |kind, name| {
            vec!["uninstall".into(), kind.flag().into(), name]
        })
    }

    pub fn pin(&self, kind: &str, name: &str, pinned: bool) -> Result<BrewView, BrewError> {
        self.known_kind(kind, name)?;
        let action = if pinned { "pin" } else { "unpin" };
        self.change(kind, name, "Pixo", "pinning", |kind, name| {
            vec![action.into(), kind.flag().into(), name]
        })
    }

    pub fn open_app(&self, kind: &str, name: &str) -> Result<(), BrewError> {
        self.ensure_enabled()?;
        let kind = self.known_kind(kind, name)?;
        let app = self
            .package(kind, name)
            .and_then(|package| package.app_name.clone())
            .ok_or_else(|| BrewError::new("no_app"))?;
        let status = std::process::Command::new("open")
            .args(["-a", &app])
            .status()
            .map_err(|_| BrewError::new("no_app"))?;
        if status.success() {
            Ok(())
        } else {
            Err(BrewError::new("no_app"))
        }
    }

    pub fn updatable_count(&self) -> Option<u32> {
        let enabled = self
            .store
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .enabled()
            .unwrap_or(false);
        if !enabled {
            return None;
        }
        let cache = self.cache.lock().unwrap_or_else(|error| error.into_inner());
        Some(
            cache
                .packages
                .iter()
                .filter(|package| package.updatable)
                .count() as u32,
        )
    }

    pub fn refresh(&self) -> Result<(), BrewError> {
        self.ensure_enabled()?;
        if self.is_busy() {
            return Ok(());
        }
        let _guard = self.begin("reading")?;
        match process::locate_brew() {
            Some(brew) => self.load_into_cache(&brew),
            None => {
                self.store_packages(Vec::new(), false);
                Ok(())
            }
        }
    }

    fn change(
        &self,
        kind: &str,
        name: &str,
        prompt: &str,
        phase: &str,
        args: impl Fn(Kind, String) -> Vec<String>,
    ) -> Result<BrewView, BrewError> {
        self.ensure_enabled()?;
        let kind = Kind::parse(kind).ok_or_else(|| BrewError::new("invalid_input"))?;
        if !valid_token(name) {
            return Err(BrewError::new("invalid_input"));
        }
        let askpass = phase != "pinning";
        if askpass && !valid_prompt(prompt) {
            return Err(BrewError::new("invalid_input"));
        }
        let _guard = self.begin(phase)?;
        let brew = self.require_brew()?;
        let askpass_path = if askpass {
            Some(process::write_askpass(&self.dir, prompt)?)
        } else {
            None
        };
        let finished = process::run(
            &brew,
            &args(kind, name.trim().to_string()),
            &RunOptions {
                auto_update: false,
                askpass: askpass_path,
            },
        )?;
        self.finish_mutation(&brew, &finished, askpass, _guard)
    }

    fn finish_mutation(
        &self,
        brew: &std::path::Path,
        finished: &process::Finished,
        askpass: bool,
        guard: BusyGuard,
    ) -> Result<BrewView, BrewError> {
        self.load_into_cache(brew)?;
        let error = if finished.success {
            None
        } else {
            Some(process::failure(finished, askpass))
        };
        drop(guard);
        let _ = self.app.emit("brew://snapshot", ());
        if let Some(error) = error {
            return Err(error);
        }
        self.view()
    }

    fn search_kind(
        &self,
        brew: &std::path::Path,
        kind: Kind,
        query: &str,
    ) -> Result<Vec<String>, BrewError> {
        let finished = process::run(
            brew,
            &["search".into(), kind.flag().into(), query.into()],
            &RunOptions {
                auto_update: false,
                askpass: None,
            },
        )?;
        let names = parse_search(&finished.stdout);
        if finished.success
            || !names.is_empty()
            || search_is_empty(&finished.stderr)
            || finished.stderr.trim().is_empty()
        {
            return Ok(names);
        }
        Err(process::failure(&finished, false))
    }

    fn load_into_cache(&self, brew: &std::path::Path) -> Result<(), BrewError> {
        let info = self.brew_text(
            brew,
            &["info".into(), "--json=v2".into(), "--installed".into()],
        )?;
        let outdated = self.brew_text(brew, &["outdated".into(), "--json=v2".into()])?;
        let greedy = self.brew_text(
            brew,
            &[
                "outdated".into(),
                "--greedy-auto-updates".into(),
                "--json=v2".into(),
            ],
        )?;
        let installed =
            parse_installed(&info).map_err(|_| BrewError::failed("unreadable".into()))?;
        let outdated =
            parse_outdated(&outdated, None).map_err(|_| BrewError::failed("unreadable".into()))?;
        let greedy =
            parse_outdated(&greedy, None).map_err(|_| BrewError::failed("unreadable".into()))?;
        let packages = classify(&installed, &outdated, &greedy)
            .into_iter()
            .map(PackageView::from)
            .collect();
        self.store_packages(packages, true);
        Ok(())
    }

    fn brew_text(&self, brew: &std::path::Path, args: &[String]) -> Result<String, BrewError> {
        let finished = process::run(
            brew,
            args,
            &RunOptions {
                auto_update: false,
                askpass: None,
            },
        )?;
        if !finished.success {
            return Err(process::failure(&finished, false));
        }
        Ok(finished.stdout)
    }

    fn require_brew(&self) -> Result<PathBuf, BrewError> {
        process::locate_brew().ok_or_else(|| BrewError::new("missing"))
    }

    fn store_packages(&self, packages: Vec<PackageView>, present: bool) {
        let mut cache = self.cache.lock().unwrap_or_else(|error| error.into_inner());
        cache.packages = packages;
        cache.present = present;
        cache.looked = true;
        cache.checked_at = Some(now_ms());
    }

    fn known_kind(&self, kind: &str, name: &str) -> Result<Kind, BrewError> {
        let kind = Kind::parse(kind).ok_or_else(|| BrewError::new("invalid_input"))?;
        if !valid_token(name) {
            return Err(BrewError::new("invalid_input"));
        }
        if self.package(kind, name).is_none() {
            return Err(BrewError::new("not_installed"));
        }
        Ok(kind)
    }

    fn package(&self, kind: Kind, name: &str) -> Option<PackageView> {
        let cache = self.cache.lock().unwrap_or_else(|error| error.into_inner());
        cache
            .packages
            .iter()
            .find(|package| package.kind == kind.as_str() && package.name == name)
            .cloned()
    }

    fn ensure_enabled(&self) -> Result<(), BrewError> {
        let enabled = self
            .store
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .enabled()?;
        if enabled {
            Ok(())
        } else {
            Err(BrewError::new("disabled"))
        }
    }

    fn is_busy(&self) -> bool {
        self.cache
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .busy
    }

    fn begin(&self, phase: &str) -> Result<BusyGuard, BrewError> {
        let mut cache = self.cache.lock().unwrap_or_else(|error| error.into_inner());
        if cache.busy {
            return Err(BrewError::new("busy"));
        }
        cache.busy = true;
        cache.phase = phase.to_string();
        drop(cache);
        let _ = self.app.emit("brew://snapshot", ());
        Ok(BusyGuard {
            cache: Arc::clone(&self.cache),
            app: self.app.clone(),
        })
    }

    fn view(&self) -> Result<BrewView, BrewError> {
        let enabled = self
            .store
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .enabled()?;
        let cache = self.cache.lock().unwrap_or_else(|error| error.into_inner());
        let missing = enabled && cache.looked && !cache.present;
        Ok(BrewView {
            status: BrewStatus {
                enabled,
                present: cache.present,
                missing,
                busy: cache.busy,
                phase: cache.phase.clone(),
                checked_at: cache.checked_at,
            },
            packages: if enabled {
                cache.packages.clone()
            } else {
                Vec::new()
            },
        })
    }
}

impl From<Package> for PackageView {
    fn from(package: Package) -> Self {
        Self {
            id: package.id,
            kind: package.kind.as_str().into(),
            name: package.name,
            display_name: package.display_name,
            installed_version: package.installed_version,
            current_version: package.current_version,
            pinned: package.pinned,
            updatable: package.updatable,
            self_updating: package.self_updating,
            app_name: package.app_name,
            dependencies: package.dependencies,
            requested: package.requested,
        }
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

pub fn initialize(app: AppHandle) -> Result<BrewState, BrewError> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|_| BrewError::new("storage"))?;
    let dir = root.join("brew");
    std::fs::create_dir_all(&dir).map_err(|_| BrewError::new("storage"))?;
    let store = Store::open(&dir.join("settings.db"))?;
    Ok(BrewState::new(app, dir, store))
}

pub fn warm(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let Some(state) = app.try_state::<BrewState>() else {
            return;
        };
        let enabled = state
            .store
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .enabled()
            .unwrap_or(false);
        if enabled && state.refresh().is_ok() {
            let _ = app.emit("brew://snapshot", ());
        }
    });
}

pub(crate) fn menu_count(app: &AppHandle) -> Option<u32> {
    app.try_state::<BrewState>()
        .and_then(|state| state.updatable_count())
}

pub(crate) fn menu_busy(app: &AppHandle) -> bool {
    app.try_state::<BrewState>()
        .is_some_and(|state| state.is_busy())
}

/// Starts `brew upgrade` off the menu thread. The menu stays responsive, and a
/// password dialog can still appear through the existing askpass helper.
pub(crate) fn menu_upgrade(app: &AppHandle, prompt: &str) {
    let app = app.clone();
    let prompt = prompt.to_string();
    std::thread::spawn(move || {
        let Some(state) = app.try_state::<BrewState>() else {
            return;
        };
        if state.updatable_count().unwrap_or(0) == 0 {
            return;
        }
        let _ = state.upgrade_all(&prompt);
    });
}
