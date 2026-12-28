use crate::port::{ByteBody, BytePort, JsonPort};
use std::collections::HashMap;
use std::net::Ipv4Addr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use russh::client::{self, Msg};
use russh::{ChannelMsg, Disconnect, Sig};
use serde_json::{Value, json};
use tokio::net::TcpListener;
use tokio::sync::Mutex as AsyncMutex;
use tokio::sync::{mpsc, watch};

use super::cwd::CwdState;
use super::dial::{self, Bridge, ClientHandler};
use super::error::SshError;
use super::flow::wait_for_output_room;
use super::forward::{ForwardKind, ForwardSpec, parse_spec};
use super::grant;
use super::known_hosts::{KnownStore, user_known_hosts_path};
use super::model::{
    AuthKind, ForwardView, Host, HostDraft, SavedForwardView, Snippet, SnippetDraft, SshStatus, normalize,
};
use super::remote::normalize_absolute;
use super::secret;
use super::shell::{cwd_hook, shell_single_quote};
use super::store::Store;
use super::transfer::{self, DecisionGate, TransferSlot};

const OUTPUT_FLUSH: Duration = Duration::from_millis(16);
const OUTPUT_LIMIT: usize = 64 * 1024;
const REPLAY_TTL: Duration = Duration::from_secs(30 * 60);
const REPLAY_LIMIT: usize = 32;

#[derive(Clone)]
enum TransferPlan {
    Upload { paths: Vec<PathBuf>, target: Option<String> },
    Download { root: PathBuf, remote: Vec<String> },
}

struct Replay {
    plan: TransferPlan,
    at: Instant,
}

enum Input {
    Write(Vec<u8>),
    Interrupt,
    Resize { cols: u32, rows: u32 },
    Close,
}

