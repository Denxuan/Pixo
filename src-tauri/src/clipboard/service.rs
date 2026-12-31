use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager};

use super::error::{ClipboardError, log_clipboard};
use super::model::{
    Capture, ClipKind, CopyOutcome, Detail, ListPage, Payload, Settings, SettingsUpdate, Status,
    Summary,
};
use super::monitor::{self, MonitorEvent};
use super::store::{self, Store, UpsertRequest, UpsertResult};
use super::util::{
    PRODUCED_IMAGE_LIMIT, app_excluded, decode_png, encode_png, files_size_bytes, gif_still_png,
    hash_files, hash_image, image_rgba_len, is_gif, now_millis, partition_existing_paths,
    png_dimensions, produced_png_hash, read_now_block, skip_spends_ignore_next, thumbnail_png,
    type_ignored,
};
use crate::shortcut;

struct SelfWrite {
    hash: String,
    at: Instant,
}

struct Inner {
    settings_change: Mutex<()>,
    store: Mutex<Store>,
    settings: Mutex<Settings>,
    counters: Mutex<super::model::Counters>,
    self_write: Mutex<Option<SelfWrite>>,
    platform: Box<dyn monitor::Platform>,
    images_dir: PathBuf,
    app: AppHandle,
    storage_path: String,
    last_error: Mutex<Option<&'static str>>,
    registered_shortcut: Mutex<Option<String>>,
    ignore_next: AtomicBool,
}

pub struct ClipboardState {
    inner: Arc<Inner>,
}

pub fn initialize(app: AppHandle) -> Result<ClipboardState, ClipboardError> {
    let root = app.path().app_data_dir().map_err(|error| {
        eprintln!("clipboard path: {error}");
        ClipboardError::new("storage")
    })?;
    let (database, images_dir) = store::prepare_layout(&root)?;
    let mut store = Store::open(&database)?;
    let mut settings = store.load_settings()?;
    expire_pause(&mut settings, now_millis(), true);
    store.save_settings(&settings)?;
    let (sender, receiver) = mpsc::channel();
    let platform = monitor::start(sender, Arc::new(std::sync::atomic::AtomicBool::new(false)))?;
    platform.set_kinds(
        settings.record_text,
        settings.record_image,
        settings.record_files,
    );
    platform.set_skip_sensitive(settings.skip_sensitive);
    let caps = platform.capabilities();
    platform.set_recording(settings.enabled && !settings.paused && caps.can_monitor);
    let pruned = store.apply_prune(&settings, now_millis())?;
    remove_images(&store, &images_dir, &pruned.image_hashes);
    if let Ok(hashes) = store.image_hashes() {
        remove_orphan_images(&images_dir, &hashes);
    }
    let storage_path = database
        .parent()
        .unwrap_or(root.as_path())
        .to_string_lossy()
        .into_owned();
    let inner = Arc::new(Inner {
        settings_change: Mutex::new(()),
        store: Mutex::new(store),
        settings: Mutex::new(settings),
        counters: Mutex::new(super::model::Counters::default()),
        self_write: Mutex::new(None),
        platform,
        images_dir,
        app,
        storage_path,
        last_error: Mutex::new(None),
        registered_shortcut: Mutex::new(None),
        ignore_next: AtomicBool::new(false),
    });
    if let Err(error) = inner.sync_shortcut() {
        eprintln!("clipboard shortcut: {}", error.code);
    }
    let thread_state = Arc::clone(&inner);
    thread::Builder::new()
        .name("pixo-clipboard-store".into())
        .spawn(move || ingest_loop(thread_state, receiver))
        .map_err(|error| {
            eprintln!("clipboard ingest: {error}");
            ClipboardError::new("storage")
        })?;
    Ok(ClipboardState { inner })
}

fn expire_pause(settings: &mut Settings, now: i64, startup: bool) -> bool {
    if settings.paused
        && settings
            .pause_until
            .is_some_and(|end| if end == 0 { startup } else { end <= now })
    {
        settings.paused = false;
        settings.pause_until = None;
        return true;
    }
    false
}

fn resume_if_due(inner: &Inner) -> Result<(), ClipboardError> {
    let now = now_millis();
    if !lock(&inner.settings)
        .pause_until
        .is_some_and(|end| end > 0 && end <= now)
    {
        return Ok(());
    }
    let _change = lock(&inner.settings_change);
    let mut next = lock(&inner.settings).clone();
    if expire_pause(&mut next, now, false) {
        lock(&inner.store).save_settings(&next)?;
        *lock(&inner.settings) = next.clone();
        inner.apply_recording(&next);
        inner.emit_status();
    }
    Ok(())
}

fn ingest_loop(inner: Arc<Inner>, receiver: Receiver<MonitorEvent>) {
    loop {
        if let Err(error) = resume_if_due(&inner) {
            log_clipboard(error.code, "resume", 0);
        }
        let event = match receiver.recv_timeout(Duration::from_secs(1)) {
            Ok(event) => event,
            Err(mpsc::RecvTimeoutError::Timeout) => continue,
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        };
        match event {
            MonitorEvent::Error(code) => {
                *lock(&inner.last_error) = Some(code);
                inner.emit_status();
            }
            MonitorEvent::Capture(capture) => {
                *lock(&inner.last_error) = None;
                if let Err(error) = inner.record(capture, false) {
                    log_clipboard(error.code, "record", 0);
                }
            }
        }
    }
}

