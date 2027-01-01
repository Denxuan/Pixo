use super::super::{activate, archive_matches, claim_install, read_records, unload, worker_running};
use super::{LocalPlugins, contains, discover, publish, valid_id};
use crate::plugin_runtime::AppHandle;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, mpsc};
use std::time::Instant;
use std::time::{Duration, SystemTime};
use tauri::{Emitter, Manager};
use tauri_plugin_opener::OpenerExt;

mod sources;
use sources::{Snapshot, Sources, changes, scan};

fn build(source: &Path, id: &str, native: bool) -> Result<String, String> {
    let mut cmd = Command::new("node");
    cmd.current_dir(source.parent().unwrap())
        .arg("scripts/build-plugins.mjs")
        .arg(format!("--plugin={id}"));
    if native {
        cmd.arg("--native");
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let output = cmd.output().map_err(|err| err.to_string())?;
    let log = format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    let tail = log.char_indices().rev().nth(16000).map_or(0, |(i, _)| i);
    let log = log[tail..].to_owned();
    if output.status.success() {
        Ok(log)
    } else {
        Err(log)
    }
}

fn remove(app: &AppHandle, root: &Path, id: &str) -> Result<(), String> {
    let _claim = claim_install(id)?;
    unload(app, id);
    app.state::<LocalPlugins>().lock().remove(id);
    if let Some(record) = read_records(root)?
        .into_iter()
        .find(|r| r.id == id && archive_matches(root, r))
    {
        activate(app, &root.join(id), id, &record.permissions)?;
    }
    Ok(())
}

enum Message {
    Change,
    Request(String, String),
    Built(String, u64, Result<String, String>),
    Checked(String, u64, bool),
}

struct Dev {
    tx: mpsc::Sender<Message>,
    rows: Mutex<BTreeMap<String, Value>>,
    candidates: Mutex<BTreeMap<String, Value>>,
}

impl Dev {
    // Cargo can have replaced the library even if Vite subsequently failed.
    // Only a successfully published pair is eligible for a build-free reload.
    fn can_reload(&self, id: &str) -> bool {
        self.rows
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .is_some_and(|row| row["state"] == "ready")
    }
}

pub(in crate::plugin_host) fn control(
    app: &AppHandle,
    action: &str,
    id: &str,
    revision: u64,
) -> Result<Value, String> {
    let dev = app.try_state::<Dev>().ok_or("unavailable")?;
    if action == "pending" {
        return Ok(json!(
            dev.candidates
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .iter()
                .map(|(id, c)| json!({"id":id,"revision":c["revision"]}))
                .collect::<Vec<_>>()
        ));
    }
    if action == "list" {
        return Ok(json!(
            dev.rows
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .values()
                .collect::<Vec<_>>()
        ));
    }
    if !valid_id(id) {
        return Err("invalid_input".into());
    }
    if action == "reload" && !dev.can_reload(id) {
        return Err("rebuild_required".into());
    }
    if action == "candidate" {
        return dev
            .candidates
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .filter(|item| item["revision"] == revision)
            .cloned()
            .ok_or("stale".into());
    }
    let msg = match action {
        "accept" | "reject" => Message::Checked(id.to_owned(), revision, action == "accept"),
        "rebuild" | "reload" | "pause" | "resume" => {
            Message::Request(id.to_owned(), action.to_owned())
        }
        "open" => {
            let base = crate::plugin_runtime::source()
                .canonicalize()
                .map_err(|_| "storage")?;
            let dir = base.join(id).canonicalize().map_err(|_| "storage")?;
            if dir.parent() != Some(&base) || !dir.join("plugin.json").is_file() {
                return Err("invalid_input".into());
            }
            app.opener()
                .open_path(dir.to_string_lossy().as_ref(), None::<&str>)
                .map_err(|_| "storage")?;
            return Ok(Value::Null);
        }
        _ => return Err("invalid_input".into()),
    };
    dev.tx.send(msg).map_err(|_| "unavailable")?;
    Ok(Value::Null)
}

fn monitor(source: PathBuf, tx: mpsc::Sender<Message>) {
    std::thread::spawn(move || {
        let mut cmd = Command::new("node");
        cmd.current_dir(source.parent().unwrap())
            .arg("scripts/watch-plugins.mjs")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let Ok(mut child) = cmd.spawn() else {
            eprintln!("Plugin watcher unavailable, using periodic scans");
            return;
        };
        if let Some(out) = child.stdout.take() {
            for line in BufReader::new(out).lines() {
                if line.is_err() || tx.send(Message::Change).is_err() {
                    break;
                }
            }
        }
        let _ = child.wait();
        eprintln!("Plugin watcher stopped, using periodic scans");
    });
}

struct Job {
    files: Sources,
    native: bool,
    revision: u64,
    started: Instant,
    log: String,
    checked: Option<String>,
    checking_since: Option<Instant>,
}

impl Job {
    // Never publish a late validation result for a removed or superseded directory.
    fn expired(&self, current: Option<&Sources>) -> Option<&'static str> {
        let since = self.checking_since?;
        if current != Some(&self.files) {
            return Some("stale");
        }
        (since.elapsed() >= Duration::from_secs(30)).then_some("ui_timeout")
    }
}