struct ForwardRun {
    saved_id: i64,
    kind: ForwardKind,
    listen_port: u16,
    target_host: String,
    target_port: u16,
    cancel: watch::Sender<bool>,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for ForwardRun {
    fn drop(&mut self) {
        let _ = self.cancel.send(true);
        self.task.abort();
    }
}

#[derive(Clone)]
struct SessionControl {
    host_id: i64,
    bridge: Arc<Bridge>,
    input: mpsc::UnboundedSender<Input>,
    handle: Arc<AsyncMutex<Option<client::Handle<ClientHandler>>>>,
    cwd: Arc<Mutex<CwdState>>,
    transfers: Arc<Mutex<HashMap<u64, TransferSlot>>>,
    forwards: Arc<Mutex<HashMap<u64, ForwardRun>>>,
    events: JsonPort,
}

struct Inner {
    data_dir: PathBuf,
    store: Arc<Mutex<Store>>,
    known: Arc<Mutex<KnownStore>>,
    sessions: Mutex<HashMap<u64, SessionControl>>,
    sockets: Mutex<HashMap<u64, SocketControl>>,
    streams: Mutex<HashMap<u64, watch::Sender<bool>>>,
    replays: Mutex<HashMap<u64, Replay>>,
    next_id: AtomicU64,
    next_task: AtomicU64,
}

struct SocketControl {
    bridge: Arc<Bridge>,
    handle: Arc<AsyncMutex<Option<client::Handle<ClientHandler>>>>,
    jumps: Arc<Mutex<Vec<client::Handle<ClientHandler>>>>,
    status: Arc<Mutex<SocketPhase>>,
    cancel: watch::Sender<bool>,
}

struct SocketPhase {
    state: &'static str,
    port: u16,
    code: String,
    params: Value,
}

#[derive(Clone)]
pub struct SshState {
    inner: Arc<Inner>,
}

struct SessionGuard {
    inner: Arc<Inner>,
    id: u64,
}

impl Drop for SessionGuard {
    fn drop(&mut self) {
        lock(&self.inner.sessions).remove(&self.id);
        crate::host::emit("sessions", &serde_json::Value::Null);
    }
}

pub fn initialize(data_dir: PathBuf) -> Result<SshState, SshError> {
    std::fs::create_dir_all(&data_dir).map_err(storage)?;
    let database = data_dir.join("hosts.db");
    let store = Store::open(&database)?;
    tighten(&database);
    let known = KnownStore::new(data_dir.join("known_hosts"), user_known_hosts_path());
    Ok(SshState {
        inner: Arc::new(Inner {
            data_dir,
            store: Arc::new(Mutex::new(store)),
            known: Arc::new(Mutex::new(known)),
            sessions: Mutex::new(HashMap::new()),
            sockets: Mutex::new(HashMap::new()),
            streams: Mutex::new(HashMap::new()),
            replays: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            next_task: AtomicU64::new(1),
        }),
    })
}

impl SshState {
    pub fn status(&self) -> Result<SshStatus, SshError> {
        let (enabled, keepalive_secs) = {
            let store = lock(&self.inner.store);
            (store.enabled()?, store.keepalive()?)
        };
        Ok(self.status_of(enabled, keepalive_secs))
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<SshStatus, SshError> {
        lock(&self.inner.store).set_enabled(enabled)?;
        if !enabled {
            self.disconnect_all();
            lock(&self.inner.replays).clear();
        }
        crate::host::emit("enabled", &serde_json::json!(enabled));
        self.status()
    }

    pub fn set_keepalive(&self, seconds: u32) -> Result<SshStatus, SshError> {
        lock(&self.inner.store).set_keepalive(seconds)?;
        self.status()
    }

    pub fn trusted_hosts(&self) -> Vec<super::known_hosts::TrustedHost> {
        lock(&self.inner.known).list()
    }

    pub fn forget_trusted(&self, host: &str, port: u16) -> Result<(), SshError> {
        let host = host.trim();
        if port == 0 || !super::known_hosts::acceptable_host(host) {
            return Err(SshError::new("invalid_input"));
        }
        lock(&self.inner.known).forget(host, port)
    }

    fn status_of(&self, enabled: bool, keepalive_secs: u32) -> SshStatus {
        SshStatus {
            enabled,
            keyring_available: secret::available(),
            agent_available: super::agent::available(),
            keepalive_secs,
            sessions: self.session_count(),
            db_path: pixo_hosts::shared_database(&self.inner.data_dir)
                .to_string_lossy()
                .into_owned(),
        }
    }

    pub fn list(&self) -> Result<Vec<Host>, SshError> {
        lock(&self.inner.store).list()
    }

    pub fn session_count(&self) -> usize {
        lock(&self.inner.sessions).len()
    }

    pub fn tool_enabled(&self) -> Result<bool, SshError> {
        lock(&self.inner.store).enabled()
    }

    pub fn load_host(&self, id: i64) -> Result<Host, SshError> {
        lock(&self.inner.store).get(id)
    }

    pub fn dial_env(&self) -> dial::DialEnv {
        dial::DialEnv {
            store: Arc::clone(&self.inner.store),
            known: Arc::clone(&self.inner.known),
        }
    }

    pub fn jump_hosts(&self, host: &Host) -> Result<Vec<Host>, SshError> {
        let store = lock(&self.inner.store);
        host.jumps.iter().map(|id| store.get(*id)).collect()
    }

    pub fn snippets(&self) -> Result<Vec<Snippet>, SshError> {
        let store = lock(&self.inner.store);
        if !store.enabled()? {
            return Err(SshError::new("disabled"));
        }
        store.snippets()
    }

    pub fn save_snippet(&self, draft: &SnippetDraft) -> Result<Snippet, SshError> {
        let store = lock(&self.inner.store);
        if !store.enabled()? {
            return Err(SshError::new("disabled"));
        }
        store.save_snippet(draft)
    }

    pub fn delete_snippet(&self, id: i64) -> Result<(), SshError> {
        let store = lock(&self.inner.store);
        if !store.enabled()? {
            return Err(SshError::new("disabled"));
        }
        store.delete_snippet(id)
    }

    pub fn save(&self, draft: HostDraft) -> Result<Host, SshError> {
        let host = normalize(draft)?;
        if host.remember && !secret::available() {
            return Err(SshError::new("keyring_unavailable"));
        }
        let previous = match host.id {
            Some(id) => Some(lock(&self.inner.store).get(id)?),
            None => None,
        };
        if let Some(old) = &previous {
            let identity_changed = old.host != host.host
                || old.port != host.port
                || old.username != host.username
                || old.auth != host.auth
                || old.key_path != host.key_path;
            if old.remember && (identity_changed || !host.remember) {
                secret::delete_host(old.id)?;
            }
        }
        let saved = lock(&self.inner.store).save(&host, now_millis())?;
        self.notify_hosts();
        Ok(saved)
    }

    pub fn delete(&self, id: i64, detach: bool) -> Result<(), SshError> {
        let host = lock(&self.inner.store).get(id)?;
        let endpoints = crate::host::dependents(id).map_err(|_| SshError::new("unknown"))?;
        if !endpoints.is_empty() {
            return Err(SshError::with_params(
                "endpoint_in_use",
                serde_json::json!({ "endpoints": endpoints.join("、") }),
            ));
        }
        let names = lock(&self.inner.store).dependent_names(id)?;
        if !names.is_empty() && !detach {
            return Err(SshError::with_params(
                "jump_in_use",
                serde_json::json!({ "hosts": names.join("、") }),
            ));
        }
        if host.remember {
            secret::delete_host(id)?;
        }
        lock(&self.inner.store).delete(id, true)?;
        self.notify_hosts();
        Ok(())
    }

    fn notify_hosts(&self) {
        crate::host::emit("hosts", &serde_json::Value::Null);
    }

    pub fn config_preview(&self) -> Result<Vec<super::config_import::ConfigPreview>, SshError> {
        let entries = super::config_import::load_user_config()?;
        let hosts = lock(&self.inner.store).list()?;
        let existing = hosts
            .iter()
            .map(|host| (host.host.clone(), host.port, host.username.clone()))
            .collect::<Vec<_>>();
        Ok(super::config_import::preview(&entries, &existing))
    }

    pub fn config_import(&self, indexes: &[u32]) -> Result<Vec<Host>, SshError> {
        if indexes.len() > 500 {
            return Err(SshError::new("invalid_input"));
        }
        let entries = super::config_import::load_user_config()?;
        let chosen = super::config_import::expand_selection(&entries, indexes);
        if chosen.is_empty() {
            return Err(SshError::new("invalid_input"));
        }
        let mut ids = HashMap::<String, i64>::new();
        let mut created = Vec::new();
        for index in chosen {
            let entry = &entries[index as usize];
            let host = self.save(HostDraft {
                id: None,
                name: entry.alias.clone(),
                group_name: None,
                host: entry.host.clone(),
                port: entry.port,
                username: entry.username.clone(),
                auth: if entry.key_path.is_some() {
                    AuthKind::Key
                } else {
                    AuthKind::Password
                },
                key_path: entry.key_path.clone(),
                remember: false,
                start_dir: None,
                term: None,
                jumps: Vec::new(),
                agent_forward: entry.agent_forward,
                login_command: None,
                x11_forward: entry.x11_forward,
                compression: entry.compression,
                encoding: None,
                remote_command: entry.remote_command.clone(),
                proxy_command: entry.proxy_command.clone(),
                note: None,
                icon: None,
            })?;
            for forward in &entry.forwards {
                let _ = lock(&self.inner.store).save_forward(
                    host.id,
                    &forward.kind,
                    forward.listen_port,
                    &forward.target_host,
                    forward.target_port,
                );
            }
            ids.insert(entry.alias.to_ascii_lowercase(), host.id);
            created.push((host, entry.jumps.clone()));
        }
        let mut saved = Vec::new();
        for (host, jumps) in created {
            let jump_ids = jumps
                .iter()
                .filter_map(|name| ids.get(&name.to_ascii_lowercase()).copied())
                .collect::<Vec<_>>();
            if jump_ids.is_empty() || jump_ids.len() != jumps.len() {
                saved.push(host);
                continue;
            }
            saved.push(self.save(draft_of(host, jump_ids))?);
        }
        Ok(saved)
    }

    pub fn import_bundle(&self, body: &str) -> Result<super::bundle::ImportCounts, SshError> {
        let prepared = super::bundle::prepare_hosts(body)?;
        let existing = lock(&self.inner.store).list()?;
        let mut identity_to_id = HashMap::<(String, String, u16), i64>::new();
        for host in &existing {
            identity_to_id.insert(
                (host.username.clone(), host.host.clone(), host.port),
                host.id,
            );
        }
        let mut old_to_new = HashMap::<i64, i64>::new();
        let mut created = Vec::new();
        let mut imported = 0u32;
        let mut skipped = 0u32;
        for host in prepared {
            let key = (host.username.clone(), host.host.clone(), host.port);
            if let Some(id) = identity_to_id.get(&key).copied() {
                old_to_new.insert(host.old_id, id);
                skipped += 1;
                continue;
            }
            let saved = self.save(host.draft)?;
            identity_to_id.insert(key, saved.id);
            old_to_new.insert(host.old_id, saved.id);
            created.push((saved, host.jumps));
            imported += 1;
        }
        let mut dropped = 0u32;
        for (saved, jumps) in created {
            let (resolved, missing) = super::bundle::resolve_jumps(&old_to_new, &jumps);
            dropped += missing;
            if resolved.is_empty() {
                continue;
            }
            let linked = self.save(draft_of(saved, resolved.clone()));
            if let Err(error) = linked {
                if error.code != "invalid_input" {
                    return Err(error);
                }
                dropped += u32::try_from(resolved.len()).unwrap_or(u32::MAX);
            }
        }
        Ok(super::bundle::ImportCounts {
            imported,
            skipped,
            unmatched: 0,
            dropped,
        })
    }

    pub fn forget_key(&self, id: i64) -> Result<(), SshError> {
        let host = lock(&self.inner.store).get(id)?;
        lock(&self.inner.known).forget(&host.host, host.port)
    }

    pub fn connect(
        &self,
        host_id: i64,
        cols: u32,
        rows: u32,
        output: BytePort,
        events: JsonPort,
    ) -> Result<u64, SshError> {
        if !lock(&self.inner.store).enabled()? {
            return Err(SshError::new("disabled"));
        }
        let host = lock(&self.inner.store).get(host_id)?;
        let _ = lock(&self.inner.store).touch_used(host_id, now_millis());
        let bridge = Bridge::new();
        let (input, input_rx) = mpsc::unbounded_channel();
        let id = self.inner.next_id.fetch_add(1, Ordering::Relaxed);
        lock(&self.inner.sessions).insert(
            id,
            SessionControl {
                host_id,
                bridge: Arc::clone(&bridge),
                input,
                handle: Arc::new(AsyncMutex::new(None)),
                cwd: Arc::new(Mutex::new(CwdState::new())),
                transfers: Arc::new(Mutex::new(HashMap::new())),
                forwards: Arc::new(Mutex::new(HashMap::new())),
                events: events.clone(),
            },
        );
        crate::host::emit("sessions", &serde_json::Value::Null);
        let inner = Arc::clone(&self.inner);
        crate::runtime::spawn(async move {
            let _guard = SessionGuard {
                inner: Arc::clone(&inner),
                id,
            };
            run_session(
                inner,
                id,
                host,
                clamp_size(cols, rows),
                bridge,
                input_rx,
                output,
                events,
            )
            .await;
        });
        Ok(id)
    }

    pub async fn open_forward(
        &self,
        session_id: u64,
        kind: &str,
        listen_port: u32,
        target_host: &str,
        target_port: u32,
    ) -> Result<ForwardView, SshError> {
        let spec = parse_spec(kind, listen_port, target_host, target_port)?;
        let control = control(&self.inner, session_id)?;
        let saved = lock(&self.inner.store).save_forward(
            control.host_id,
            spec.kind.as_str(),
            spec.listen_port,
            &spec.target_host,
            spec.target_port,
        )?;
        match self.start_forward(session_id, saved, spec).await {
            Ok(view) => Ok(view),
            Err(error) => {
                let _ = lock(&self.inner.store).delete_forward(saved);
                Err(error)
            }
        }
    }

    pub fn saved_forwards(&self, host_id: i64) -> Result<Vec<SavedForwardView>, SshError> {
        let store = lock(&self.inner.store);
        let _ = store.get(host_id)?;
        Ok(store.forwards(host_id)?.into_iter().map(saved_forward_view).collect())
    }

    pub fn save_host_forward(
        &self,
        host_id: i64,
        kind: &str,
        listen_port: u32,
        target_host: &str,
        target_port: u32,
    ) -> Result<SavedForwardView, SshError> {
        let _ = lock(&self.inner.store).get(host_id)?;
        let spec = parse_spec(kind, listen_port, target_host, target_port)?;
        let store = lock(&self.inner.store);
        if store.forwards(host_id)?.len() >= 8 {
            return Err(SshError::new("forward_limit"));
        }
        let id = store.save_forward(host_id, spec.kind.as_str(), spec.listen_port, &spec.target_host, spec.target_port)?;
        Ok(SavedForwardView {
            id,
            kind: spec.kind.as_str().to_string(),
            listen_port: spec.listen_port,
            target_host: spec.target_host,
            target_port: spec.target_port,
        })
    }

    pub fn delete_host_forward(&self, id: i64) -> Result<(), SshError> {
        lock(&self.inner.store).delete_forward(id)
    }

    pub fn reorder_hosts(&self, ids: &[i64]) -> Result<(), SshError> {
        lock(&self.inner.store).reorder(ids)
    }

    async fn start_forward(
        &self,
        session_id: u64,
        saved_id: i64,
        spec: ForwardSpec,
    ) -> Result<ForwardView, SshError> {
        let control = control(&self.inner, session_id)?;
        {
            let slot = control.handle.lock().await;
            if slot.as_ref().is_none_or(|handle| handle.is_closed()) {
                return Err(SshError::new("disconnected"));
            }
        }
        if lock(&control.forwards).len() >= 8 {
            return Err(SshError::new("forward_limit"));
        }
        if lock(&control.forwards)
            .values()
            .any(|run| run.kind == spec.kind && run.listen_port == spec.listen_port)
        {
            return Err(SshError::new("port_in_use"));
        }
        let (cancel, mut cancel_rx) = watch::channel(false);
        let id = self.inner.next_id.fetch_add(1, Ordering::Relaxed);
        let task = match spec.kind {
            ForwardKind::Local => {
                let listener = bind_local(spec.listen_port).await?;
                let handle = Arc::clone(&control.handle);
                let host = spec.target_host.clone();
                let port = u32::from(spec.target_port);
                crate::runtime::spawn(async move {
                    accept_forward(listener, handle, host, port, cancel_rx).await;
                })
            }
            ForwardKind::Dynamic => {
                let listener = bind_local(spec.listen_port).await?;
                let handle = Arc::clone(&control.handle);
                crate::runtime::spawn(async move {
                    super::socks::serve(listener, handle, cancel_rx).await;
                })
            }
            ForwardKind::Remote => {
                let bound = {
                    let slot = control.handle.lock().await;
                    let Some(handle) = slot.as_ref() else {
                        return Err(SshError::new("disconnected"));
                    };
                    handle
                        .tcpip_forward("127.0.0.1", u32::from(spec.listen_port))
                        .await
                        .map_err(|_| SshError::new("forward_denied"))?
                };
                if bound != 0 && bound != u32::from(spec.listen_port) {
                    let slot = control.handle.lock().await;
                    if let Some(handle) = slot.as_ref() {
                        let _ = handle.cancel_tcpip_forward("127.0.0.1", bound).await;
                    }
                    return Err(SshError::new("forward_denied"));
                }
                lock(&control.bridge.remote_routes).insert(
                    u32::from(spec.listen_port),
                    (spec.target_host.clone(), spec.target_port),
                );
                let handle = Arc::clone(&control.handle);
                let bridge = Arc::clone(&control.bridge);
                let port = u32::from(spec.listen_port);
                crate::runtime::spawn(async move {
                    let _ = cancel_rx.wait_for(|stopped| *stopped).await;
                    lock(&bridge.remote_routes).remove(&port);
                    let slot = handle.lock().await;
                    if let Some(session) = slot.as_ref() {
                        let _ = session.cancel_tcpip_forward("127.0.0.1", port).await;
                    }
                })
            }
        };
        let view = ForwardView {
            id,
            session_id,
            kind: spec.kind.as_str().to_string(),
            listen_port: spec.listen_port,
            target_host: spec.target_host.clone(),
            target_port: spec.target_port,
        };
        lock(&control.forwards).insert(
            id,
            ForwardRun {
                saved_id,
                kind: spec.kind,
                listen_port: spec.listen_port,
                target_host: spec.target_host,
                target_port: spec.target_port,
                cancel,
                task,
            },
        );
        Ok(view)
    }

    pub fn list_forwards(&self, session_id: u64) -> Result<Vec<ForwardView>, SshError> {
        let control = control(&self.inner, session_id)?;
        let mut items = lock(&control.forwards)
            .iter()
            .map(|(id, run)| ForwardView {
                id: *id,
                session_id,
                kind: run.kind.as_str().to_string(),
                listen_port: run.listen_port,
                target_host: run.target_host.clone(),
                target_port: run.target_port,
            })
            .collect::<Vec<_>>();
        items.sort_by_key(|item| (item.kind.clone(), item.listen_port));
        Ok(items)
    }

    pub fn close_forward(&self, session_id: u64, id: u64) -> Result<(), SshError> {
        let control = control(&self.inner, session_id)?;
        let run = lock(&control.forwards)
            .remove(&id)
            .ok_or_else(|| SshError::new("not_found"))?;
        if run.kind == ForwardKind::Remote {
            let port = u32::from(run.listen_port);
            lock(&control.bridge.remote_routes).remove(&port);
            let handle = Arc::clone(&control.handle);
            crate::runtime::spawn(async move {
                let slot = handle.lock().await;
                if let Some(session) = slot.as_ref() {
                    let _ = session.cancel_tcpip_forward("127.0.0.1", port).await;
                }
            });
        }
        let _ = lock(&self.inner.store).delete_forward(run.saved_id);
        Ok(())
    }

    pub fn decide_host_key(&self, session_id: u64, accept: bool) -> Result<(), SshError> {
        if let Ok(control) = control(&self.inner, session_id) {
            return dial::decide_hostkey(&control.bridge, accept);
        }
        let sockets = lock(&self.inner.sockets);
        let socket = sockets
            .get(&session_id)
            .ok_or_else(|| SshError::new("not_found"))?;
        dial::decide_hostkey(&socket.bridge, accept)
    }

    pub fn answer(
        &self,
        session_id: u64,
        prompt_id: u64,
        secret: Option<String>,
        remember: bool,
        cancel: bool,
    ) -> Result<(), SshError> {
        if let Ok(control) = control(&self.inner, session_id) {
            return dial::answer_prompt(&control.bridge, prompt_id, secret, remember, cancel);
        }
        let sockets = lock(&self.inner.sockets);
        let socket = sockets
            .get(&session_id)
            .ok_or_else(|| SshError::new("not_found"))?;
        dial::answer_prompt(&socket.bridge, prompt_id, secret, remember, cancel)
    }

    pub fn write(&self, session_id: u64, data: Vec<u8>) -> Result<(), SshError> {
        if data.len() > 1024 * 1024 {
            return Err(SshError::new("invalid_input"));
        }
        let control = control(&self.inner, session_id)?;
        control
            .input
            .send(Input::Write(data))
            .map_err(|_| SshError::new("disconnected"))
    }

    pub fn interrupt(&self, session_id: u64) -> Result<(), SshError> {
        let control = control(&self.inner, session_id)?;
        control
            .input
            .send(Input::Interrupt)
            .map_err(|_| SshError::new("disconnected"))
    }

    pub fn ack(&self, session_id: u64, bytes: u64) -> Result<(), SshError> {
        if let Ok(control) = control(&self.inner, session_id) {
            control.bridge.output.release(bytes);
        }
        Ok(())
    }

    pub fn resize(&self, session_id: u64, cols: u32, rows: u32) -> Result<(), SshError> {
        let control = control(&self.inner, session_id)?;
        control
            .input
            .send(Input::Resize { cols, rows })
            .map_err(|_| SshError::new("disconnected"))
    }

    pub fn disconnect(&self, session_id: u64) -> Result<(), SshError> {
        let Some(control) = lock(&self.inner.sessions).get(&session_id).cloned() else {
            return Ok(());
        };
        cancel_session(&control);
        Ok(())
    }

    pub fn upload(
        &self,
        session_id: u64,
        token: String,
        progress: JsonPort,
        target: Option<String>,
    ) -> Result<u64, SshError> {
        let paths = grant::take(&token)?;
        self.launch_upload(session_id, paths, progress, target)
    }

    fn launch_upload(
        &self,
        session_id: u64,
        paths: Vec<PathBuf>,
        progress: JsonPort,
        target: Option<String>,
    ) -> Result<u64, SshError> {
        let control = control(&self.inner, session_id)?;
        let task_id = self.inner.next_task.fetch_add(1, Ordering::Relaxed);
        self.remember_plan(
            task_id,
            TransferPlan::Upload {
                paths: paths.clone(),
                target: target.clone(),
            },
        );
        let (cancel, cancel_rx) = watch::channel(false);
        let gate = Arc::new(DecisionGate::default());
        lock(&control.transfers).insert(
            task_id,
            TransferSlot {
                cancel,
                gate: Arc::clone(&gate),
            },
        );
        let handle = Arc::clone(&control.handle);
        let cwd = Arc::clone(&control.cwd);
        let transfers = Arc::clone(&control.transfers);
        let bridge = Arc::clone(&control.bridge);
        crate::runtime::spawn(async move {
            let outcome = run_upload(
                handle,
                cwd,
                target,
                paths,
                task_id,
                progress.clone(),
                cancel_rx,
                gate,
            )
            .await;
            lock(&transfers).remove(&task_id);
            if let Err(error) = outcome {
                report_transfer_failure(&progress, task_id, error, *bridge.cancel.borrow());
            }
        });
        Ok(task_id)
    }

    pub async fn list_dir(
        &self,
        session_id: u64,
        path: String,
    ) -> Result<transfer::RemoteListing, SshError> {
        let control = control(&self.inner, session_id)?;
        let path = if path.trim().is_empty() {
            lock(&control.cwd).path().unwrap_or_else(|| "/".to_string())
        } else {
            normalize_absolute(&path).ok_or_else(|| SshError::new("invalid_input"))?
        };
        let sftp = open_sftp(&control.handle).await?;
        let listing = transfer::list_dir(&sftp, &path).await;
        let _ = sftp.close().await;
        listing
    }

    pub async fn make_dir(&self, session_id: u64, path: String) -> Result<(), SshError> {
        let control = control(&self.inner, session_id)?;
        let sftp = open_sftp(&control.handle).await?;
        let result = transfer::make_dir(&sftp, &path).await;
        let _ = sftp.close().await;
        result
    }

    pub async fn rename_path(
        &self,
        session_id: u64,
        from: String,
        to: String,
    ) -> Result<(), SshError> {
        let control = control(&self.inner, session_id)?;
        let sftp = open_sftp(&control.handle).await?;
        let result = transfer::rename_path(&sftp, &from, &to).await;
        let _ = sftp.close().await;
        result
    }

    pub async fn remove_paths(&self, session_id: u64, paths: Vec<String>) -> Result<(), SshError> {
        if paths.is_empty() || paths.len() > 100 {
            return Err(SshError::new("invalid_input"));
        }
        let control = control(&self.inner, session_id)?;
        let sftp = open_sftp(&control.handle).await?;
        let mut result = Ok(());
        for path in paths {
            if let Err(error) = transfer::remove_path(&sftp, &path).await {
                result = Err(error);
                break;
            }
        }
        let _ = sftp.close().await;
        result
    }

    pub async fn create_file(&self, session_id: u64, path: String) -> Result<(), SshError> {
        let control = control(&self.inner, session_id)?;
        let sftp = open_sftp(&control.handle).await?;
        let result = transfer::create_empty(&sftp, &path).await;
        let _ = sftp.close().await;
        result
    }

    pub async fn set_mode(
        &self,
        session_id: u64,
        path: String,
        mode: String,
    ) -> Result<(), SshError> {
        let control = control(&self.inner, session_id)?;
        let sftp = open_sftp(&control.handle).await?;
        let result = transfer::set_mode(&sftp, &path, &mode).await;
        let _ = sftp.close().await;
        result
    }

    pub async fn edit_file(&self, session_id: u64, path: String) -> Result<(), SshError> {
        let control = control(&self.inner, session_id)?;
        let sftp = open_sftp(&control.handle).await?;
        let read = transfer::read_limited(&sftp, &path).await;
        let _ = sftp.close().await;
        let (remote, bytes) = read?;
        let dir = std::env::temp_dir().join(format!("pixo-ssh-edit-{}", super::grant::nonce()));
        std::fs::create_dir(&dir).map_err(|_| SshError::new("storage"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
        }
        let local = dir.join(edit_filename(&remote));
        if std::fs::write(&local, &bytes).is_err() {
            let _ = std::fs::remove_dir(&dir);
            return Err(SshError::new("storage"));
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&local, std::fs::Permissions::from_mode(0o600));
        }
        if let Err(error) = open_editor(&local) {
            let _ = std::fs::remove_file(&local);
            let _ = std::fs::remove_dir(&dir);
            return Err(error);
        }
        spawn_edit_watch(
            local,
            remote,
            digest(&bytes),
            Arc::clone(&control.handle),
            control.bridge.cancel.subscribe(),
            control.events.clone(),
        );
        Ok(())
    }

    pub fn download(
        &self,
        session_id: u64,
        token: String,
        remote_paths: Vec<String>,
        progress: JsonPort,
    ) -> Result<u64, SshError> {
        if remote_paths.is_empty() || remote_paths.len() > 500 {
            return Err(SshError::new("invalid_input"));
        }
        let mut paths = Vec::new();
        for path in remote_paths {
            paths.push(normalize_absolute(&path).ok_or_else(|| SshError::new("invalid_input"))?);
        }
        let local = grant::take(&token)?;
        if local.len() != 1 {
            return Err(SshError::new("invalid_input"));
        }
        let root = local.into_iter().next().unwrap_or_default();
        if !root.is_dir() {
            return Err(SshError::new("invalid_input"));
        }
        self.launch_download(session_id, root, paths, progress)
    }

    fn launch_download(
        &self,
        session_id: u64,
        root: PathBuf,
        paths: Vec<String>,
        progress: JsonPort,
    ) -> Result<u64, SshError> {
        if !root.is_dir() {
            return Err(SshError::new("invalid_input"));
        }
        let control = control(&self.inner, session_id)?;
        let task_id = self.inner.next_task.fetch_add(1, Ordering::Relaxed);
        self.remember_plan(
            task_id,
            TransferPlan::Download {
                root: root.clone(),
                remote: paths.clone(),
            },
        );
        let (cancel, cancel_rx) = watch::channel(false);
        let gate = Arc::new(DecisionGate::default());
        lock(&control.transfers).insert(
            task_id,
            TransferSlot {
                cancel,
                gate: Arc::clone(&gate),
            },
        );
        let handle = Arc::clone(&control.handle);
        let transfers = Arc::clone(&control.transfers);
        let bridge = Arc::clone(&control.bridge);
        crate::runtime::spawn(async move {
            let outcome = run_download(
                handle,
                root,
                paths,
                task_id,
                progress.clone(),
                cancel_rx,
                gate,
            )
            .await;
            lock(&transfers).remove(&task_id);
            if let Err(error) = outcome {
                report_transfer_failure(&progress, task_id, error, *bridge.cancel.borrow());
            }
        });
        Ok(task_id)
    }

    pub fn retry_transfer(
        &self,
        session_id: u64,
        task_id: u64,
        progress: JsonPort,
    ) -> Result<u64, SshError> {
        let plan = lock(&self.inner.replays)
            .get(&task_id)
            .map(|replay| replay.plan.clone())
            .ok_or_else(|| SshError::new("not_found"))?;
        let new_id = match plan {
            TransferPlan::Upload { paths, target } => self.launch_upload(session_id, paths, progress, target)?,
            TransferPlan::Download { root, remote } => {
                self.launch_download(session_id, root, remote, progress)?
            }
        };
        self.forget_transfer(task_id);
        Ok(new_id)
    }

    pub fn forget_transfer(&self, task_id: u64) {
        lock(&self.inner.replays).remove(&task_id);
    }

    fn remember_plan(&self, task_id: u64, plan: TransferPlan) {
        let mut map = lock(&self.inner.replays);
        let now = Instant::now();
        map.retain(|_, replay| now.saturating_duration_since(replay.at) < REPLAY_TTL);
        if !map.contains_key(&task_id) && map.len() >= REPLAY_LIMIT {
            if let Some(oldest) = map
                .iter()
                .min_by_key(|(_, replay)| replay.at)
                .map(|(id, _)| *id)
            {
                map.remove(&oldest);
            }
        }
        map.insert(task_id, Replay { plan, at: now });
    }

    pub fn decide_transfer(
        &self,
        task_id: u64,
        policy: &str,
        apply_all: bool,
    ) -> Result<(), SshError> {
        let policy = transfer::parse_policy(policy)?;
        let controls = lock(&self.inner.sessions)
            .values()
            .cloned()
            .collect::<Vec<_>>();
        for control in controls {
            if let Some(slot) = lock(&control.transfers).get(&task_id) {
                return slot.gate.answer(policy, apply_all);
            }
        }
        Err(SshError::new("not_found"))
    }

    pub fn cancel_transfer(&self, task_id: u64) -> Result<(), SshError> {
        let controls = lock(&self.inner.sessions)
            .values()
            .cloned()
            .collect::<Vec<_>>();
        for control in controls {
            if let Some(slot) = lock(&control.transfers).get(&task_id) {
                let _ = slot.cancel.send(true);
                return Ok(());
            }
        }
        Ok(())
    }

    pub(crate) fn disconnect_all(&self) {
        let controls = lock(&self.inner.sessions)
            .values()
            .cloned()
            .collect::<Vec<_>>();
        for control in controls {
            cancel_session(&control);
        }
        let ids = lock(&self.inner.sockets)
            .keys()
            .copied()
            .collect::<Vec<_>>();
        for id in ids {
            self.socket_close(id);
        }
    }

    pub fn socket_open(
        &self,
        host_id: i64,
        remote: String,
        events: JsonPort,
    ) -> Result<u64, SshError> {
        if !super::tunnel::valid_remote_socket(&remote) {
            return Err(SshError::new("invalid_input"));
        }
        if !lock(&self.inner.store).enabled()? {
            return Err(SshError::new("disabled"));
        }
        let host = lock(&self.inner.store).get(host_id)?;
        let jumps = self.jump_hosts(&host)?;
        let bridge = Bridge::new();
        let id = self.inner.next_id.fetch_add(1, Ordering::Relaxed);
        let handle = Arc::new(AsyncMutex::new(None));
        let kept_jumps = Arc::new(Mutex::new(Vec::new()));
        let status = Arc::new(Mutex::new(SocketPhase {
            state: "connecting",
            port: 0,
            code: String::new(),
            params: Value::Null,
        }));
        let (cancel, cancel_rx) = watch::channel(false);
        lock(&self.inner.sockets).insert(
            id,
            SocketControl {
                bridge: Arc::clone(&bridge),
                handle: Arc::clone(&handle),
                jumps: Arc::clone(&kept_jumps),
                status: Arc::clone(&status),
                cancel,
            },
        );
        let env = self.dial_env();
        crate::runtime::spawn(async move {
            let opened = super::tunnel::open_tunnel(&env, &host, &jumps, &bridge, &events).await;
            match opened {
                Ok(tunnel) => {
                    let port = tunnel.port;
                    *handle.lock().await = Some(tunnel.target);
                    *lock(&kept_jumps) = tunnel.jumps;
                    super::tunnel::serve(tunnel.listener, handle, remote, cancel_rx);
                    let mut phase = lock(&status);
                    phase.state = "ready";
                    phase.port = port;
                }
                Err(error) => {
                    let mut phase = lock(&status);
                    phase.state = "closed";
                    phase.code = error.code.to_string();
                    phase.params = error.params;
                }
            }
        });
        Ok(id)
    }

    pub fn socket_status(&self, id: u64) -> Result<Value, SshError> {
        let sockets = lock(&self.inner.sockets);
        let socket = sockets.get(&id).ok_or_else(|| SshError::new("not_found"))?;
        let phase = lock(&socket.status);
        Ok(json!({
            "state": phase.state,
            "port": phase.port,
            "code": phase.code,
            "params": phase.params,
        }))
    }

    pub fn socket_close(&self, id: u64) {
        let Some(socket) = lock(&self.inner.sockets).remove(&id) else {
            return;
        };
        let _ = socket.cancel.send(true);
        dial::cancel_prompts(&socket.bridge);
        let handle = Arc::clone(&socket.handle);
        let jumps = Arc::clone(&socket.jumps);
        crate::runtime::spawn(async move {
            let target = handle.lock().await.take();
            let jumps = std::mem::take(&mut *lock(&jumps));
            if let Some(target) = target {
                super::tunnel::disconnect(target, jumps).await;
            }
        });
    }

    pub fn socket_exec(&self, id: u64, command: String) -> Result<Value, SshError> {
        let handle = self.socket_handle(id)?;
        crate::runtime::block(async move {
            let guard = handle.lock().await;
            let handle = guard
                .as_ref()
                .ok_or_else(|| SshError::new("disconnected"))?;
            super::tunnel::exec_collect(handle, &command).await
        })
    }

    pub fn socket_stream(
        &self,
        id: u64,
        command: String,
        events: JsonPort,
    ) -> Result<u64, SshError> {
        let handle = self.socket_handle(id)?;
        let task = self.inner.next_task.fetch_add(1, Ordering::Relaxed);
        let (cancel, cancel_rx) = watch::channel(false);
        lock(&self.inner.streams).insert(task, cancel);
        crate::runtime::spawn(async move {
            let channel = {
                let guard = handle.lock().await;
                let Some(handle) = guard.as_ref() else {
                    events.send(json!({"type": "closed", "code": "disconnected", "params": {}}));
                    return;
                };
                match super::tunnel::open_command(handle, &command).await {
                    Ok(channel) => channel,
                    Err(error) => {
                        events.send(
                            json!({"type": "closed", "code": error.code, "params": error.params}),
                        );
                        return;
                    }
                }
            };
            super::tunnel::exec_stream(channel, events, cancel_rx).await;
        });
        Ok(task)
    }

    pub fn socket_stop(&self, task: u64) {
        if let Some(cancel) = lock(&self.inner.streams).remove(&task) {
            let _ = cancel.send(true);
        }
    }

    pub fn socket_sftp(&self, id: u64, action: &str, payload: &Value) -> Result<Value, SshError> {
        let handle = self.socket_handle(id)?;
        let action = action.to_string();
        let payload = payload.clone();
        crate::runtime::block(async move {
            let guard = handle.lock().await;
            let handle = guard
                .as_ref()
                .ok_or_else(|| SshError::new("disconnected"))?;
            super::tunnel::sftp(handle, &action, &payload).await
        })
    }

    fn socket_handle(
        &self,
        id: u64,
    ) -> Result<Arc<AsyncMutex<Option<client::Handle<ClientHandler>>>>, SshError> {
        let sockets = lock(&self.inner.sockets);
        let socket = sockets.get(&id).ok_or_else(|| SshError::new("not_found"))?;
        if lock(&socket.status).state != "ready" {
            return Err(SshError::new("disconnected"));
        }
        Ok(Arc::clone(&socket.handle))
    }
}

fn cancel_session(control: &SessionControl) {
    let _ = control.bridge.cancel.send(true);
    let _ = control.input.send(Input::Close);
    dial::cancel_prompts(&control.bridge);
    for slot in lock(&control.transfers).values() {
        let _ = slot.cancel.send(true);
    }
    lock(&control.forwards).clear();
}

async fn run_session(
    inner: Arc<Inner>,
    session_id: u64,
    host: Host,
    size: (u32, u32),
    bridge: Arc<Bridge>,
    input_rx: mpsc::UnboundedReceiver<Input>,
    output: BytePort,
    events: JsonPort,
) {
    emit(&events, json!({"type": "state", "state": "connecting"}));
    let prepared = control(&inner, session_id).map(|control| {
        (
            control.input.clone(),
            Arc::clone(&control.handle),
            Arc::clone(&control.cwd),
        )
    });
    let failure = match prepared {
        Ok((input_tx, handle, cwd)) => match open_shell(
            Arc::clone(&inner),
            session_id,
            &host,
            size,
            &bridge,
            input_tx,
            input_rx,
            &output,
            &events,
            handle,
            cwd,
        )
        .await
        {
            Ok(()) => {
                if *bridge.cancel.borrow() {
                    SshError::new("cancelled")
                } else {
                    SshError::new("disconnected")
                }
            }
            Err(error) => error,
        },
        Err(error) => error,
    };
    emit(
        &events,
        json!({"type": "closed", "code": failure.code, "params": failure.params}),
    );
}

async fn open_shell(
    inner: Arc<Inner>,
    session_id: u64,
    host: &Host,
    size: (u32, u32),
    bridge: &Arc<Bridge>,
    input_tx: mpsc::UnboundedSender<Input>,
    input_rx: mpsc::UnboundedReceiver<Input>,
    output: &BytePort,
    events: &JsonPort,
    handle_slot: Arc<AsyncMutex<Option<client::Handle<ClientHandler>>>>,
    cwd: Arc<Mutex<CwdState>>,
) -> Result<(), SshError> {
    let jump_hosts = {
        let store = lock(&inner.store);
        host.jumps
            .iter()
            .map(|id| store.get(*id))
            .collect::<Result<Vec<_>, _>>()?
    };
    let env = dial::DialEnv {
        store: Arc::clone(&inner.store),
        known: Arc::clone(&inner.known),
    };
    let dialed = dial::open(&env, host, &jump_hosts, bridge, events).await?;
    let dial::Dialed {
        target: handle,
        jumps,
        x11,
    } = dialed;
    {
        let mut slot = handle_slot.lock().await;
        *slot = Some(handle);
    }
    let channel = {
        let slot = handle_slot.lock().await;
        let Some(handle) = slot.as_ref() else {
            return Err(SshError::new("disconnected"));
        };
        match handle.channel_open_session().await {
            Ok(channel) => channel,
            Err(_) if handle.is_closed() => return Err(SshError::new("disconnected")),
            Err(error) => return Err(dial::map_russh(&error)),
        }
    };
    // Echo stays off until the directory hook runs `stty echo`, so that line is not printed.
    let modes: &[(russh::Pty, u32)] = &[(russh::Pty::ECHO, 0)];
    channel
        .request_pty(false, &host.term, size.0, size.1, 0, 0, modes)
        .await
        .map_err(|error| dial::map_russh(&error))?;
    if let Some(state) = x11.as_ref() {
        let _ = channel
            .request_x11(false, false, "MIT-MAGIC-COOKIE-1", super::x11::cookie_hex(&state.fake), state.screen)
            .await;
    }
    if host.agent_forward {
        let _ = channel.agent_forward(false).await;
    }
    if let Some(command) = host.remote_command.as_deref() {
        let bytes = super::charset::encode_input(&host.encoding, command.as_bytes().to_vec());
        channel.exec(false, bytes).await.map_err(|error| dial::map_russh(&error))?;
    } else {
        channel
            .request_shell(false)
            .await
            .map_err(|error| dial::map_russh(&error))?;
    }
    let nonce = grant::nonce();
    if let Some(dir) = &host.start_dir {
        if let Some(path) = normalize_absolute(dir) {
            if let Some(path) = lock(&cwd).set_absolute_start(&path) {
                emit_cwd(events, &path);
            }
        } else {
            lock(&cwd).set_relative_start(dir);
        }
    }
    if host.remote_command.is_none() {
        if let Some(hook) = cwd_hook(&nonce).ok() {
            let command = if let Some(dir) = &host.start_dir {
                let quoted = shell_single_quote(dir)?;
                format!("cd -- {quoted}; {hook}")
            } else {
                hook
            };
            lock(&cwd).arm_hide(&format!("PIXO{nonce}"));
            if channel.data_bytes(command.into_bytes()).await.is_err() {
                lock(&cwd).disarm_hide();
            }
        }
        if let Some(command) = host.login_command.as_deref() {
            let mut bytes = super::charset::encode_input(&host.encoding, command.as_bytes().to_vec());
            if !bytes.ends_with(b"\n") {
                bytes.push(b'\n');
            }
            let _ = channel.data_bytes(bytes).await;
        }
    }
    emit(events, json!({"type": "state", "state": "ready"}));
    let restore_inner = Arc::clone(&inner);
    let restore_events = events.clone();
    let host_id = host.id;
    crate::runtime::spawn(async move {
        restore_forwards(&restore_inner, session_id, host_id, &restore_events).await;
    });
    let home_slot = Arc::clone(&handle_slot);
    let home_cwd = Arc::clone(&cwd);
    let home_events = events.clone();
    crate::runtime::spawn(async move {
        let Ok(sftp) = open_sftp(&home_slot).await else {
            return;
        };
        let Ok(home) = sftp.canonicalize(".").await else {
            let _ = sftp.close().await;
            return;
        };
        if let Some(path) = lock(&home_cwd).set_home(home) {
            emit_cwd(&home_events, &path);
        }
        let _ = sftp.close().await;
    });
    let (mut reader, writer) = channel.split();
    let mut decoder = if host.encoding == "gbk" {
        Some(encoding_rs::GBK.new_decoder_without_bom_handling())
    } else {
        None
    };
    let write_task = crate::runtime::spawn(write_loop(
        input_rx,
        writer,
        Arc::clone(&cwd),
        events.clone(),
        host.encoding.clone(),
    ));
    pump(&mut reader, output, bridge, &cwd, events, &mut decoder).await;
    let _ = input_tx.send(Input::Close);
    if let Some(handle) = handle_slot.lock().await.take() {
        let _ = handle.disconnect(Disconnect::ByApplication, "", "").await;
    }
    for jump in jumps {
        let _ = jump.disconnect(Disconnect::ByApplication, "", "").await;
    }
    let _ = write_task.await;
    Ok(())
}

fn edit_filename(path: &str) -> String {
    let name = path.rsplit('/').next().unwrap_or("file");
    let mut cleaned: String = name
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '.' || ch == '-' || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .take(80)
        .collect();
    if cleaned.is_empty() || cleaned.starts_with('.') {
        cleaned.insert_str(0, "edit");
    }
    cleaned
}

fn open_editor(path: &std::path::Path) -> Result<(), SshError> {
    editor_command(path)
        .spawn()
        .map(|_| ())
        .map_err(|_| SshError::new("editor_unavailable"))
}

fn editor_command(path: &std::path::Path) -> std::process::Command {
    #[cfg(target_os = "macos")]
    {
        let mut command = std::process::Command::new("open");
        command.arg("-t").arg(path);
        return command;
    }
    #[cfg(target_os = "windows")]
    {
        let mut command = std::process::Command::new("cmd");
        let text = path.to_string_lossy().replace('"', "");
        command.arg("/C").arg(format!("start \"\" \"{text}\""));
        return command;
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let mut command = std::process::Command::new("xdg-open");
        command.arg(path);
        command
    }
}

fn spawn_edit_watch(
    local: PathBuf,
    remote: String,
    initial_hash: u64,
    handle: Arc<AsyncMutex<Option<client::Handle<ClientHandler>>>>,
    mut cancel: watch::Receiver<bool>,
    events: JsonPort,
) {
    crate::runtime::spawn(async move {
        let mut uploaded_hash = Some(initial_hash);
        let mut seen = std::fs::metadata(&local)
            .ok()
            .and_then(|meta| meta.modified().ok().map(|modified| (modified, meta.len())));
        let started = Instant::now();
        loop {
            tokio::select! {
                changed = cancel.changed() => {
                    if changed.is_err() || *cancel.borrow() {
                        break;
                    }
                }
                _ = tokio::time::sleep(Duration::from_secs(1)) => {}
            }
            if *cancel.borrow() || started.elapsed() > Duration::from_secs(2 * 60 * 60) {
                break;
            }
            let Ok(meta) = std::fs::metadata(&local) else {
                break;
            };
            if meta.len() > transfer::EDIT_LIMIT {
                continue;
            }
            let stamp = meta.modified().ok().map(|modified| (modified, meta.len()));
            if meta.len() > 1024 * 1024 && stamp == seen {
                continue;
            }
            let Ok(bytes) = std::fs::read(&local) else {
                continue;
            };
            let hash = digest(&bytes);
            if Some(hash) == uploaded_hash {
                seen = stamp;
                continue;
            }
            let Ok(sftp) = open_sftp(&handle).await else {
                break;
            };
            let uploaded = transfer::replace_file(&sftp, &remote, &bytes).await.is_ok();
            let _ = sftp.close().await;
            if uploaded {
                uploaded_hash = Some(hash);
                seen = stamp;
                events.send(json!({"type": "filesChanged"}));
            }
        }
        let _ = std::fs::remove_file(&local);
        if let Some(parent) = local.parent() {
            let _ = std::fs::remove_dir(parent);
        }
    });
}

fn digest(bytes: &[u8]) -> u64 {
    let mut hash = 0xcbf29ce484222325u64;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

async fn open_sftp(
    slot: &AsyncMutex<Option<client::Handle<ClientHandler>>>,
) -> Result<russh_sftp::client::SftpSession, SshError> {
    let channel = {
        let guard = slot.lock().await;
        let Some(handle) = guard.as_ref() else {
            return Err(SshError::new("disconnected"));
        };
        match handle.channel_open_session().await {
            Ok(channel) => channel,
            Err(_) if handle.is_closed() => return Err(SshError::new("disconnected")),
            Err(_) => return Err(SshError::new("sftp_unavailable")),
        }
    };
    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|_| SshError::new("sftp_unavailable"))?;
    let config = russh_sftp::client::Config {
        max_packet_len: 256 * 1024,
        max_concurrent_reads: 4,
        max_concurrent_writes: 4,
        max_write_packet_len: 256 * 1024,
        request_timeout_secs: 60,
    };
    russh_sftp::client::SftpSession::new_with_config(channel.into_stream(), config)
        .await
        .map_err(|_| SshError::new("sftp_unavailable"))
}

async fn run_upload(
    handle: Arc<AsyncMutex<Option<client::Handle<ClientHandler>>>>,
    cwd: Arc<Mutex<CwdState>>,
    destination: Option<String>,
    paths: Vec<std::path::PathBuf>,
    task_id: u64,
    progress: JsonPort,
    mut cancel: watch::Receiver<bool>,
    gate: Arc<DecisionGate>,
) -> Result<(), SshError> {
    let nodes = crate::runtime::spawn_blocking(move || transfer::collect_local(&paths))
        .await
        .map_err(|_| SshError::new("storage"))??;
    if *cancel.borrow() {
        return Err(SshError::new("cancelled"));
    }
    let sftp = open_sftp(&handle).await?;
    let target = match destination {
        Some(path) => path,
        None => transfer::resolve_target(&sftp, &cwd).await?,
    };
    let mut files = 0usize;
    let mut total_bytes = 0u64;
    for node in &nodes {
        if let transfer::LocalNode::File { bytes, .. } = node {
            files += 1;
            total_bytes = total_bytes.saturating_add(*bytes);
        }
    }
    let _ = progress.send(json!({
        "type": "started",
        "taskId": task_id,
        "target": target,
        "files": files,
        "total": total_bytes,
    }));
    let result = transfer::send_all(
        &sftp,
        &target,
        &nodes,
        task_id,
        &progress,
        &mut cancel,
        gate.as_ref(),
    )
    .await;
    let _ = sftp.close().await;
    result
}

async fn run_download(
    handle: Arc<AsyncMutex<Option<client::Handle<ClientHandler>>>>,
    root: std::path::PathBuf,
    paths: Vec<String>,
    task_id: u64,
    progress: JsonPort,
    mut cancel: watch::Receiver<bool>,
    gate: Arc<DecisionGate>,
) -> Result<(), SshError> {
    let sftp = open_sftp(&handle).await?;
    let result = transfer::receive_all(
        &sftp,
        &root,
        &paths,
        task_id,
        &progress,
        &mut cancel,
        gate.as_ref(),
    )
    .await;
    let _ = sftp.close().await;
    result
}

async fn write_loop(
    mut input: mpsc::UnboundedReceiver<Input>,
    writer: russh::ChannelWriteHalf<Msg>,
    cwd: Arc<Mutex<CwdState>>,
    events: JsonPort,
    encoding: String,
) {
    while let Some(command) = input.recv().await {
        let failed = match command {
            Input::Write(data) => {
                let path = lock(&cwd).feed_input(&data);
                if let Some(path) = path {
                    emit_cwd(&events, &path);
                }
                writer.data_bytes(super::charset::encode_input(&encoding, data)).await.is_err()
            }
            Input::Interrupt => {
                let _ = lock(&cwd).feed_input(&[3]);
                let _ = writer.signal(Sig::INT).await;
                writer.data_bytes(vec![3]).await.is_err()
            }
            Input::Resize { cols, rows } => {
                let (cols, rows) = clamp_size(cols, rows);
                writer.window_change(cols, rows, 0, 0).await.is_err()
            }
            Input::Close => true,
        };
        if failed {
            break;
        }
    }
    let _ = writer.close().await;
}

async fn pump(
    reader: &mut russh::ChannelReadHalf,
    output: &BytePort,
    bridge: &Bridge,
    cwd: &Mutex<CwdState>,
    events: &JsonPort,
    decoder: &mut Option<encoding_rs::Decoder>,
) {
    let mut pending = Vec::new();
    let mut flush_at: Option<tokio::time::Instant> = None;
    let mut cancel = bridge.cancel.subscribe();
    loop {
        if bridge.output.blocked() {
            // Bytes already pulled off the channel still have to reach the terminal,
            // or the matching ack never arrives and the reader stays paused.
            bridge.output.charge(emit_output(output, &mut pending));
            flush_at = None;
            if !wait_for_output_room(&bridge.output, &mut cancel).await {
                break;
            }
        }
        let flush_ready = flush_at.is_some();
        let sleep = tokio::time::sleep_until(
            flush_at.unwrap_or_else(|| tokio::time::Instant::now() + Duration::from_secs(3600)),
        );
        tokio::pin!(sleep);
        tokio::select! {
            _ = cancel.wait_for(|cancelled| *cancelled) => break,
            message = reader.wait() => {
                match message {
                    Some(ChannelMsg::Data { data }) => {
                        let decoded = super::charset::decode_output(decoder.as_mut(), &data);
                        let bytes = decoded.as_deref().unwrap_or(&data);
                        let (visible, path) = {
                            let mut cwd = lock(cwd);
                            let path = cwd.feed_output(bytes);
                            let visible = cwd.filter_output(bytes);
                            (visible, path)
                        };
                        if let Some(path) = path {
                            emit_cwd(events, &path);
                        }
                        if visible.is_empty() {
                            continue;
                        }
                        if pending.is_empty() {
                            flush_at = Some(tokio::time::Instant::now() + OUTPUT_FLUSH);
                        }
                        pending.extend_from_slice(&visible);
                        if pending.len() >= OUTPUT_LIMIT {
                            bridge.output.charge(emit_output(output, &mut pending));
                            flush_at = None;
                        }
                    }
                    Some(ChannelMsg::ExtendedData { data, .. }) => {
                        let decoded = super::charset::decode_output(decoder.as_mut(), &data);
                        let bytes = decoded.as_deref().unwrap_or(&data);
                        let visible = lock(cwd).filter_output(bytes);
                        if visible.is_empty() {
                            continue;
                        }
                        if pending.is_empty() {
                            flush_at = Some(tokio::time::Instant::now() + OUTPUT_FLUSH);
                        }
                        pending.extend_from_slice(&visible);
                        if pending.len() >= OUTPUT_LIMIT {
                            bridge.output.charge(emit_output(output, &mut pending));
                            flush_at = None;
                        }
                    }
                    Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | Some(ChannelMsg::ExitStatus { .. }) | None => {
                        bridge.output.charge(emit_output(output, &mut pending));
                        return;
                    }
                    _ => {}
                }
            }
            _ = &mut sleep, if flush_ready => {
                bridge.output.charge(emit_output(output, &mut pending));
                flush_at = None;
            }
        }
    }
    bridge.output.charge(emit_output(output, &mut pending));
}

fn transfer_failure_code(code: &'static str, session_cancelled: bool) -> &'static str {
    if code == "cancelled" && session_cancelled {
        "disconnected"
    } else {
        code
    }
}

fn report_transfer_failure(
    progress: &JsonPort,
    task_id: u64,
    error: SshError,
    session_cancelled: bool,
) {
    let code = transfer_failure_code(error.code, session_cancelled);
    let _ = progress.send(json!({
        "type": "failed",
        "taskId": task_id,
        "code": code,
        "params": error.params,
    }));
}

fn emit(events: &JsonPort, value: Value) {
    let _ = events.send(value);
}

fn emit_cwd(events: &JsonPort, path: &str) {
    emit(events, json!({"type": "cwd", "path": path}));
}

fn emit_output(output: &BytePort, pending: &mut Vec<u8>) -> u64 {
    if pending.is_empty() {
        return 0;
    }
    let bytes = std::mem::take(pending);
    let sent = bytes.len() as u64;
    let _ = output.send(ByteBody::Raw(bytes));
    sent
}

async fn bind_local(port: u16) -> Result<TcpListener, SshError> {
    TcpListener::bind((Ipv4Addr::LOCALHOST, port))
        .await
        .map_err(|error| {
            if error.kind() == std::io::ErrorKind::AddrInUse {
                SshError::new("port_in_use")
            } else {
                eprintln!("ssh forward: {error}");
                SshError::new("connect_failed")
            }
        })
}

async fn restore_forwards(inner: &Arc<Inner>, session_id: u64, host_id: i64, events: &JsonPort) {
    let saved = match lock(&inner.store).forwards(host_id) {
        Ok(rows) => rows,
        Err(error) => {
            eprintln!("ssh forward restore: {}", error.code);
            return;
        }
    };
    let state = SshState {
        inner: Arc::clone(inner),
    };
    for row in saved {
        let Ok(spec) = parse_spec(
            &row.kind,
            u32::from(row.listen_port),
            &row.target_host,
            u32::from(row.target_port),
        ) else {
            continue;
        };
        let port = row.listen_port;
        if let Err(error) = state.start_forward(session_id, row.id, spec).await {
            emit(
                events,
                json!({
                    "type": "notice",
                    "code": "forward_restore",
                    "params": { "port": port, "reason": error.code },
                }),
            );
        }
    }
}

async fn accept_forward(
    listener: TcpListener,
    handle: Arc<AsyncMutex<Option<client::Handle<ClientHandler>>>>,
    remote_host: String,
    remote_port: u32,
    mut cancel: watch::Receiver<bool>,
) {
    if *cancel.borrow() {
        return;
    }
    loop {
        tokio::select! {
            changed = cancel.changed() => {
                if changed.is_err() || *cancel.borrow() {
                    break;
                }
            }
            accepted = listener.accept() => {
                let Ok((socket, peer)) = accepted else {
                    continue;
                };
                let handle = Arc::clone(&handle);
                let remote_host = remote_host.clone();
                let mut stop = cancel.clone();
                crate::runtime::spawn(async move {
                    let channel = {
                        let slot = handle.lock().await;
                        let Some(session) = slot.as_ref() else {
                            return;
                        };
                        session
                            .channel_open_direct_tcpip(
                                remote_host,
                                remote_port,
                                peer.ip().to_string(),
                                u32::from(peer.port()),
                            )
                            .await
                            .ok()
                    };
                    let Some(channel) = channel else {
                        return;
                    };
                    let mut remote = channel.into_stream();
                    let mut local = socket;
                    tokio::select! {
                        _ = stop.changed() => {}
                        _ = tokio::io::copy_bidirectional(&mut local, &mut remote) => {}
                    }
                });
            }
        }
    }
}

fn clamp_size(cols: u32, rows: u32) -> (u32, u32) {
    (cols.clamp(1, 1000), rows.clamp(1, 400))
}

fn control(inner: &Inner, session_id: u64) -> Result<SessionControl, SshError> {
    lock(&inner.sessions)
        .get(&session_id)
        .cloned()
        .ok_or_else(|| SshError::new("not_found"))
}

fn tighten(path: &std::path::Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
}

fn storage(error: impl std::fmt::Display) -> SshError {
    eprintln!("ssh storage: {error}");
    SshError::new("storage")
}

fn draft_of(host: Host, jumps: Vec<i64>) -> HostDraft {
    HostDraft {
        id: Some(host.id),
        name: host.name,
        group_name: host.group_name,
        host: host.host,
        port: host.port,
        username: host.username,
        auth: host.auth,
        key_path: host.key_path,
        remember: host.remember,
        start_dir: host.start_dir,
        term: Some(host.term),
        jumps,
        agent_forward: host.agent_forward,
        login_command: host.login_command,
        x11_forward: host.x11_forward,
        compression: host.compression,
        encoding: Some(host.encoding),
        remote_command: host.remote_command,
        proxy_command: host.proxy_command,
        note: host.note,
        icon: host.icon,
    }
}

fn saved_forward_view(row: super::store::SavedForward) -> SavedForwardView {
    SavedForwardView {
        id: row.id,
        kind: row.kind,
        listen_port: row.listen_port,
        target_host: row.target_host,
        target_port: row.target_port,
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|error| error.into_inner())
}

#[cfg(test)]
mod tests {
    use super::transfer_failure_code;

    #[test]
    fn a_disconnect_is_not_reported_as_a_user_cancel() {
        assert_eq!(transfer_failure_code("cancelled", true), "disconnected");
        assert_eq!(transfer_failure_code("cancelled", false), "cancelled");
        assert_eq!(transfer_failure_code("timeout", true), "timeout");
    }
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}