impl ClipboardState {
    pub fn list(
        &self,
        query: Option<&str>,
        kind: Option<ClipKind>,
        pinned_only: bool,
        cursor: Option<&str>,
        limit: u32,
    ) -> Result<ListPage, ClipboardError> {
        lock(&self.inner.store).list(query, kind, pinned_only, cursor, limit)
    }

    pub fn get(&self, id: i64) -> Result<Detail, ClipboardError> {
        lock(&self.inner.store).get(id)
    }

    pub fn image(&self, id: i64, thumb: bool) -> Result<Vec<u8>, ClipboardError> {
        let store = lock(&self.inner.store);
        let hash = store.image_hash(id)?;
        let (png, thumbnail) = store::image_paths(&self.inner.images_dir, &hash);
        let path = if thumb { thumbnail } else { png };
        fs::read(&path).map_err(|_| ClipboardError::new("not_found"))
    }

    pub fn files_to_reveal(&self, id: i64) -> Result<(Vec<String>, Vec<String>), ClipboardError> {
        let detail = lock(&self.inner.store).get(id)?;
        if detail.kind.as_str() != "files" {
            return Err(ClipboardError::new("not_found"));
        }
        resolve_files(&detail.files, |path| {
            self.inner.platform.prepare_file_path(path)
        })
    }

    pub fn copy(&self, id: i64, plain: bool) -> Result<CopyOutcome, ClipboardError> {
        let detail = lock(&self.inner.store).get(id)?;
        let outcome = match detail.kind.as_str() {
            "text" => {
                let mut text = lock(&self.inner.store).rich_text(id)?;
                if plain {
                    text.html = None;
                    text.rtf = None;
                }
                self.arm(&crate::clipboard::util::hash_rich(&text));
                if let Err(error) = self.inner.platform.write_text(&text) {
                    self.disarm();
                    return Err(error);
                }
                Ok(CopyOutcome::copied(Vec::new()))
            }
            "files" => {
                // A disconnected volume must not change the saved selection.
                let (writable, missing) = resolve_files(&detail.files, |path| {
                    self.inner.platform.prepare_file_path(path)
                })?;
                let hash = hash_files(&writable);
                self.arm(&hash);
                if let Err(error) = self.inner.platform.write_files(&writable) {
                    self.disarm();
                    return Err(error);
                }
                Ok(CopyOutcome::copied(missing))
            }
            "image" => {
                let store = lock(&self.inner.store);
                let hash = store.image_hash(id)?;
                let (png, _) = store::image_paths(&self.inner.images_dir, &hash);
                let bytes = fs::read(&png).map_err(|_| ClipboardError::new("file_missing"))?;
                drop(store);
                let (width, height, rgba) = decode_png(&bytes).map_err(|error| {
                    eprintln!("clipboard image decode: {error}");
                    ClipboardError::new("storage")
                })?;
                self.arm(&hash_image(width, height, &rgba));
                if let Err(error) = self.inner.platform.write_image(width, height, &rgba) {
                    self.disarm();
                    return Err(error);
                }
                Ok(CopyOutcome::copied(Vec::new()))
            }
            _ => Err(ClipboardError::new("not_found")),
        }?;
        lock(&self.inner.store).touch_copied(id, now_millis())?;
        self.inner.emit_change(id, "copied");
        Ok(outcome)
    }

    pub fn history_file_paths(&self) -> Vec<String> {
        lock(&self.inner.store).file_paths().unwrap_or_default()
    }

    pub fn copy_file_path(&self, path: &str) -> Result<(), ClipboardError> {
        let real = self
            .inner
            .platform
            .prepare_file_path(path)
            .ok_or_else(|| ClipboardError::new("file_missing"))?;
        if !Path::new(&real).exists() {
            return Err(ClipboardError::new("file_missing"));
        }
        let paths = vec![real];
        let hash = hash_files(&paths);
        let settings = lock(&self.inner.settings).clone();
        let record_history =
            settings.enabled && !settings.paused && settings.allows(ClipKind::Files);
        self.arm(&hash);
        if let Err(error) = self.inner.platform.write_files(&paths) {
            self.disarm();
            return Err(error);
        }
        if !record_history {
            return Ok(());
        }
        // The monitor ignores a self-write until the file is already stored.
        self.disarm();
        let capture = Capture {
            payload: Some(Payload::Files(paths)),
            sensitive: false,
            source_app: Some("Pixo".into()),
            types: vec!["public.file-url".into()],
        };
        self.inner.record(capture, true)?;
        self.arm(&hash);
        Ok(())
    }

    pub fn set_pinned(&self, id: i64, pinned: bool) -> Result<(), ClipboardError> {
        lock(&self.inner.store).set_pinned(id, pinned)?;
        self.inner.emit_change(id, "updated");
        Ok(())
    }