fn status(app: &AppHandle, id: &str, state: &str, paused: bool, job: Option<&Job>, error: &str) {
    let local = app.state::<LocalPlugins>();
    let entries = local.lock();
    let running = entries.get(id);
    let dev = app.state::<Dev>();
    let mut rows = dev.rows.lock().unwrap_or_else(|e| e.into_inner());
    let row = rows.entry(id.into()).or_insert_with(|| json!({"id":id}));
    row["state"] = json!(state);
    row["paused"] = json!(paused);
    row["version"] = json!(running.map(|item| &item.record.version));
    row["error"] = json!(error);
    if let Some(job) = job {
        row["revision"] = json!(job.revision);
        row["log"] = json!(job.log);
        row["duration"] = json!(job.started.elapsed().as_millis());
    }
    if state == "ready" {
        row["loaded"] = json!(
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis()
        );
    }
    drop(rows);
    drop(entries);
    let _ = app.emit_to("main", "plugin://development", ());
}

fn stage(app: &AppHandle, id: &str, job: &mut Job) -> Result<(), String> {
    let path = super::workspace_ui(id).ok_or("missing_ui")?;
    let ui = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    if ui.is_empty() || ui.len() > super::super::MAX_BYTES {
        return Err("invalid_ui".into());
    }
    let revision = job.revision;
    app.state::<Dev>()
        .candidates
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(id.into(), json!({"revision":revision,"source":ui}));
    job.checked = Some(ui);
    job.checking_since = Some(Instant::now());
    Ok(())
}

fn commit(app: &AppHandle, root: &Path, source: &Path, id: &str, job: &Job) -> Result<(), String> {
    let _claim = claim_install(id)?;
    let record = discover(source, std::env::consts::OS)
        .into_iter()
        .find(|r| r.id == id)
        .ok_or("invalid_manifest")?;
    publish(
        app,
        root,
        source,
        record,
        job.native,
        job.revision,
        job.checked.as_deref().ok_or("missing_ui")?,
    )?;
    let _ = app.emit("plugin://changed", id);
    Ok(())
}