    pub fn set_label(&self, id: i64, label: Option<&str>) -> Result<(), ClipboardError> {
        lock(&self.inner.store).set_label(id, label)?;
        self.inner.emit_change(id, "updated");
        Ok(())
    }

    pub fn save_text(&self, title: &str, body: &str) -> Result<Summary, ClipboardError> {
        let settings = lock(&self.inner.settings).clone();
        if !settings.enabled {
            return Err(ClipboardError::new("disabled"));
        }
        let summary = lock(&self.inner.store).save_text(
            title,
            body,
            super::util::now_millis(),
            settings.max_text_bytes,
        )?;
        self.inner.emit_change(summary.id, "added");
        Ok(summary)
    }

    pub fn groups(
        &self,
        change: Option<super::store::groups::Change>,
    ) -> Result<Vec<super::store::groups::Group>, ClipboardError> {
        let mut store = lock(&self.inner.store);
        if let Some(change) = change {
            store.change_group(change)?;
            drop(store);
            self.inner.emit_change(0, "updated");
            return lock(&self.inner.store).groups();
        }
        store.groups()
    }

    pub fn note_text(&self, text: &str, source: &str) -> Result<Option<i64>, ClipboardError> {
        if text.trim().is_empty()
            || text.len() > 1024 * 1024
            || source.is_empty()
            || source.chars().count() > 64
            || !source
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | ':'))
        {
            return Err(ClipboardError::new("invalid_input"));
        }
        let settings = lock(&self.inner.settings).clone();
        let recorded = if settings.enabled && !settings.paused && settings.allows(ClipKind::Text) {
            let rich = super::model::RichText::plain(text);
            let hash = super::util::hash_rich(&rich);
            let capture = Capture {
                payload: Some(Payload::Text(rich)),
                sensitive: false,
                source_app: Some(source.to_string()),
                types: vec!["text/plain".into()],
            };
            let id = self.inner.record(capture, true)?.map(|item| item.id);
            self.arm(&hash);
            id
        } else {
            None
        };
        if let Err(error) = super::io::write_text(text) {
            self.disarm();
            return Err(error);
        }
        Ok(recorded)
    }

    pub fn delete(&self, ids: Vec<i64>) -> Result<(), ClipboardError> {
        let mut store = lock(&self.inner.store);
        let removal = store.delete_ids(&ids)?;
        remove_images(&store, &self.inner.images_dir, &removal.image_hashes);
        drop(store);
        self.inner
            .emit_change(ids.first().copied().unwrap_or(0), "removed");
        Ok(())
    }

    pub fn clear(&self, keep_pinned: bool) -> Result<(), ClipboardError> {
        let mut store = lock(&self.inner.store);
        let removal = store.clear(keep_pinned)?;
        remove_images(&store, &self.inner.images_dir, &removal.image_hashes);
        drop(store);
        self.inner.emit_change(0, "removed");
        Ok(())
    }

    pub fn read_now(&self) -> Result<Summary, ClipboardError> {
        let settings = lock(&self.inner.settings).clone();
        if let Some(code) = read_now_block(settings.enabled, settings.paused) {
            return Err(ClipboardError::new(code));
        }
        let capture = match self.inner.platform.read_now() {
            Ok(capture) => capture,
            Err(error) => {
                if error.code == "permission_denied" {
                    *lock(&self.inner.last_error) = Some("permission_denied");
                    self.inner.emit_status();
                }
                return Err(error);
            }
        };
        *lock(&self.inner.last_error) = None;
        let settings = lock(&self.inner.settings).clone();
        if let Some(code) = read_now_block(settings.enabled, settings.paused) {
            return Err(ClipboardError::new(code));
        }
        self.inner
            .record(capture, true)?
            .ok_or_else(|| ClipboardError::new("not_found"))
    }

    pub fn status(&self) -> Status {
        self.inner.status()
    }

    pub fn set_paused(&self, paused: bool) -> Result<Status, ClipboardError> {
        self.pause_for(paused, None)
    }

    pub fn pause_for(&self, paused: bool, minutes: Option<u32>) -> Result<Status, ClipboardError> {
        let _change = lock(&self.inner.settings_change);
        let deadline = match minutes {
            None => None,
            Some(0) if paused => Some(0),
            Some(m @ (5 | 15 | 30 | 60)) if paused => Some(now_millis() + i64::from(m) * 60000),
            _ => return Err(ClipboardError::new("invalid_input")),
        };
        {
            let mut settings = lock(&self.inner.settings);
            let mut next = settings.clone();
            next.paused = paused;
            next.pause_until = deadline;
            lock(&self.inner.store).save_settings(&next)?;
            *settings = next;
            self.inner.apply_recording(&settings);
        }
        self.inner.emit_status();
        Ok(self.inner.status())
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<Status, ClipboardError> {
        let _change = lock(&self.inner.settings_change);
        let current = lock(&self.inner.settings).clone();
        if current.enabled == enabled {
            return Ok(self.inner.status());
        }
        let mut proposed = current.clone();
        proposed.enabled = enabled;
        let caps = self.inner.platform.capabilities();
        {
            let mut registered = lock(&self.inner.registered_shortcut);
            if let Err(error) = shortcut::sync_shortcut(
                &self.inner.app,
                &proposed.shortcut,
                proposed.enabled && caps.can_global_shortcut,
                &mut registered,
            ) {
                return Err(error);
            }
        }
        if let Err(error) = lock(&self.inner.store).save_settings(&proposed) {
            let mut registered = lock(&self.inner.registered_shortcut);
            let _ = shortcut::sync_shortcut(
                &self.inner.app,
                &current.shortcut,
                current.enabled && caps.can_global_shortcut,
                &mut registered,
            );
            return Err(error);
        }
        *lock(&self.inner.settings) = proposed.clone();
        self.inner.apply_recording(&proposed);
        if !proposed.enabled {
            super::queue::configure(&self.inner.app, self, Some(vec![]))?;
        }
        self.inner.emit_status();
        Ok(self.inner.status())
    }

    pub fn settings(&self) -> Settings {
        lock(&self.inner.settings).clone()
    }

    pub fn update_settings(&self, update: SettingsUpdate) -> Result<Settings, ClipboardError> {
        let _change = lock(&self.inner.settings_change);
        let confirm = update.confirm;
        let current = lock(&self.inner.settings).clone();
        let mut proposed = update.into_settings(current.paused)?;
        proposed.pause_until = current.pause_until;
        crate::shortcut::parse_shortcut(&proposed.shortcut)?;
        crate::shortcut::parse_shortcut(&proposed.pin_shortcut)?;
        crate::shortcut::parse_shortcut(&proposed.delete_shortcut)?;
        if crate::screenshot::conflicts_with(
            &self.inner.app,
            &[
                proposed.shortcut.as_str(),
                proposed.pin_shortcut.as_str(),
                proposed.delete_shortcut.as_str(),
            ],
        ) {
            return Err(ClipboardError::new("shortcut_conflict"));
        }
        let plan = lock(&self.inner.store).prune_plan(&proposed, now_millis())?;
        if plan.count > 0 && !confirm {
            return Err(ClipboardError::with_params(
                "needs_confirm",
                serde_json::json!({ "count": plan.count }),
            ));
        }
        {
            let mut registered = lock(&self.inner.registered_shortcut);
            let caps = self.inner.platform.capabilities();
            shortcut::sync_shortcut(
                &self.inner.app,
                &proposed.shortcut,
                proposed.enabled && caps.can_global_shortcut,
                &mut registered,
            )?;
        }
        if let Err(error) = lock(&self.inner.store).save_settings(&proposed) {
            let mut registered = lock(&self.inner.registered_shortcut);
            let caps = self.inner.platform.capabilities();
            let _ = shortcut::sync_shortcut(
                &self.inner.app,
                &current.shortcut,
                current.enabled && caps.can_global_shortcut,
                &mut registered,
            );
            return Err(error);
        }
        *lock(&self.inner.settings) = proposed.clone();
        self.inner.platform.set_kinds(
            proposed.record_text,
            proposed.record_image,
            proposed.record_files,
        );
        self.inner
            .platform
            .set_skip_sensitive(proposed.skip_sensitive);
        self.inner.apply_recording(&proposed);
        if plan.count > 0 {
            let mut store = lock(&self.inner.store);
            let removal = store.apply_prune(&proposed, now_millis())?;
            remove_images(&store, &self.inner.images_dir, &removal.image_hashes);
            drop(store);
            self.inner.emit_change(0, "removed");
        }
        self.inner.emit_status();
        Ok(proposed)
    }

    pub fn arm_ignore_next(&self) {
        self.inner.ignore_next.store(true, Ordering::SeqCst);
        self.inner.emit_status();
    }

    pub fn ignore_next_armed(&self) -> bool {
        self.inner.ignore_next.load(Ordering::SeqCst)
    }

    pub fn shortcut_bindings(&self) -> [String; 3] {
        let settings = self.settings();
        [
            settings.shortcut,
            settings.pin_shortcut,
            settings.delete_shortcut,
        ]
    }

    pub fn record_produced_image(
        &self,
        width: u32,
        height: u32,
        rgba: &[u8],
    ) -> Result<crate::clipboard::util::ProducedHistory, ClipboardError> {
        use crate::clipboard::util::ProducedHistory;

        let expected =
            image_rgba_len(width, height).ok_or_else(|| ClipboardError::new("invalid_input"))?;
        if rgba.len() != expected {
            return Err(ClipboardError::new("invalid_input"));
        }
        let hash = hash_image(width, height, rgba);
        let decision = self.produced_decision(rgba.len() as u64);
        self.arm(&hash);
        if let Err(error) = self.inner.platform.write_image(width, height, rgba) {
            self.disarm();
            return Err(error);
        }
        if decision != ProducedHistory::Added {
            return Ok(decision);
        }
        self.inner
            .insert_produced_image(width, height, rgba.to_vec(), None)?;
        Ok(ProducedHistory::Added)
    }

    pub fn record_produced_png(
        &self,
        png: &[u8],
    ) -> Result<crate::clipboard::util::ProducedHistory, ClipboardError> {
        if !self.inner.platform.accepts_png_bytes() {
            let (width, height, rgba) = decode_png(png).map_err(|error| {
                eprintln!("clipboard png: {error}");
                ClipboardError::new("invalid_input")
            })?;
            return self.record_produced_image(width, height, &rgba);
        }
        // Paste the already compressed PNG. NSImage would rebuild a TIFF on the main thread.
        self.write_and_queue_png(
            png,
            || self.inner.platform.write_png(png),
            "pixo-screenshot-history",
            "screenshot history",
        )
    }

    pub fn copy_gif_image(&self, gif: &[u8]) -> Result<(), ClipboardError> {
        if !is_gif(gif) {
            return Err(ClipboardError::new("invalid_input"));
        }
        let png = gif_still_png(gif).map_err(|error| {
            eprintln!("clipboard gif: {error}");
            ClipboardError::new("invalid_input")
        })?;
        self.write_and_queue_png(
            &png,
            || self.inner.platform.write_gif(gif, &png),
            "pixo-gif-history",
            "gif history",
        )?;
        Ok(())
    }

    fn produced_decision(&self, bytes: u64) -> crate::clipboard::util::ProducedHistory {
        let settings = lock(&self.inner.settings).clone();
        crate::clipboard::util::produced_image_history(
            settings.enabled,
            settings.paused,
            settings.allows(ClipKind::Image),
            bytes,
        )
    }

    fn write_and_queue_png(
        &self,
        png: &[u8],
        write: impl FnOnce() -> Result<(), ClipboardError>,
        thread_name: &'static str,
        log_label: &'static str,
    ) -> Result<crate::clipboard::util::ProducedHistory, ClipboardError> {
        let (width, height) =
            png_dimensions(png).ok_or_else(|| ClipboardError::new("invalid_input"))?;
        let raw_len = image_rgba_len(width, height)
            .ok_or_else(|| ClipboardError::new("invalid_input"))? as u64;
        let decision = self.produced_decision(raw_len);
        let hash = produced_png_hash(png).map_err(|error| {
            eprintln!("clipboard png: {error}");
            ClipboardError::new("invalid_input")
        })?;
        self.arm(&hash);
        if let Err(error) = write() {
            self.disarm();
            return Err(error);
        }
        if decision != crate::clipboard::util::ProducedHistory::Added {
            return Ok(decision);
        }
        let png = png.to_vec();
        let inner = Arc::clone(&self.inner);
        thread::Builder::new()
            .name(thread_name.into())
            .spawn(move || {
                if let Err(error) = inner.persist_produced_png(&png) {
                    eprintln!("{log_label}: {}", error.code);
                }
            })
            .map_err(|error| {
                eprintln!("{log_label} thread: {error}");
                self.disarm();
                ClipboardError::new("storage")
            })?;
        Ok(crate::clipboard::util::ProducedHistory::Added)
    }

    fn arm(&self, hash: &str) {
        self.inner.arm(hash);
    }

    fn disarm(&self) {
        self.inner.disarm();
    }
}

impl Inner {
    fn record(&self, capture: Capture, manual: bool) -> Result<Option<Summary>, ClipboardError> {
        self.record_with_image_limit(capture, manual, None, None)
    }

    fn persist_produced_png(&self, png: &[u8]) -> Result<(), ClipboardError> {
        let (width, height, rgba) = decode_png(png).map_err(|error| {
            eprintln!("clipboard png: {error}");
            ClipboardError::new("invalid_input")
        })?;
        self.insert_produced_image(width, height, rgba, Some(png))
    }

    fn insert_produced_image(
        &self,
        width: u32,
        height: u32,
        rgba: Vec<u8>,
        encoded_png: Option<&[u8]>,
    ) -> Result<(), ClipboardError> {
        let hash = hash_image(width, height, &rgba);
        // A self-write of a hash that is not stored yet is ignored. Insert first,
        // then arm again so the clipboard monitor updates that row in place.
        self.disarm();
        let capture = Capture {
            payload: Some(Payload::Image {
                width,
                height,
                rgba,
            }),
            sensitive: false,
            source_app: Some("Pixo".into()),
            types: vec!["image/png".into()],
        };
        self.record_with_image_limit(capture, true, Some(PRODUCED_IMAGE_LIMIT), encoded_png)?;
        self.arm(&hash);
        Ok(())
    }