pub(super) fn start(app: AppHandle, root: PathBuf, source: PathBuf) {
    let (tx, rx) = mpsc::channel();
    app.manage(Dev {
        tx: tx.clone(),
        rows: Mutex::default(),
        candidates: Mutex::default(),
    });
    monitor(source.clone(), tx.clone());
    std::thread::spawn(move || {
        let mut attempted = Snapshot::new();
        let mut active = Snapshot::new();
        let mut previous = Snapshot::new();
        let mut jobs = BTreeMap::<String, Job>::new();
        let mut paused = BTreeSet::new();
        let mut forced = BTreeMap::<String, String>::new();
        let mut retries = BTreeMap::<String, u8>::new();
        let mut revision = 0;
        let mut delay = Duration::ZERO;
        loop {
            let message = rx.recv_timeout(delay);
            // A transient rename must not lose a completed build or UI acknowledgement.
            let current = loop {
                match scan(&source) {
                    Ok(snapshot) => break snapshot,
                    Err(error)
                        if error.kind() == std::io::ErrorKind::NotFound && !source.exists() =>
                    {
                        break Snapshot::new();
                    }
                    Err(error) => {
                        eprintln!("Plugin scan failed: {error}");
                        std::thread::sleep(Duration::from_secs(1));
                    }
                }
            };
            let mut settle = current != previous;
            let mut finished = None;
            match message {
                Ok(Message::Request(id, action)) if current.contains_key(&id) => {
                    match action.as_str() {
                        "pause" => {
                            paused.insert(id.clone());
                        }
                        "resume" => {
                            paused.remove(&id);
                        }
                        _ => {
                            forced.insert(id.clone(), action);
                        }
                    }
                    let dev = app.state::<Dev>();
                    if let Some(row) = dev
                        .rows
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .get_mut(&id)
                    {
                        row["paused"] = json!(paused.contains(&id));
                    }
                    let _ = app.emit_to("main", "plugin://development", ());
                }
                Ok(Message::Built(id, rev, result)) => {
                    if let Some(job) = jobs.get_mut(&id).filter(|j| j.revision == rev) {
                        // Confirmed removal clears the attempt but keeps the running job
                        // in its slot until Cargo exits. Restoring identical files must not
                        // revive the old attempt, even if Cargo just created a lockfile.
                        let withdrawn = !attempted.contains_key(&id);
                        if let Some(after) = current.get(&id).filter(|files| {
                            !withdrawn && job.native && job.files.with_generated_lock(files)
                        }) {
                            job.files = after.clone();
                            attempted.insert(id.clone(), after.clone());
                        }
                        if withdrawn || current.get(&id) != Some(&job.files) {
                            finished = Some((id, Err("stale".to_owned())));
                        } else {
                            let result = result.and_then(|log| {
                                job.log = log;
                                stage(&app, &id, job)
                            });
                            match result {
                                Ok(()) => status(
                                    &app,
                                    &id,
                                    "checking",
                                    paused.contains(&id),
                                    Some(job),
                                    "",
                                ),
                                Err(err) => finished = Some((id, Err(err))),
                            }
                        }
                    }
                }
                Ok(Message::Checked(id, rev, ok)) => {
                    if let Some(job) = jobs
                        .get(&id)
                        .filter(|j| j.revision == rev && j.checked.is_some())
                    {
                        let result = if let Some(error) = job.expired(current.get(&id)) {
                            Err(error.into())
                        } else if !ok {
                            Err("ui_registration_failed".into())
                        } else {
                            commit(&app, &root, &source, &id, job)
                        };
                        finished = Some((id, result));
                    }
                }
                _ => {}
            }
            if finished.is_none() {
                finished = jobs.iter().find_map(|(id, job)| {
                    job.expired(current.get(id))
                        .map(|error| (id.clone(), Err(error.to_owned())))
                });
            }
            if let Some((id, result)) = finished {
                let job = jobs.remove(&id).unwrap();
                app.state::<Dev>()
                    .candidates
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .remove(&id);
                match result {
                    Ok(()) => {
                        status(&app, &id, "ready", paused.contains(&id), Some(&job), "");
                        retries.remove(&id);
                        active.insert(id, job.files);
                    }
                    Err(err) => {
                        let _ = app.emit_to("main", "plugin://discard", job.revision);
                        let attempts = retries.entry(id.clone()).or_default();
                        let transient =
                            matches!(err.as_str(), "busy" | "load" | "missing_ui" | "storage");
                        if err == "stale" {
                            // Keep the last attempt in the index so deletion still wins if
                            // another save follows a superseded build.
                            settle = true;
                        } else if transient && *attempts < 2 && current.contains_key(&id) {
                            *attempts += 1;
                            forced.insert(id, "retry".into());
                            settle = true;
                        } else {
                            eprintln!("Development plugin {id}: {err}");
                            status(&app, &id, "failed", paused.contains(&id), Some(&job), &err);
                        }
                    }
                }
            }
            let mut changed = changes(&previous, &current, &attempted);
            changed.extend(
                forced
                    .keys()
                    .filter(|id| current.contains_key(*id))
                    .cloned(),
            );
            changed.sort_by_key(|id| current.contains_key(id));
            for id in changed {
                if !current.contains_key(&id) {
                    if contains(&app, &id) {
                        if let Err(err) = remove(&app, &root, &id) {
                            if err == "busy" {
                                settle = true;
                                continue;
                            }
                            eprintln!("Failed to restore installed plugin {id}: {err}");
                        }
                        let _ = app.emit("plugin://changed", &id);
                    }
                    if let Some(job) = jobs.get(&id).filter(|job| job.checked.is_some()) {
                        let _ = app.emit_to("main", "plugin://discard", job.revision);
                        app.state::<Dev>()
                            .candidates
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .remove(&id);
                        jobs.remove(&id);
                    }
                    attempted.remove(&id);
                    active.remove(&id);
                    retries.remove(&id);
                    forced.remove(&id);
                    paused.remove(&id);
                    app.state::<Dev>()
                        .rows
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .remove(&id);
                    let _ = app.emit_to("main", "plugin://development", ());
                    continue;
                }
                if jobs.contains_key(&id) || (paused.contains(&id) && !forced.contains_key(&id)) {
                    continue;
                }
                if jobs.values().filter(|j| j.checked.is_none()).count() >= 2 {
                    continue;
                }
                let files = &current[&id];
                if forced.get(&id).is_some_and(|a| a == "retry") && previous.get(&id) != Some(files)
                {
                    continue;
                }
                let action = forced.remove(&id);
                // Recheck at dispatch: the request may have waited behind another build.
                let reload = action.as_deref() == Some("reload")
                    && app.state::<Dev>().can_reload(&id)
                    && active.get(&id) == Some(files);
                if action.as_deref() != Some("retry") {
                    retries.remove(&id);
                }
                let native = action.is_some()
                    || !contains(&app, &id)
                    || !worker_running(&app, &id)
                    || active.get(&id).is_none_or(|old| old.native != files.native);
                revision += 1;
                attempted.insert(id.clone(), files.clone());
                let job = Job {
                    files: files.clone(),
                    revision,
                    native,
                    started: Instant::now(),
                    checked: None,
                    checking_since: None,
                    log: String::new(),
                };
                if !discover(&source, std::env::consts::OS)
                    .iter()
                    .any(|item| item.id == id)
                {
                    status(
                        &app,
                        &id,
                        "failed",
                        paused.contains(&id),
                        Some(&job),
                        "invalid_manifest",
                    );
                    continue;
                }
                status(&app, &id, "building", paused.contains(&id), Some(&job), "");
                jobs.insert(id.clone(), job);
                let source = source.clone();
                let tx = tx.clone();
                std::thread::spawn(move || {
                    let result = if reload {
                        Ok(String::new())
                    } else {
                        build(&source, &id, native)
                    };
                    let _ = tx.send(Message::Built(id, revision, result));
                });
            }
            previous = current;
            let next_timeout = jobs
                .values()
                .filter_map(|job| job.checking_since)
                .map(|since| Duration::from_secs(30).saturating_sub(since.elapsed()))
                .min();
            delay = if settle {
                Duration::from_millis(250)
            } else {
                Duration::from_secs(15).min(next_timeout.unwrap_or(Duration::MAX))
            };
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn failed_or_unconfirmed_artifacts_cannot_be_reloaded() {
        let dev = Dev {
            tx: mpsc::channel().0,
            rows: Mutex::default(),
            candidates: Mutex::default(),
        };
        let id = format!("fixture-{}", std::process::id());
        assert!(!dev.can_reload(&id));
        for state in ["ready", "building", "checking", "failed", "ready"] {
            dev.rows
                .lock()
                .unwrap()
                .insert(id.clone(), json!({"state":state,"version":"1.0.0"}));
            assert_eq!(dev.can_reload(&id), state == "ready");
        }
    }

    #[test]
    fn expired_checks_cannot_publish_deleted_or_late_candidates() {
        let mut job = Job {
            files: Sources::default(),
            native: true,
            revision: 1,
            started: Instant::now(),
            checked: Some(String::new()),
            log: String::new(),
            checking_since: Some(Instant::now()),
        };
        assert_eq!(job.expired(Some(&job.files)), None);
        assert_eq!(job.expired(None), Some("stale"));
        job.checking_since = Some(Instant::now() - Duration::from_secs(31));
        assert_eq!(job.expired(Some(&job.files)), Some("ui_timeout"));
    }
}