    fn arm(&self, hash: &str) {
        *lock(&self.self_write) = Some(SelfWrite {
            hash: hash.to_string(),
            at: Instant::now(),
        });
    }

    fn disarm(&self) {
        *lock(&self.self_write) = None;
    }

    fn record_with_image_limit(
        &self,
        capture: Capture,
        manual: bool,
        image_limit: Option<u64>,
        encoded_png: Option<&[u8]>,
    ) -> Result<Option<Summary>, ClipboardError> {
        let settings = lock(&self.settings).clone();
        if !manual && (!settings.enabled || settings.paused) {
            if skip_spends_ignore_next(manual) {
                self.consume_ignore_next();
            }
            return Ok(None);
        }
        if !manual && type_ignored(&capture.types, &settings.ignored_types) {
            self.consume_ignore_next();
            lock(&self.counters).ignored += 1;
            self.emit_status();
            return Ok(None);
        }
        if crate::clipboard::util::drops_sensitive_capture(
            capture.sensitive,
            settings.skip_sensitive,
        ) {
            if !manual {
                self.consume_ignore_next();
            }
            lock(&self.counters).sensitive += 1;
            self.emit_status();
            return Ok(None);
        }
        let Some(payload) = capture.payload else {
            if skip_spends_ignore_next(manual) {
                self.consume_ignore_next();
            }
            return Ok(None);
        };
        if !settings.allows(payload.kind()) {
            if manual {
                return Err(ClipboardError::with_params(
                    "invalid_input",
                    serde_json::json!({ "reason": "kind_disabled" }),
                ));
            }
            if skip_spends_ignore_next(manual) {
                self.consume_ignore_next();
            }
            return Ok(None);
        }
        if app_excluded(capture.source_app.as_deref(), &settings.excluded_apps) {
            if !manual {
                self.consume_ignore_next();
            }
            lock(&self.counters).excluded += 1;
            self.emit_status();
            return Ok(None);
        }
        let payload = match payload {
            Payload::Text(text) => {
                let text = crate::clipboard::rich::fit(
                    crate::clipboard::rich::normalize(text),
                    settings.max_text_bytes,
                );
                Payload::Text(text)
            }
            other => other,
        };
        if payload_is_empty(&payload) {
            if skip_spends_ignore_next(manual) {
                self.consume_ignore_next();
            }
            return Ok(None);
        }
        if let Some(bytes) = payload_limit_bytes(&payload) {
            let limit = match payload.kind() {
                ClipKind::Image => image_limit.unwrap_or(settings.max_image_bytes),
                kind => limit_for(&settings, kind),
            };
            if bytes > limit {
                if !manual {
                    self.consume_ignore_next();
                }
                lock(&self.counters).too_large += 1;
                self.emit_status();
                log_clipboard("too_large", payload.kind().as_str(), bytes);
                if manual {
                    return Err(ClipboardError::new("too_large"));
                }
                return Ok(None);
            }
        }
        let prepared = prepare_payload(&payload, encoded_png)?;
        let self_write = self.take_self_write(&prepared.hash);
        if !manual && !self_write && self.consume_ignore_next() {
            return Ok(None);
        }
        // Serialize image files and their SQLite references, including pruning.
        let mut store = lock(&self.store);
        let image = prepared.png.is_some();
        if !self_write && let (Some(png), Some(thumb)) = (&prepared.png, &prepared.thumb) {
            if let Err(error) =
                store::write_image_files(&self.images_dir, &prepared.hash, png, thumb)
            {
                remove_images(
                    &store,
                    &self.images_dir,
                    std::slice::from_ref(&prepared.hash),
                );
                return Err(error);
            }
        }
        let result = store
            .upsert(UpsertRequest {
                kind: prepared.kind,
                hash: &prepared.hash,
                text: prepared.text,
                html: prepared.html,
                rtf: prepared.rtf,
                files_json: prepared.files_json,
                image_width: prepared.image_width,
                image_height: prepared.image_height,
                size_bytes: prepared.size_bytes,
                source_app: capture.source_app,
                now: now_millis(),
                self_write,
            })
            .inspect_err(|_| {
                if image {
                    remove_images(
                        &store,
                        &self.images_dir,
                        std::slice::from_ref(&prepared.hash),
                    );
                }
            })?;
        let (summary, reason) = match result {
            UpsertResult::Added(summary) => (summary, "added"),
            UpsertResult::Updated { summary } => (summary, "updated"),
            UpsertResult::Ignored => return Ok(None),
        };
        if !self_write {
            let removal = store.apply_prune(&settings, now_millis())?;
            remove_images(&store, &self.images_dir, &removal.image_hashes);
        }
        drop(store);
        self.emit_change(summary.id, if self_write { "self_write" } else { reason });
        Ok(Some(summary))
    }

    fn take_self_write(&self, hash: &str) -> bool {
        let mut slot = lock(&self.self_write);
        let Some(token) = slot.as_ref() else {
            return false;
        };
        if token.at.elapsed() > Duration::from_secs(2) {
            *slot = None;
            return false;
        }
        if token.hash != hash {
            return false;
        }
        *slot = None;
        true
    }

    fn apply_recording(&self, settings: &Settings) {
        let caps = self.platform.capabilities();
        self.platform
            .set_recording(settings.enabled && !settings.paused && caps.can_monitor);
    }

    fn sync_shortcut(&self) -> Result<(), ClipboardError> {
        let settings = lock(&self.settings).clone();
        let caps = self.platform.capabilities();
        let mut registered = lock(&self.registered_shortcut);
        shortcut::sync_shortcut(
            &self.app,
            &settings.shortcut,
            settings.enabled && caps.can_global_shortcut,
            &mut registered,
        )
    }

    fn status(&self) -> Status {
        let settings = lock(&self.settings).clone();
        let counters = *lock(&self.counters);
        let caps = self.platform.capabilities();
        let access = self.platform.access();
        let last_error = *lock(&self.last_error);
        Status {
            state: status_state(
                caps.can_monitor,
                access.as_deref(),
                last_error,
                settings.enabled,
                settings.paused,
            )
            .to_string(),
            platform: caps.platform.to_string(),
            can_monitor: caps.can_monitor,
            can_read_source_app: caps.can_read_source_app,
            can_global_shortcut: caps.can_global_shortcut,
            enabled: settings.enabled,
            paused: settings.paused,
            pause_until: settings.pause_until,
            skipped_sensitive: counters.sensitive,
            skipped_too_large: counters.too_large,
            skipped_excluded: counters.excluded,
            skipped_ignored: counters.ignored,
            ignore_next: self.ignore_next.load(Ordering::SeqCst),
            reason: caps.reason,
            storage_path: self.storage_path.clone(),
            access,
        }
    }

    fn consume_ignore_next(&self) -> bool {
        if self.ignore_next.swap(false, Ordering::SeqCst) {
            self.emit_status();
            true
        } else {
            false
        }
    }

    fn emit_change(&self, id: i64, reason: &'static str) {
        let _ = self.app.emit(
            "clipboard://changed",
            serde_json::json!({ "id": id, "reason": reason }),
        );
    }

    fn emit_status(&self) {
        let _ = self.app.emit("clipboard://status", self.status());
    }
}

struct Prepared {
    kind: ClipKind,
    hash: String,
    text: Option<String>,
    html: Option<String>,
    rtf: Option<Vec<u8>>,
    files_json: Option<String>,
    image_width: Option<u32>,
    image_height: Option<u32>,
    size_bytes: i64,
    png: Option<Vec<u8>>,
    thumb: Option<Vec<u8>>,
}

fn prepare_payload(
    payload: &Payload,
    encoded_png: Option<&[u8]>,
) -> Result<Prepared, ClipboardError> {
    match payload {
        Payload::Text(text) => Ok(Prepared {
            kind: ClipKind::Text,
            hash: crate::clipboard::util::hash_rich(text),
            size_bytes: (text.plain.len()
                + text.html.as_ref().map(String::len).unwrap_or(0)
                + text.rtf.as_ref().map(Vec::len).unwrap_or(0)) as i64,
            text: Some(text.plain.clone()),
            html: text.html.clone(),
            rtf: text.rtf.clone(),
            files_json: None,
            image_width: None,
            image_height: None,
            png: None,
            thumb: None,
        }),
        Payload::Files(files) => Ok(Prepared {
            kind: ClipKind::Files,
            hash: hash_files(files),
            size_bytes: files_size_bytes(files),
            text: None,
            html: None,
            rtf: None,
            files_json: Some(store::files_json(files)?),
            image_width: None,
            image_height: None,
            png: None,
            thumb: None,
        }),
        Payload::Image {
            width,
            height,
            rgba,
        } => {
            if image_rgba_len(*width, *height) != Some(rgba.len()) {
                return Err(ClipboardError::new("invalid_input"));
            }
            let png = if let Some(bytes) = encoded_png {
                if png_dimensions(bytes).is_none() {
                    return Err(ClipboardError::new("invalid_input"));
                }
                bytes.to_vec()
            } else {
                encode_png(*width, *height, rgba).map_err(|error| {
                    eprintln!("clipboard png: {error}");
                    ClipboardError::new("storage")
                })?
            };
            let thumb = thumbnail_png(*width, *height, rgba).map_err(|error| {
                eprintln!("clipboard thumb: {error}");
                ClipboardError::new("storage")
            })?;
            Ok(Prepared {
                kind: ClipKind::Image,
                hash: hash_image(*width, *height, rgba),
                size_bytes: rgba.len() as i64,
                text: None,
                html: None,
                rtf: None,
                files_json: None,
                image_width: Some(*width),
                image_height: Some(*height),
                png: Some(png),
                thumb: Some(thumb),
            })
        }
    }
}

fn payload_is_empty(payload: &Payload) -> bool {
    match payload {
        Payload::Text(text) => text.plain.is_empty(),
        Payload::Files(files) => files.is_empty(),
        Payload::Image { .. } => false,
    }
}

fn payload_limit_bytes(payload: &Payload) -> Option<u64> {
    match payload {
        Payload::Text(text) => Some(text.plain.len() as u64),
        Payload::Image { rgba, .. } => Some(rgba.len() as u64),
        Payload::Files(_) => None,
    }
}

fn limit_for(settings: &Settings, kind: ClipKind) -> u64 {
    match kind {
        ClipKind::Text => settings.max_text_bytes,
        ClipKind::Image => settings.max_image_bytes,
        ClipKind::Files => u64::MAX,
    }
}

fn resolve_files(
    paths: &[String],
    resolve: impl Fn(&str) -> Option<String>,
) -> Result<(Vec<String>, Vec<String>), ClipboardError> {
    let mut resolved = Vec::new();
    let mut missing = Vec::new();
    for path in paths {
        match resolve(path) {
            Some(real) => resolved.push(real),
            None => missing.push(path.clone()),
        }
    }
    let (existing, gone) = partition_existing_paths(&resolved);
    missing.extend(gone);
    if existing.is_empty() {
        return Err(ClipboardError::new("file_missing"));
    }
    Ok((existing, missing))
}

fn remove_images(store: &Store, directory: &Path, hashes: &[String]) {
    for hash in hashes {
        // A failed lookup must never cause a referenced file to be deleted.
        if !matches!(store.has_image(hash), Ok(false)) {
            continue;
        }
        let (png, thumb) = store::image_paths(directory, hash);
        for path in [png, thumb] {
            if let Err(error) = fs::remove_file(path) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    log_clipboard("storage", "image", 0);
                }
            }
        }
    }
}

fn remove_orphan_images(directory: &Path, hashes: &std::collections::HashSet<String>) {
    let Ok(entries) = fs::read_dir(directory) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.ends_with(".tmp") {
            let _ = fs::remove_file(entry.path());
            continue;
        }
        let hash = name
            .strip_suffix(".thumb.png")
            .or_else(|| name.strip_suffix(".png"));
        if let Some(hash) = hash {
            if !hashes.contains(hash) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|error| error.into_inner())
}

pub fn status_state(
    can_monitor: bool,
    access: Option<&str>,
    last_error: Option<&str>,
    enabled: bool,
    paused: bool,
) -> &'static str {
    if !can_monitor {
        return "unsupported";
    }
    if access == Some("deny") || last_error == Some("permission_denied") {
        return "permission_denied";
    }
    if !enabled {
        return "disabled";
    }
    if paused {
        return "paused";
    }
    "running"
}

#[cfg(test)]
mod tests {
    #[test]
    fn pause_deadline_does_not_override_manual_or_restart_pause() {
        let mut settings = super::Settings {
            paused: true,
            pause_until: Some(55),
            ..Default::default()
        };
        assert!(!super::expire_pause(&mut settings, 54, true));
        assert!(super::expire_pause(&mut settings, 55, false));
        assert!(!settings.paused);
        settings.paused = true;
        assert!(!super::expire_pause(&mut settings, 60, true));
        settings.pause_until = Some(0);
        assert!(!super::expire_pause(&mut settings, 60, false));
        assert!(super::expire_pause(&mut settings, 60, true));
    }

    use super::*;

    #[test]
    fn temporary_file_loss_does_not_shorten_the_next_copy() {
        let path = std::env::current_dir()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        let paths = vec![path.clone(), "offline".into()];
        let (available, missing) =
            resolve_files(&paths, |p| (p != "offline").then(|| p.to_owned())).unwrap();
        assert_eq!(available, [path.clone()]);
        assert_eq!(missing, ["offline"]);
        let (restored, missing) = resolve_files(&paths, |_| Some(path.clone())).unwrap();
        assert_eq!(restored.len(), 2);
        assert!(missing.is_empty());
        assert_eq!(
            resolve_files(&paths, |_| None).unwrap_err().code,
            "file_missing"
        );
    }

    #[test]
    fn stale_cleanup_keeps_a_recaptured_image_and_thumbnail() {
        let dir = std::env::temp_dir().join(format!(
            "pixo-recapture-{}-{}",
            std::process::id(),
            now_millis()
        ));
        let mut db = Store::open(Path::new(":memory:")).unwrap();
        let hash = hash_image(1, 1, &[0; 4]);
        let insert = |db: &mut Store| {
            store::write_image_files(&dir, &hash, b"image", b"thumb").unwrap();
            db.upsert(UpsertRequest {
                kind: ClipKind::Image,
                hash: &hash,
                text: None,
                html: None,
                rtf: None,
                files_json: None,
                image_width: Some(1),
                image_height: Some(1),
                size_bytes: 4,
                source_app: None,
                now: 1,
                self_write: false,
            })
            .unwrap();
        };
        insert(&mut db);
        let stale = db.clear(false).unwrap();
        insert(&mut db);
        remove_images(&db, &dir, &stale.image_hashes);
        let (png, thumb) = store::image_paths(&dir, &hash);
        assert_eq!(fs::read(&png).unwrap(), b"image");
        assert_eq!(fs::read(&thumb).unwrap(), b"thumb");
        let removed = db.clear(false).unwrap();
        remove_images(&db, &dir, &removed.image_hashes);
        assert!(!png.exists() && !thumb.exists());
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn status_prefers_support_then_permission_then_switch() {
        assert_eq!(
            status_state(false, Some("deny"), None, true, false),
            "unsupported"
        );
        assert_eq!(
            status_state(true, Some("deny"), None, true, false),
            "permission_denied"
        );
        assert_eq!(
            status_state(true, None, Some("permission_denied"), false, false),
            "permission_denied"
        );
        assert_eq!(
            status_state(true, Some("allow"), None, false, false),
            "disabled"
        );
        assert_eq!(status_state(true, None, None, true, true), "paused");
        assert_eq!(
            status_state(true, Some("ask"), None, true, false),
            "running"
        );
    }
}
